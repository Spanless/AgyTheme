  // ============================================================
  // Scene drawing that runs off the page
  // ============================================================
  // Linking a scene's shaders and uploading its textures can block for most of a second, so both cores below run in
  // a worker. Studio runs the same code on the page only when a worker cannot start or a hook needs the DOM.
  // Everything here is sent to the worker as text: each function may use only its arguments and globals.
  //
  // A core is { canvas, meta, draw(request) -> 'done' | 'pending' | 'failed', dispose() }.

  // Draws one theme's scene. request: { mode, w, h, clean, warm } for a still picture, or
  // { mode, w, h, live: true, elapsed, mx, my, act } for one frame of the hover preview.
  function agStudioSceneCore(env) {
    const CANON_W = 960;
    const CANON_H = 600;
    const id = env.id;
    const glCore = env.glCore;
    const doc = env.doc;
    const quality = env.prefs.quality;
    const kit = Object.assign(glCore.createKit(doc), env.prefs);
    const canvas = doc.createElement('canvas');
    const disposers = Object.create(null);
    const programs = Object.create(null);
    const programBySrc = Object.create(null);
    const built = Object.create(null);
    const statics = Object.create(null);
    const bakes = Object.create(null);
    const bakePrograms = Object.create(null);
    const packHolder = { entry: null };
    let lastMode = '';
    let disposed = false;

    canvas.width = CANON_W;
    canvas.height = CANON_H;
    const g = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'low-power'
    });
    if (!g) throw new Error('WebGL2 unavailable');
    canvas.addEventListener('webglcontextlost', (e) => {
      if (!disposed) env.onEvent({ type: 'lost' });
      e.preventDefault();
    });
    const parallelExt = g.getExtension('KHR_parallel_shader_compile');
    let staticFloatOk = glCore.supportsStaticFloat(g);
    const quad = glCore.createQuadVao(g);
    const vao = quad.vao;
    const vbo = quad.vbo;

    let spec = null;
    const hookApi = {
      isMounted: () => !disposed,
      requestSync(mode) {
        if (!disposed) env.onEvent({ type: 'sync', mode: mode === 'dark' || mode === 'light' ? mode : '' });
      },
      mount() {},
      unmount() {},
      setMode: (mode) => syncMode(mode),
      sync() {}
    };
    env.factory({
      id,
      root: doc.documentElement,
      mode: env.mode,
      isPluginFrame: true,
      blobUrl: (u) => u,
      setVar() {},
      removeVar() {},
      registerDisposer(key, fn) {
        if (typeof key === 'string' && key && typeof fn === 'function') disposers[key] = fn;
      },
      createLiveScene(_ctx, sceneSpec) {
        spec = sceneSpec || null;
        return hookApi;
      }
    });
    syncMode(env.mode);

    function syncMode(mode) {
      const m = mode === 'dark' ? 'dark' : 'light';
      if (!spec || lastMode === m) return;
      lastMode = m;
      if (typeof spec.onMode === 'function') {
        try { spec.onMode(m, hookApi); } catch (e) {}
      }
    }

    function source(kind, mode) {
      return typeof spec[kind] === 'function' ? spec[kind](mode, quality) || '' : '';
    }

    function samplersOf(frag) {
      const out = [];
      const re = /uniform\s+sampler2D\s+([A-Za-z_]\w*)/g;
      let m;
      while ((m = re.exec(frag)) !== null) {
        if (m[1] !== 'uStatic' && out.indexOf(m[1]) < 0) out.push(m[1]);
      }
      return out;
    }

    function programFor(kind, mode) {
      const key = kind + ':' + mode;
      if (!programs[key]) {
        const frag = source(kind, mode);
        if (!frag) return null;
        let entry = programBySrc[frag];
        if (!entry) {
          entry = programBySrc[frag] = glCore.linkProgram(g, frag);
          if (entry) entry.samplers = samplersOf(frag);
        }
        programs[key] = entry;
      }
      return programs[key];
    }

    function ready(entry) {
      if (!entry || entry.failed) return false;
      try {
        return glCore.programReady(g, entry, parallelExt);
      } catch (e) {
        entry.failed = true;
        return false;
      }
    }

    // Builds procedural canvases once per mode at canonical 16:10 stage resolution, uploads them
    // to WebGL textures, and releases CPU-side 2D canvas buffers immediately.
    function ensureBuiltMode(mode) {
      if (built[mode]) return built[mode];
      const data = typeof spec.build === 'function' ? spec.build(CANON_W, CANON_H, 1, mode, kit) || {} : {};
      const rawTex = data.tex || {};
      const hasTex = Object.create(null);
      const textures = Object.create(null);
      const premul = Boolean(spec.premultiplyAlpha);
      for (const name of Object.keys(rawTex)) {
        if (!rawTex[name]) continue;
        hasTex[name] = true;
        textures[name] = glCore.uploadTo(g, vao, packHolder, rawTex[name], premul);
      }
      glCore.releaseTexSources(rawTex);
      const rec = { uni: data.uni || {}, hasTex, textures };
      built[mode] = rec;
      return rec;
    }

    // A prepass is needed when the shader reads a texture that build() does not make.
    function usesPrepass(mode, split, entry, modeRec) {
      if (typeof spec.prepass !== 'function' || !entry.samplers || entry.samplers.length === 0) return false;
      if (modeRec) return entry.samplers.some((name) => !modeRec.hasTex[name]);
      if (split || typeof spec.liveFragment !== 'function' || entry.samplers.length > 1) return true;
      return samplersOf(source('liveFragment', mode)).every((name) => entry.samplers.indexOf(name) >= 0);
    }

    function bakeTextures(mode) {
      const list = typeof spec.gpuBakes === 'function' ? spec.gpuBakes(mode, quality) : null;
      return glCore.bakeGpuList(g, vao, list, bakes, bakePrograms, parallelExt);
    }

    function staticTexture(mode, staticEntry, modeRec, w, h) {
      const hit = statics[mode];
      if (hit && hit.tex && hit.w === w && hit.h === h) return hit.tex;
      const time = typeof spec.artTime === 'number' ? spec.artTime : spec.timeOffset || 0;
      const target = glCore.bakeStaticPass(
        g,
        vao,
        staticEntry,
        hit,
        w,
        h,
        { time, dpr: 1, dark: mode === 'dark', quality },
        modeRec.uni,
        [modeRec.textures],
        false
      );
      if (!target) {
        delete statics[mode];
        staticFloatOk = false;
        return null;
      }
      statics[mode] = target;
      return target.tex;
    }

    function draw(req) {
      if (!spec) return 'failed';
      const mode = req.mode === 'dark' ? 'dark' : 'light';
      const w = req.w;
      const h = req.h;
      syncMode(mode);
      if (req.warm) programFor('fragment', req.warm);

      // A still picture uses the one-pass shader: half the compile time and no float target.
      const split = Boolean(
        req.live && staticFloatOk && source('staticFragment', mode) && source('liveFragment', mode)
      );
      let staticEntry = null;
      if (split) {
        staticEntry = programFor('staticFragment', mode);
        if (!staticEntry || staticEntry.failed) {
          staticFloatOk = false;
          return 'pending';
        }
      }
      const entry = programFor(split ? 'liveFragment' : 'fragment', mode);
      if (!entry || entry.failed) return 'failed';

      const hasBakes = typeof spec.gpuBakes === 'function';
      const baked = bakeTextures(mode);
      if (baked === false) return 'pending';
      const cachedRec = built[mode] || null;
      if (!hasBakes && typeof spec.warmup === 'function' && usesPrepass(mode, split, entry, cachedRec)) {
        try { spec.warmup(g, mode, quality); } catch (e) {}
      }
      if (split && !ready(staticEntry)) return 'pending';
      if (!ready(entry)) return entry.failed ? 'failed' : 'pending';

      const artTime = typeof spec.artTime === 'number' ? spec.artTime : 24 + (spec.timeOffset || 0);
      const frame = req.live
        ? { time: artTime + req.elapsed, mx: req.mx, my: req.my, act: req.act }
        : { time: artTime, mx: 0.5, my: 0.5, act: 0 };
      const modeRec = ensureBuiltMode(mode);
      let extra = null;
      if (!hasBakes && usesPrepass(mode, split, entry, modeRec)) {
        extra = spec.prepass(g, {
          mode,
          w,
          h,
          dpr: 1,
          time: frame.time,
          mouse: { x: frame.mx, y: frame.my },
          act: frame.act,
          still: !req.live,
          offscreen: split ? false : !req.live,
          quality,
          poetryAlpha: req.clean ? 0 : 1
        });
        if (extra === false) return 'pending';
        if (extra) g.bindFramebuffer(g.FRAMEBUFFER, null);
      }

      let splitSource = null;
      if (split) {
        const tex = staticTexture(mode, staticEntry, modeRec, w, h);
        if (!tex) return 'pending';
        splitSource = [['uStatic', tex]];
      }

      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      g.bindFramebuffer(g.FRAMEBUFFER, null);
      g.viewport(0, 0, w, h);
      g.useProgram(entry.p);
      g.bindVertexArray(vao);
      glCore.bindScenePass(
        g,
        entry,
        {
          w,
          h,
          time: frame.time,
          dpr: 1,
          mx: frame.mx,
          my: frame.my,
          act: frame.act,
          dark: mode === 'dark',
          quality
        },
        modeRec.uni,
        [splitSource, modeRec.textures, baked, extra]
      );
      g.drawArrays(g.TRIANGLES, 0, 3);
      g.activeTexture(g.TEXTURE0);
      return 'done';
    }

    return {
      canvas,
      meta: {
        scene: Boolean(spec),
        clean: Boolean(spec && typeof spec.prepass === 'function'),
        framing: (spec && spec.framing) || null
      },
      draw,
      dispose() {
        disposed = true;
        const helpers = {
          revoke(u) { if (typeof u === 'string' && u.indexOf('blob:') === 0) URL.revokeObjectURL(u); },
          zeroCanvas(c) { if (c && typeof c.width === 'number') { c.width = 0; c.height = 0; } }
        };
        for (const key of Object.keys(disposers)) {
          try { disposers[key](helpers); } catch (e) {}
        }
        if (spec && typeof spec.release === 'function') {
          try { spec.release(g); } catch (e) {}
        }
        const uploadedList = [];
        for (const m of Object.keys(built)) {
          const map = built[m] && built[m].textures;
          if (map) {
            for (const k of Object.keys(map)) uploadedList.push(map[k]);
          }
          delete built[m];
        }
        const staticTargets = Object.keys(statics).map((m) => statics[m]);
        glCore.disposeGlBag(g, {
          textureList: uploadedList,
          bakeCache: bakes,
          bakePrograms,
          targets: staticTargets,
          programs: [programBySrc],
          packHolder,
          vbo,
          vao,
          loseContext: true
        });
      }
    };
  }

  // Draws the Settings backdrop preview with the blur and veil shaders of the live window.
  // request: { w, h, source?, sourceKey, opts, framing }; source is sent once per picture.
  function agStudioPreviewCore(env) {
    const glCore = env.glCore;
    const doc = env.doc;
    const canvas = doc.createElement('canvas');
    const packHolder = { entry: null };
    canvas.width = 640;
    canvas.height = 400;
    const g = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false });
    if (!g) throw new Error('WebGL2 unavailable');
    canvas.addEventListener('webglcontextlost', () => env.onEvent({ type: 'lost' }));
    const parallelExt = g.getExtension('KHR_parallel_shader_compile');
    const quad = glCore.createQuadVao(g);
    const vao = quad.vao;
    const vbo = quad.vbo;
    const blurProg = glCore.linkRaw(g, glCore.PACK_VS, glCore.BLUR_FS);
    const presentProg = glCore.linkRaw(g, glCore.PACK_VS, glCore.PRESENT_FS);
    let src = null;
    let blurPair = null;
    let blurKey = '';

    // Pixel-store flips do not apply to an ImageBitmap, so it goes through a 2D canvas first.
    function setSource(picture, key) {
      const w = picture.width;
      const h = picture.height;
      const flat = doc.createElement('canvas');
      flat.width = w;
      flat.height = h;
      flat.getContext('2d').drawImage(picture, 0, 0);
      if (typeof picture.close === 'function') picture.close();
      if (src) g.deleteTexture(src.tex);
      const tex = glCore.uploadTo(g, vao, packHolder, flat, false);
      flat.width = 0;
      flat.height = 0;
      src = { tex, w, h, key };
      blurKey = '';
    }

    function blur(px, winW) {
      blurPair = glCore.ensureBlurPair(g, blurPair, src.w, src.h);
      if (!blurPair) return null;
      const key = src.key + ':' + px + ':' + winW + ':' + blurPair.w + 'x' + blurPair.h;
      if (blurKey === key) return blurPair.b.tex;
      const outTex = glCore.runSeparableBlur(g, vao, blurProg, blurPair, src.tex, px, winW);
      if (outTex) blurKey = key;
      return outTex;
    }

    function draw(req) {
      if (req.source) {
        setSource(req.source, req.sourceKey);
        req.source = null;
      }
      if (!src) return 'failed';
      if (!glCore.programReady(g, blurProg, parallelExt) || !glCore.programReady(g, presentProg, parallelExt)) {
        return 'pending';
      }

      const o = req.opts;
      const num = (v, fallback) => (typeof v === 'number' ? v : fallback);
      const winW = o.winW || 1280;
      const winH = o.winH || 800;
      const flat = o.style === 'off' ? 1 : 0;
      const paneBlur = flat ? 0 : num(o.ambientBlur, 6);
      const chromeBlur = num(o.chromeBlur, 12);
      const px = Math.max(paneBlur, chromeBlur);
      const blurred = px > 0.5 ? blur(px, winW) : null;
      const mix = (v) => (blurred && v > 0.5 ? Math.max(0, Math.min(1, v / Math.max(1, px))) : 0);
      const focal = req.framing || {};

      if (canvas.width !== req.w || canvas.height !== req.h) {
        canvas.width = req.w;
        canvas.height = req.h;
      }
      g.bindFramebuffer(g.FRAMEBUFFER, null);
      g.viewport(0, 0, req.w, req.h);
      g.useProgram(presentProg.p);
      g.bindVertexArray(vao);
      glCore.bindPresentUniforms(g, presentProg, src.tex, blurred, {
        winW,
        winH,
        dpr: o.dpr || 2,
        sceneAspect: src.w / Math.max(1, src.h),
        focalX: num(focal.focalX, 0.5),
        focalY: num(focal.focalY, 0.5),
        mainRect: o.mainRect || [250, 64, 1006, 720],
        mainRad: o.mainRadius || 12,
        chatCol: o.chatCol || [753, 240],
        chatFeather: num(o.chatFeather, 0.8),
        edgeReveal: num(o.edgeReveal, 1),
        viewMix: [1, 0, flat, mix(chromeBlur)],
        veilAlpha: [num(o.chrome, 0.8), num(o.chromeEnd, 0.75), num(o.chatCore, 0.9), num(o.chatEdge, 0.5)],
        sideAlpha: o.sidePanel || 0.88,
        paneBlurMix: mix(paneBlur),
        bgColor: o.bgColor || [0.96, 0.95, 0.94],
        shellColor: o.shellColor || [0.93, 0.92, 0.91]
      });
      g.drawArrays(g.TRIANGLES, 0, 3);
      g.activeTexture(g.TEXTURE0);
      return 'done';
    }

    return {
      canvas,
      meta: null,
      draw,
      dispose() {
        glCore.disposeGlBag(g, {
          textureList: src ? [src.tex] : null,
          blurPair,
          programList: [blurProg, presentProg],
          packHolder,
          vbo,
          vao,
          loseContext: true
        });
        src = null;
        blurPair = null;
      }
    };
  }

  // Runs a core until each request is drawn. `post(message, picture)` hands results over.
  // A shader that is still compiling is asked again later; giving up is for hooks that wait on something forever.
  function agStudioSceneLoop(core, post) {
    const RETRY_MS = 16;
    const GIVE_UP_MS = 40000;
    let cancelled = false;
    let retryTimer = 0;
    function run(req) {
      const start = performance.now();
      (function step() {
        if (cancelled) return;
        let status;
        let reason = '';
        try {
          status = core.draw(req);
        } catch (e) {
          status = 'error';
          reason = String((e && e.message) || e);
        }
        if (cancelled) return;
        if (status === 'pending') {
          if (performance.now() - start < GIVE_UP_MS) {
            retryTimer = setTimeout(step, RETRY_MS);
            return;
          }
          status = 'error';
          reason = 'took too long';
        }
        post({ type: 'drawn', status, reason, meta: core.meta }, status === 'done' ? core.canvas : null);
      })();
    }
    run.cancel = () => {
      cancelled = true;
      clearTimeout(retryTimer);
    };
    return run;
  }

  // Worker entry. Hooks and the drawing library only ever ask the document for canvases and fonts.
  function agStudioWorkerMain(glFactory, coreFactory, loop, factory, init) {
    const doc = {
      defaultView: self,
      fonts: self.fonts,
      hidden: false,
      createElement(tag) {
        if (String(tag).toLowerCase() !== 'canvas') throw new Error('no DOM in a scene worker');
        const c = new OffscreenCanvas(1, 1);
        c.style = {};
        return c;
      }
    };
    doc.documentElement = {
      ownerDocument: doc,
      getAttribute: () => null,
      setAttribute() {},
      style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' }
    };
    self.window = self;
    self.document = doc;
    // Confirms Blob Worker script execution passed host CSP before any theme hook runs.
    self.postMessage({ type: 'ready' });
    let core;
    try {
      core = coreFactory(Object.assign({
        doc,
        factory,
        glCore: glFactory(),
        onEvent: (msg) => self.postMessage(msg)
      }, init));
    } catch (e) {
      const reason = String((e && e.message) || e);
      self.onmessage = () => self.postMessage({ type: 'drawn', status: 'error', reason });
      return;
    }
    const run = loop(core, (msg, canvas) => {
      msg.picture = canvas ? canvas.transferToImageBitmap() : null;
      self.postMessage(msg, msg.picture ? [msg.picture] : []);
    });
    self.onmessage = (e) => run(e.data);
  }

  // Starts a core, in a worker when possible. onEvent gets { type: 'ready' | 'sync' | 'lost', … }.
  // draw() takes one request at a time and answers with (status, picture, meta, reason, workerError); status 'error'
  // means this place cannot run it. The picture is only valid during the callback.
  function startSceneRunner(coreFactory, init, hook, onEvent, onPage) {
    const glCore = window.__AG_LIVE_SCENE_CORE__;
    let done = null;
    let worker = null;
    let url = '';
    let watchdog = 0;
    let run = null;
    let core = null;
    let stopped = false;

    function releaseUrl() {
      if (url) URL.revokeObjectURL(url);
      url = '';
    }

    function finish(msg, picture) {
      clearTimeout(watchdog);
      const cb = done;
      done = null;
      if (cb && !stopped) {
        try { cb(msg.status, picture, msg.meta, msg.reason, Boolean(msg.workerError)); } catch (e) {}
      }
      if (picture && typeof picture.close === 'function') picture.close();
    }

    if (!onPage) {
      const parts = [glCore.workerSource(), coreFactory, agStudioSceneLoop, hook ? hook.source : 'null', JSON.stringify(init)];
      url = URL.createObjectURL(new Blob(['(' + agStudioWorkerMain + ')(' + parts.join(',\n') + ');'], { type: 'text/javascript' }));
      try {
        worker = new Worker(url);
      } catch (e) {
        releaseUrl();
        throw e;
      }
      worker.onmessage = (e) => {
        releaseUrl();
        const msg = e.data;
        if (stopped) {
          if (msg && msg.picture) msg.picture.close();
        } else if (msg && msg.type === 'ready') {
          onEvent(msg);
        } else if (msg && msg.type === 'drawn') {
          finish(msg, msg.picture);
        } else if (msg) {
          onEvent(msg);
        }
      };
      worker.onerror = worker.onmessageerror = (e) => {
        releaseUrl();
        if (e && typeof e.preventDefault === 'function') e.preventDefault();
        if (done) finish({ status: 'error', reason: (e && e.message) || 'worker failed', workerError: true }, null);
        else if (!stopped) onEvent({ type: 'lost', workerError: true });
      };
    }

    return {
      onPage: Boolean(onPage),
      get busy() { return Boolean(done); },
      draw(req, transfer, cb) {
        done = cb;
        if (worker) {
          // The worker's own retry limit cannot fire if the worker stops responding.
          watchdog = setTimeout(() => {
            worker.terminate();
            onEvent({ type: 'lost' });
          }, 45000);
          try {
            worker.postMessage(req, transfer || []);
          } catch (e) {
            if (req.source && req.source.close) req.source.close();
            finish({ status: 'error', reason: String(e) }, null);
          }
          return;
        }
        setTimeout(() => {
          if (stopped) return;
          try {
            if (!run) {
              core = coreFactory(Object.assign({ doc: document, glCore, onEvent, factory: hook && hook.compile() }, init));
              run = agStudioSceneLoop(core, finish);
            }
          } catch (e) {
            finish({ status: 'error', reason: String((e && e.message) || e) }, null);
            return;
          }
          run(req);
        }, 0);
      },
      stop() {
        if (stopped) return;
        stopped = true;
        done = null;
        if (run) run.cancel();
        clearTimeout(watchdog);
        releaseUrl();
        if (worker) worker.terminate();
        if (core) core.dispose();
      }
    };
  }
