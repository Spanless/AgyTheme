  // ============================================================
  // Scene pictures for the gallery and the Settings preview
  // ============================================================

  // Decides which picture is drawn next and puts the results on the page. The drawing itself happens in workers
  // (05-scene-worker.js), one per theme, and only for cards on or near the screen.
  const StudioSceneEngine = (() => {
    const RENDER_W = 960;
    const RENDER_H = 600;
    const THUMB_W = 320;
    const THUMB_H = 200;
    const MAX_BUSY = 2;
    const MAX_RUNNERS = 3;
    const IDLE_MS = 6000;
    const FRAME_MS = 32;
    const glCore = (typeof window !== 'undefined' && window.__AG_LIVE_SCENE_CORE__) || null;
    const qualityProfiles = (glCore && glCore.SCENE_QUALITY_PROFILES) || FALLBACK_SCENE_QUALITY_PROFILES;
    const resScales = (glCore && glCore.SCENE_RES_SCALES) || FALLBACK_SCENE_RES_SCALES;
    let workersOk = typeof Worker === 'function' && typeof OffscreenCanvas === 'function';
    let workerVerified = false;
    let qualityKey = 'high';
    let resKey = 'native';
    let customJsEnabled = true;
    let disposed = false;

    // Keys are "<theme>:<mode>", plus ":clean" for the picture without floating text.
    const pictures = Object.create(null); // key -> { canvas, full, by }
    const flats = Object.create(null); // key -> wallpaper of a theme without a scene, without its mock window
    const subscribers = Object.create(null); // key -> [{ canvas, bgOnly }]
    const queue = [];
    const running = Object.create(null); // key -> job
    const runners = Object.create(null); // theme id -> { id, run, idleTimer, used }
    const metas = Object.create(null); // theme id -> what its scene said about itself
    const pageOnly = Object.create(null); // theme id -> true when its hook needs the DOM
    const canvasKeys = new WeakMap();
    const onScreen = new WeakSet();
    const staticWallpaperCache = Object.create(null);
    const previewWaiters = Object.create(null);
    let pumpTimer = 0;
    let runnerSeq = 0;
    let hover = null;
    let hoverRaf = 0;

    const watcher =
      typeof IntersectionObserver === 'function'
        ? new IntersectionObserver(
            (entries) => {
              for (const e of entries) {
                if (e.isIntersecting) onScreen.add(e.target);
                else onScreen.delete(e.target);
              }
              schedulePump();
            },
            { rootMargin: '240px 0px' }
          )
        : null;

    function normMode(mode) {
      return mode === 'dark' ? 'dark' : 'light';
    }

    function kitPrefs() {
      const profile = qualityProfiles[qualityKey] || FALLBACK_SCENE_QUALITY_PROFILES.high;
      return {
        quality: typeof profile.level === 'number' ? profile.level : 2,
        qualityName: qualityKey,
        resolution: resKey,
        resScale: resScales[resKey] || resScales.native || 1,
        texScale: typeof profile.texScale === 'number' ? profile.texScale : 1,
        texMaxPixels: typeof profile.texMaxPx === 'number' ? profile.texMaxPx : 6400000
      };
    }

    function reducedMotion() {
      return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }

    function findThemeObj(themeId) {
      return st.themes.find((t) => t && t.id === themeId) || { id: themeId };
    }

    function hasScene(themeId) {
      const hooks = window.__AG_STUDIO_SCENE_HOOKS__;
      if (!glCore || !hooks || !hooks[themeId]) return false;
      if (metas[themeId] && !metas[themeId].scene) return false;
      const source = findThemeObj(themeId).source;
      return customJsEnabled || !source || source === 'builtin';
    }

    // Built-in hooks arrive as functions in the page, others as text over the app-only connection.
    function hookOf(themeId) {
      const raw = window.__AG_STUDIO_SCENE_HOOKS__[themeId];
      if (typeof raw === 'function') return { source: String(raw), compile: () => raw };
      const source = 'function (ctx) {\n"use strict";\n' + raw + '\n}';
      return {
        source,
        compile() {
          // A separate script keeps a broken hook out of the Studio script.
          const script = document.createElement('script');
          script.textContent = 'document.currentScript.factory = ' + source + ';';
          document.head.appendChild(script);
          script.remove();
          if (typeof script.factory !== 'function') throw new Error('无法加载场景脚本');
          return script.factory;
        }
      };
    }

    // ---- Workers ----

    function runnerList() {
      return Object.keys(runners).map((id) => runners[id]);
    }

    function retire(themeId) {
      const r = runners[themeId];
      if (!r) return;
      delete runners[themeId];
      clearTimeout(r.idleTimer);
      r.run.stop();
      if (hover && hover.themeId === themeId) hover.waiting = false;
      for (const key of Object.keys(running)) {
        if (running[key].themeId === themeId) delete running[key];
      }
    }

    function rest(r) {
      clearTimeout(r.idleTimer);
      r.used = ++runnerSeq;
      r.idleTimer = setTimeout(() => {
        if (runners[r.id] !== r || r.run.busy || (hover && hover.themeId === r.id)) return;
        retire(r.id);
      }, IDLE_MS);
    }

    // The theme's runner when it is free to draw now. Starting one may stop another that is idle.
    function acquire(themeId, mode) {
      const have = runners[themeId];
      const all = runnerList();
      if ((have && have.run.busy) || all.filter((r) => r.run.busy).length >= MAX_BUSY) return null;
      if (have) return have;
      if (all.length >= MAX_RUNNERS) {
        const idle = all
          .filter((r) => !r.run.busy && !(hover && hover.themeId === r.id))
          .sort((a, b) => a.used - b.used)[0];
        if (!idle) return null;
        retire(idle.id);
      }
      const r = { id: themeId, run: null, idleTimer: 0, used: ++runnerSeq, seq: ++runnerSeq };
      const init = { id: themeId, mode, prefs: kitPrefs() };
      const onEvent = (msg) => onRunnerEvent(r, msg);
      const onPage = !workersOk || pageOnly[themeId] === true;
      try {
        r.run = startSceneRunner(agStudioSceneCore, init, hookOf(themeId), onEvent, onPage);
      } catch (e) {
        if (onPage) return null;
        workersOk = false;
        r.run = startSceneRunner(agStudioSceneCore, init, hookOf(themeId), onEvent, true);
      }
      runners[themeId] = r;
      return r;
    }

    function disableWorkersGlobally() {
      if (!workersOk) return;
      workersOk = false;
      const retry = [];
      for (const id of Object.keys(runners)) {
        const other = runners[id];
        if (!other || other.run.onPage) continue;
        for (const k of Object.keys(running)) {
          if (running[k].themeId === id) retry.push(running[k]);
        }
        retire(id);
      }
      for (let i = retry.length - 1; i >= 0; i--) {
        queue.unshift(retry[i]);
      }
    }

    function onRunnerEvent(r, msg) {
      if (runners[r.id] !== r) return;
      if (msg.type === 'ready') {
        workerVerified = true;
        return;
      }
      if (msg.type === 'lost') {
        if (msg.workerError && !r.run.onPage && !workerVerified) {
          disableWorkersGlobally();
          schedulePump();
          return;
        }
        const lost = Object.keys(running).map((k) => running[k]).filter((job) => job.themeId === r.id);
        retire(r.id);
        for (const job of lost) {
          job.lost = (job.lost || 0) + 1;
          if (job.lost < 2) queue.unshift(job);
          else drawFlat(job);
        }
        schedulePump();
        return;
      }
      // The scene finished loading a font or picture: redraw only pictures already drawn by this runner.
      // Jobs still in `running` have not produced a picture yet and will include the loaded asset on their next step.
      for (const mode of msg.mode ? [msg.mode] : ['light', 'dark']) {
        for (const clean of [false, true]) {
          const key = r.id + ':' + mode + (clean ? ':clean' : '');
          const had = pictures[key];
          if (had && had.by === r.seq && !running[key]) {
            enqueue(r.id, mode, { high: true, full: had.full, clean, redraw: true });
          }
        }
      }
    }

    // ---- Queue ----

    function jobKey(job) {
      return job.themeId + ':' + job.mode + (job.clean ? ':clean' : '');
    }

    function enqueue(themeId, mode, opts) {
      if (disposed || !themeId) return;
      const job = { themeId, mode: normMode(mode), high: false, full: false, clean: false, preview: false };
      Object.assign(job, opts);
      const key = jobKey(job);
      const have = pictures[key];
      if (!job.redraw && have && (!job.full || have.full)) {
        notifySubscribers(key);
        return;
      }
      if (!job.redraw && running[key] && (!job.full || running[key].full)) {
        running[key].preview = running[key].preview || job.preview;
        return;
      }
      const at = queue.findIndex((q) => jobKey(q) === key);
      if (at >= 0) {
        const old = queue.splice(at, 1)[0];
        job.high = job.high || old.high;
        job.full = job.full || old.full;
        job.preview = job.preview || old.preview;
        if (!job.urgent && old.high === job.high) {
          queue.splice(at, 0, job);
          schedulePump();
          return;
        }
      }
      if (job.urgent) {
        queue.unshift(job);
      } else if (job.high) {
        const firstLow = queue.findIndex((q) => !q.high);
        queue.splice(firstLow < 0 ? queue.length : firstLow, 0, job);
      } else {
        queue.push(job);
      }
      schedulePump();
    }

    function wanted(job) {
      if (job.preview) return true;
      if (st.tab !== 'gallery') return false;
      const list = subscribers[jobKey(job)];
      return !watcher || Boolean(list && list.some((s) => onScreen.has(s.canvas)));
    }

    function schedulePump() {
      if (pumpTimer || disposed || queue.length === 0) return;
      pumpTimer = setTimeout(pump, 0);
    }

    function pump() {
      pumpTimer = 0;
      if (disposed) return;
      for (let i = 0; i < queue.length; ) {
        const job = queue[i];
        if (!wanted(job)) {
          i++;
          continue;
        }
        if (!hasScene(job.themeId)) {
          queue.splice(i, 1);
          drawFlat(job);
          schedulePump();
          return;
        }
        const r = acquire(job.themeId, job.mode);
        if (!r) {
          i++;
          continue;
        }
        queue.splice(i, 1);
        runJob(r, job);
      }
    }

    function runJob(r, job) {
      const key = jobKey(job);
      running[key] = job;
      const other = job.mode === 'dark' ? 'light' : 'dark';
      const req = {
        mode: job.mode,
        w: job.full ? RENDER_W : THUMB_W,
        h: job.full ? RENDER_H : THUMB_H,
        clean: job.clean,
        warm: queue.some((q) => q.themeId === job.themeId && q.mode === other) ? other : ''
      };
      r.run.draw(req, null, (status, picture, meta, reason, workerError) => {
        if (!r.run.onPage && !workerError) workerVerified = true;
        if (running[key] === job) delete running[key];
        if (meta) metas[job.themeId] = meta;
        if (status === 'error') console.warn('[agytheme] ' + job.themeId + ' scene: ' + reason);
        if (status === 'done') {
          storePicture(job, copyPicture(picture, req.w, req.h), r.seq);
        } else if (status === 'error' && !r.run.onPage) {
          if (workerError && !workerVerified) {
            retire(job.themeId);
            queue.unshift(job);
            disableWorkersGlobally();
          } else {
            pageOnly[job.themeId] = true;
            retire(job.themeId);
            queue.unshift(job);
          }
        } else {
          if (status === 'error') {
            showToast((findThemeObj(job.themeId).name || job.themeId) + ' · 场景初始化失败', true);
            metas[job.themeId] = { scene: false };
          }
          drawFlat(job);
        }
        if (runners[r.id] === r) rest(r);
        schedulePump();
      });
    }

    function copyPicture(picture, w, h) {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      c.getContext('2d').drawImage(picture, 0, 0, w, h);
      return c;
    }

    function storePicture(job, canvas, by) {
      const key = jobKey(job);
      pictures[key] = { canvas, full: job.full, by };
      notifySubscribers(key);
      notifyPreviewWaiters(key);
      // This scene has no floating text to leave out, so both pictures are the same.
      if (job.clean && metas[job.themeId] && !metas[job.themeId].clean) {
        storePicture(Object.assign({}, job, { clean: false }), canvas, by);
      }
    }

    // A theme without a scene, or one that cannot be drawn, gets a plain picture made from its colors.
    function drawFlat(job) {
      const themeObj = findThemeObj(job.themeId);
      const canvas = renderArchitecturalCanvas(themeObj, job.mode, false);
      if (!job.clean) flats[jobKey(job)] = renderArchitecturalCanvas(themeObj, job.mode, true);
      if (canvas) storePicture(Object.assign({}, job, { full: true }), canvas, 0);
      else clearPendingArt(jobKey(job));
    }

    function drawRoundedRect(ctx, x, y, w, h, r) {
      const rr = Math.min(r, w * 0.5, h * 0.5);
      ctx.beginPath();
      ctx.moveTo(x + rr, y);
      ctx.arcTo(x + w, y, x + w, y + h, rr);
      ctx.arcTo(x + w, y + h, x, y + h, rr);
      ctx.arcTo(x, y + h, x, y, rr);
      ctx.arcTo(x, y, x + w, y, rr);
      ctx.closePath();
    }

    // Architectural Canvas2D render for themes without a live WebGL2 scene (and fallback when WebGL2 is unavailable)
    function renderArchitecturalCanvas(themeObj, mode, bgOnly) {
      const c = document.createElement('canvas');
      if (!c || typeof c.getContext !== 'function') return null;
      c.width = RENDER_W;
      c.height = RENDER_H;
      const ctx = c.getContext('2d');
      if (!ctx) return null;

      const dark = mode === 'dark';
      const rawSw =
        themeObj && themeObj.swatches && Array.isArray(themeObj.swatches[mode]) ? themeObj.swatches[mode] : [];
      const fallback = dark
        ? ['#0E0F12', '#15161A', '#1E2026', '#4C8DFF']
        : ['#EBECEF', '#F9FAFB', '#FFFFFF', '#1A6AE8'];

      const shell = rawSw[0] || fallback[0];
      const canvasBg = rawSw[1] || fallback[1];
      const composer = rawSw[2] || fallback[2];
      const accent = (themeObj && themeObj.accent && themeObj.accent[mode]) || rawSw[3] || fallback[3];
      const lightCanvas = isLightColor(canvasBg);

      // Base surface
      ctx.fillStyle = canvasBg;
      ctx.fillRect(0, 0, RENDER_W, RENDER_H);

      const mainX = Math.round(RENDER_W * 0.215);
      const mainW = RENDER_W - mainX;
      // A scene that cannot run here leaves a faint glow in the accent color. The list has the field only when there is one,
      // and without a scene the window is plain.
      if (themeObj && themeObj.hasScene) {
        const x = mainX + mainW * 0.5;
        const y = RENDER_H * 0.36;
        const glow = ctx.createRadialGradient(x, y, 24, x, y, mainW * 0.64);
        const rgb = (parseColorRgb(accent) || [76, 141, 255]).slice(0, 3).join(',');
        glow.addColorStop(0, 'rgba(' + rgb + ',' + (lightCanvas ? '0.11' : '0.16') + ')');
        glow.addColorStop(1, 'rgba(' + rgb + ',0)');
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, RENDER_W, RENDER_H);
      }

      // Feather-light architectural dot matrix
      ctx.fillStyle = lightCanvas ? 'rgba(17,19,24,0.042)' : 'rgba(255,255,255,0.038)';
      for (let gx = mainX + 24; gx < RENDER_W - 12; gx += 30) {
        for (let gy = 24; gy < RENDER_H - 12; gy += 30) {
          ctx.beginPath();
          ctx.arc(gx, gy, 1.0, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (bgOnly) return c;

      // Recessed left shell rail (for thumbnail view without HTML overlay)
      ctx.fillStyle = shell;
      ctx.fillRect(0, 0, mainX, RENDER_H);

      const railPad = 18;
      const rowW = mainX - railPad * 2;
      drawRoundedRect(ctx, railPad - 4, 28, rowW + 8, 26, 7);
      ctx.fillStyle = lightCanvas ? 'rgba(255,255,255,0.82)' : 'rgba(255,255,255,0.08)';
      ctx.fill();
      drawRoundedRect(ctx, railPad + 6, 38, rowW * 0.56, 5, 2.5);
      ctx.fillStyle = lightCanvas ? 'rgba(17,19,24,0.58)' : 'rgba(245,246,249,0.68)';
      ctx.fill();

      const rows = [
        { y: 78, w: 0.62, sel: false },
        { y: 108, w: 0.52, sel: false },
        { y: 138, w: 0.72, sel: true },
        { y: 184, w: 0.66, sel: false },
        { y: 214, w: 0.48, sel: false },
        { y: 244, w: 0.74, sel: false }
      ];
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        if (r.sel) {
          drawRoundedRect(ctx, railPad - 6, r.y - 10, rowW + 12, 26, 7);
          ctx.fillStyle = lightCanvas ? 'rgba(17,19,24,0.07)' : 'rgba(255,255,255,0.09)';
          ctx.fill();
        }
        drawRoundedRect(ctx, railPad + 4, r.y + 1, (rowW - 8) * r.w, 4.5, 2.25);
        ctx.fillStyle = r.sel
          ? lightCanvas ? 'rgba(17,19,24,0.74)' : 'rgba(245,246,249,0.84)'
          : lightCanvas ? 'rgba(90,96,108,0.28)' : 'rgba(153,158,169,0.34)';
        ctx.fill();
      }

      // Centered quiet greeting bar in upper-middle clearing
      const greetW = Math.round(mainW * 0.34);
      drawRoundedRect(ctx, Math.round(mainX + (mainW - greetW) * 0.5), Math.round(RENDER_H * 0.36), greetW, 8, 4);
      ctx.fillStyle = lightCanvas ? 'rgba(17,19,24,0.22)' : 'rgba(245,246,249,0.26)';
      ctx.fill();

      // Bottom-anchored floating composer card (matching Antigravity's real home screen)
      const islandW = Math.round(mainW * 0.56);
      const islandH = 92;
      const islandX = Math.round(mainX + (mainW - islandW) * 0.5);
      const islandY = RENDER_H - islandH - 22;

      ctx.save();
      ctx.shadowColor = lightCanvas ? 'rgba(17,19,24,0.12)' : 'rgba(0,0,0,0.58)';
      ctx.shadowBlur = lightCanvas ? 28 : 36;
      ctx.shadowOffsetY = 8;
      drawRoundedRect(ctx, islandX, islandY, islandW, islandH, 16);
      ctx.fillStyle = composer;
      ctx.fill();
      ctx.restore();

      // Top context chips + input line + bottom toolbar inside bottom composer
      drawRoundedRect(ctx, islandX + 18, islandY + 14, 42, 6, 3);
      drawRoundedRect(ctx, islandX + 68, islandY + 14, 54, 6, 3);
      ctx.fillStyle = lightCanvas ? 'rgba(90,96,108,0.18)' : 'rgba(153,158,169,0.22)';
      ctx.fill();

      drawRoundedRect(ctx, islandX + 18, islandY + 34, islandW * 0.52, 6, 3);
      ctx.fillStyle = lightCanvas ? 'rgba(90,96,108,0.26)' : 'rgba(153,158,169,0.32)';
      ctx.fill();

      drawRoundedRect(ctx, islandX + 18, islandY + 60, 68, 16, 8);
      ctx.fillStyle = lightCanvas ? 'rgba(17,19,24,0.055)' : 'rgba(255,255,255,0.07)';
      ctx.fill();

      // Signature send button
      const sendS = 26;
      const sendX = islandX + islandW - 16 - sendS;
      const sendY = islandY + islandH - 14 - sendS;
      drawRoundedRect(ctx, sendX, sendY, sendS, sendS, 8);
      ctx.fillStyle = accent;
      ctx.fill();

      ctx.strokeStyle = isLightColor(accent) ? '#111318' : '#FFFFFF';
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const acx = sendX + sendS * 0.5;
      const acy = sendY + sendS * 0.5;
      ctx.beginPath();
      ctx.moveTo(acx, acy + 5);
      ctx.lineTo(acx, acy - 5);
      ctx.moveTo(acx - 4.2, acy - 1);
      ctx.lineTo(acx, acy - 5.2);
      ctx.lineTo(acx + 4.2, acy - 1);
      ctx.stroke();

      return c;
    }

    // ---- Page canvases ----

    function setLoading(canvasEl, on) {
      const box = canvasEl && canvasEl.parentElement;
      if (!box || box.classList.contains('is-loading-art') === on) return;
      box.classList.toggle('is-loading-art', on);
      if (on) box.setAttribute('aria-busy', 'true');
      else box.removeAttribute('aria-busy');
    }

    function blitToCanvas(target, source) {
      const ctx = target && source ? target.getContext('2d') : null;
      if (!ctx) return;
      ctx.drawImage(source, 0, 0, target.width, target.height);
      target.classList.add('is-ready');
      setLoading(target, false);
    }

    function clearPendingArt(key) {
      for (const sub of subscribers[key] || []) setLoading(sub.canvas, false);
    }

    function notifySubscribers(key) {
      const list = subscribers[key];
      const have = pictures[key];
      if (!list || !have) return;
      for (const sub of list.slice()) {
        if (sub.canvas.isConnected === false) detachCanvas(sub.canvas);
        else blitToCanvas(sub.canvas, (sub.bgOnly && flats[key]) || have.canvas);
      }
    }

    function detachCanvas(canvasEl) {
      const key = canvasEl && canvasKeys.get(canvasEl);
      if (!key) return;
      canvasKeys.delete(canvasEl);
      onScreen.delete(canvasEl);
      if (watcher) watcher.unobserve(canvasEl);
      const list = (subscribers[key] || []).filter((s) => s.canvas !== canvasEl);
      if (list.length) subscribers[key] = list;
      else delete subscribers[key];
    }

    function resetSubscribers() {
      queue.length = 0;
      for (const key of Object.keys(subscribers)) {
        for (const sub of subscribers[key]) detachCanvas(sub.canvas);
      }
    }

    // Gallery canvases are attached before their card is in the page, so nothing here may check isConnected.
    function attach(canvasEl, themeId, mode, high, bgOnly, full, urgent) {
      if (!canvasEl || !themeId) return;
      const key = themeId + ':' + normMode(mode);
      const wasOnScreen = onScreen.has(canvasEl);
      if (canvasKeys.get(canvasEl) !== key) {
        detachCanvas(canvasEl);
        canvasKeys.set(canvasEl, key);
        (subscribers[key] = subscribers[key] || []).push({ canvas: canvasEl, bgOnly: Boolean(bgOnly) });
        if (wasOnScreen) onScreen.add(canvasEl);
        if (watcher) watcher.observe(canvasEl);
      }
      const have = pictures[key];
      if (have) blitToCanvas(canvasEl, (bgOnly && flats[key]) || have.canvas);
      if (!have || (full && !have.full)) {
        setLoading(canvasEl, true);
        enqueue(themeId, mode, { high: Boolean(high), full: Boolean(full), urgent: Boolean(urgent) });
      }
    }

    // ---- Hover: one card moves while the pointer is on it ----

    function stopHover() {
      const h = hover;
      hover = null;
      cancelAnimationFrame(hoverRaf);
      hoverRaf = 0;
      if (h && runners[h.themeId]) rest(runners[h.themeId]);
    }

    function nextHoverFrame() {
      if (!hoverRaf) hoverRaf = requestAnimationFrame(tickHover);
    }

    function tickHover(now) {
      hoverRaf = 0;
      const h = hover;
      if (!h) return;
      if (disposed || document.hidden || !h.canvas.isConnected || !hasScene(h.themeId)) {
        stopHover();
        return;
      }
      if (h.waiting) return;
      const r = now - h.lastDraw < FRAME_MS ? null : acquire(h.themeId, h.mode);
      if (!r) {
        nextHoverFrame();
        return;
      }
      const dt = h.lastDraw ? Math.min(0.1, (now - h.lastDraw) / 1000) : 0.033;
      h.lastDraw = now;
      h.act += ((h.active ? 1 : 0) - h.act) * (1 - Math.exp(-6 * dt));
      h.mx += (h.tx - h.mx) * (1 - Math.exp(-7.5 * dt));
      h.my += (h.ty - h.my) * (1 - Math.exp(-7.5 * dt));
      if (!h.active && (h.act < 0.015 || !h.t0)) {
        const still = pictures[h.themeId + ':' + h.mode];
        if (still) blitToCanvas(h.canvas, still.canvas);
        stopHover();
        return;
      }
      h.waiting = true;
      const req = {
        mode: h.mode,
        w: RENDER_W,
        h: RENDER_H,
        live: true,
        elapsed: h.t0 ? (now - h.t0) / 1000 : 0,
        mx: h.mx,
        my: h.my,
        act: h.act
      };
      r.run.draw(req, null, (status, picture) => {
        if (runners[r.id] === r) rest(r);
        schedulePump();
        if (hover !== h) return;
        h.waiting = false;
        if (status !== 'done') {
          stopHover();
          return;
        }
        // The clock starts with the first frame, so the scene does not jump by the time it took to load.
        if (!h.t0) h.t0 = now;
        blitToCanvas(h.canvas, picture);
        nextHoverFrame();
      });
    }

    function bindStageHover(stageEl, canvasEl, themeId, getMode) {
      if (!stageEl || !canvasEl) return;
      stageEl.addEventListener('pointerenter', () => {
        const mode = normMode(getMode());
        if (disposed || reducedMotion() || !hasScene(themeId) || !pictures[themeId + ':' + mode]) return;
        stopHover();
        hover = {
          themeId,
          mode,
          canvas: canvasEl,
          active: true,
          waiting: false,
          tx: 0.5,
          ty: 0.5,
          mx: 0.5,
          my: 0.5,
          act: 0,
          t0: 0,
          lastDraw: 0
        };
        nextHoverFrame();
      });
      stageEl.addEventListener('pointermove', (e) => {
        if (!hover || hover.canvas !== canvasEl) return;
        const r = stageEl.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return;
        hover.mode = normMode(getMode());
        hover.tx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
        hover.ty = Math.max(0, Math.min(1, 1 - (e.clientY - r.top) / r.height));
      });
      stageEl.addEventListener('pointerleave', () => {
        if (!hover || hover.canvas !== canvasEl) return;
        hover.active = false;
        hover.tx = 0.5;
        hover.ty = 0.5;
      });
    }

    // ---- Settings backdrop preview ----

    const preview = { run: null, onPage: false, busy: false, next: null, source: null, shown: null, idleTimer: 0 };

    function notifyPreviewWaiters(key) {
      const list = previewWaiters[key];
      if (!list) return;
      delete previewWaiters[key];
      for (const fn of list) {
        try { fn(); } catch (e) {}
      }
    }

    function stopPreview() {
      clearTimeout(preview.idleTimer);
      if (preview.run) preview.run.stop();
      Object.assign(preview, { run: null, busy: false, next: null, source: null });
    }

    function paintPreviewFallback2d(targetCanvas, themeObj, mode, opts, sourceBmp) {
      if (!targetCanvas || typeof targetCanvas.getContext !== 'function') return;
      const ctx = targetCanvas.getContext('2d');
      if (!ctx) return;
      const w = targetCanvas.width;
      const h = targetCanvas.height;
      ctx.save();
      if (sourceBmp) ctx.drawImage(sourceBmp, 0, 0, w, h);
      const bg = opts.bgColor || [0.96, 0.95, 0.94];
      const sh = opts.shellColor || [0.93, 0.92, 0.91];
      const shRgb = Math.round(sh[0] * 255) + ',' + Math.round(sh[1] * 255) + ',' + Math.round(sh[2] * 255);
      const bgRgb = Math.round(bg[0] * 255) + ',' + Math.round(bg[1] * 255) + ',' + Math.round(bg[2] * 255);
      // Until there is a picture, the sides show the plain color of the theme.
      ctx.fillStyle = 'rgba(' + shRgb + ',' + (!sourceBmp ? 1 : typeof opts.chrome === 'number' ? opts.chrome : 0.8) + ')';
      ctx.fillRect(0, 0, w, h);
      const sx = w / Math.max(1, opts.winW || 1280);
      const sy = h / Math.max(1, opts.winH || 800);
      const mr = opts.mainRect || [250, 64, 1006, 720];
      const mx = mr[0] * sx;
      const my = mr[1] * sy;
      const mw = mr[2] * sx;
      const mh = mr[3] * sy;
      drawRoundedRect(ctx, mx, my, mw, mh, (opts.mainRadius || 12) * sx);
      ctx.fillStyle = 'rgba(' + bgRgb + ',' + (opts.style === 'off' ? 1 : (typeof opts.chatCore === 'number' ? opts.chatCore : 0.9)) + ')';
      ctx.fill();
      ctx.restore();
      targetCanvas.classList.add('is-ready');
    }

    function resolveStaticWallpaperBitmap(cacheKey, cssRaw, onReady) {
      const raw = typeof cssRaw === 'string' ? cssRaw.trim() : '';
      if (!raw) return null;
      const existing = staticWallpaperCache[cacheKey];
      if (existing && existing.raw === raw) {
        if (existing.canvas) return existing.canvas;
        if (existing.loading && typeof onReady === 'function' && existing.waiters.indexOf(onReady) < 0) {
          existing.waiters.push(onReady);
        }
        return null;
      }
      const m = raw.match(/^url\(\s*['"]?([^'")]+)['"]?\s*\)$/i);
      if (m && m[1]) {
        const rec = { raw, canvas: null, loading: true, waiters: typeof onReady === 'function' ? [onReady] : [] };
        staticWallpaperCache[cacheKey] = rec;
        const ImgCtor = typeof Image === 'function' ? Image : null;
        if (!ImgCtor) { rec.loading = false; return null; }
        const img = new ImgCtor();
        img.crossOrigin = 'anonymous';
        const complete = () => {
          if (disposed || staticWallpaperCache[cacheKey] !== rec) return;
          rec.loading = false;
          for (const fn of rec.waiters.splice(0)) {
            try { fn(); } catch (e) {}
          }
        };
        img.onload = () => {
          if (disposed || staticWallpaperCache[cacheKey] !== rec) return;
          const nw = Math.max(1, img.naturalWidth || img.width || 1280);
          const nh = Math.max(1, img.naturalHeight || img.height || 800);
          const sc = Math.min(1, 1280 / Math.max(nw, nh));
          const cv = document.createElement('canvas');
          cv.width = Math.max(64, Math.round(nw * sc));
          cv.height = Math.max(64, Math.round(nh * sc));
          const c2 = cv.getContext('2d', { willReadFrequently: true });
          if (c2) {
            c2.drawImage(img, 0, 0, cv.width, cv.height);
            rec.canvas = cv;
          }
          complete();
        };
        img.onerror = complete;
        img.src = m[1];
        return null;
      }
      const cv = document.createElement('canvas');
      cv.width = RENDER_W;
      cv.height = RENDER_H;
      const c2 = cv.getContext('2d', { willReadFrequently: true });
      if (!c2) return null;
      const stops = raw.match(/#[0-9a-fA-F]{3,8}|rgba?\([^)]+\)/g) || ['#20242c', '#12151a'];
      const grad = c2.createLinearGradient(0, 0, cv.width, cv.height);
      for (let i = 0; i < stops.length; i++) {
        grad.addColorStop(stops.length > 1 ? i / (stops.length - 1) : 0, stops[i]);
      }
      c2.fillStyle = grad;
      c2.fillRect(0, 0, cv.width, cv.height);
      staticWallpaperCache[cacheKey] = { raw, canvas: cv, loading: false, waiters: [] };
      return cv;
    }

    // Only the newest request matters while a slider moves; older ones waiting for the worker are dropped.
    async function pumpPreview() {
      const task = preview.next;
      if (!task || preview.busy || disposed) return;
      preview.next = null;
      preview.busy = true;
      clearTimeout(preview.idleTimer);
      const onPage = preview.onPage || !workersOk;
      let run;
      try {
        if (!preview.run) {
          preview.run = startSceneRunner(
            agStudioPreviewCore,
            {},
            null,
            (msg) => {
              if (msg && msg.type === 'ready') {
                workerVerified = true;
                return;
              }
              if (msg && msg.workerError && !onPage && !workerVerified) {
                disableWorkersGlobally();
              }
              stopPreview();
            },
            onPage
          );
        }
        run = preview.run;
        const fresh = preview.source !== task.source;
        const picture = !fresh ? null : onPage ? task.source : await createImageBitmap(task.source);
        if (preview.run !== run) {
          if (picture && !onPage) picture.close();
          return;
        }
        preview.source = task.source;
        const req = { w: task.w, h: task.h, source: picture, sourceKey: task.key, opts: task.opts, framing: task.framing };
        run.draw(req, picture && !onPage ? [picture] : null, (status, result, _meta, _reason, workerError) => {
          if (!onPage && !workerError) workerVerified = true;
          preview.busy = false;
          if (preview.next && preview.next.source !== task.source) {
            pumpPreview();
            return;
          }
          if (status === 'done') {
            blitToCanvas(task.canvas, result);
            preview.shown = task.canvas;
          } else {
            paintPreviewFallback2d(task.canvas, task.theme, task.mode, task.opts, task.source);
            const next = preview.next;
            stopPreview();
            preview.next = next;
            if (status === 'error' && !onPage) {
              if (workerError && !workerVerified) {
                disableWorkersGlobally();
              } else {
                preview.onPage = true;
              }
              preview.next = preview.next || task;
            }
          }
          preview.idleTimer = setTimeout(stopPreview, IDLE_MS * 3);
          pumpPreview();
        });
      } catch (e) {
        if (disposed || (run && preview.run !== run)) return;
        const next = preview.next;
        stopPreview();
        if (onPage) {
          paintPreviewFallback2d(task.canvas, task.theme, task.mode, task.opts, task.source);
          return;
        }
        preview.onPage = true;
        preview.next = next || task;
        pumpPreview();
      }
    }

    // Draws the backdrop as the window would show it. onReady is called when a better picture can be drawn.
    function renderBackdropPreview(targetCanvas, themeObj, mode, opts, onReady) {
      if (disposed || !targetCanvas || !themeObj || !themeObj.id) return;
      const id = themeObj.id;
      const m = normMode(mode);
      const baseKey = id + ':' + m;
      const scene = hasScene(id);
      const clean = Boolean(opts.cleanChat && scene && (!metas[id] || metas[id].clean));
      const key = clean ? baseKey + ':clean' : baseKey;
      let source = null;
      if (!scene && opts.wallpaperCss) {
        source = resolveStaticWallpaperBitmap(baseKey, opts.wallpaperCss, onReady);
      } else {
        const have = pictures[key];
        source = have ? (!scene && flats[key]) || have.canvas : null;
        if (!have || !have.full) {
          const waiters = (previewWaiters[key] = previewWaiters[key] || []);
          if (waiters.indexOf(onReady) < 0) waiters.push(onReady);
          enqueue(id, m, { high: true, full: true, clean, preview: true, urgent: true });
          if (!source && pictures[baseKey]) source = pictures[baseKey].canvas;
        }
      }
      if (!source || preview.shown !== targetCanvas) paintPreviewFallback2d(targetCanvas, themeObj, m, opts, source);
      const wallpaper = staticWallpaperCache[baseKey];
      setLoading(targetCanvas, !source && (scene || !opts.wallpaperCss || Boolean(wallpaper && wallpaper.loading)));
      if (!source || !glCore) {
        if (preview.busy) stopPreview();
        preview.shown = null;
        return;
      }
      preview.next = {
        canvas: targetCanvas,
        theme: themeObj,
        mode: m,
        opts,
        source,
        key: key + ':' + (pictures[key] ? pictures[key].by : 0),
        framing: metas[id] && metas[id].framing,
        w: Math.max(64, targetCanvas.width | 0),
        h: Math.max(64, targetCanvas.height | 0)
      };
      pumpPreview();
    }

    // ---- Settings, changes and teardown ----

    function forget(match) {
      for (const map of [pictures, flats, staticWallpaperCache]) {
        for (const key of Object.keys(map)) if (match(key)) delete map[key];
      }
      for (let i = queue.length - 1; i >= 0; i--) {
        if (match(jobKey(queue[i]))) queue.splice(i, 1);
      }
    }

    function setScenePrefs(nextQuality, nextRes) {
      const quality = nextQuality !== undefined ? normalizeSceneQuality(nextQuality) : qualityKey;
      resKey = nextRes !== undefined ? normalizeSceneResolution(nextRes) : resKey;
      if (quality === qualityKey) return false;
      qualityKey = quality;
      stopHover();
      for (const r of runnerList()) retire(r.id);
      forget(() => true);
      return true;
    }

    function invalidate(themeId) {
      if (hover && hover.themeId === themeId) stopHover();
      retire(themeId);
      delete metas[themeId];
      delete pageOnly[themeId];
      forget((key) => key.startsWith(themeId + ':'));
    }

    // Plain pictures are made from the theme's colors, so they go when the theme changes. Its scene stays.
    function forgetPlain(themeId) {
      const old = Object.keys(pictures).filter((key) => key.startsWith(themeId + ':') && !pictures[key].by);
      forget((key) => old.includes(key));
    }

    function setCustomJsEnabled(enabled) {
      const next = enabled !== false;
      if (next === customJsEnabled) return false;
      customJsEnabled = next;
      const external = st.themes.filter((t) => t && t.id && t.source && t.source !== 'builtin');
      for (const t of external) invalidate(t.id);
      return external.length > 0;
    }

    function onEngineVisChange() {
      if (typeof document !== 'undefined' && document.hidden) {
        stopHover();
        stopPreview();
      }
    }

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onEngineVisChange);
    }

    function dispose() {
      disposed = true;
      clearTimeout(pumpTimer);
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        try { document.removeEventListener('visibilitychange', onEngineVisChange); } catch (e) {}
      }
      stopHover();
      for (const r of runnerList()) retire(r.id);
      stopPreview();
      resetSubscribers();
      if (watcher) watcher.disconnect();
      forget(() => true);
    }

    return {
      RENDER_W,
      RENDER_H,
      attach,
      renderBackdropPreview,
      stopPreview,
      bindStageHover,
      stopHover,
      resetSubscribers,
      resumeQueue: schedulePump,
      setScenePrefs,
      invalidate,
      forgetPlain,
      setCustomJsEnabled,
      dispose
    };
  })();
