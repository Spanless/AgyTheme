  // Self-contained dedicated Worker entry serialized into a Blob URL (must not close over outer variables).
  // Executes the unified 3-stage GPU pipeline off the main thread:
  //   Stage 1: Theme scene shader (or static wallpaper) -> sceneFbo (aspect-clamped [minAspect..maxAspect], frozen during drag)
  //   Stage 2: 1/4-res separable 9-tap Gaussian blur -> blurFbo (0ms skipped when blur=0 or pure Home)
  //   Stage 3: Full-window compositor -> default framebuffer (exact cover UV + SDF rounded panes + adaptive Plan B sanctuary)
  function agSceneWorkerMain(prepassFactory, glFactory, hook) {
    const core = glFactory();
    const drawings = new Map();
    const MAX_PAINTERS = 5;
    const PAINTER_STALL_MS = 5000;
    // The drawing that painters are working on: { key, revision, stop }.
    let painting = null;

    // Runs in a worker of its own and paints the parts it is asked for. Must not close over outer variables.
    function painterMain(glFactory, hook) {
      const core = glFactory();
      self.onmessage = async ({ data: { req, part } }) => {
        let built = null;
        try {
          const scene = hook({ id: req.id, mode: req.mode, isPluginFrame: false, createLiveScene: (_, spec) => spec });
          const kit = core.createKit({ createElement: () => new OffscreenCanvas(1, 1) });
          built = scene.build(req.w, req.h, 1, req.mode, Object.assign(kit, req.prefs), part) || {};
          const { tex, transfer } = await core.sendableTextures(built.tex, scene.premultiplyAlpha, self);
          self.postMessage({ tex, uni: built.uni }, transfer);
        } catch (e) {
          self.postMessage({ error: String(e) });
        } finally {
          if (built && built.tex) core.releaseTexSources(built.tex);
        }
      };
    }

    function sceneOf(req) {
      if (typeof hook !== 'function') throw new Error('page hook');
      const scene = hook({
        id: req.id, mode: req.mode, isPluginFrame: false,
        createLiveScene: (_, spec) => spec
      });
      if (!scene || scene.id !== req.id || typeof scene.build !== 'function') throw new Error('page hook');
      return scene;
    }

    function dropDrawing(output) {
      if (!output) return;
      closeTexDescs(output.tex);
      output.tex = null;
      if (gl && output.uploaded) freeTextures(output.uploaded);
      output.uploaded = null;
    }

    function keepDrawing(key, output) {
      drawings.forEach(dropDrawing);
      drawings.clear();
      drawings.set(key, output);
    }

    function paintWhole(scene, req, key) {
      if (!gl || gl.isContextLost()) throw new Error('gl unavailable');
      const kit = core.createKit({ createElement: () => new OffscreenCanvas(1, 1) });
      const raw = scene.build(req.w, req.h, 1, req.mode, Object.assign(kit, req.prefs)) || {};
      const uploaded = Object.create(null);
      try {
        const tex = raw.tex || {};
        for (const name of Object.keys(tex)) {
          if (!tex[name]) continue;
          uploaded[name] = core.uploadTo(gl, vao, livePackHolder, tex[name], Boolean(scene.premultiplyAlpha), self);
        }
        gl.flush();
      } catch (e) {
        freeTextures(uploaded);
        throw e;
      } finally {
        closeTexDescs(raw.tex);
        raw.tex = null;
      }
      keepDrawing(key, { uploaded, uni: raw.uni || {} });
    }

    // Leaves two threads to the page and the browser. Below two painters one thread does the whole job as fast.
    function painterCount(parts) {
      if (!Array.isArray(parts) || typeof Worker !== 'function') return 0;
      return Math.min(parts.length, MAX_PAINTERS, (navigator.hardwareConcurrency || 2) - 2);
    }

    // Several painters share one drawing. done(output) gets null when any of them fails; nothing is left running then.
    function paintParts(req, parts, count, done) {
      const waiting = parts.slice();
      const output = { tex: null, uni: {}, uploaded: Object.create(null) };
      const painters = [];
      let left = parts.length;
      let timer = 0;
      let url = '';
      function stop() {
        clearTimeout(timer);
        for (const p of painters) p.terminate();
        painters.length = 0;
        if (url) URL.revokeObjectURL(url);
        url = '';
      }
      function cancel() {
        left = -1;
        stop();
        dropDrawing(output);
      }
      function fail(reason) {
        if (left < 0) return;
        cancel();
        console.warn('[AgyTheme] painting in parts failed, painting the whole scene instead: ' + reason);
        done(null);
      }
      function take(data) {
        try {
          if (data.error) throw data.error;
          const names = Object.keys(data.tex || {});
          // A theme that catches its own errors comes back with nothing.
          if (names.length === 0) throw 'a part has no texture';
          Object.assign(output.uni, data.uni);
          // Upload each part as it arrives and immediately release its CPU ImageBitmaps.
          for (const name of names) {
            output.uploaded[name] = core.uploadTo(gl, vao, livePackHolder, data.tex[name], false, self);
          }
          gl.flush();
        } finally {
          if (data && data.tex) closeTexDescs(data.tex);
        }
      }
      function next(painter) {
        clearTimeout(timer);
        timer = setTimeout(fail, PAINTER_STALL_MS, 'no answer');
        if (waiting.length) painter.postMessage({ req, part: waiting.shift() });
      }
      try {
        url = URL.createObjectURL(new Blob(['(' + painterMain + ')(' + glFactory + ',\n' + hook + ');'], { type: 'text/javascript' }));
        for (let i = 0; i < count; i++) {
          const painter = new Worker(url);
          painters.push(painter);
          painter.onerror = painter.onmessageerror = (e) => {
            if (e.preventDefault) e.preventDefault();
            fail(e.message || e.type);
          };
          painter.onmessage = ({ data }) => {
            if (left < 0) return closeTexDescs(data && data.tex);
            try { take(data); } catch (e) { return fail(e); }
            if (--left) return next(painter);
            stop();
            done(output);
          };
          next(painter);
        }
      } catch (e) {
        fail(e);
      }
      return cancel;
    }

    function prepareDrawing(req) {
      const key = req.mode + ':' + req.prefs.qualityName;
      if (painting && painting.key === key) {
        painting.revision = req.revision;
        return;
      }
      stopPainting();
      const answer = (revision, drawing) => self.postMessage({ type: 'prepared', revision, drawing });
      try {
        if (!drawings.has(key)) {
          const scene = sceneOf(req);
          const count = painterCount(scene.parts);
          if (count > 1) {
            const job = painting = { key, revision: req.revision, stop: null };
            job.stop = paintParts(req, scene.parts, count, (output) => {
              painting = null;
              try {
                if (output) keepDrawing(key, output);
                else paintWhole(scene, req, key);
                answer(job.revision, key);
              } catch (e) {
                answer(job.revision, null);
              }
            });
            return;
          }
          paintWhole(scene, req, key);
        }
        answer(req.revision, key);
      } catch (e) {
        // The hook needs the page.
        painting = null;
        answer(req.revision, null);
      }
    }

    function stopPainting() {
      if (painting && painting.stop) painting.stop();
      painting = null;
    }

    var canvas = null;
    var gl = null;
    var vao = null;
    var vbo = null;
    var parallelExt = null;
    var staticFloatOk = false;

    // Stage 1 theme-internal static pass (optional staticFragment + liveFragment)
    var staticTarget = null;

    // Stage 1 scene target (cached in VRAM across drag / static idle / slider moves)
    var sceneTarget = null;
    var sceneW = 0;
    var sceneH = 0;
    var sceneDpr = 1;
    var sceneReady = false;

    // Stage 2 1/4-res ping-pong blur FBOs
    var blurPair = null;
    var blurReady = false;

    // Shared programs & textures
    var programs = Object.create(null);
    var staticPrograms = Object.create(null);
    // Programs that compile for a scene that is not on screen yet, by fragment source.
    var ahead = new Map();
    var blurProgram = null;
    var presentProgram = null;
    var shaders = Object.create(null);
    var textures = Object.create(null);
    var bakeCache = Object.create(null);
    var bakePrograms = Object.create(null);
    var uni = Object.create(null);
    var livePackHolder = { entry: null };
    var prepass = typeof prepassFactory === 'function' ? prepassFactory() : null;

    var VS = '';
    var PACK_VS = '';
    var HEAD = '';
    var PACK_FS = '';
    var BLUR_FS = '';
    var PRESENT_FS = '';

    var cfg = {
      premultiplyAlpha: false,
      staticIdle: false,
      staticScale: 1,
      idleMs: 66,
      activeMs: 24,
      pointerLiveMs: 900,
      timeOffset: 0,
      artTime: null,
      quality: 2,
      sceneMaxPx: 8000000,
      maxEdge: 5120,
      minAspect: 1.18,
      maxAspect: 2.2,
      focalX: 0.5,
      focalY: 0.5
    };

    var prefs = {
      dynamic: true,
      interactive: true,
      style: 'scenic',
      cleanChat: false,
      chrome: 0.8,
      chromeEnd: 0.75,
      chromeBlur: 12,
      chatCore: 0.9,
      chatEdge: 0.5,
      chatFeather: 0.8,
      ambientBlur: 6,
      edgeReveal: 1,
      sidePanel: 0.86,
      bgColor: [0.96, 0.95, 0.94],
      shellColor: [0.93, 0.92, 0.91]
    };

    var layout = {
      winW: 1280,
      winH: 800,
      cw: 1280,
      ch: 800,
      dpr: 1,
      view: 'home',
      mainRect: [0, 0, 1280, 800],
      mainRad: [12, 12, 12, 12],
      sideRect: [0, 0, 0, 0],
      sideRad: [0, 0, 0, 0],
      chatCol: [640, 384],
      hole0: [0, 0, 0, 0],
      hole0Rad: [0, 0, 0, 0],
      hole1: [0, 0, 0, 0],
      hole1Rad: [0, 0, 0, 0],
      isResizing: false
    };

    var mode = 'light';
    var reducedMotion = false;
    var needsCanvasResize = false;
    var needsSceneResize = true;
    var needsStaticBake = false;
    var sceneDirty = true;
    var blurDirty = true;
    var presentDirty = true;
    var shown = false;
    var paused = false;
    var disposed = false;
    var running = false;
    var rafId = 0;
    var idleTimerId = 0;
    var lastDraw = 0;
    var lastTick = 0;
    var t0 = 0;
    var drawCount = 0;

    // Smoothly animated runtime state
    var act = 0;
    var ptr = { tx: 0.5, ty: 0.5, x: 0.5, y: 0.5, last: -1e9 };
    var chatMix = 0;
    var otherMix = 0;
    var poetryAlpha = 1;
    var viewInitialized = false;

    function clock() {
      return self.performance && typeof self.performance.now === 'function' ? self.performance.now() : Date.now();
    }

    function reqFrame(cb) {
      if (typeof self.requestAnimationFrame === 'function') return self.requestAnimationFrame(cb);
      return self.setTimeout(function () { cb(clock()); }, 16);
    }

    function cancelFrame(id) {
      if (typeof self.cancelAnimationFrame === 'function') self.cancelAnimationFrame(id);
      else self.clearTimeout(id);
    }

    function clampNum(v, lo, hi) {
      return v < lo ? lo : v > hi ? hi : v;
    }

    function closeBitmap(bm) {
      try { if (bm && typeof bm.close === 'function') bm.close(); } catch (e) {}
    }

    function closeTexDescs(map) {
      core.releaseTexSources(map);
    }

    function hasStaticPass(m, g) {
      var sh = shaders[m];
      return Boolean(staticFloatOk && sh && sh.staticFrag && core.supportsFbo(g));
    }

    function sceneProgram(src) {
      var entry = ahead.get(src);
      ahead.delete(src);
      return entry || core.linkRaw(gl, VS, HEAD + src);
    }

    function programFor(m) {
      if (programs[m]) return programs[m];
      var sh = shaders[m];
      var useStatic = hasStaticPass(m, gl);
      programs[m] = sceneProgram(useStatic && sh && sh.liveFrag ? sh.liveFrag : (sh ? sh.frag : ''));
      return programs[m];
    }

    function staticProgramFor(m) {
      if (staticPrograms[m]) return staticPrograms[m];
      var sh = shaders[m];
      staticPrograms[m] = sceneProgram(sh ? sh.staticFrag : '');
      return staticPrograms[m];
    }

    // Starts compiling what a scene will need, so that it is ready by the time its textures are. The scene on screen
    // keeps its own programs until the switch.
    function compileAhead(m, sh) {
      var split = staticFloatOk && sh.staticFrag && core.supportsFbo(gl);
      var want = split ? [sh.liveFrag || sh.frag, sh.staticFrag] : [sh.frag];
      var old = programs[m] && shaders[m];
      if (old && old.frag === sh.frag && old.liveFrag === sh.liveFrag && old.staticFrag === sh.staticFrag) return;
      ahead.forEach(function (entry, src) {
        if (want.indexOf(src) >= 0) return;
        core.deleteEntry(gl, entry);
        ahead.delete(src);
      });
      want.forEach(function (src) {
        if (!ahead.has(src)) ahead.set(src, core.linkRaw(gl, VS, HEAD + src));
      });
      (sh.gpuBakes || []).forEach(function (b) {
        if (b && b.name && b.frag && !bakePrograms[b.name]) linkBake(b);
      });
      if (prepass && typeof prepass.warmup === 'function') {
        try { prepass.warmup(gl, m, cfg.quality); } catch (e) {}
      }
      gl.flush();
    }

    function linkBake(b) {
      var entry = core.linkRaw(gl, PACK_VS, b.frag);
      entry.src = b.frag;
      bakePrograms[b.name] = entry;
      return entry;
    }

    function linkCompositor() {
      if (!blurProgram && BLUR_FS) blurProgram = core.linkRaw(gl, PACK_VS, BLUR_FS);
      if (!presentProgram && PRESENT_FS) presentProgram = core.linkRaw(gl, PACK_VS, PRESENT_FS);
    }

    function ensureCompositorPrograms() {
      linkCompositor();
      var blurOk = !blurProgram || core.programReady(gl, blurProgram, parallelExt);
      var presOk = !presentProgram || core.programReady(gl, presentProgram, parallelExt);
      return blurOk && presOk;
    }

    function freeTextures(map) {
      if (!gl || !map) return;
      for (var k in map) {
        try { gl.deleteTexture(map[k]); } catch (e) {}
      }
    }

    function useTextures(map) {
      if (gl) freeTextures(textures);
      textures = map || Object.create(null);
    }

    function freeStaticFbo() {
      core.freeFboTarget(gl, staticTarget);
      staticTarget = null;
    }

    function freeSceneFbo() {
      core.freeFboTarget(gl, sceneTarget);
      sceneTarget = null;
      sceneW = 0;
      sceneH = 0;
      sceneReady = false;
    }

    function computeTargetSceneDims() {
      var winAsp = layout.winW / Math.max(1, layout.winH);
      var minA = cfg.minAspect > 0 ? cfg.minAspect : 1.15;
      var maxA = cfg.maxAspect >= minA ? cfg.maxAspect : 2.25;
      var sceneAsp = clampNum(winAsp, minA, maxA);
      var sw, sh;
      if (winAsp >= sceneAsp) {
        sw = Math.max(1, layout.cw);
        sh = Math.max(1, Math.round(sw / sceneAsp));
      } else {
        sh = Math.max(1, layout.ch);
        sw = Math.max(1, Math.round(sh * sceneAsp));
      }
      var maxPx = cfg.sceneMaxPx > 0 ? cfg.sceneMaxPx : 8000000;
      var maxEdge = cfg.maxEdge > 0 ? cfg.maxEdge : 5120;
      var area = Math.max(1, sw * sh);
      var scale = 1;
      if (area > maxPx) scale = Math.min(scale, Math.sqrt(maxPx / area));
      if (Math.max(sw, sh) > maxEdge) scale = Math.min(scale, maxEdge / Math.max(sw, sh));
      sw = Math.max(64, Math.round(sw * scale));
      sh = Math.max(64, Math.round(sh * scale));
      // Derive matching logical DPR so pixel-sized shader features (stars, strokes, weave) keep uniform density.
      var refCssH = winAsp >= sceneAsp ? layout.winW / sceneAsp : layout.winH;
      var sdpr = clampNum(sh / Math.max(1, refCssH), 0.5, 3);
      return { w: sw, h: sh, dpr: sdpr };
    }

    function ensureSceneTarget() {
      var want = computeTargetSceneDims();
      if (sceneTarget && sceneW === want.w && sceneH === want.h) {
        sceneDpr = want.dpr;
        needsSceneResize = false;
        return true;
      }
      freeSceneFbo();
      sceneTarget = core.createFboTarget(gl, want.w, want.h);
      if (!sceneTarget) return false;
      sceneW = want.w;
      sceneH = want.h;
      sceneDpr = want.dpr;
      sceneReady = false;
      needsSceneResize = false;
      if (hasStaticPass(mode, gl)) needsStaticBake = true;
      sceneDirty = true;
      blurDirty = true;
      presentDirty = true;
      return true;
    }

    function applyTextures(texMap, nextUni) {
      if (texMap) {
        useTextures(null);
        try {
          for (var k in texMap) {
            if (texMap[k]) textures[k] = core.uploadTo(gl, vao, livePackHolder, texMap[k], false, self);
          }
        } finally {
          closeTexDescs(texMap);
        }
      }
      if (nextUni) uni = nextUni;
      if (hasStaticPass(mode, gl)) {
        needsStaticBake = true;
      } else {
        needsStaticBake = false;
        freeStaticFbo();
      }
      sceneReady = false;
      sceneDirty = true;
      blurReady = false;
      blurDirty = true;
      presentDirty = true;
    }

    function bakeStaticLayer() {
      needsStaticBake = false;
      if (!gl || !hasStaticPass(mode, gl) || sceneW <= 0 || sceneH <= 0) {
        freeStaticFbo();
        return;
      }
      var scale = cfg.staticScale > 0 && cfg.staticScale <= 1 ? cfg.staticScale : 1;
      var sw = Math.max(1, Math.round(sceneW * scale));
      var sh = Math.max(1, Math.round(sceneH * scale));
      var next = core.bakeStaticPass(
        gl,
        vao,
        staticProgramFor(mode),
        staticTarget,
        sw,
        sh,
        {
          time: typeof cfg.artTime === 'number' ? cfg.artTime : cfg.timeOffset,
          dpr: sceneDpr * scale,
          dark: mode === 'dark',
          quality: cfg.quality
        },
        uni,
        [textures]
      );
      if (!next) {
        staticFloatOk = false;
        staticTarget = null;
        for (var m in programs) {
          core.deleteEntry(gl, programs[m]);
          delete programs[m];
        }
        return;
      }
      staticTarget = next;
    }

    function renderStage1(now) {
      if (!ensureSceneTarget()) return false;
      var entry = programFor(mode);
      var bakeEntry = needsStaticBake && hasStaticPass(mode, gl) ? staticProgramFor(mode) : null;
      if (prepass && typeof prepass.warmup === 'function') {
        try { prepass.warmup(gl, mode, cfg.quality); } catch (e) {}
      }
      var gpuList = shaders[mode] && shaders[mode].gpuBakes;
      var bakedMap = gpuList && gpuList.length ? core.bakeGpuList(gl, vao, gpuList, bakeCache, bakePrograms, parallelExt) : null;
      if (bakedMap === false) return false;
      var mainReady = core.programReady(gl, entry, parallelExt);
      if (bakeEntry && !core.programReady(gl, bakeEntry, parallelExt)) return false;
      if (!mainReady) return false;

      if (needsStaticBake) {
        bakeStaticLayer();
        entry = programFor(mode);
        if (!core.programReady(gl, entry, parallelExt)) return false;
      }

      var isDyn = Boolean(prefs.dynamic && !reducedMotion);
      var time = isDyn
        ? ((now - t0) / 1000 + cfg.timeOffset)
        : (typeof cfg.artTime === 'number' ? cfg.artTime : 24 + cfg.timeOffset);
      var useInt = Boolean(prefs.interactive && !reducedMotion);
      var mappedPtr = useInt
        ? core.computeCoverUv(ptr.x, ptr.y, layout.winW / Math.max(1, layout.winH), sceneW / Math.max(1, sceneH), cfg.focalX, cfg.focalY)
        : [0.5, 0.5];
      var effAct = useInt ? act : 0;

      var extra = null;
      if (prepass && typeof prepass.run === 'function') {
        extra = prepass.run(gl, {
          mode: mode,
          w: sceneW,
          h: sceneH,
          dpr: sceneDpr,
          time: time,
          mouse: { x: mappedPtr[0], y: mappedPtr[1] },
          act: effAct,
          still: !isDyn,
          quality: cfg.quality,
          poetryAlpha: poetryAlpha
        });
        if (extra === false) return false;
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, sceneTarget.fbo);
      gl.viewport(0, 0, sceneW, sceneH);
      gl.useProgram(entry.p);
      gl.bindVertexArray(vao);
      core.bindScenePass(
        gl,
        entry,
        {
          w: sceneW,
          h: sceneH,
          time: time,
          dpr: sceneDpr,
          mx: mappedPtr[0],
          my: mappedPtr[1],
          act: effAct,
          dark: mode === 'dark',
          quality: cfg.quality
        },
        uni,
        [textures, staticTarget ? { uStatic: staticTarget.tex } : null, bakedMap, extra]
      );
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      sceneReady = true;
      sceneDirty = false;
      blurReady = false;
      blurDirty = true;
      presentDirty = true;
      return true;
    }

    function needsBlurNow() {
      var styleOff = prefs.style === 'off';
      var hasChromeBlur = prefs.chromeBlur > 0.5;
      var hasPaneBlur = !styleOff && prefs.ambientBlur > 0.5 && (chatMix > 0.004 || otherMix > 0.004 || layout.sideRect[2] > 4);
      return hasChromeBlur || hasPaneBlur;
    }

    function effectiveBlurPx() {
      var styleOff = prefs.style === 'off';
      var panePx = styleOff ? 0 : prefs.ambientBlur;
      return Math.max(panePx, prefs.chromeBlur);
    }

    function renderStage2Blur() {
      if (!sceneReady || !sceneTarget) return false;
      if (!needsBlurNow()) {
        blurDirty = false;
        return true;
      }
      if (!blurProgram) return false;
      var nextPair = core.ensureBlurPair(gl, blurPair, sceneW, sceneH);
      if (!nextPair) {
        blurPair = null;
        blurReady = false;
        return false;
      }
      if (nextPair !== blurPair) {
        blurPair = nextPair;
        blurReady = false;
      }
      var px = effectiveBlurPx();
      if (px <= 0.5) {
        blurDirty = false;
        return true;
      }
      blurReady = Boolean(core.runSeparableBlur(gl, vao, blurProgram, blurPair, sceneTarget.tex, px, layout.winW));
      blurDirty = false;
      return blurReady;
    }

    function renderStage3Present() {
      if (!sceneReady || !sceneTarget || !presentProgram) return false;
      var cw = layout.cw;
      var ch = layout.ch;
      if (canvas && (needsCanvasResize || canvas.width !== cw || canvas.height !== ch)) {
        if (canvas.width !== cw) canvas.width = cw;
        if (canvas.height !== ch) canvas.height = ch;
        needsCanvasResize = false;
      }
      var blurTex = blurReady && blurPair && blurPair.b && needsBlurNow() ? blurPair.b.tex : null;
      var styleOff = prefs.style === 'off' ? 1 : 0;
      var effBlur = Math.max(1, effectiveBlurPx());
      var chromeBlurMix = blurTex && prefs.chromeBlur > 0.5 ? clampNum(prefs.chromeBlur / effBlur, 0, 1) : 0;
      var paneBlurMix = blurTex && !styleOff && prefs.ambientBlur > 0.5 ? clampNum(prefs.ambientBlur / effBlur, 0, 1) : 0;

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, cw, ch);
      gl.useProgram(presentProgram.p);
      gl.bindVertexArray(vao);
      core.bindPresentUniforms(gl, presentProgram, sceneTarget.tex, blurTex, {
        winW: layout.winW,
        winH: layout.winH,
        dpr: layout.dpr,
        sceneAspect: sceneW / Math.max(1, sceneH),
        focalX: cfg.focalX,
        focalY: cfg.focalY,
        mainRect: layout.mainRect,
        mainRad: layout.mainRad,
        sideRect: layout.sideRect,
        sideRad: layout.sideRad,
        chatCol: layout.chatCol,
        chatFeather: prefs.chatFeather,
        edgeReveal: prefs.edgeReveal,
        viewMix: [chatMix, otherMix, styleOff, chromeBlurMix],
        veilAlpha: [prefs.chrome, prefs.chromeEnd, prefs.chatCore, prefs.chatEdge],
        sideAlpha: prefs.sidePanel,
        paneBlurMix: paneBlurMix,
        bgColor: prefs.bgColor,
        shellColor: prefs.shellColor,
        hole0: layout.hole0,
        hole0Rad: layout.hole0Rad,
        hole1: layout.hole1,
        hole1Rad: layout.hole1Rad
      });
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.activeTexture(gl.TEXTURE0);
      presentDirty = false;
      drawCount++;
      if (!shown) {
        shown = true;
        self.postMessage({ type: 'firstFrame', mode: mode, revision: frameRevision, draws: drawCount });
      }
      return true;
    }

    function draw(now, forceScene) {
      if (!gl || !shaders[mode]) return false;
      if (!ensureCompositorPrograms()) return false;
      // During active window drag, freeze Stage 1 & Stage 2 and re-project cached sceneTex/blurTex in ~0.15ms!
      if (layout.isResizing && sceneReady && sceneTarget) {
        return renderStage3Present();
      }
      if (forceScene || sceneDirty || !sceneReady || needsSceneResize) {
        if (!renderStage1(now)) return false;
      }
      if (blurDirty || (needsBlurNow() && !blurReady)) {
        renderStage2Blur();
      }
      return renderStage3Present();
    }

    function stopLoop() {
      running = false;
      lastTick = 0;
      if (idleTimerId) { self.clearTimeout(idleTimerId); idleTimerId = 0; }
      if (rafId) { cancelFrame(rafId); rafId = 0; }
    }

    function scheduleIdle(ms) {
      if (!running || rafId || idleTimerId) return;
      idleTimerId = self.setTimeout(function () {
        idleTimerId = 0;
        if (!running || disposed || !gl || paused) return;
        schedule();
      }, ms);
    }

    function schedule() {
      if (!running || rafId || disposed) return;
      if (idleTimerId) { self.clearTimeout(idleTimerId); idleTimerId = 0; }
      rafId = reqFrame(frame);
    }

    function startLoop() {
      if (disposed || !gl) return;
      running = true;
      lastTick = 0;
      if (!t0) t0 = clock();
      schedule();
    }

    function stepSmooth(cur, target, rate, dt) {
      var next = cur + (target - cur) * (1 - Math.exp(-rate * dt));
      return Math.abs(target - next) < 0.0025 ? target : next;
    }

    function frame(ts) {
      rafId = 0;
      if (!running || disposed || !gl || paused) return;
      var now = typeof ts === 'number' && ts > 0 ? ts : clock();
      var dt = lastTick > 0 ? Math.min(0.1, Math.max(0.008, (now - lastTick) / 1000)) : 0.016;
      lastTick = now;

      var targetChat = layout.view === 'chat' ? 1 : 0;
      var targetOther = layout.view === 'other' ? 1 : 0;
      var targetPoetry = (layout.view !== 'home' && prefs.cleanChat) ? 0 : 1;

      if (!viewInitialized || reducedMotion) {
        chatMix = targetChat;
        otherMix = targetOther;
        poetryAlpha = targetPoetry;
        viewInitialized = true;
      } else {
        var prevChat = chatMix;
        var prevOther = otherMix;
        var prevPoetry = poetryAlpha;
        chatMix = stepSmooth(chatMix, targetChat, 11.5, dt);
        otherMix = stepSmooth(otherMix, targetOther, 11.5, dt);
        poetryAlpha = stepSmooth(poetryAlpha, targetPoetry, 10.0, dt);
        if (chatMix !== prevChat || otherMix !== prevOther) presentDirty = true;
        if (poetryAlpha !== prevPoetry) { sceneDirty = true; presentDirty = true; }
      }

      var transActive =
        Math.abs(chatMix - targetChat) > 0.002 ||
        Math.abs(otherMix - targetOther) > 0.002 ||
        Math.abs(poetryAlpha - targetPoetry) > 0.002;

      var useInt = Boolean(prefs.interactive && !reducedMotion);
      var livePtr = false;
      var ptrSettled = true;
      if (useInt) {
        if (!layout.isResizing) {
          livePtr = now - ptr.last < cfg.pointerLiveMs;
          var rate = livePtr ? 6.5 : 4.2;
          act += ((livePtr ? 1 : 0) - act) * (1 - Math.exp(-rate * dt));
          if (!livePtr && act < 0.004) act = 0;
          var pAlpha = 1 - Math.exp(-7.5 * dt);
          ptr.x += (ptr.tx - ptr.x) * pAlpha;
          ptr.y += (ptr.ty - ptr.y) * pAlpha;
          ptrSettled = Math.abs(ptr.tx - ptr.x) < 0.0015 && Math.abs(ptr.ty - ptr.y) < 0.0015;
          if (ptrSettled) { ptr.x = ptr.tx; ptr.y = ptr.ty; }
        }
      } else {
        if (act !== 0 || ptr.x !== 0.5 || ptr.y !== 0.5) {
          act = 0;
          ptr.x = ptr.tx = 0.5;
          ptr.y = ptr.ty = 0.5;
          sceneDirty = true;
        }
      }

      var ptrActive = !layout.isResizing && useInt && (livePtr || act > 0 || !ptrSettled);
      var isDyn = Boolean(prefs.dynamic && !reducedMotion);
      var activeAnim = transActive || ptrActive;
      var budget = activeAnim ? cfg.activeMs : cfg.idleMs;
      var wantSceneTick = isDyn && !cfg.staticIdle && !layout.isResizing;
      var mustDraw = layout.isResizing
        ? (!shown || presentDirty || needsCanvasResize || !sceneReady)
        : (!shown || sceneDirty || blurDirty || presentDirty || needsCanvasResize || (wantSceneTick && now - lastDraw >= budget - 2) || (ptrActive && now - lastDraw >= budget - 2));

      var pending = false;
      try {
        if (mustDraw) {
          var forceStage1 = !layout.isResizing && (sceneDirty || ptrActive || wantSceneTick);
          lastDraw = now;
          pending = !draw(now, forceStage1);
        }
      } catch (e) {
        stopLoop();
        self.postMessage({ type: 'error', reason: e && e.message ? String(e.message) : String(e), fatal: true });
        return;
      }

      if (pending) {
        schedule();
        return;
      }
      if (paused) {
        running = false;
        return;
      }
      if (layout.isResizing) {
        if (transActive || presentDirty || needsCanvasResize) schedule();
        else running = false;
        return;
      }
      if (activeAnim || sceneDirty || blurDirty || presentDirty) {
        if (transActive) schedule();
        else scheduleIdle(Math.max(12, cfg.activeMs - 12));
        return;
      }
      if (!wantSceneTick) {
        // Static / staticIdle / reducedMotion / dynamic=off: stop loop completely (0% GPU at rest!).
        running = false;
        return;
      }
      scheduleIdle(cfg.idleMs);
    }

    function dispose() {
      disposed = true;
      stopLoop();
      stopPainting();
      drawings.forEach(dropDrawing);
      drawings.clear();
      if (gl) {
        if (prepass && typeof prepass.release === 'function') {
          try { prepass.release(gl); } catch (e) {}
        }
        core.disposeGlBag(gl, {
          textures: textures,
          bakeCache: bakeCache,
          bakePrograms: bakePrograms,
          targets: [staticTarget, sceneTarget],
          blurPair: blurPair,
          programs: [programs, staticPrograms],
          programList: [blurProgram, presentProgram].concat(Array.from(ahead.values())),
          packHolder: livePackHolder,
          vbo: vbo,
          vao: vao,
          loseContext: true
        });
        textures = Object.create(null);
        bakeCache = Object.create(null);
        bakePrograms = Object.create(null);
        ahead.clear();
        for (var m in programs) delete programs[m];
        for (var sm in staticPrograms) delete staticPrograms[sm];
        staticTarget = null;
        sceneTarget = null;
        blurPair = null;
        blurProgram = null;
        presentProgram = null;
      }
      gl = null;
      canvas = null;
      vao = null;
      vbo = null;
      try { self.postMessage({ type: 'disposed' }); } catch (e) {}
      try { self.close(); } catch (e) {}
    }

    function applyLayoutMsg(l) {
      if (!l) return;
      var prevCw = layout.cw;
      var prevCh = layout.ch;
      var prevResizing = layout.isResizing;
      if (typeof l.winW === 'number' && l.winW > 0) layout.winW = l.winW;
      if (typeof l.winH === 'number' && l.winH > 0) layout.winH = l.winH;
      if (typeof l.cw === 'number' && l.cw > 0) layout.cw = Math.max(1, l.cw | 0);
      if (typeof l.ch === 'number' && l.ch > 0) layout.ch = Math.max(1, l.ch | 0);
      if (typeof l.dpr === 'number' && l.dpr > 0) layout.dpr = l.dpr;
      if (typeof l.view === 'string') layout.view = l.view;
      if (Array.isArray(l.mainRect) && l.mainRect.length === 4) layout.mainRect = l.mainRect;
      if (Array.isArray(l.mainRad) && l.mainRad.length === 4) layout.mainRad = l.mainRad;
      if (Array.isArray(l.sideRect) && l.sideRect.length === 4) layout.sideRect = l.sideRect;
      if (Array.isArray(l.sideRad) && l.sideRad.length === 4) layout.sideRad = l.sideRad;
      if (Array.isArray(l.chatCol) && l.chatCol.length === 2) layout.chatCol = l.chatCol;
      if (Array.isArray(l.hole0) && l.hole0.length === 4) layout.hole0 = l.hole0;
      if (Array.isArray(l.hole0Rad) && l.hole0Rad.length === 4) layout.hole0Rad = l.hole0Rad;
      if (Array.isArray(l.hole1) && l.hole1.length === 4) layout.hole1 = l.hole1;
      if (Array.isArray(l.hole1Rad) && l.hole1Rad.length === 4) layout.hole1Rad = l.hole1Rad;
      layout.isResizing = Boolean(l.isResizing);

      if (layout.cw !== prevCw || layout.ch !== prevCh) {
        needsCanvasResize = true;
      }
      // Only trigger sceneFbo reallocation when NOT actively dragging (or on settle after drag finishes).
      if (!layout.isResizing) {
        var want = computeTargetSceneDims();
        if (!sceneReady || Math.abs(want.w - sceneW) / Math.max(1, sceneW) > 0.04 || Math.abs(want.h - sceneH) / Math.max(1, sceneH) > 0.04 || prevResizing) {
          if (want.w !== sceneW || want.h !== sceneH) {
            needsSceneResize = true;
            sceneDirty = true;
          }
        }
        if (prevResizing) lastDraw = 0;
      }
      presentDirty = true;
    }

    function applyPrefsMsg(p) {
      if (!p || typeof p !== 'object') return;
      var prevDyn = prefs.dynamic;
      var prevInt = prefs.interactive;
      var prevBlur = prefs.ambientBlur;
      var prevChromeBlur = prefs.chromeBlur;
      var prevClean = prefs.cleanChat;
      var prevStyle = prefs.style;
      if (typeof p.dynamic === 'boolean') prefs.dynamic = p.dynamic;
      if (typeof p.interactive === 'boolean') prefs.interactive = p.interactive;
      if (typeof p.style === 'string') prefs.style = p.style;
      if (typeof p.cleanChat === 'boolean') prefs.cleanChat = p.cleanChat;
      if (typeof p.chrome === 'number') prefs.chrome = p.chrome;
      if (typeof p.chromeEnd === 'number') prefs.chromeEnd = p.chromeEnd;
      if (typeof p.chromeBlur === 'number') prefs.chromeBlur = p.chromeBlur;
      if (typeof p.chatCore === 'number') prefs.chatCore = p.chatCore;
      if (typeof p.chatEdge === 'number') prefs.chatEdge = p.chatEdge;
      if (typeof p.chatFeather === 'number') prefs.chatFeather = p.chatFeather;
      if (typeof p.ambientBlur === 'number') prefs.ambientBlur = p.ambientBlur;
      if (typeof p.edgeReveal === 'number') prefs.edgeReveal = p.edgeReveal;
      if (typeof p.sidePanel === 'number') prefs.sidePanel = p.sidePanel;
      if (Array.isArray(p.bgColor) && p.bgColor.length === 3) prefs.bgColor = p.bgColor;
      if (Array.isArray(p.shellColor) && p.shellColor.length === 3) prefs.shellColor = p.shellColor;
      if (typeof p.reducedMotion === 'boolean') reducedMotion = p.reducedMotion;
      if (typeof p.quality === 'number' && p.quality !== cfg.quality) {
        cfg.quality = p.quality;
        sceneDirty = true;
        if (hasStaticPass(mode, gl)) needsStaticBake = true;
      }
      if (typeof p.sceneMaxPx === 'number' && p.sceneMaxPx !== cfg.sceneMaxPx) {
        cfg.sceneMaxPx = p.sceneMaxPx;
        needsSceneResize = true;
        sceneDirty = true;
      }
      if (typeof p.idleMs === 'number' && p.idleMs > 0) cfg.idleMs = p.idleMs;
      if (typeof p.activeMs === 'number' && p.activeMs > 0) cfg.activeMs = p.activeMs;
      if (typeof p.staticScale === 'number' && p.staticScale > 0 && p.staticScale <= 1) cfg.staticScale = p.staticScale;

      if (prefs.dynamic !== prevDyn || prefs.interactive !== prevInt || prefs.cleanChat !== prevClean) {
        sceneDirty = true;
      }
      if (prefs.ambientBlur !== prevBlur || prefs.chromeBlur !== prevChromeBlur || prefs.style !== prevStyle) {
        blurDirty = true;
      }
      presentDirty = true;
    }

    let frameRevision = 0;
    function applyDrawing(msg) {
      frameRevision = msg.revision;
      const drawing = msg.drawing ? drawings.get(msg.drawing) : null;
      if (!drawing) {
        applyTextures(msg.textures, msg.uni || {});
        return;
      }
      drawings.delete(msg.drawing);
      useTextures(drawing.uploaded);
      drawing.uploaded = null;
      closeTexDescs(drawing.tex);
      drawing.tex = null;
      applyTextures(null, drawing.uni || {});
    }

    self.onmessage = function (ev) {
      var msg = ev && ev.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'dispose') {
        dispose();
        return;
      }
      if (disposed) {
        closeTexDescs(msg.textures);
        if (msg.data && msg.data.bitmap) closeBitmap(msg.data.bitmap);
        return;
      }
      // The context opens before the textures are painted, so the shaders can compile in the meantime.
      if (msg.type === 'open') {
        VS = msg.vs || core.VS;
        PACK_VS = msg.packVs || VS;
        HEAD = msg.head || core.HEAD;
        PACK_FS = msg.packFs || core.PACK_FS;
        BLUR_FS = msg.blurFs || core.BLUR_FS;
        PRESENT_FS = msg.presentFs || core.PRESENT_FS;
        cfg.quality = typeof msg.quality === 'number' ? msg.quality : 2;
        canvas = msg.canvas;
        try {
          gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
        } catch (e) { gl = null; }
        if (!gl) {
          self.postMessage({ type: 'error', reason: 'webgl2-unavailable', fatal: true });
          return;
        }
        if (typeof canvas.addEventListener === 'function') {
          canvas.addEventListener('webglcontextlost', function (e) {
            try { e.preventDefault(); } catch (err) {}
            stopLoop();
            self.postMessage({ type: 'contextLost' });
          }, false);
        }
        var quad = core.createQuadVao(gl);
        vao = quad.vao;
        vbo = quad.vbo;
        try { parallelExt = gl.getExtension('KHR_parallel_shader_compile'); } catch (e) { parallelExt = null; }
        staticFloatOk = core.supportsStaticFloat(gl);
        linkCompositor();
        return;
      }
      if (!gl) {
        closeTexDescs(msg.textures);
        if (msg.data && msg.data.bitmap) closeBitmap(msg.data.bitmap);
        return;
      }
      if (msg.type === 'warm') {
        // Only starts the compile. The switch to this mode picks up the finished programs.
        if (!gl.isContextLost()) compileAhead(msg.mode, msg.shaders);
        return;
      }
      if (msg.type === 'prepare') {
        prepareDrawing(msg);
        return;
      }
      if (msg.type === 'init') {
        cfg.premultiplyAlpha = Boolean(msg.premultiplyAlpha);
        cfg.staticIdle = Boolean(msg.staticIdle);
        cfg.staticScale = typeof msg.staticScale === 'number' && msg.staticScale > 0 && msg.staticScale <= 1 ? msg.staticScale : 1;
        cfg.idleMs = typeof msg.idleMs === 'number' && msg.idleMs > 0 ? msg.idleMs : 100;
        cfg.activeMs = typeof msg.activeMs === 'number' && msg.activeMs > 0 ? msg.activeMs : 24;
        cfg.pointerLiveMs = typeof msg.pointerLiveMs === 'number' && msg.pointerLiveMs > 0 ? msg.pointerLiveMs : 900;
        cfg.timeOffset = typeof msg.timeOffset === 'number' ? msg.timeOffset : 0;
        cfg.artTime = typeof msg.artTime === 'number' ? msg.artTime : null;
        cfg.quality = typeof msg.quality === 'number' ? msg.quality : 2;
        if (typeof msg.sceneMaxPx === 'number' && msg.sceneMaxPx > 0) cfg.sceneMaxPx = msg.sceneMaxPx;
        if (msg.framing) {
          if (typeof msg.framing.minAspect === 'number') cfg.minAspect = msg.framing.minAspect;
          if (typeof msg.framing.maxAspect === 'number') cfg.maxAspect = msg.framing.maxAspect;
          if (typeof msg.framing.focalX === 'number') cfg.focalX = msg.framing.focalX;
          if (typeof msg.framing.focalY === 'number') cfg.focalY = msg.framing.focalY;
        }
        mode = msg.mode === 'dark' ? 'dark' : 'light';
        reducedMotion = Boolean(msg.reducedMotion);
        paused = Boolean(msg.paused);
        shaders[mode] = msg.shaders || {};
        applyLayoutMsg(msg.layout);
        applyPrefsMsg(msg.prefs);
        viewInitialized = false;
        needsCanvasResize = true;
        needsSceneResize = true;
        applyDrawing(msg);
        self.postMessage({ type: 'ready' });
        if (!paused) startLoop();
        return;
      }
      if (msg.type === 'pointer') {
        if (!prefs.interactive || reducedMotion || layout.isResizing) return;
        ptr.tx = msg.tx;
        ptr.ty = msg.ty;
        ptr.last = clock();
        if (!paused) {
          if (!running) startLoop();
          else if (idleTimerId) schedule();
        }
      } else if (msg.type === 'layout') {
        applyLayoutMsg(msg.layout);
        if (!paused) {
          if (!running) startLoop();
          else if (idleTimerId) schedule();
        }
      } else if (msg.type === 'prefs') {
        applyPrefsMsg(msg.prefs);
        if (!paused) {
          lastDraw = 0;
          if (!running) startLoop();
          else if (idleTimerId) schedule();
        }
      } else if (msg.type === 'aux') {
        if (prepass && typeof prepass.onAux === 'function') {
          try { prepass.onAux(gl, msg.data); } catch (e) {}
        }
        if (msg.data && msg.data.bitmap) closeBitmap(msg.data.bitmap);
        sceneDirty = true;
        presentDirty = true;
        if (!paused) {
          if (!running) startLoop();
          else if (idleTimerId) schedule();
        }
      } else if (msg.type === 'pause') {
        paused = true;
        stopLoop();
      } else if (msg.type === 'resume') {
        paused = false;
        if (typeof msg.reducedMotion === 'boolean') reducedMotion = msg.reducedMotion;
        if (msg.resetShown) shown = false;
        if (msg.forceDraw) {
          presentDirty = true;
          lastDraw = 0;
        }
        if (!running || msg.forceDraw || !shown || sceneDirty || blurDirty || presentDirty) startLoop();
      } else if (msg.type === 'mode') {
        mode = msg.mode === 'dark' ? 'dark' : 'light';
        applyLayoutMsg(msg.layout);
        applyPrefsMsg(msg.prefs);
        if (msg.shaders) {
          var prevSh = shaders[mode];
          var shChanged = !prevSh || prevSh.frag !== msg.shaders.frag || prevSh.liveFrag !== msg.shaders.liveFrag || prevSh.staticFrag !== msg.shaders.staticFrag;
          shaders[mode] = msg.shaders;
          if (shChanged) {
            if (programs[mode]) { core.deleteEntry(gl, programs[mode]); delete programs[mode]; }
            if (staticPrograms[mode]) { core.deleteEntry(gl, staticPrograms[mode]); delete staticPrograms[mode]; }
          }
        }
        shown = false;
        needsSceneResize = true;
        applyDrawing(msg);
        lastDraw = 0;
        if (!paused || msg.forceFirstFrame) {
          paused = false;
          startLoop();
        }
      }
    };
  }

  function agBuildWorkerSource(prepassFn, hook) {
    var factorySrc = typeof prepassFn === 'function' ? prepassFn.toString() : 'null';
    const args = [factorySrc, AG_SCENE_GL.workerSource()];
    if (hook) args.push(Function.prototype.toString.call(hook));
    return '(' + agSceneWorkerMain.toString() + ')(' + args.join(',\n') + ');';
  }
