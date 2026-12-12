  // ============================================================
  // Shared Single-Context Scene Scheduler (reuses runtime/24-live-scene.js AG_SCENE_GL)
  // ============================================================

  const StudioSceneEngine = (() => {
    const RENDER_W = 960;
    const RENDER_H = 600;
    const THUMB_W = 320;
    const THUMB_H = 200;
    const glCore =
      typeof window !== 'undefined' && window.__AG_LIVE_SCENE_CORE__
        ? window.__AG_LIVE_SCENE_CORE__
        : null;
    const kit = glCore && typeof glCore.createKit === 'function' ? glCore.createKit(document) : null;
    const qualityProfiles = (glCore && glCore.SCENE_QUALITY_PROFILES) || FALLBACK_SCENE_QUALITY_PROFILES;
    const resScales = (glCore && glCore.SCENE_RES_SCALES) || FALLBACK_SCENE_RES_SCALES;
    let qualityKey = 'high';
    let resKey = 'native';
    let qualityLevel = 2;

    function syncKitQuality() {
      const profile = qualityProfiles[qualityKey] || FALLBACK_SCENE_QUALITY_PROFILES.high;
      qualityLevel = typeof profile.level === 'number' ? profile.level : 2;
      if (!kit) return;
      kit.quality = qualityLevel;
      kit.qualityName = qualityKey;
      kit.resolution = resKey;
      kit.resScale = resScales[resKey] || resScales.native || 1;
      kit.texScale = typeof profile.texScale === 'number' ? profile.texScale : 1.0;
      kit.texMaxPixels = typeof profile.texMaxPx === 'number' ? profile.texMaxPx : 6400000;
    }
    syncKitQuality();

    let glCanvas = null;
    let gl = null;
    let glFailed = false;
    let vao = null;
    let vbo = null;
    let parallelExt = null;
    let staticFloatOk = false;
    const packHolder = { entry: null };
    const programs = Object.create(null);
    const programBySrc = Object.create(null);
    const staticPrograms = Object.create(null);
    const staticProgramBySrc = Object.create(null);
    const staticCache = Object.create(null);
    const specs = Object.create(null);
    const specHookApis = Object.create(null);
    const specLastMode = Object.create(null);
    const hookDisposers = Object.create(null);
    const buildCache = Object.create(null);
    const bitmapCache = Object.create(null);
    const surfaceCache = Object.create(null);
    const bitmapTier = Object.create(null);
    const subscribers = Object.create(null);
    const canvasSubKey = typeof WeakMap === 'function' ? new WeakMap() : null;
    const highQueue = [];
    const lowQueue = [];
    const queuedJobs = Object.create(null);
    let customJsEnabled = true;
    let jobTimeout = 0;
    let jobRaf = 0;
    let disposed = false;

    // Live hover state (at most one card stage animates at 30fps while pointer is inside)
    let hover = null;
    let hoverRaf = 0;
    let hoverTexturesKey = '';
    let hoverTextures = [];

    function reducedMotion() {
      try {
        return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      } catch (e) {
        return false;
      }
    }

    function cancelScheduledJob() {
      if (jobTimeout) {
        try { clearTimeout(jobTimeout); } catch (e) {}
        jobTimeout = 0;
      }
      if (jobRaf) {
        try { if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(jobRaf); } catch (e) {}
        jobRaf = 0;
      }
    }

    function handleContextLost() {
      glFailed = true;
      stopHover();
      for (const pk in programs) delete programs[pk];
      for (const srcK in programBySrc) delete programBySrc[srcK];
      for (const sk in staticPrograms) delete staticPrograms[sk];
      for (const ssk in staticProgramBySrc) delete staticProgramBySrc[ssk];
      for (const ck in staticCache) delete staticCache[ck];
      packHolder.entry = null;
      vao = null;
      vbo = null;
      gl = null;
      glCanvas = null;
    }

    function ensureGl() {
      if (gl) {
        if (typeof gl.isContextLost === 'function' && gl.isContextLost()) {
          handleContextLost();
          return null;
        }
        return gl;
      }
      if (glFailed || disposed || !glCore) return null;
      try {
        glCanvas = document.createElement('canvas');
        if (!glCanvas || typeof glCanvas.getContext !== 'function') {
          glFailed = true;
          return null;
        }
        glCanvas.width = RENDER_W;
        glCanvas.height = RENDER_H;
        if (typeof glCanvas.addEventListener === 'function') {
          glCanvas.addEventListener(
            'webglcontextlost',
            (e) => {
              if (e && typeof e.preventDefault === 'function') e.preventDefault();
              handleContextLost();
            },
            false
          );
        }
        gl = glCanvas.getContext('webgl2', {
          alpha: false,
          antialias: false,
          depth: false,
          stencil: false,
          preserveDrawingBuffer: true,
          powerPreference: 'low-power'
        });
        if (!gl) {
          glFailed = true;
          return null;
        }
        try {
          parallelExt = typeof gl.getExtension === 'function' ? gl.getExtension('KHR_parallel_shader_compile') : null;
        } catch (e) {
          parallelExt = null;
        }
        staticFloatOk = glCore.supportsStaticFloat(gl);
        vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        vbo = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        return gl;
      } catch (e) {
        glFailed = true;
        gl = null;
        return null;
      }
    }

    function programReady(g, entry) {
      if (!entry || entry.failed) return false;
      try {
        return glCore.programReady(g, entry, parallelExt);
      } catch (e) {
        entry.failed = true;
        return false;
      }
    }

    function uniformLoc(g, entry, name) {
      return glCore.uniformLoc(g, entry, name);
    }

    function uploadTexture(g, src, premul) {
      return glCore.uploadTo(g, vao, packHolder, src, premul);
    }

    function createDisposerHelpers() {
      return {
        revoke(u) {
          if (typeof u === 'string' && u.indexOf('blob:') === 0 && window.URL && typeof window.URL.revokeObjectURL === 'function') {
            try { window.URL.revokeObjectURL(u); } catch (e) {}
          }
        },
        zeroCanvas(c) {
          if (c && typeof c === 'object' && typeof c.width === 'number' && typeof c.height === 'number') {
            try { c.width = 0; c.height = 0; } catch (e) {}
          }
        }
      };
    }

    function runThemeDisposers(themeId) {
      const map = hookDisposers[themeId];
      if (!map) return;
      delete hookDisposers[themeId];
      const helpers = createDisposerHelpers();
      for (const k in map) {
        if (Object.prototype.hasOwnProperty.call(map, k) && typeof map[k] === 'function') {
          try { map[k](helpers); } catch (e) {}
        }
      }
    }

    function isUserThemeId(themeId) {
      const t = findThemeObj(themeId);
      return Boolean(t && t.source === 'user');
    }

    function syncSpecMode(themeId, mode, spec) {
      if (!spec || typeof spec.onMode !== 'function') return;
      const m = mode === 'dark' ? 'dark' : 'light';
      if (specLastMode[themeId] === m) return;
      specLastMode[themeId] = m;
      try { spec.onMode(m, specHookApis[themeId]); } catch (e) {}
    }

    function getSpec(themeId, mode) {
      if (!themeId) return null;
      if (!customJsEnabled && isUserThemeId(themeId)) {
        return null;
      }
      if (Object.prototype.hasOwnProperty.call(specs, themeId)) {
        const existing = specs[themeId];
        if (existing && mode) syncSpecMode(themeId, mode, existing);
        return existing;
      }
      const hooks = typeof window !== 'undefined' && window.__AG_STUDIO_SCENE_HOOKS__;
      const fn = hooks && typeof hooks[themeId] === 'function' ? hooks[themeId] : null;
      if (!fn) {
        specs[themeId] = null;
        return null;
      }
      const initMode = mode === 'dark' || mode === 'light' ? mode : st.mode === 'dark' ? 'dark' : 'light';
      let captured = null;
      const hookApi = {
        isMounted: () => !disposed && specs[themeId] === captured,
        requestSync: (reqMode) => {
          if (disposed || specs[themeId] !== captured) return;
          const modes = reqMode === 'dark' || reqMode === 'light' ? [reqMode] : ['light', 'dark'];
          for (let i = 0; i < modes.length; i++) {
            const m = modes[i];
            const k = themeId + ':' + m;
            if (reqMode || subscribers[k] || bitmapCache[k] || queuedJobs[k] || specLastMode[themeId] === m) {
              const wantFull = bitmapTier[k] !== 'thumb';
              enqueue(themeId, m, true, true, wantFull, true);
            }
          }
        },
        mount() {},
        unmount() {},
        setMode(nextMode) {
          syncSpecMode(themeId, nextMode, captured);
        },
        sync() {}
      };
      try {
        fn({
          id: themeId,
          root: document.documentElement,
          mode: initMode,
          isPluginFrame: true,
          blobUrl: (u) => u,
          setVar() {},
          removeVar() {},
          registerDisposer(key, disposerFn) {
            if (typeof key !== 'string' || !key || typeof disposerFn !== 'function') return;
            if (!hookDisposers[themeId]) hookDisposers[themeId] = Object.create(null);
            hookDisposers[themeId][key] = disposerFn;
          },
          createLiveScene: (_c, spec) => {
            captured = spec || null;
            return hookApi;
          }
        });
      } catch (e) {
        showToast(themeId + ' · 场景初始化失败', true);
        captured = null;
      }
      specs[themeId] = captured;
      if (captured) {
        specHookApis[themeId] = hookApi;
        syncSpecMode(themeId, initMode, captured);
      } else {
        runThemeDisposers(themeId);
      }
      return captured;
    }

    function getBuilt(themeId, mode, spec, w, h) {
      const rw = w || RENDER_W;
      const rh = h || RENDER_H;
      const key = themeId + ':' + mode;
      const existing = buildCache[key];
      if (existing && existing.w === rw && existing.h === rh && existing.q === qualityLevel) return existing.data;
      const out = typeof spec.build === 'function' ? spec.build(rw, rh, 1, mode, kit) || {} : {};
      buildCache[key] = { w: rw, h: rh, q: qualityLevel, data: out };
      return out;
    }

    function usesSplitPass(spec, mode) {
      if (!staticFloatOk || !spec) return false;
      if (typeof spec.staticFragment !== 'function' || typeof spec.liveFragment !== 'function') return false;
      return Boolean(spec.staticFragment(mode, qualityLevel) && spec.liveFragment(mode, qualityLevel));
    }

    function getStaticProgram(g, themeId, mode, spec) {
      const key = themeId + ':' + mode + ':q' + qualityLevel;
      if (!staticPrograms[key]) {
        const frag = typeof spec.staticFragment === 'function' ? spec.staticFragment(mode, qualityLevel) : '';
        if (!frag) return null;
        let entry = staticProgramBySrc[frag];
        if (!entry) {
          entry = glCore.linkProgram(g, frag);
          if (entry) staticProgramBySrc[frag] = entry;
        }
        staticPrograms[key] = entry;
      }
      return staticPrograms[key];
    }

    function extractFragmentSamplers(frag) {
      const out = [];
      if (typeof frag !== 'string' || !frag) return out;
      const re = /uniform\s+sampler2D\s+([A-Za-z_]\w*)/g;
      let m;
      while ((m = re.exec(frag)) !== null) {
        if (m[1] !== 'uStatic' && out.indexOf(m[1]) < 0) out.push(m[1]);
      }
      return out;
    }

    function programUsesPrepass(spec, mode, split, entry, built) {
      if (!spec || typeof spec.prepass !== 'function' || !entry || !entry.samplers || entry.samplers.length === 0) {
        return false;
      }
      if (built) {
        const srcTex = built.tex || {};
        for (let i = 0; i < entry.samplers.length; i++) {
          if (!Object.prototype.hasOwnProperty.call(srcTex, entry.samplers[i])) return true;
        }
        return false;
      }
      if (!split && typeof spec.liveFragment === 'function') {
        const liveSamplers = extractFragmentSamplers(spec.liveFragment(mode, qualityLevel));
        let hasSplitOnlySampler = false;
        for (let i = 0; i < liveSamplers.length; i++) {
          if (entry.samplers.indexOf(liveSamplers[i]) < 0) {
            hasSplitOnlySampler = true;
            break;
          }
        }
        if (hasSplitOnlySampler && entry.samplers.length <= 1) return false;
      }
      return true;
    }

    function getProgram(g, themeId, mode, spec, split) {
      const key = themeId + ':' + mode + ':q' + qualityLevel + (split ? ':live' : '');
      if (!programs[key]) {
        const frag = split
          ? typeof spec.liveFragment === 'function'
            ? spec.liveFragment(mode, qualityLevel)
            : ''
          : typeof spec.fragment === 'function'
            ? spec.fragment(mode, qualityLevel)
            : '';
        if (!frag) return null;
        let entry = programBySrc[frag];
        if (!entry) {
          entry = glCore.linkProgram(g, frag);
          if (entry) {
            entry.samplers = extractFragmentSamplers(frag);
            programBySrc[frag] = entry;
          }
        }
        programs[key] = entry;
      }
      return programs[key];
    }

    function freeStaticKey(g, key) {
      const item = staticCache[key];
      if (!item) return;
      delete staticCache[key];
      if (g) {
        try { if (item.fbo) g.deleteFramebuffer(item.fbo); } catch (e) {}
        try { if (item.tex) g.deleteTexture(item.tex); } catch (e) {}
      }
    }

    function ensureStaticBake(g, themeId, mode, spec, staticEntry, built, boundTex, rw, rh) {
      const w = rw || RENDER_W;
      const h = rh || RENDER_H;
      const key = themeId + ':' + mode;
      if (
        staticCache[key] &&
        staticCache[key].tex &&
        staticCache[key].w === w &&
        staticCache[key].h === h &&
        staticCache[key].q === qualityLevel
      ) {
        return staticCache[key].tex;
      }
      freeStaticKey(g, key);
      const tex = g.createTexture();
      g.bindTexture(g.TEXTURE_2D, tex);
      g.texImage2D(g.TEXTURE_2D, 0, g.RGBA16F, w, h, 0, g.RGBA, g.HALF_FLOAT, null);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
      const fbo = g.createFramebuffer();
      g.bindFramebuffer(g.FRAMEBUFFER, fbo);
      g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, tex, 0);
      if (typeof g.checkFramebufferStatus === 'function' && g.checkFramebufferStatus(g.FRAMEBUFFER) !== g.FRAMEBUFFER_COMPLETE) {
        g.bindFramebuffer(g.FRAMEBUFFER, null);
        try { g.deleteFramebuffer(fbo); } catch (e) {}
        try { g.deleteTexture(tex); } catch (e) {}
        staticFloatOk = false;
        return null;
      }
      const staticTime = typeof spec.artTime === 'number' ? spec.artTime : spec.timeOffset || 0;
      g.viewport(0, 0, w, h);
      g.useProgram(staticEntry.p);
      g.bindVertexArray(vao);
      if (typeof g.uniform4f === 'function') g.uniform4f(uniformLoc(g, staticEntry, 'uView'), 0, 0, 1, 1);
      g.uniform2f(uniformLoc(g, staticEntry, 'uRes'), w, h);
      g.uniform1f(uniformLoc(g, staticEntry, 'uTime'), staticTime);
      g.uniform1f(uniformLoc(g, staticEntry, 'uDpr'), 1);
      g.uniform2f(uniformLoc(g, staticEntry, 'uMouse'), 0.5, 0.5);
      g.uniform1f(uniformLoc(g, staticEntry, 'uAct'), 0);
      g.uniform1f(uniformLoc(g, staticEntry, 'uDark'), mode === 'dark' ? 1 : 0);
      g.uniform1f(uniformLoc(g, staticEntry, 'uQuality'), qualityLevel);
      const uni = built.uni || {};
      for (const uk in uni) {
        if (Object.prototype.hasOwnProperty.call(uni, uk)) {
          g.uniform1f(uniformLoc(g, staticEntry, uk), uni[uk]);
        }
      }
      let unit = 0;
      for (let i = 0; i < boundTex.length; i++) {
        g.activeTexture(g.TEXTURE0 + unit);
        g.bindTexture(g.TEXTURE_2D, boundTex[i][1]);
        g.uniform1i(uniformLoc(g, staticEntry, boundTex[i][0]), unit);
        unit++;
      }
      g.drawArrays(g.TRIANGLES, 0, 3);
      g.bindFramebuffer(g.FRAMEBUFFER, null);
      g.activeTexture(g.TEXTURE0);
      staticCache[key] = { fbo, tex, w, h, q: qualityLevel };
      return tex;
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
      const noLiveScene = !themeObj || themeObj.hasScene === false;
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

      // Subtle architectural ambient luminance across main stage
      const mainX = Math.round(RENDER_W * 0.215);
      const mainW = RENDER_W - mainX;
      const glow = ctx.createRadialGradient(
        mainX + mainW * 0.5,
        RENDER_H * 0.36,
        24,
        mainX + mainW * 0.5,
        RENDER_H * 0.36,
        mainW * 0.64
      );
      if (noLiveScene) {
        glow.addColorStop(0, lightCanvas ? 'rgba(255,255,255,0.92)' : 'rgba(42,46,58,0.40)');
        glow.addColorStop(1, 'rgba(0,0,0,0)');
      } else {
        const rgb = parseColorRgb(accent) || [76, 141, 255];
        glow.addColorStop(0, 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + (lightCanvas ? '0.11' : '0.16') + ')');
        glow.addColorStop(1, 'rgba(0,0,0,0)');
      }
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, RENDER_W, RENDER_H);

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

    function blitToCanvas(targetCanvas, sourceCanvas) {
      if (!targetCanvas || !sourceCanvas || typeof targetCanvas.getContext !== 'function') return;
      const ctx = targetCanvas.getContext('2d');
      if (!ctx || typeof ctx.drawImage !== 'function') return;
      ctx.drawImage(sourceCanvas, 0, 0, targetCanvas.width, targetCanvas.height);
      targetCanvas.classList.add('is-ready');
      if (targetCanvas.parentElement && targetCanvas.parentElement.classList) {
        targetCanvas.parentElement.classList.remove('is-loading-art');
      }
    }

    function clearPendingArt(key) {
      const list = subscribers[key];
      if (!list) return;
      for (let i = 0; i < list.length; i++) {
        const cv = list[i] && list[i].canvas;
        if (cv && cv.parentElement && cv.parentElement.classList) {
          cv.parentElement.classList.remove('is-loading-art');
        }
      }
    }

    function notifySubscribers(key) {
      const bmp = bitmapCache[key];
      const surf = surfaceCache[key];
      const list = subscribers[key];
      if (!list) return;
      for (let i = list.length - 1; i >= 0; i--) {
        const sub = list[i];
        const cv = sub && sub.canvas;
        if (!cv || (cv.isConnected === false && typeof cv.isConnected === 'boolean')) {
          list.splice(i, 1);
          continue;
        }
        const src = sub.bgOnly && surf ? surf : bmp;
        if (src) blitToCanvas(cv, src);
      }
    }

    function prewarmList(g, list) {
      if (!g || !list || list.length === 0) return;
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        const sp = getSpec(item.themeId, item.mode);
        if (!sp) continue;
        // Static card snapshots use single-pass fragment shaders to halve compile cost and avoid RGBA16F FBO bakes.
        const entry = getProgram(g, item.themeId, item.mode, sp, false);
        const cachedRec = buildCache[item.themeId + ':' + item.mode];
        const cachedBuilt = cachedRec && cachedRec.q === qualityLevel ? cachedRec.data : null;
        if (typeof sp.warmup === 'function' && programUsesPrepass(sp, item.mode, false, entry, cachedBuilt)) {
          try { sp.warmup(g, item.mode, qualityLevel); } catch (e) {}
        }
      }
    }

    function renderWebGLOnce(g, themeId, mode, spec, timeVal, mouseX, mouseY, actVal, stillFlag, reusableTex, targetW, targetH) {
      syncSpecMode(themeId, mode, spec);
      const rw = targetW || RENDER_W;
      const rh = targetH || RENDER_H;
      const split = !stillFlag && usesSplitPass(spec, mode);
      let staticEntry = null;
      if (split) {
        staticEntry = getStaticProgram(g, themeId, mode, spec);
        if (!staticEntry || staticEntry.failed) {
          staticFloatOk = false;
          return 'pending';
        }
      }
      const entry = getProgram(g, themeId, mode, spec, split);
      if (!entry || entry.failed) return 'failed';
      const cachedRec = buildCache[themeId + ':' + mode];
      const cachedBuilt = cachedRec && cachedRec.w === rw && cachedRec.h === rh && cachedRec.q === qualityLevel ? cachedRec.data : null;
      if (typeof spec.warmup === 'function' && programUsesPrepass(spec, mode, split, entry, cachedBuilt)) {
        try { spec.warmup(g, mode, qualityLevel); } catch (e) {}
      }
      if (split && !programReady(g, staticEntry)) return 'pending';
      if (!programReady(g, entry)) return 'pending';

      const built = getBuilt(themeId, mode, spec, rw, rh);
      let extra = null;
      if (programUsesPrepass(spec, mode, split, entry, built)) {
        extra = spec.prepass(g, {
          mode,
          w: rw,
          h: rh,
          dpr: 1,
          time: timeVal,
          mouse: { x: mouseX, y: mouseY },
          act: actVal,
          still: Boolean(stillFlag),
          offscreen: split ? false : stillFlag,
          quality: qualityLevel
        });
        if (extra === false) return 'pending';
        if (extra) g.bindFramebuffer(g.FRAMEBUFFER, null);
      }

      const premul = Boolean(spec.premultiplyAlpha);
      let boundTex = reusableTex;
      let ownTex = false;
      if (!boundTex) {
        boundTex = [];
        ownTex = true;
        const srcTex = built.tex || {};
        for (const k in srcTex) {
          if (Object.prototype.hasOwnProperty.call(srcTex, k)) {
            boundTex.push([k, uploadTexture(g, srcTex[k], premul)]);
          }
        }
      }

      let staticTex = null;
      if (split) {
        staticTex = ensureStaticBake(g, themeId, mode, spec, staticEntry, built, boundTex, rw, rh);
        if (!staticTex) {
          if (ownTex) {
            for (let i = 0; i < boundTex.length; i++) {
              try { g.deleteTexture(boundTex[i][1]); } catch (e) {}
            }
          }
          return 'pending';
        }
      }

      if (glCanvas.width !== rw || glCanvas.height !== rh) {
        glCanvas.width = rw;
        glCanvas.height = rh;
      }
      g.viewport(0, 0, rw, rh);
      g.useProgram(entry.p);
      g.bindVertexArray(vao);
      if (typeof g.uniform4f === 'function') g.uniform4f(uniformLoc(g, entry, 'uView'), 0, 0, 1, 1);
      g.uniform2f(uniformLoc(g, entry, 'uRes'), rw, rh);
      g.uniform1f(uniformLoc(g, entry, 'uTime'), timeVal);
      g.uniform1f(uniformLoc(g, entry, 'uDpr'), 1);
      g.uniform2f(uniformLoc(g, entry, 'uMouse'), mouseX, mouseY);
      g.uniform1f(uniformLoc(g, entry, 'uAct'), actVal);
      g.uniform1f(uniformLoc(g, entry, 'uDark'), mode === 'dark' ? 1 : 0);
      g.uniform1f(uniformLoc(g, entry, 'uQuality'), qualityLevel);
      const uni = built.uni || {};
      for (const uk in uni) {
        if (Object.prototype.hasOwnProperty.call(uni, uk)) {
          g.uniform1f(uniformLoc(g, entry, uk), uni[uk]);
        }
      }

      let unit = 0;
      if (staticTex) {
        g.activeTexture(g.TEXTURE0 + unit);
        g.bindTexture(g.TEXTURE_2D, staticTex);
        g.uniform1i(uniformLoc(g, entry, 'uStatic'), unit);
        unit++;
      }
      for (let i = 0; i < boundTex.length; i++) {
        g.activeTexture(g.TEXTURE0 + unit);
        g.bindTexture(g.TEXTURE_2D, boundTex[i][1]);
        g.uniform1i(uniformLoc(g, entry, boundTex[i][0]), unit);
        unit++;
      }
      if (extra) {
        for (const ek in extra) {
          if (Object.prototype.hasOwnProperty.call(extra, ek)) {
            g.activeTexture(g.TEXTURE0 + unit);
            g.bindTexture(g.TEXTURE_2D, extra[ek]);
            g.uniform1i(uniformLoc(g, entry, ek), unit);
            unit++;
          }
        }
      }

      g.drawArrays(g.TRIANGLES, 0, 3);
      g.activeTexture(g.TEXTURE0);

      if (ownTex) {
        for (let i = 0; i < boundTex.length; i++) {
          try { g.deleteTexture(boundTex[i][1]); } catch (e) {}
        }
      }
      return 'done';
    }

    function scheduleNextJob(delayMs) {
      if (disposed || jobTimeout || jobRaf) return;
      if (delayMs > 0) {
        jobTimeout = setTimeout(() => {
          jobTimeout = 0;
          processQueue();
        }, delayMs);
      } else if (typeof requestAnimationFrame === 'function') {
        jobRaf = requestAnimationFrame(() => {
          jobRaf = 0;
          processQueue();
        });
      } else {
        jobTimeout = setTimeout(() => {
          jobTimeout = 0;
          processQueue();
        }, 0);
      }
    }

    function findThemeObj(themeId) {
      for (let i = 0; i < st.themes.length; i++) {
        if (st.themes[i] && st.themes[i].id === themeId) return st.themes[i];
      }
      return { id: themeId };
    }

    function runFallback2d(job, key) {
      const themeObj = findThemeObj(job.themeId);
      const bmp = renderArchitecturalCanvas(themeObj, job.mode, false);
      const surf = renderArchitecturalCanvas(themeObj, job.mode, true);
      if (bmp) bitmapCache[key] = bmp;
      if (surf) surfaceCache[key] = surf;
      if (bmp || surf) {
        bitmapTier[key] = job.fullRes ? 'stage' : 'thumb';
        notifySubscribers(key);
      } else {
        clearPendingArt(key);
      }
    }

    function tryRunQueue(list) {
      let sawPending = false;
      let prewarmed = false;
      for (let i = 0; i < list.length; i++) {
        const job = list[i];
        const key = job.themeId + ':' + job.mode;
        const spec = getSpec(job.themeId, job.mode);
        const g = spec ? ensureGl() : null;
        if (g && !prewarmed) {
          prewarmed = true;
          prewarmList(g, list);
        }

        if (!spec || !g) {
          list.splice(i, 1);
          delete queuedJobs[key];
          runFallback2d(job, key);
          return 'done';
        }

        const rw = job.fullRes ? RENDER_W : THUMB_W;
        const rh = job.fullRes ? RENDER_H : THUMB_H;
        try {
          const artT = typeof spec.artTime === 'number' ? spec.artTime : 24 + (spec.timeOffset || 0);
          const res = renderWebGLOnce(g, job.themeId, job.mode, spec, artT, 0.5, 0.5, 0, true, null, rw, rh);
          if (res === 'pending') {
            job.retries = (job.retries || 0) + 1;
            if (job.retries < 420) {
              sawPending = true;
              continue;
            }
          }
          list.splice(i, 1);
          delete queuedJobs[key];
          if (res === 'done') {
            const snap = document.createElement('canvas');
            snap.width = rw;
            snap.height = rh;
            const sctx = snap.getContext('2d');
            if (sctx) {
              sctx.drawImage(glCanvas, 0, 0, rw, rh);
              bitmapCache[key] = snap;
              surfaceCache[key] = snap;
              bitmapTier[key] = job.fullRes ? 'stage' : 'thumb';
              notifySubscribers(key);
            } else {
              clearPendingArt(key);
            }
          } else {
            runFallback2d(job, key);
          }
          return 'done';
        } catch (e) {
          list.splice(i, 1);
          delete queuedJobs[key];
          runFallback2d(job, key);
          return 'done';
        }
      }
      return sawPending ? 'pending' : 'empty';
    }

    function processQueue() {
      if (disposed || st.tab !== 'gallery') return;
      if (highQueue.length === 0 && lowQueue.length === 0) return;

      // Prewarm visible high-priority stages before opposite-mode thumbnails so GPU shader threads are not starved.
      let status = highQueue.length > 0 ? tryRunQueue(highQueue) : 'empty';
      if (status === 'empty' && lowQueue.length > 0) {
        status = tryRunQueue(lowQueue);
      }

      if (highQueue.length > 0 || lowQueue.length > 0) {
        scheduleNextJob(status === 'pending' ? 24 : 0);
      }
    }

    function enqueue(themeId, mode, highPriority, forceRedraw, fullRes, urgent) {
      if (disposed || !themeId) return;
      const m = mode === 'dark' ? 'dark' : 'light';
      const key = themeId + ':' + m;
      const wantFull = fullRes !== false;
      const hasFull = bitmapTier[key] === 'stage';
      // Preserve cached paper textures & static FBO on font-load sync; re-running renderWebGLOnce
      // refreshes prepass overlays (e.g. Washi calligraphy atlas) without rebuilding CPU fibers.
      if (!forceRedraw && bitmapCache[key] && (!wantFull || hasFull)) {
        notifySubscribers(key);
        return;
      }
      const existing = queuedJobs[key];
      if (existing) {
        if (wantFull) existing.fullRes = true;
        if (highPriority && !existing.highPriority) {
          const idx = lowQueue.indexOf(existing);
          if (idx >= 0) lowQueue.splice(idx, 1);
          existing.highPriority = true;
          if (urgent) highQueue.unshift(existing);
          else highQueue.push(existing);
        } else if (urgent && existing.highPriority) {
          const idx = highQueue.indexOf(existing);
          if (idx > 0) {
            highQueue.splice(idx, 1);
            highQueue.unshift(existing);
          }
        }
        if (st.tab === 'gallery') scheduleNextJob(0);
        return;
      }
      const item = { themeId, mode: m, retries: 0, fullRes: wantFull, highPriority: Boolean(highPriority) };
      queuedJobs[key] = item;
      if (highPriority) {
        if (urgent) highQueue.unshift(item);
        else highQueue.push(item);
      } else {
        lowQueue.push(item);
      }
      if (st.tab === 'gallery') scheduleNextJob(0);
    }

    function resumeQueue() {
      if (!disposed && st.tab === 'gallery' && (highQueue.length > 0 || lowQueue.length > 0)) {
        scheduleNextJob(0);
      }
    }

    function detachCanvas(canvasEl) {
      if (!canvasEl) return;
      const prevKey = canvasSubKey ? canvasSubKey.get(canvasEl) : canvasEl.__agSubKey;
      if (!prevKey) return;
      if (canvasSubKey) canvasSubKey.delete(canvasEl);
      else delete canvasEl.__agSubKey;
      const list = subscribers[prevKey];
      if (!list) return;
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i] && list[i].canvas === canvasEl) {
          list.splice(i, 1);
        }
      }
      if (list.length === 0) delete subscribers[prevKey];
    }

    function resetSubscribers() {
      cancelScheduledJob();
      highQueue.length = 0;
      lowQueue.length = 0;
      for (const qk in queuedJobs) delete queuedJobs[qk];
      for (const k in subscribers) {
        const list = subscribers[k];
        if (list) {
          for (let i = 0; i < list.length; i++) {
            const cv = list[i] && list[i].canvas;
            if (cv) {
              if (canvasSubKey) canvasSubKey.delete(cv);
              else delete cv.__agSubKey;
            }
          }
        }
        delete subscribers[k];
      }
    }

    function attach(canvasEl, themeId, mode, highPriority, bgOnly, fullRes, urgent) {
      if (!canvasEl || !themeId) return;
      const m = mode === 'dark' ? 'dark' : 'light';
      const key = themeId + ':' + m;
      const wantFull = fullRes !== false;
      const prevKey = canvasSubKey ? canvasSubKey.get(canvasEl) : canvasEl.__agSubKey;
      if (prevKey && prevKey !== key) {
        detachCanvas(canvasEl);
      }
      if (canvasSubKey) canvasSubKey.set(canvasEl, key);
      else canvasEl.__agSubKey = key;
      if (!subscribers[key]) subscribers[key] = [];
      let found = false;
      for (let i = 0; i < subscribers[key].length; i++) {
        if (subscribers[key][i].canvas === canvasEl) {
          subscribers[key][i].bgOnly = Boolean(bgOnly);
          found = true;
          break;
        }
      }
      if (!found) {
        subscribers[key].push({ canvas: canvasEl, bgOnly: Boolean(bgOnly) });
      }
      const cached = bgOnly ? surfaceCache[key] || bitmapCache[key] : bitmapCache[key];
      if (cached) {
        blitToCanvas(canvasEl, cached);
        if (wantFull && bitmapTier[key] !== 'stage') {
          enqueue(themeId, m, Boolean(highPriority), true, true, Boolean(urgent));
        }
      } else {
        if (
          canvasEl.parentElement &&
          canvasEl.parentElement.classList &&
          !(canvasEl.classList && canvasEl.classList.contains('is-ready'))
        ) {
          canvasEl.parentElement.classList.add('is-loading-art');
        }
        enqueue(themeId, m, Boolean(highPriority), false, wantFull, Boolean(urgent));
      }
    }

    function clearHoverTextures() {
      if (gl && hoverTextures.length > 0) {
        for (let i = 0; i < hoverTextures.length; i++) {
          try { gl.deleteTexture(hoverTextures[i][1]); } catch (e) {}
        }
      }
      hoverTextures = [];
      hoverTexturesKey = '';
    }

    function stopHover() {
      hover = null;
      if (hoverRaf && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(hoverRaf);
      }
      hoverRaf = 0;
      clearHoverTextures();
    }

    function tickHover(now) {
      hoverRaf = 0;
      if (!hover || disposed || document.hidden) {
        stopHover();
        return;
      }
      const h = hover;
      if (!h.canvas || (typeof h.canvas.isConnected === 'boolean' && !h.canvas.isConnected)) {
        stopHover();
        return;
      }
      const g = ensureGl();
      const spec = getSpec(h.themeId, h.mode);
      if (!g || !spec) {
        stopHover();
        return;
      }
      if (now - h.lastDraw < 32) {
        hoverRaf = requestAnimationFrame(tickHover);
        return;
      }
      const dt = h.lastDraw ? Math.min(0.1, (now - h.lastDraw) / 1000) : 0.033;
      h.lastDraw = now;
      const targetAct = h.active ? 1 : 0;
      h.act += (targetAct - h.act) * (1 - Math.exp(-6 * dt));
      h.mx += (h.tx - h.mx) * (1 - Math.exp(-7.5 * dt));
      h.my += (h.ty - h.my) * (1 - Math.exp(-7.5 * dt));

      const key = h.themeId + ':' + h.mode;
      if (hoverTexturesKey !== key) {
        clearHoverTextures();
        const built = getBuilt(h.themeId, h.mode, spec, RENDER_W, RENDER_H);
        const premul = Boolean(spec.premultiplyAlpha);
        const srcTex = built.tex || {};
        for (const k in srcTex) {
          if (Object.prototype.hasOwnProperty.call(srcTex, k)) {
            hoverTextures.push([k, uploadTexture(g, srcTex[k], premul)]);
          }
        }
        hoverTexturesKey = key;
      }

      const baseT = typeof spec.artTime === 'number' ? spec.artTime : 24 + (spec.timeOffset || 0);
      const t = baseT + (now - h.t0) / 1000;
      try {
        const res = renderWebGLOnce(g, h.themeId, h.mode, spec, t, h.mx, h.my, h.act, false, hoverTextures, RENDER_W, RENDER_H);
        if (res === 'failed') {
          stopHover();
          return;
        }
        if (res === 'done') {
          blitToCanvas(h.canvas, glCanvas);
        }
      } catch (e) {
        stopHover();
        return;
      }

      if (!h.active && h.act < 0.015) {
        // Restore crisp neutral still frame on settle and release temporary GPU textures
        if (bitmapCache[key]) blitToCanvas(h.canvas, bitmapCache[key]);
        stopHover();
        return;
      }
      hoverRaf = requestAnimationFrame(tickHover);
    }

    function bindStageHover(stageEl, canvasEl, themeId, getMode) {
      if (!stageEl || !canvasEl || typeof requestAnimationFrame !== 'function') return;
      stageEl.addEventListener('pointerenter', () => {
        const mode = getMode();
        if (disposed || reducedMotion() || !getSpec(themeId, mode)) return;
        if (!bitmapCache[themeId + ':' + mode]) return;
        hover = {
          themeId,
          mode,
          canvas: canvasEl,
          active: true,
          tx: 0.5,
          ty: 0.5,
          mx: 0.5,
          my: 0.5,
          act: 0,
          t0: performance && typeof performance.now === 'function' ? performance.now() : Date.now(),
          lastDraw: 0
        };
        if (!hoverRaf) hoverRaf = requestAnimationFrame(tickHover);
      });
      stageEl.addEventListener('pointermove', (e) => {
        if (!hover || hover.canvas !== canvasEl) return;
        if (typeof stageEl.getBoundingClientRect !== 'function') return;
        const r = stageEl.getBoundingClientRect();
        if (!r || r.width <= 0 || r.height <= 0) return;
        hover.mode = getMode();
        hover.tx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
        hover.ty = Math.max(0, Math.min(1, 1 - (e.clientY - r.top) / r.height));
      });
      stageEl.addEventListener('pointerleave', () => {
        if (hover && hover.canvas === canvasEl) {
          hover.active = false;
          hover.tx = 0.5;
          hover.ty = 0.5;
        }
      });
    }

    function setScenePrefs(nextQuality, nextRes) {
      const normQ = nextQuality !== undefined ? normalizeSceneQuality(nextQuality) : qualityKey;
      const normR = nextRes !== undefined ? normalizeSceneResolution(nextRes) : resKey;
      const qualityChanged = normQ !== qualityKey;
      qualityKey = normQ;
      resKey = normR;
      syncKitQuality();
      if (!qualityChanged) return false;
      stopHover();
      cancelScheduledJob();
      highQueue.length = 0;
      lowQueue.length = 0;
      for (const qk in queuedJobs) delete queuedJobs[qk];
      for (const bk in bitmapCache) delete bitmapCache[bk];
      for (const sk in surfaceCache) delete surfaceCache[sk];
      for (const tk in bitmapTier) delete bitmapTier[tk];
      for (const ck in buildCache) delete buildCache[ck];
      for (const sck in staticCache) freeStaticKey(gl, sck);
      return true;
    }

    function removeQueuedByTheme(list, themeId) {
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i] && list[i].themeId === themeId) list.splice(i, 1);
      }
    }

    // Programs are shared by shader source. Release only when the last key goes away.
    function releasePrograms(entries, bySource, prefix) {
      const removed = new Set();
      for (const k of Object.keys(entries)) {
        if (!k.startsWith(prefix)) continue;
        removed.add(entries[k]);
        delete entries[k];
      }
      for (const entry of Object.values(entries)) removed.delete(entry);
      for (const src of Object.keys(bySource)) {
        if (removed.has(bySource[src])) delete bySource[src];
      }
      if (gl) for (const entry of removed) {
        if (entry) glCore.deleteEntry(gl, entry);
      }
    }

    function invalidate(themeId) {
      if (!themeId) {
        stopHover();
        cancelScheduledJob();
        highQueue.length = 0;
        lowQueue.length = 0;
        for (const qk in queuedJobs) delete queuedJobs[qk];
        for (const bk in bitmapCache) delete bitmapCache[bk];
        for (const sk in surfaceCache) delete surfaceCache[sk];
        for (const tk in bitmapTier) delete bitmapTier[tk];
        for (const ck in buildCache) delete buildCache[ck];
        for (const sck in staticCache) freeStaticKey(gl, sck);
        for (const id in specs) {
          const sp = specs[id];
          if (gl && sp && typeof sp.release === 'function') {
            try { sp.release(gl); } catch (e) {}
          }
          delete specs[id];
          delete specHookApis[id];
          delete specLastMode[id];
        }
        for (const did in hookDisposers) runThemeDisposers(did);
        releasePrograms(programs, programBySrc, '');
        releasePrograms(staticPrograms, staticProgramBySrc, '');
        return;
      }
      if (hover && hover.themeId === themeId) stopHover();
      removeQueuedByTheme(highQueue, themeId);
      removeQueuedByTheme(lowQueue, themeId);
      const modes = ['light', 'dark'];
      for (let i = 0; i < modes.length; i++) {
        const k = themeId + ':' + modes[i];
        delete queuedJobs[k];
        delete bitmapCache[k];
        delete surfaceCache[k];
        delete bitmapTier[k];
        delete buildCache[k];
        freeStaticKey(gl, k);
      }
      const sp = specs[themeId];
      if (gl && sp && typeof sp.release === 'function') {
        try { sp.release(gl); } catch (e) {}
      }
      delete specs[themeId];
      delete specHookApis[themeId];
      delete specLastMode[themeId];
      runThemeDisposers(themeId);
      const prefix = themeId + ':';
      releasePrograms(programs, programBySrc, prefix);
      releasePrograms(staticPrograms, staticProgramBySrc, prefix);
    }

    function setCustomJsEnabled(enabled) {
      const next = enabled !== false;
      if (next === customJsEnabled) return false;
      customJsEnabled = next;
      let changed = false;
      for (let i = 0; i < st.themes.length; i++) {
        const t = st.themes[i];
        if (t && t.id && t.source === 'user') {
          invalidate(t.id);
          changed = true;
        }
      }
      return changed;
    }

    function dispose() {
      disposed = true;
      stopHover();
      cancelScheduledJob();
      resetSubscribers();
      for (const bk in bitmapCache) delete bitmapCache[bk];
      for (const sk in surfaceCache) delete surfaceCache[sk];
      for (const tk in bitmapTier) delete bitmapTier[tk];
      for (const ck in buildCache) delete buildCache[ck];
      for (const did in hookDisposers) runThemeDisposers(did);
      if (gl) {
        for (const id in specs) {
          const sp = specs[id];
          if (sp && typeof sp.release === 'function') {
            try { sp.release(gl); } catch (e) {}
          }
        }
        const seenProgs = new Set();
        for (const pk in programs) {
          const entry = programs[pk];
          if (entry && !seenProgs.has(entry)) {
            seenProgs.add(entry);
            glCore.deleteEntry(gl, entry);
          }
          delete programs[pk];
        }
        for (const srcK in programBySrc) delete programBySrc[srcK];
        const seenStaticProgs = new Set();
        for (const sk in staticPrograms) {
          const entry = staticPrograms[sk];
          if (entry && !seenStaticProgs.has(entry)) {
            seenStaticProgs.add(entry);
            glCore.deleteEntry(gl, entry);
          }
          delete staticPrograms[sk];
        }
        for (const ssrcK in staticProgramBySrc) delete staticProgramBySrc[ssrcK];
        for (const ck in staticCache) {
          freeStaticKey(gl, ck);
        }
        if (packHolder.entry) {
          glCore.deleteEntry(gl, packHolder.entry);
          packHolder.entry = null;
        }
        try { if (vbo) gl.deleteBuffer(vbo); } catch (e) {}
        try { if (vao) gl.deleteVertexArray(vao); } catch (e) {}
        try {
          const ext = typeof gl.getExtension === 'function' ? gl.getExtension('WEBGL_lose_context') : null;
          if (ext) ext.loseContext();
        } catch (e) {}
      }
      for (const id in specs) {
        delete specs[id];
        delete specHookApis[id];
        delete specLastMode[id];
      }
      vbo = null;
      vao = null;
      gl = null;
      glCanvas = null;
    }

    return {
      RENDER_W,
      RENDER_H,
      attach,
      bindStageHover,
      stopHover,
      resetSubscribers,
      resumeQueue,
      setScenePrefs,
      invalidate,
      setCustomJsEnabled,
      dispose
    };
  })();
