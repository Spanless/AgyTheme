  // Shared WebGL2 home-scene engine for theme hooks. Registers itself on AG_THEME_SDK before 90-tail.js mounts hooks.
  // Renders inside a Blob Worker via OffscreenCanvas when supported, with transparent fallback to main-thread WebGL2.
  // Images handed to CSS through custom properties go in as short blob: URLs to avoid base64 re-tokenisation.
  function agBlobUrl(dataUrl, win) {
    if (!dataUrl || dataUrl.indexOf('data:') !== 0 || !win || !win.URL || typeof win.URL.createObjectURL !== 'function' ||
        typeof win.Blob !== 'function' || typeof win.atob !== 'function') return dataUrl;
    const cache = win.__agBlobUrls || (win.__agBlobUrls = new Map());
    const hit = cache.get(dataUrl);
    if (hit) return hit;
    try {
      const comma = dataUrl.indexOf(',');
      const bin = win.atob(dataUrl.slice(comma + 1));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const url = win.URL.createObjectURL(new win.Blob([bytes], { type: dataUrl.slice(5, comma).split(';')[0] }));
      cache.set(dataUrl, url);
      return url;
    } catch (e) {
      return dataUrl;
    }
  }

  // Self-contained dedicated Worker entry serialized into a Blob URL (must not close over outer variables).
  function agSceneWorkerMain() {
    var canvas = null;
    var gl = null;
    var vao = null;
    var vbo = null;
    var parallelExt = null;
    var staticFloatOk = false;
    var staticFbo = null;
    var staticTex = null;
    var staticW = 0;
    var staticH = 0;
    var programs = Object.create(null);
    var staticPrograms = Object.create(null);
    var shaders = Object.create(null);
    var textures = Object.create(null);
    var uni = Object.create(null);
    var livePackHolder = { entry: null };

    var VS = '';
    var PACK_VS = '';
    var HEAD = '';
    var PACK_FS = '';
    var cfg = {
      premultiplyAlpha: false,
      staticIdle: false,
      staticScale: 1,
      idleMs: 66,
      activeMs: 24,
      pointerLiveMs: 900,
      timeOffset: 0,
      artTime: null,
      quality: 2
    };

    var mode = 'light';
    var cw = 0;
    var ch = 0;
    var fullW = 0;
    var fullH = 0;
    var viewU = 0;
    var viewV = 0;
    var viewDu = 1;
    var viewDv = 1;
    var dpr = 1;
    var needsResize = false;
    var needsStaticBake = false;
    var shown = false;
    var paused = false;
    var stillOnly = false;
    var disposed = false;
    var running = false;
    var rafId = 0;
    var idleTimerId = 0;
    var lastDraw = 0;
    var lastTick = 0;
    var t0 = 0;
    var drawCount = 0;
    var act = 0;
    var ptr = { tx: 0.5, ty: 0.5, x: 0.5, y: 0.5, last: -1e9 };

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

    function closeBitmap(bm) {
      try { if (bm && typeof bm.close === 'function') bm.close(); } catch (e) {}
    }

    function closeTexDescs(map) {
      if (!map) return;
      for (var k in map) {
        var d = map[k];
        if (!d) continue;
        if (d.bitmap) closeBitmap(d.bitmap);
        if (Array.isArray(d.bitmaps)) {
          for (var i = 0; i < d.bitmaps.length; i++) closeBitmap(d.bitmaps[i]);
        }
      }
    }

    function supportsFbo(g) {
      return Boolean(
        g &&
        typeof g.createFramebuffer === 'function' &&
        typeof g.bindFramebuffer === 'function' &&
        typeof g.framebufferTexture2D === 'function' &&
        typeof g.deleteFramebuffer === 'function'
      );
    }

    function hasStaticPass(m, g) {
      var sh = shaders[m];
      return Boolean(staticFloatOk && sh && sh.staticFrag && supportsFbo(g));
    }

    function compile(g, type, src) {
      var s = g.createShader(type);
      g.shaderSource(s, src);
      g.compileShader(s);
      return s;
    }

    function linkProgram(g, fragSrc) {
      var p = g.createProgram();
      var vs = compile(g, g.VERTEX_SHADER, VS);
      var fs = compile(g, g.FRAGMENT_SHADER, HEAD + fragSrc);
      g.attachShader(p, vs);
      g.attachShader(p, fs);
      g.bindAttribLocation(p, 0, 'p');
      g.linkProgram(p);
      return { p: p, loc: Object.create(null), vs: vs, fs: fs };
    }

    function programReady(g, entry, ext) {
      if (!entry.vs) return true;
      if (ext && !g.getProgramParameter(entry.p, ext.COMPLETION_STATUS_KHR)) return false;
      var ok = g.getProgramParameter(entry.p, g.LINK_STATUS);
      var log = '';
      if (!ok) {
        log = (g.getShaderParameter(entry.fs, g.COMPILE_STATUS) ? '' : 'shader: ' + g.getShaderInfoLog(entry.fs)) ||
          (g.getShaderParameter(entry.vs, g.COMPILE_STATUS) ? '' : 'shader: ' + g.getShaderInfoLog(entry.vs)) ||
          'link: ' + g.getProgramInfoLog(entry.p);
      }
      g.deleteShader(entry.vs);
      g.deleteShader(entry.fs);
      entry.vs = entry.fs = null;
      if (!ok) throw new Error('agytheme scene ' + log);
      return true;
    }

    function programFor(m) {
      if (programs[m]) return programs[m];
      var sh = shaders[m];
      var useStatic = hasStaticPass(m, gl);
      var src = useStatic && sh && sh.liveFrag ? sh.liveFrag : (sh ? sh.frag : '');
      programs[m] = linkProgram(gl, src);
      return programs[m];
    }

    function staticProgramFor(m) {
      if (staticPrograms[m]) return staticPrograms[m];
      var sh = shaders[m];
      staticPrograms[m] = linkProgram(gl, sh ? sh.staticFrag : '');
      return staticPrograms[m];
    }

    function uniformLoc(entry, name) {
      if (!(name in entry.loc)) entry.loc[name] = gl.getUniformLocation(entry.p, name);
      return entry.loc[name];
    }

    function deleteEntry(g, entry) {
      if (!g || !entry) return;
      try { g.deleteProgram(entry.p); } catch (e) {}
      try { if (entry.vs) g.deleteShader(entry.vs); } catch (e) {}
      try { if (entry.fs) g.deleteShader(entry.fs); } catch (e) {}
    }

    function freeTextures() {
      if (gl) {
        for (var k in textures) {
          try { gl.deleteTexture(textures[k]); } catch (e) {}
        }
      }
      textures = Object.create(null);
    }

    function freeStaticFbo() {
      if (gl) {
        if (staticTex) { try { gl.deleteTexture(staticTex); } catch (e) {} }
        if (staticFbo) { try { gl.deleteFramebuffer(staticFbo); } catch (e) {} }
      }
      staticTex = null;
      staticFbo = null;
      staticW = 0;
      staticH = 0;
    }

    // ImageBitmap textures already carry flipY/premultiplyAlpha from createImageBitmap; enabling UNPACK_* triggers
    // GL_INVALID_VALUE or vertical flip in Chromium Worker WebGL2.
    function uploadChannelBitmap(g, bm) {
      var t = g.createTexture();
      g.bindTexture(g.TEXTURE_2D, t);
      g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false);
      g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      g.texImage2D(g.TEXTURE_2D, 0, g.R8, g.RED, g.UNSIGNED_BYTE, bm);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
      return t;
    }

    function uploadPackedTo(g, quadVao, packHolder, desc) {
      function fallbackToBaseChannel() {
        for (var k = 1; k < desc.bitmaps.length; k++) closeBitmap(desc.bitmaps[k]);
        return uploadDescTo(g, quadVao, packHolder, { kind: 'bitmap', bitmap: desc.bitmaps[0], repeatX: desc.repeatX, repeatY: desc.repeatY });
      }
      if (!supportsFbo(g)) return fallbackToBaseChannel();
      if (!packHolder.entry) {
        var p = g.createProgram();
        var vs = compile(g, g.VERTEX_SHADER, PACK_VS);
        var fs = compile(g, g.FRAGMENT_SHADER, PACK_FS);
        g.attachShader(p, vs);
        g.attachShader(p, fs);
        g.bindAttribLocation(p, 0, 'p');
        g.linkProgram(p);
        var ok = g.getProgramParameter(p, g.LINK_STATUS);
        g.deleteShader(vs);
        g.deleteShader(fs);
        if (!ok) {
          try { g.deleteProgram(p); } catch (e) {}
          return fallbackToBaseChannel();
        }
        packHolder.entry = { p: p, loc: Object.create(null), vs: null, fs: null };
      }
      var pe = packHolder.entry;
      var w = Math.max(1, desc.w | 0);
      var h = Math.max(1, desc.h | 0);
      var outTex = g.createTexture();
      g.bindTexture(g.TEXTURE_2D, outTex);
      g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, w, h, 0, g.RGBA, g.UNSIGNED_BYTE, null);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, desc.repeatX ? g.REPEAT : g.CLAMP_TO_EDGE);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, desc.repeatY ? g.REPEAT : g.CLAMP_TO_EDGE);
      var fbo = g.createFramebuffer();
      g.bindFramebuffer(g.FRAMEBUFFER, fbo);
      g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, outTex, 0);
      if (typeof g.checkFramebufferStatus === 'function' && g.checkFramebufferStatus(g.FRAMEBUFFER) !== g.FRAMEBUFFER_COMPLETE) {
        g.bindFramebuffer(g.FRAMEBUFFER, null);
        try { g.deleteFramebuffer(fbo); } catch (e) {}
        try { g.deleteTexture(outTex); } catch (e) {}
        return fallbackToBaseChannel();
      }
      var temps = [];
      for (var i = 0; i < 4; i++) temps.push(uploadChannelBitmap(g, desc.bitmaps[i]));
      g.viewport(0, 0, w, h);
      g.useProgram(pe.p);
      g.bindVertexArray(quadVao);
      for (var j = 0; j < 4; j++) {
        g.activeTexture(g.TEXTURE0 + j);
        g.bindTexture(g.TEXTURE_2D, temps[j]);
        if (!(('u' + j) in pe.loc)) pe.loc['u' + j] = g.getUniformLocation(pe.p, 'u' + j);
        g.uniform1i(pe.loc['u' + j], j);
      }
      g.drawArrays(g.TRIANGLES, 0, 3);
      g.bindFramebuffer(g.FRAMEBUFFER, null);
      g.activeTexture(g.TEXTURE0);
      try { g.deleteFramebuffer(fbo); } catch (e) {}
      for (var m = 0; m < temps.length; m++) {
        try { g.deleteTexture(temps[m]); } catch (e) {}
      }
      for (var b = 0; b < desc.bitmaps.length; b++) closeBitmap(desc.bitmaps[b]);
      return outTex;
    }

    function uploadDescTo(g, quadVao, packHolder, desc) {
      if (desc.kind === 'pack') return uploadPackedTo(g, quadVao, packHolder, desc);
      var t = g.createTexture();
      g.bindTexture(g.TEXTURE_2D, t);
      if (desc.kind === 'r16f') {
        g.texImage2D(g.TEXTURE_2D, 0, g.R16F, desc.w, desc.h, 0, g.RED, g.FLOAT, desc.data);
      } else if (desc.kind === 'r8') {
        g.pixelStorei(g.UNPACK_ALIGNMENT, 1);
        g.texImage2D(g.TEXTURE_2D, 0, g.R8, desc.w, desc.h, 0, g.RED, g.UNSIGNED_BYTE, desc.data);
        g.pixelStorei(g.UNPACK_ALIGNMENT, 4);
      } else if (desc.kind === 'bitmap' && desc.bitmap) {
        g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false);
        g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, desc.bitmap);
        closeBitmap(desc.bitmap);
      }
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, desc.repeatX ? g.REPEAT : g.CLAMP_TO_EDGE);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, desc.repeatY ? g.REPEAT : g.CLAMP_TO_EDGE);
      return t;
    }

    function applyTextures(texMap, nextUni) {
      if (texMap) {
        freeTextures();
        for (var k in texMap) {
          textures[k] = uploadDescTo(gl, vao, livePackHolder, texMap[k]);
        }
      }
      if (nextUni) uni = nextUni;
      if (hasStaticPass(mode, gl)) {
        needsStaticBake = true;
      } else {
        needsStaticBake = false;
        if (staticTex || staticFbo) freeStaticFbo();
      }
    }

    function bakeStaticLayer() {
      needsStaticBake = false;
      if (!gl || !hasStaticPass(mode, gl)) {
        freeStaticFbo();
        return;
      }
      var scale = cfg.staticScale > 0 && cfg.staticScale <= 1 ? cfg.staticScale : 1;
      var sw = Math.max(1, Math.round(fullW * scale));
      var sh = Math.max(1, Math.round(fullH * scale));
      if (!staticTex || !staticFbo || staticW !== sw || staticH !== sh) {
        freeStaticFbo();
        staticTex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, staticTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, sw, sh, 0, gl.RGBA, gl.HALF_FLOAT, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        staticFbo = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, staticFbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, staticTex, 0);
        if (typeof gl.checkFramebufferStatus === 'function' && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          staticFloatOk = false;
          freeStaticFbo();
          for (var m in programs) {
            deleteEntry(gl, programs[m]);
            delete programs[m];
          }
          return;
        }
        staticW = sw;
        staticH = sh;
      } else {
        gl.bindFramebuffer(gl.FRAMEBUFFER, staticFbo);
      }
      var entry = staticProgramFor(mode);
      gl.viewport(0, 0, sw, sh);
      gl.useProgram(entry.p);
      gl.bindVertexArray(vao);
      if (typeof gl.uniform4f === 'function') gl.uniform4f(uniformLoc(entry, 'uView'), 0, 0, 1, 1);
      gl.uniform2f(uniformLoc(entry, 'uRes'), sw, sh);
      gl.uniform1f(uniformLoc(entry, 'uTime'), typeof cfg.artTime === 'number' ? cfg.artTime : cfg.timeOffset);
      gl.uniform1f(uniformLoc(entry, 'uDpr'), dpr * scale);
      gl.uniform2f(uniformLoc(entry, 'uMouse'), 0.5, 0.5);
      gl.uniform1f(uniformLoc(entry, 'uAct'), 0);
      gl.uniform1f(uniformLoc(entry, 'uDark'), mode === 'dark' ? 1 : 0);
      gl.uniform1f(uniformLoc(entry, 'uQuality'), cfg.quality);
      for (var k in uni) gl.uniform1f(uniformLoc(entry, k), uni[k]);
      var unit = 0;
      for (var tk in textures) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, textures[tk]);
        gl.uniform1i(uniformLoc(entry, tk), unit);
        unit++;
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    function draw(now) {
      if (!gl || !shaders[mode]) return false;
      var entry = programFor(mode);
      var bakeEntry = needsStaticBake && hasStaticPass(mode, gl) ? staticProgramFor(mode) : null;
      var mainReady = programReady(gl, entry, parallelExt);
      if (bakeEntry && !programReady(gl, bakeEntry, parallelExt)) return false;
      if (!mainReady) return false;
      if (needsStaticBake) {
        bakeStaticLayer();
        entry = programFor(mode);
        if (!programReady(gl, entry, parallelExt)) return false;
      }
      if (canvas && (needsResize || canvas.width !== cw || canvas.height !== ch)) {
        if (canvas.width !== cw) canvas.width = cw;
        if (canvas.height !== ch) canvas.height = ch;
        needsResize = false;
      }
      var time = (now - t0) / 1000 + cfg.timeOffset;
      gl.viewport(0, 0, cw, ch);
      gl.useProgram(entry.p);
      gl.bindVertexArray(vao);
      if (typeof gl.uniform4f === 'function') gl.uniform4f(uniformLoc(entry, 'uView'), viewU, viewV, viewDu, viewDv);
      gl.uniform2f(uniformLoc(entry, 'uRes'), fullW, fullH);
      gl.uniform1f(uniformLoc(entry, 'uTime'), time);
      gl.uniform1f(uniformLoc(entry, 'uDpr'), dpr);
      gl.uniform2f(uniformLoc(entry, 'uMouse'), stillOnly ? 0.5 : ptr.x, stillOnly ? 0.5 : ptr.y);
      gl.uniform1f(uniformLoc(entry, 'uAct'), stillOnly ? 0 : act);
      gl.uniform1f(uniformLoc(entry, 'uDark'), mode === 'dark' ? 1 : 0);
      gl.uniform1f(uniformLoc(entry, 'uQuality'), cfg.quality);
      for (var k in uni) gl.uniform1f(uniformLoc(entry, k), uni[k]);
      var unit = 0;
      for (var tk in textures) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, textures[tk]);
        gl.uniform1i(uniformLoc(entry, tk), unit);
        unit++;
      }
      if (staticTex) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, staticTex);
        gl.uniform1i(uniformLoc(entry, 'uStatic'), unit);
        unit++;
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      drawCount++;
      if (!shown) {
        shown = true;
        self.postMessage({ type: 'firstFrame', mode: mode, draws: drawCount });
      }
      return true;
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

    function frame(ts) {
      rafId = 0;
      if (!running || disposed || !gl || paused) return;
      var now = typeof ts === 'number' && ts > 0 ? ts : clock();
      var dt = lastTick > 0 ? Math.min(0.1, Math.max(0.008, (now - lastTick) / 1000)) : 0.016;
      lastTick = now;
      var live = false;
      var settled = false;
      var pending = false;
      try {
        live = now - ptr.last < cfg.pointerLiveMs;
        var rate = live ? 6.5 : 4.2;
        var alpha = 1 - Math.exp(-rate * dt);
        act += ((live ? 1 : 0) - act) * alpha;
        if (!live && act < 0.004) act = 0;
        var pAlpha = 1 - Math.exp(-7.5 * dt);
        ptr.x += (ptr.tx - ptr.x) * pAlpha;
        ptr.y += (ptr.ty - ptr.y) * pAlpha;
        var ptrSettled = Math.abs(ptr.tx - ptr.x) < 0.0015 && Math.abs(ptr.ty - ptr.y) < 0.0015;
        if (ptrSettled) { ptr.x = ptr.tx; ptr.y = ptr.ty; }
        settled = !live && act === 0 && ptrSettled;
        var active = live || act > 0 || !ptrSettled;
        var budget = active ? cfg.activeMs : cfg.idleMs;
        if (stillOnly || !shown || needsResize || now - lastDraw >= budget - 2) {
          lastDraw = now;
          pending = !draw(now);
        }
      } catch (e) {
        stopLoop();
        self.postMessage({ type: 'error', reason: e && e.message ? String(e.message) : String(e), fatal: true });
        return;
      }
      if (pending) { schedule(); return; }
      if (stillOnly || paused) { running = false; return; }
      if (cfg.staticIdle && settled && shown) { running = false; return; }
      if (settled && shown) scheduleIdle(cfg.idleMs);
      else if (shown) scheduleIdle(Math.max(12, cfg.activeMs - 12));
      else schedule();
    }

    function loseContext(g) {
      try {
        var ext = g && typeof g.getExtension === 'function' ? g.getExtension('WEBGL_lose_context') : null;
        if (ext) ext.loseContext();
      } catch (e) {}
    }

    function bakeArt(msg) {
      if (typeof OffscreenCanvas !== 'function' || !msg.frag) {
        closeTexDescs(msg.textures);
        self.postMessage({ type: 'artResult', id: msg.id, mode: msg.mode, blob: null });
        return;
      }
      var oc = new OffscreenCanvas(msg.w, msg.h);
      var g = null;
      try {
        g = oc.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true, powerPreference: 'low-power' });
      } catch (e) { g = null; }
      if (!g) {
        closeTexDescs(msg.textures);
        self.postMessage({ type: 'artResult', id: msg.id, mode: msg.mode, blob: null });
        return;
      }
      var ext = null;
      try { ext = g.getExtension('KHR_parallel_shader_compile'); } catch (e) {}
      var started = clock();
      var entry = null;
      var qVao = null;
      var qVbo = null;
      var packHolder = { entry: null };
      var made = [];
      var done = false;

      function finish(blob) {
        if (done) return;
        done = true;
        closeTexDescs(msg.textures);
        for (var i = 0; i < made.length; i++) { try { g.deleteTexture(made[i]); } catch (e) {} }
        if (packHolder.entry) deleteEntry(g, packHolder.entry);
        if (qVbo) { try { g.deleteBuffer(qVbo); } catch (e) {} }
        if (qVao) { try { g.deleteVertexArray(qVao); } catch (e) {} }
        if (entry) deleteEntry(g, entry);
        loseContext(g);
        self.postMessage({ type: 'artResult', id: msg.id, mode: msg.mode, blob: blob || null });
      }

      function attempt() {
        if (done || disposed) { finish(null); return; }
        try {
          if (!entry) entry = linkProgram(g, msg.frag);
          if (!programReady(g, entry, ext)) {
            if (clock() - started > 120000) { finish(null); return; }
            self.setTimeout(attempt, 60);
            return;
          }
          qVao = g.createVertexArray();
          g.bindVertexArray(qVao);
          qVbo = g.createBuffer();
          g.bindBuffer(g.ARRAY_BUFFER, qVbo);
          g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
          g.enableVertexAttribArray(0);
          g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
          var bound = [];
          if (msg.textures) {
            for (var tk in msg.textures) {
              var t = uploadDescTo(g, qVao, packHolder, msg.textures[tk]);
              made.push(t);
              bound.push([tk, t]);
            }
            msg.textures = null;
          }
          g.useProgram(entry.p);
          g.bindVertexArray(qVao);
          for (var u = 0; u < bound.length; u++) {
            g.activeTexture(g.TEXTURE0 + u);
            g.bindTexture(g.TEXTURE_2D, bound[u][1]);
            g.uniform1i(g.getUniformLocation(entry.p, bound[u][0]), u);
          }
          g.viewport(0, 0, msg.w, msg.h);
          if (typeof g.uniform4f === 'function') g.uniform4f(g.getUniformLocation(entry.p, 'uView'), 0, 0, 1, 1);
          g.uniform2f(g.getUniformLocation(entry.p, 'uRes'), msg.w, msg.h);
          g.uniform1f(g.getUniformLocation(entry.p, 'uTime'), msg.artTime);
          g.uniform1f(g.getUniformLocation(entry.p, 'uDpr'), msg.dpr || 1);
          g.uniform2f(g.getUniformLocation(entry.p, 'uMouse'), 0.5, 0.5);
          g.uniform1f(g.getUniformLocation(entry.p, 'uAct'), 0);
          g.uniform1f(g.getUniformLocation(entry.p, 'uDark'), msg.mode === 'dark' ? 1 : 0);
          g.uniform1f(g.getUniformLocation(entry.p, 'uQuality'), typeof msg.quality === 'number' ? msg.quality : cfg.quality);
          if (msg.uni) {
            for (var uk in msg.uni) g.uniform1f(g.getUniformLocation(entry.p, uk), msg.uni[uk]);
          }
          g.drawArrays(g.TRIANGLES, 0, 3);
          if (typeof oc.convertToBlob === 'function') {
            var wq = typeof msg.webpQ === 'number' && msg.webpQ > 0 && msg.webpQ <= 1 ? msg.webpQ : 0.88;
            oc.convertToBlob({ type: 'image/webp', quality: wq }).then(function (b) {
              if (b && b.size > 0) { finish(b); return; }
              return oc.convertToBlob({ type: 'image/png' }).then(finish, function () { finish(null); });
            }, function () {
              oc.convertToBlob({ type: 'image/png' }).then(finish, function () { finish(null); });
            });
          } else {
            finish(null);
          }
        } catch (e) {
          finish(null);
        }
      }
      attempt();
    }

    function dispose() {
      disposed = true;
      stopLoop();
      if (gl) {
        freeTextures();
        freeStaticFbo();
        for (var m in programs) { deleteEntry(gl, programs[m]); delete programs[m]; }
        for (var sm in staticPrograms) { deleteEntry(gl, staticPrograms[sm]); delete staticPrograms[sm]; }
        if (livePackHolder.entry) { deleteEntry(gl, livePackHolder.entry); livePackHolder.entry = null; }
        try { if (vbo) gl.deleteBuffer(vbo); } catch (e) {}
        try { if (vao) gl.deleteVertexArray(vao); } catch (e) {}
        loseContext(gl);
      }
      gl = null;
      canvas = null;
      vao = null;
      vbo = null;
      try { self.postMessage({ type: 'disposed' }); } catch (e) {}
      try { self.close(); } catch (e) {}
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
        return;
      }
      if (msg.type === 'init') {
        VS = msg.vs || '';
        PACK_VS = msg.packVs || VS;
        HEAD = msg.head || '';
        PACK_FS = msg.packFs || '';
        cfg.premultiplyAlpha = Boolean(msg.premultiplyAlpha);
        cfg.staticIdle = Boolean(msg.staticIdle);
        cfg.staticScale = typeof msg.staticScale === 'number' && msg.staticScale > 0 && msg.staticScale <= 1 ? msg.staticScale : 1;
        cfg.idleMs = typeof msg.idleMs === 'number' && msg.idleMs > 0 ? msg.idleMs : 100;
        cfg.activeMs = typeof msg.activeMs === 'number' && msg.activeMs > 0 ? msg.activeMs : 24;
        cfg.pointerLiveMs = typeof msg.pointerLiveMs === 'number' && msg.pointerLiveMs > 0 ? msg.pointerLiveMs : 900;
        cfg.timeOffset = typeof msg.timeOffset === 'number' ? msg.timeOffset : 0;
        cfg.artTime = typeof msg.artTime === 'number' ? msg.artTime : null;
        cfg.quality = typeof msg.quality === 'number' ? msg.quality : 2;
        canvas = msg.canvas;
        mode = msg.mode === 'dark' ? 'dark' : 'light';
        cw = Math.max(1, msg.w | 0);
        ch = Math.max(1, msg.h | 0);
        fullW = Math.max(1, (msg.fullW || msg.w) | 0);
        fullH = Math.max(1, (msg.fullH || msg.h) | 0);
        if (Array.isArray(msg.view) && msg.view.length === 4) {
          viewU = msg.view[0];
          viewV = msg.view[1];
          viewDu = msg.view[2];
          viewDv = msg.view[3];
        } else {
          viewU = 0;
          viewV = 0;
          viewDu = 1;
          viewDv = 1;
        }
        dpr = msg.dpr || 1;
        stillOnly = Boolean(msg.stillOnly);
        paused = Boolean(msg.paused);
        shaders[mode] = msg.shaders || {};
        try {
          gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
        } catch (e) { gl = null; }
        if (!gl) {
          closeTexDescs(msg.textures);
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
        vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        vbo = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        try { parallelExt = gl.getExtension('KHR_parallel_shader_compile'); } catch (e) { parallelExt = null; }
        staticFloatOk = false;
        if (gl.RGBA16F && gl.HALF_FLOAT && supportsFbo(gl)) {
          try { staticFloatOk = Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')); } catch (e) { staticFloatOk = false; }
        }
        needsResize = true;
        applyTextures(msg.textures, msg.uni || {});
        self.postMessage({ type: 'ready' });
        if (!paused) startLoop();
        return;
      }
      if (!gl) {
        closeTexDescs(msg.textures);
        return;
      }
      if (msg.type === 'pointer') {
        ptr.tx = msg.tx;
        ptr.ty = msg.ty;
        ptr.last = clock();
        if (!paused && !stillOnly) {
          if (!running) startLoop();
          else if (idleTimerId) schedule();
        }
      } else if (msg.type === 'pause') {
        paused = true;
        stopLoop();
      } else if (msg.type === 'resume') {
        paused = false;
        if (typeof msg.stillOnly === 'boolean') stillOnly = msg.stillOnly;
        if (msg.resetShown) shown = false;
        if (msg.forceDraw) lastDraw = 0;
        if (!running || stillOnly || msg.forceDraw || !shown) startLoop();
      } else if (msg.type === 'resize') {
        var prevCw = cw;
        var prevCh = ch;
        var prevFullW = fullW;
        var prevFullH = fullH;
        var prevDpr = dpr;
        cw = Math.max(1, msg.w | 0);
        ch = Math.max(1, msg.h | 0);
        fullW = Math.max(1, (msg.fullW || msg.w) | 0);
        fullH = Math.max(1, (msg.fullH || msg.h) | 0);
        dpr = msg.dpr || 1;
        if (Array.isArray(msg.view) && msg.view.length === 4) {
          viewU = msg.view[0];
          viewV = msg.view[1];
          viewDu = msg.view[2];
          viewDv = msg.view[3];
        }
        if (cw !== prevCw || ch !== prevCh) needsResize = true;
        var fullChanged = fullW !== prevFullW || fullH !== prevFullH || Math.abs(dpr - prevDpr) > 0.005;
        if (msg.textures || msg.uni || fullChanged) {
          applyTextures(msg.textures || null, msg.uni || null);
        }
        lastDraw = 0;
        if (msg.forceFirstFrame) {
          shown = false;
          paused = false;
          startLoop();
        } else if (!paused) {
          startLoop();
        }
      } else if (msg.type === 'mode') {
        mode = msg.mode === 'dark' ? 'dark' : 'light';
        if (typeof msg.w === 'number' && msg.w > 0 && typeof msg.h === 'number' && msg.h > 0) {
          cw = Math.max(1, msg.w | 0);
          ch = Math.max(1, msg.h | 0);
          fullW = Math.max(1, (msg.fullW || msg.w) | 0);
          fullH = Math.max(1, (msg.fullH || msg.h) | 0);
          dpr = msg.dpr || dpr;
          needsResize = true;
        }
        if (Array.isArray(msg.view) && msg.view.length === 4) {
          viewU = msg.view[0];
          viewV = msg.view[1];
          viewDu = msg.view[2];
          viewDv = msg.view[3];
        }
        if (typeof msg.idleMs === 'number' && msg.idleMs > 0) cfg.idleMs = msg.idleMs;
        if (typeof msg.activeMs === 'number' && msg.activeMs > 0) cfg.activeMs = msg.activeMs;
        if (typeof msg.staticScale === 'number' && msg.staticScale > 0 && msg.staticScale <= 1) cfg.staticScale = msg.staticScale;
        if (typeof msg.quality === 'number') cfg.quality = msg.quality;
        if (typeof msg.stillOnly === 'boolean') stillOnly = msg.stillOnly;
        if (msg.shaders) {
          var prevSh = shaders[mode];
          var shChanged = !prevSh || prevSh.frag !== msg.shaders.frag || prevSh.liveFrag !== msg.shaders.liveFrag || prevSh.staticFrag !== msg.shaders.staticFrag;
          shaders[mode] = msg.shaders;
          if (shChanged) {
            if (programs[mode]) { deleteEntry(gl, programs[mode]); delete programs[mode]; }
            if (staticPrograms[mode]) { deleteEntry(gl, staticPrograms[mode]); delete staticPrograms[mode]; }
          }
        }
        shown = false;
        applyTextures(msg.textures || null, msg.uni || {});
        lastDraw = 0;
        if (!paused || msg.forceFirstFrame) {
          paused = false;
          startLoop();
        }
      } else if (msg.type === 'bakeArt') {
        bakeArt(msg);
      }
    };
  }

  const WORKER_SRC = '(' + agSceneWorkerMain.toString() + ')();';

  const AG_SCENE_GL = (function () {
    const PACK_VS = '#version 300 es\nin vec2 p; out vec2 vUv; void main(){ vUv=p*.5+.5; gl_Position=vec4(p,0.,1.); }';
    const VS = '#version 300 es\nin vec2 p; uniform vec4 uView; out vec2 vUv; void main(){ vUv=uView.xy+(p*.5+.5)*uView.zw; gl_Position=vec4(p,0.,1.); }';
    const HEAD = [
      '#version 300 es',
      'precision highp float;',
      'in vec2 vUv; out vec4 o;',
      'uniform vec2 uRes; uniform float uTime; uniform float uDpr; uniform vec2 uMouse; uniform float uAct; uniform float uDark; uniform float uQuality;',
      'vec2 agFragCoord(){ return vUv*uRes; }',
      'float h12(vec2 p){ vec3 p3=fract(vec3(p.xyx)*.1031); p3+=dot(p3,p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }',
      'vec2 h22(vec2 p){ vec3 p3=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); p3+=dot(p3,p3.yzx+33.33); return fract((p3.xx+p3.yz)*p3.zy); }',
      'float vn(vec2 p){ vec2 i=floor(p), f=fract(p), u=f*f*(3.-2.*f);',
      '  return mix(mix(h12(i),h12(i+vec2(1,0)),u.x),mix(h12(i+vec2(0,1)),h12(i+vec2(1,1)),u.x),u.y); }',
      'float fbm(vec2 p){ float a=.5, s=0.; for(int i=0;i<5;i++){ s+=a*vn(p); p=mat2(1.6,1.2,-1.2,1.6)*p; a*=.5; } return s; }',
      'float dith(){ return (h12(gl_FragCoord.xy+fract(uTime*7.)*97.)-.5)/255.; }',
      'vec3 tm(vec3 x){ return x*(1.+x/4.)/(1.+x); }',
      'vec3 outTm(vec3 l){ return pow(clamp(tm(l),0.,1.),vec3(1./2.2))+dith(); }',
      'vec3 outLin(vec3 l){ return pow(clamp(l,0.,1.),vec3(1./2.2))+dith(); }',
      ''
    ].join('\n');
    const PACK_FS =
      '#version 300 es\nprecision mediump float;\nin vec2 vUv; out vec4 o;\n' +
      'uniform sampler2D u0, u1, u2, u3;\n' +
      'void main(){ o=vec4(texture(u0,vUv).r,texture(u1,vUv).r,texture(u2,vUv).r,texture(u3,vUv).r); }';

    function createKit(doc) {
      const kit = {
        rng(seed) {
          let s = seed | 0;
          return function () {
            s = (s + 0x6D2B79F5) | 0;
            let t = Math.imul(s ^ (s >>> 15), 1 | s);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
          };
        },
        hashi(x, y) {
          let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
          h = Math.imul(h ^ (h >>> 13), 1274126177);
          return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
        },
        noise2(x, y) {
          const xi = Math.floor(x);
          const yi = Math.floor(y);
          const xf = x - xi;
          const yf = y - yi;
          const u = xf * xf * (3 - 2 * xf);
          const v = yf * yf * (3 - 2 * yf);
          const a = kit.hashi(xi, yi);
          const b = kit.hashi(xi + 1, yi);
          const c = kit.hashi(xi, yi + 1);
          const d = kit.hashi(xi + 1, yi + 1);
          return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
        },
        // Force CPU-backed 2D canvases so createImageBitmap transfers across threads without GPU SharedImage blackouts.
        canvas(w, h) {
          const c = doc.createElement('canvas');
          c.width = w;
          c.height = h;
          if (typeof c.getContext === 'function') {
            const orig = c.getContext.bind(c);
            c.getContext = function (k, o) {
              return k === '2d' ? orig(k, Object.assign({}, o, { willReadFrequently: true })) : orig(k, o);
            };
          }
          return c;
        },
        hex(c) {
          return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
        },
        cl(v) {
          return Math.max(0, Math.min(255, Math.round(v)));
        },
        gray(v, a) {
          const g = kit.cl(v * 255);
          return 'rgba(' + g + ',' + g + ',' + g + ',' + (a === undefined ? 1 : a) + ')';
        },
        poly(c, pts) {
          c.beginPath();
          for (let i = 0; i < pts.length; i++) {
            if (i) c.lineTo(pts[i][0], pts[i][1]);
            else c.moveTo(pts[i][0], pts[i][1]);
          }
          c.closePath();
        },
        resample(pts, step, j, rnd) {
          const out = [];
          for (let i = 0; i < pts.length - 1; i++) {
            const a = pts[i];
            const b = pts[i + 1];
            const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
            for (let k = 0; k < n; k++) {
              const t = k / n;
              out.push([a[0] + (b[0] - a[0]) * t + (rnd() - 0.5) * j, a[1] + (b[1] - a[1]) * t + (rnd() - 0.5) * j]);
            }
          }
          if (pts.length) out.push(pts[pts.length - 1]);
          return out;
        }
      };
      return kit;
    }

    function supportsFbo(g) {
      return Boolean(
        g &&
        typeof g.createFramebuffer === 'function' &&
        typeof g.bindFramebuffer === 'function' &&
        typeof g.framebufferTexture2D === 'function' &&
        typeof g.deleteFramebuffer === 'function'
      );
    }

    function supportsStaticFloat(g) {
      if (!g || !g.RGBA16F || !g.HALF_FLOAT || !supportsFbo(g) || typeof g.getExtension !== 'function') return false;
      try {
        return Boolean(g.getExtension('EXT_color_buffer_float') || g.getExtension('EXT_color_buffer_half_float'));
      } catch (e) {
        return false;
      }
    }

    function compile(g, type, src) {
      const s = g.createShader(type);
      g.shaderSource(s, src);
      g.compileShader(s);
      return s;
    }

    function linkProgram(g, fragSrc) {
      const p = g.createProgram();
      const vs = compile(g, g.VERTEX_SHADER, VS);
      const fs = compile(g, g.FRAGMENT_SHADER, HEAD + fragSrc);
      g.attachShader(p, vs);
      g.attachShader(p, fs);
      g.bindAttribLocation(p, 0, 'p');
      g.linkProgram(p);
      return { p, loc: Object.create(null), vs, fs };
    }

    function programReady(g, entry, ext) {
      if (!entry.vs) return true;
      if (ext && !g.getProgramParameter(entry.p, ext.COMPLETION_STATUS_KHR)) return false;
      const ok = g.getProgramParameter(entry.p, g.LINK_STATUS);
      let log = '';
      if (!ok) {
        log = (g.getShaderParameter(entry.fs, g.COMPILE_STATUS) ? '' : 'shader: ' + g.getShaderInfoLog(entry.fs)) ||
          (g.getShaderParameter(entry.vs, g.COMPILE_STATUS) ? '' : 'shader: ' + g.getShaderInfoLog(entry.vs)) ||
          'link: ' + g.getProgramInfoLog(entry.p);
      }
      g.deleteShader(entry.vs);
      g.deleteShader(entry.fs);
      entry.vs = entry.fs = null;
      if (!ok) throw new Error('agytheme scene ' + log);
      return true;
    }

    function uniformLoc(g, entry, name) {
      if (!(name in entry.loc)) entry.loc[name] = g.getUniformLocation(entry.p, name);
      return entry.loc[name];
    }

    function deleteEntry(g, entry) {
      if (!g || !entry) return;
      try { g.deleteProgram(entry.p); } catch (e) {}
      try { if (entry.vs) g.deleteShader(entry.vs); } catch (e) {}
      try { if (entry.fs) g.deleteShader(entry.fs); } catch (e) {}
    }

    function isImageBitmap(src, win) {
      if (!src || typeof src !== 'object') return false;
      if (win && typeof win.ImageBitmap === 'function' && src instanceof win.ImageBitmap) return true;
      if (typeof ImageBitmap === 'function' && src instanceof ImageBitmap) return true;
      return Object.prototype.toString.call(src) === '[object ImageBitmap]';
    }

    function uploadCanvasChannelTo(g, cv, win) {
      const t = g.createTexture();
      const flipY = !isImageBitmap(cv, win);
      g.bindTexture(g.TEXTURE_2D, t);
      g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, flipY);
      g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      g.texImage2D(g.TEXTURE_2D, 0, g.R8, g.RED, g.UNSIGNED_BYTE, cv);
      g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
      return t;
    }

    function uploadPackedTo(g, quadVao, packHolder, src, premul, win) {
      if (!supportsFbo(g)) return uploadTo(g, quadVao, packHolder, src.pack[0], premul, win);
      if (!packHolder.entry) {
        const p = g.createProgram();
        const vs = compile(g, g.VERTEX_SHADER, PACK_VS);
        const fs = compile(g, g.FRAGMENT_SHADER, PACK_FS);
        g.attachShader(p, vs);
        g.attachShader(p, fs);
        g.bindAttribLocation(p, 0, 'p');
        g.linkProgram(p);
        const ok = g.getProgramParameter(p, g.LINK_STATUS);
        g.deleteShader(vs);
        g.deleteShader(fs);
        if (!ok) {
          try { g.deleteProgram(p); } catch (e) {}
          return uploadTo(g, quadVao, packHolder, src.pack[0], premul, win);
        }
        packHolder.entry = { p, loc: Object.create(null), vs: null, fs: null };
      }
      const pe = packHolder.entry;
      const w = Math.max(1, src.w | 0);
      const h = Math.max(1, src.h | 0);
      const outTex = g.createTexture();
      g.bindTexture(g.TEXTURE_2D, outTex);
      g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, w, h, 0, g.RGBA, g.UNSIGNED_BYTE, null);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, src.repeatX ? g.REPEAT : g.CLAMP_TO_EDGE);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, src.repeatY ? g.REPEAT : g.CLAMP_TO_EDGE);
      const fbo = g.createFramebuffer();
      g.bindFramebuffer(g.FRAMEBUFFER, fbo);
      g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, outTex, 0);
      if (typeof g.checkFramebufferStatus === 'function' && g.checkFramebufferStatus(g.FRAMEBUFFER) !== g.FRAMEBUFFER_COMPLETE) {
        g.bindFramebuffer(g.FRAMEBUFFER, null);
        try { g.deleteFramebuffer(fbo); } catch (e) {}
        try { g.deleteTexture(outTex); } catch (e) {}
        return uploadTo(g, quadVao, packHolder, src.pack[0], premul, win);
      }
      const temps = [];
      for (let i = 0; i < 4; i++) temps.push(uploadCanvasChannelTo(g, src.pack[i], win));
      g.viewport(0, 0, w, h);
      g.useProgram(pe.p);
      g.bindVertexArray(quadVao);
      for (let i = 0; i < 4; i++) {
        g.activeTexture(g.TEXTURE0 + i);
        g.bindTexture(g.TEXTURE_2D, temps[i]);
        if (!(('u' + i) in pe.loc)) pe.loc['u' + i] = g.getUniformLocation(pe.p, 'u' + i);
        g.uniform1i(pe.loc['u' + i], i);
      }
      g.drawArrays(g.TRIANGLES, 0, 3);
      g.bindFramebuffer(g.FRAMEBUFFER, null);
      g.activeTexture(g.TEXTURE0);
      try { g.deleteFramebuffer(fbo); } catch (e) {}
      for (let i = 0; i < temps.length; i++) {
        try { g.deleteTexture(temps[i]); } catch (e) {}
      }
      return outTex;
    }

    function uploadTo(g, quadVao, packHolder, src, premul, win) {
      if (src && Array.isArray(src.pack) && src.pack.length === 4) {
        return uploadPackedTo(g, quadVao, packHolder, src, premul, win);
      }
      const t = g.createTexture();
      g.bindTexture(g.TEXTURE_2D, t);
      if (src && src.data) {
        g.texImage2D(g.TEXTURE_2D, 0, g.R16F, src.w, src.h, 0, g.RED, g.FLOAT, src.data);
      } else if (src && src.r8) {
        g.pixelStorei(g.UNPACK_ALIGNMENT, 1);
        g.texImage2D(g.TEXTURE_2D, 0, g.R8, src.w, src.h, 0, g.RED, g.UNSIGNED_BYTE, src.r8);
        g.pixelStorei(g.UNPACK_ALIGNMENT, 4);
      } else {
        const isBmp = isImageBitmap(src, win);
        g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, !isBmp);
        g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, Boolean(premul && !isBmp));
        g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, src);
        g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false);
      }
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, src && src.repeatX ? g.REPEAT : g.CLAMP_TO_EDGE);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, src && src.repeatY ? g.REPEAT : g.CLAMP_TO_EDGE);
      return t;
    }

    const SCENE_RES_SCALES = {
      low: 0.5,
      medium: 2 / 3,
      high: 5 / 6,
      native: 1
    };
    const SCENE_QUALITY_PROFILES = {
      low: {
        level: 0,
        idleMul: 2.0,
        activeMs: 45,
        staticScale: 0.75,
        artScale: 0.65,
        artMaxPx: 1200000,
        artWebpQ: 0.76,
        texScale: 0.72,
        texMaxPx: 1600000
      },
      medium: {
        level: 1,
        idleMul: 1.0,
        activeMs: 33,
        staticScale: 0.9,
        artScale: 0.8,
        artMaxPx: 2800000,
        artWebpQ: 0.84,
        texScale: 0.86,
        texMaxPx: 3200000
      },
      high: {
        level: 2,
        idleMul: 0.5,
        activeMs: 24,
        staticScale: 1.0,
        artScale: 0.92,
        artMaxPx: 5000000,
        artWebpQ: 0.9,
        texScale: 1.0,
        texMaxPx: 6400000
      },
      ultra: {
        level: 3,
        idleMul: 0.33,
        activeMs: 16,
        staticScale: 1.0,
        artScale: 1.0,
        artMaxPx: 9000000,
        artWebpQ: 0.95,
        texScale: 1.0,
        texMaxPx: 10000000
      }
    };

    return {
      PACK_VS,
      VS,
      HEAD,
      PACK_FS,
      SCENE_RES_SCALES,
      SCENE_QUALITY_PROFILES,
      createKit,
      supportsFbo,
      supportsStaticFloat,
      compile,
      linkProgram,
      programReady,
      uniformLoc,
      deleteEntry,
      uploadTo
    };
  })();

  function agLiveScene(ctx, spec) {
    const safeCtx = ctx && typeof ctx === 'object' ? ctx : {};
    const doc = (safeCtx.root && safeCtx.root.ownerDocument) || (typeof document !== 'undefined' ? document : null);
    const rootEl = safeCtx.root || (doc ? doc.documentElement : null);
    const win = (doc && doc.defaultView) || (typeof window !== 'undefined' ? window : null);
    const SCENE_RES_SCALES = AG_SCENE_GL.SCENE_RES_SCALES;
    const SCENE_QUALITY_PROFILES = AG_SCENE_GL.SCENE_QUALITY_PROFILES;
    const DPR_HARD_CAP = 3;
    const MAX_PIXELS_GUARD = 16000000;
    const MAX_EDGE_GUARD = 5120;
    const POINTER_LIVE_MS = 900;
    const REBUILD_TOLERANCE = 0.06;
    const MIN_W = 420;
    const MIN_H = 280;
    const LOST_RETRY_MS = 4000;
    const FADE_OUT_MS = 420;
    const RESIZE_DEBOUNCE_MS = 150;
    const WORKER_HANDSHAKE_MS = 1800;
    const REUSE_ON_RESIZE = Boolean(spec.reuseOnResize);
    const STATIC_IDLE = Boolean(spec.staticIdle);

    const PACK_VS = AG_SCENE_GL.PACK_VS;
    const VS = AG_SCENE_GL.VS;
    const HEAD = AG_SCENE_GL.HEAD;
    const PACK_FS = AG_SCENE_GL.PACK_FS;
    const kit = AG_SCENE_GL.createKit(doc);

    function attr(el, name) {
      try {
        return el && el.getAttribute ? el.getAttribute(name) : null;
      } catch (e) {
        return null;
      }
    }

    function readSceneResolution() {
      const raw = String(attr(rootEl, 'data-ag-scene-res') || '').trim().toLowerCase();
      return Object.prototype.hasOwnProperty.call(SCENE_RES_SCALES, raw) ? raw : 'native';
    }

    function readSceneQuality() {
      const raw = String(attr(rootEl, 'data-ag-scene-quality') || '').trim().toLowerCase();
      return Object.prototype.hasOwnProperty.call(SCENE_QUALITY_PROFILES, raw) ? raw : 'high';
    }

    let sceneResKey = readSceneResolution();
    let sceneQualityKey = readSceneQuality();
    let sceneQualityProfile = SCENE_QUALITY_PROFILES[sceneQualityKey];
    let sceneQualityLevel = sceneQualityProfile.level;

    function syncKitQuality() {
      kit.quality = sceneQualityLevel;
      kit.qualityName = sceneQualityKey;
      kit.resolution = sceneResKey;
      kit.resScale = SCENE_RES_SCALES[sceneResKey] || SCENE_RES_SCALES.native;
      kit.texScale = sceneQualityProfile.texScale;
      kit.texMaxPixels = sceneQualityProfile.texMaxPx;
    }
    syncKitQuality();

    function idleMs(m) {
      const v = typeof spec.idleMs === 'function' ? spec.idleMs(m, sceneQualityLevel) : spec.idleMs;
      const base = typeof v === 'number' && v > 0 ? v : 100;
      return Math.max(16, Math.round(base * sceneQualityProfile.idleMul));
    }

    function activeMs() {
      return sceneQualityProfile.activeMs;
    }

    function staticScaleFor(m) {
      const raw = typeof spec.staticScale === 'function' ? spec.staticScale(m, sceneQualityLevel) : spec.staticScale;
      const base = typeof raw === 'number' && raw > 0 && raw <= 1 ? raw : 1;
      return Math.max(0.5, Math.min(1, base * sceneQualityProfile.staticScale));
    }

    let mode = safeCtx.mode === 'dark' ? 'dark' : 'light';
    let mounted = false;
    let domObserver = null;
    let bodyAttrObserver = null;
    let rootAttrObserver = null;
    let holeAttrObserver = null;
    let observedHoleNode = null;
    let resizeObserver = null;
    let observedHost = null;
    let anchorIo = null;
    let observedAnchor = null;
    let resizeHandler = null;
    let routeHandler = null;
    let pointerHandler = null;
    let visibilityHandler = null;
    let focusHandler = null;
    let blurHandler = null;
    let motionMql = null;
    let motionHandler = null;
    let dclHandler = null;
    let syncRafId = null;
    let settleTimerId = 0;
    let settleAttempt = 0;
    const SETTLE_DELAYS = [50, 180, 450];
    let idleTimerId = 0;
    let focused = !doc || typeof doc.hasFocus !== 'function' ? true : Boolean(doc.hasFocus());
    let dialogPaused = false;

    let canvas = null;
    let gl = null;
    let worker = null;
    let workerUrl = '';
    let workerReady = false;
    let workerReadyTimer = 0;
    let workerSeq = 0;
    let workerModeSeq = 0;
    let workerModePending = false;
    let workerResizeSeq = 0;
    let workerResizePending = false;
    let workerPaused = false;
    let workerArtSeq = 0;
    const workerArtCallbacks = Object.create(null);

    let parallelExt = null;
    const retiring = [];
    let host = null;
    let vao = null;
    let vbo = null;
    const programs = Object.create(null);
    const staticPrograms = Object.create(null);
    let textures = Object.create(null);
    let staticFbo = null;
    let staticTex = null;
    let staticW = 0;
    let staticH = 0;
    let staticFloatOk = false;
    let built = null;
    // Versioned caches so hot re-injection evicts entries built under older ImageBitmap/viewport semantics.
    const SCENE_CACHE_VER = 'v2';
    const buildStore = win ? (win.__agSceneBuildCache = win.__agSceneBuildCache || new Map()) : new Map();
    function releaseTexSource(src) {
      if (!src || typeof src !== 'object') return;
      if (typeof src.close === 'function') {
        try { src.close(); } catch (e) {}
      } else if (Array.isArray(src.pack)) {
        for (let i = 0; i < src.pack.length; i++) releaseTexSource(src.pack[i]);
      }
    }
    function releaseBuildEntry(entry) {
      if (!entry || !entry.tex) return;
      for (const k in entry.tex) releaseTexSource(entry.tex[k]);
    }
    if (buildStore.size > 0) {
      const prefix = SCENE_CACHE_VER + ':';
      for (const pair of Array.from(buildStore.entries())) {
        if (typeof pair[0] !== 'string' || !pair[0].startsWith(prefix)) {
          buildStore.delete(pair[0]);
          releaseBuildEntry(pair[1]);
        }
      }
    }
    function getBuildCache(m) {
      const k = SCENE_CACHE_VER + ':' + spec.id + ':' + m;
      const v = buildStore.get(k);
      if (v) {
        buildStore.delete(k);
        buildStore.set(k, v);
      }
      return v || null;
    }
    function setBuildCache(m, v) {
      const k = SCENE_CACHE_VER + ':' + spec.id + ':' + m;
      const prev = buildStore.get(k);
      if (prev && prev !== v) releaseBuildEntry(prev);
      buildStore.delete(k);
      buildStore.set(k, v);
      while (buildStore.size > 4) {
        const oldest = buildStore.keys().next().value;
        if (oldest === undefined) break;
        const evicted = buildStore.get(oldest);
        buildStore.delete(oldest);
        releaseBuildEntry(evicted);
      }
    }
    let needsBuild = false;
    let needsStaticBake = false;
    let needsResize = false;
    let shown = false;
    let resizeDebounceTimer = 0;
    let lostRetryTimer = 0;
    let pendingSize = null;
    let scrollHost = null;
    let hostScrollHandler = null;
    let lastScrollX = 0;
    let lastScrollY = 0;
    let lostAt = 0;
    let glFailed = false;
    let lastBlockReason = '';
    let lastError = '';
    let drawCount = 0;
    let cw = 0;
    let ch = 0;
    let fullW = 0;
    let fullH = 0;
    let winW = 1;
    let winH = 1;
    let viewU = 0;
    let viewV = 0;
    let viewDu = 1;
    let viewDv = 1;
    let lastSidebarArtPos = '';
    let dpr = 1;
    let rect = { left: 0, top: 0, width: 1, height: 1 };
    const frameCtx = { mode: mode, w: 0, h: 0, dpr: 1, time: 0, mouse: null, act: 0, still: false, quality: sceneQualityLevel };
    const NEUTRAL_PTR = { tx: 0.5, ty: 0.5, x: 0.5, y: 0.5, last: -1e9 };

    let rafId = 0;
    let running = false;
    let stillOnly = false;
    let lastDraw = 0;
    let lastTick = 0;
    const ART_DELAY_MS = 900;
    function readWindowSize(fallbackW, fallbackH) {
      const w = Math.max(1, (win && win.innerWidth) || fallbackW || 1);
      const h = Math.max(1, (win && win.innerHeight) || fallbackH || 1);
      return { w, h };
    }
    function computeCanvasMetrics(w, h) {
      const rawDpr = Math.min(DPR_HARD_CAP, Math.max(1, (win && win.devicePixelRatio) || 1));
      const scale = SCENE_RES_SCALES[sceneResKey] || SCENE_RES_SCALES.native;
      const area = Math.max(1, w * h);
      const maxEdge = Math.max(1, w, h);
      const capByArea = Math.sqrt(MAX_PIXELS_GUARD / area);
      const capByEdge = MAX_EDGE_GUARD / maxEdge;
      const nextDpr = Math.max(0.5, Math.min(rawDpr * scale, capByArea, capByEdge));
      return {
        w: Math.max(1, Math.round(w * nextDpr)),
        h: Math.max(1, Math.round(h * nextDpr)),
        dpr: nextDpr
      };
    }
    function computeArtSize() {
      const ws = readWindowSize(rect.width, rect.height);
      const full = computeCanvasMetrics(ws.w, ws.h);
      const qp = sceneQualityProfile;
      const rawW = full.w * qp.artScale;
      const rawH = full.h * qp.artScale;
      const area = Math.max(1, rawW * rawH);
      const areaScale = area > qp.artMaxPx ? Math.sqrt(qp.artMaxPx / area) : 1;
      const edgeScale = Math.min(1, 3200 / Math.max(1, rawW, rawH));
      const s = Math.min(areaScale, edgeScale);
      const aw = Math.max(320, Math.round(rawW * s));
      const ah = Math.max(200, Math.round(rawH * s));
      const aspect = Math.max(0.4, Math.min(3.5, ws.w / Math.max(1, ws.h)));
      // Scale uDpr so R = uRes / uDpr matches the window's CSS pixels on both still and live canvases.
      return {
        w: aw,
        h: ah,
        dpr: aw / Math.max(1, ws.w),
        webpQ: qp.artWebpQ,
        bucket: Math.round(aspect * 50) + ':' + aw + 'x' + ah
      };
    }
    const artStore = win ? (win.__agSceneArtStore = win.__agSceneArtStore || Object.create(null)) : Object.create(null);
    function revokeBlobUrl(url) {
      if (typeof url === 'string' && url.indexOf('blob:') === 0 && win && win.URL && typeof win.URL.revokeObjectURL === 'function') {
        try { win.URL.revokeObjectURL(url); } catch (e) {}
      }
    }
    {
      const artPrefix = SCENE_CACHE_VER + ':';
      for (const ak of Object.keys(artStore)) {
        if (!ak.startsWith(artPrefix)) {
          revokeBlobUrl(artStore[ak]);
          delete artStore[ak];
        }
      }
    }

    const artCache = {
      key(m) {
        const sz = computeArtSize();
        const fragLen = typeof spec.fragment === 'function' ? String(spec.fragment(m, sceneQualityLevel)).length : 0;
        const statLen = typeof spec.staticFragment === 'function' ? String(spec.staticFragment(m, sceneQualityLevel)).length : 0;
        return SCENE_CACHE_VER + ':' + spec.id + ':' + m + ':' + sceneResKey + ':' + sceneQualityKey + ':' + sz.bucket + ':' + fragLen + ':' + statLen;
      },
      get(m) { return artStore[this.key(m)] || ''; },
      set(m, v, k) {
        const key = k || this.key(m);
        const prev = artStore[key];
        if (prev && prev !== v) revokeBlobUrl(prev);
        delete artStore[key];
        artStore[key] = v;
        const keys = Object.keys(artStore);
        while (keys.length > 6) {
          const oldest = keys.shift();
          if (!oldest || oldest === key || oldest === artAppliedKey) continue;
          revokeBlobUrl(artStore[oldest]);
          delete artStore[oldest];
        }
      }
    };
    let artTimer = 0;
    let artIdleId = 0;
    let artBusy = false;
    let artAppliedKey = '';
    let artAppliedMode = '';
    let t0 = 0;
    let act = 0;
    const ptr = { tx: 0.5, ty: 0.5, x: 0.5, y: 0.5, last: -1e9 };

    function clock() {
      return win && win.performance && typeof win.performance.now === 'function' ? win.performance.now() : Date.now();
    }

    function getBody() {
      return safeCtx.body || (doc ? doc.body : null);
    }

    function isPluginContext() {
      return Boolean(safeCtx.isPluginFrame) || attr(rootEl, 'data-ag-page-type') === 'plugin';
    }

    function isReducedMotion() {
      try {
        return Boolean(win && typeof win.matchMedia === 'function' && win.matchMedia('(prefers-reduced-motion: reduce)').matches);
      } catch (e) {
        return false;
      }
    }

    function isVisible(el) {
      if (!el || el.isConnected === false) return false;
      try {
        if (typeof el.checkVisibility === 'function') {
          return Boolean(el.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
        }
        const gcs = win && typeof win.getComputedStyle === 'function' ? win.getComputedStyle.bind(win) : typeof getComputedStyle === 'function' ? getComputedStyle : null;
        if (gcs) {
          const bodyEl = getBody();
          let cur = el;
          for (let depth = 0; cur && (depth === 0 || cur.nodeType === 1) && depth < 64; depth++) {
            const cs = gcs(cur);
            if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') <= 0.01)) return false;
            if (cur === rootEl || cur === bodyEl) break;
            cur = cur.parentElement || cur.parentNode;
          }
        }
        const r = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
        return !r || (r.width > 0 && r.height > 0);
      } catch (e) {
        return false;
      }
    }

    function query(sel) {
      try {
        return doc && typeof doc.querySelector === 'function' ? doc.querySelector(sel) : null;
      } catch (e) {
        return null;
      }
    }

    function queryAll(sel) {
      try {
        if (doc && typeof doc.querySelectorAll === 'function') {
          const list = doc.querySelectorAll(sel);
          if (list && list.length) return list;
        }
      } catch (e) {}
      const single = query(sel);
      return single ? [single] : [];
    }

    function findHomeAnchor() {
      const nodes = queryAll('[data-testid="home-greeting"], [data-testid="home-splash-content"]');
      for (let i = 0; i < nodes.length; i++) {
        if (isVisible(nodes[i])) return nodes[i];
      }
      return null;
    }

    function findAnyHomeAnchor() {
      return query('[data-testid="home-greeting"], [data-testid="home-splash-content"]');
    }

    function hasVisibleConversation() {
      const nodes = queryAll('[data-testid="conversation-view"][data-cascade-id], [data-testid="user-message-content"]');
      for (let i = 0; i < nodes.length; i++) {
        if (isVisible(nodes[i])) return true;
      }
      return false;
    }

    function hasOpenDialog() {
      const nodes = queryAll('[role="dialog"], [role="alertdialog"]');
      for (let i = 0; i < nodes.length; i++) {
        if (isVisible(nodes[i])) return true;
      }
      return false;
    }

    function findBrowserHoleNode() {
      const bodyEl = getBody();
      if (attr(bodyEl, 'data-has-browser-hole') === 'true') return bodyEl;
      if (attr(rootEl, 'data-has-browser-hole') === 'true') return rootEl;
      return query('[data-has-browser-hole="true"]');
    }

    function hasBrowserHole() {
      return Boolean(findBrowserHoleNode());
    }

    function readInfo() {
      const plugin = !doc || isPluginContext();
      const hole = !plugin && hasBrowserHole();
      const dialog = !plugin && hasOpenDialog();
      const enabled = attr(rootEl, 'data-ag-dynamic-bg') !== 'off';
      const anchor = plugin ? null : findHomeAnchor();
      const home = Boolean(anchor && !hasVisibleConversation());
      const main =
        (anchor && anchor.closest && anchor.closest('[data-main-content-body]')) ||
        query('[data-main-content-body]') ||
        null;
      return { mode, plugin, hole, dialog, enabled, home, main };
    }

    // Detects whether mode `m` relies on a custom main-thread GPU prepass (e.g. Washi light poetry/ridge FBOs).
    function modeNeedsPrepass(m) {
      if (typeof spec.prepass !== 'function') return false;
      if (typeof spec.warmup !== 'function') return true;
      let touched = false;
      const spy = {
        get createFramebuffer() { touched = true; return undefined; },
        get createShader() { touched = true; return undefined; },
        get getExtension() { touched = true; return undefined; }
      };
      try {
        spec.warmup(spy, m, sceneQualityLevel);
      } catch (e) {
        return true;
      }
      return touched;
    }

    function canUseWorker(m) {
      if (win && win.__agSceneWorkerBlocked) return false;
      if (modeNeedsPrepass(m)) return false;
      const CanvasCtor = (win && win.HTMLCanvasElement) || (typeof HTMLCanvasElement !== 'undefined' ? HTMLCanvasElement : null);
      return Boolean(
        win &&
        typeof win.Worker === 'function' &&
        typeof win.Blob === 'function' &&
        win.URL &&
        typeof win.URL.createObjectURL === 'function' &&
        typeof win.createImageBitmap === 'function' &&
        CanvasCtor &&
        CanvasCtor.prototype &&
        typeof CanvasCtor.prototype.transferControlToOffscreen === 'function'
      );
    }

    function shadersForMode(m) {
      return {
        frag: typeof spec.fragment === 'function' ? spec.fragment(m, sceneQualityLevel) : '',
        liveFrag: typeof spec.liveFragment === 'function' ? spec.liveFragment(m, sceneQualityLevel) : '',
        staticFrag: typeof spec.staticFragment === 'function' ? spec.staticFragment(m, sceneQualityLevel) : ''
      };
    }

    function closeSerializedTextures(map) {
      if (!map) return;
      for (const k in map) {
        const d = map[k];
        if (!d) continue;
        try { if (d.bitmap && typeof d.bitmap.close === 'function') d.bitmap.close(); } catch (e) {}
        if (Array.isArray(d.bitmaps)) {
          for (let i = 0; i < d.bitmaps.length; i++) {
            try { if (d.bitmaps[i] && typeof d.bitmaps[i].close === 'function') d.bitmaps[i].close(); } catch (e) {}
          }
        }
      }
    }

    function serializeTextures(texMap, onDone) {
      const keys = texMap ? Object.keys(texMap) : [];
      if (keys.length === 0) {
        onDone(Object.create(null), []);
        return;
      }
      const out = Object.create(null);
      const transfer = [];
      const tasks = [];
      // Bake flipY/premultiplyAlpha into ImageBitmap at creation because WebGL2 ignores UNPACK_* on ImageBitmap.
      const channelBmpOpts = { imageOrientation: 'flipY', premultiplyAlpha: 'none' };
      const rgbaBmpOpts = {
        imageOrientation: 'flipY',
        premultiplyAlpha: spec.premultiplyAlpha ? 'premultiply' : 'none'
      };
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const src = texMap[k];
        if (!src) continue;
        if (Array.isArray(src.pack) && src.pack.length === 4) {
          tasks.push(
            Promise.all(src.pack.map((c) => win.createImageBitmap(c, channelBmpOpts))).then((bms) => {
              out[k] = { kind: 'pack', bitmaps: bms, w: src.w, h: src.h, repeatX: Boolean(src.repeatX), repeatY: Boolean(src.repeatY) };
              for (let j = 0; j < bms.length; j++) transfer.push(bms[j]);
            })
          );
        } else if (src.data) {
          const cp = new Float32Array(src.data);
          out[k] = { kind: 'r16f', data: cp, w: src.w, h: src.h, repeatX: Boolean(src.repeatX), repeatY: Boolean(src.repeatY) };
          transfer.push(cp.buffer);
        } else if (src.r8) {
          const cp = new Uint8Array(src.r8);
          out[k] = { kind: 'r8', data: cp, w: src.w, h: src.h, repeatX: Boolean(src.repeatX), repeatY: Boolean(src.repeatY) };
          transfer.push(cp.buffer);
        } else {
          tasks.push(
            win.createImageBitmap(src, rgbaBmpOpts).then((bm) => {
              out[k] = { kind: 'bitmap', bitmap: bm, repeatX: Boolean(src.repeatX), repeatY: Boolean(src.repeatY) };
              transfer.push(bm);
            })
          );
        }
      }
      if (tasks.length === 0) {
        onDone(out, transfer);
        return;
      }
      Promise.all(tasks).then(
        () => onDone(out, transfer),
        () => {
          closeSerializedTextures(out);
          onDone(null, null);
        }
      );
    }

    function clearWorkerReadyTimer() {
      if (workerReadyTimer && win && typeof win.clearTimeout === 'function') {
        try { win.clearTimeout(workerReadyTimer); } catch (e) {}
      }
      workerReadyTimer = 0;
    }

    function disposeWorkerInstance(w, url, graceful) {
      const revokeUrl = function () {
        if (url && win && win.URL && typeof win.URL.revokeObjectURL === 'function') {
          try { win.URL.revokeObjectURL(url); } catch (e) {}
        }
      };
      if (!w) {
        revokeUrl();
        return;
      }
      if (graceful && win && typeof win.setTimeout === 'function') {
        let settled = false;
        let timer = 0;
        const finish = function () {
          if (settled) return;
          settled = true;
          if (timer && typeof win.clearTimeout === 'function') {
            try { win.clearTimeout(timer); } catch (e) {}
          }
          timer = 0;
          try { w.onmessage = null; } catch (e) {}
          try { w.onerror = null; } catch (e) {}
          try { w.terminate(); } catch (e) {}
          revokeUrl();
        };
        w.onmessage = function (ev) {
          if (ev && ev.data && ev.data.type === 'disposed') finish();
        };
        w.onerror = finish;
        timer = win.setTimeout(finish, 120);
        try {
          w.postMessage({ type: 'dispose' });
        } catch (e) {
          finish();
        }
        return;
      }
      try { w.onmessage = null; } catch (e) {}
      try { w.onerror = null; } catch (e) {}
      if (graceful) {
        try { w.postMessage({ type: 'dispose' }); } catch (e) {}
      }
      try { w.terminate(); } catch (e) {}
      revokeUrl();
    }

    function failWorkerArtCallbacks(aborted) {
      for (const id in workerArtCallbacks) {
        const cb = workerArtCallbacks[id];
        delete workerArtCallbacks[id];
        try { cb('', Boolean(aborted)); } catch (e) {}
      }
    }

    function postWorkerPause() {
      if (!worker || workerPaused) return;
      workerPaused = true;
      try { worker.postMessage({ type: 'pause' }); } catch (e) {}
    }

    function postWorkerResume(forceDraw, resetShown) {
      if (!worker) return;
      if (!workerPaused && !forceDraw && !resetShown) return;
      workerPaused = false;
      try {
        worker.postMessage({
          type: 'resume',
          stillOnly: stillOnly,
          forceDraw: Boolean(forceDraw),
          resetShown: Boolean(resetShown)
        });
      } catch (e) {}
    }

    function fallbackFromWorker(targetMain) {
      if (win) win.__agSceneWorkerBlocked = true;
      workerSeq++;
      workerModeSeq++;
      workerModePending = false;
      workerResizeSeq++;
      workerResizePending = false;
      clearWorkerReadyTimer();
      failWorkerArtCallbacks(false);
      const oldW = worker;
      const oldUrl = workerUrl;
      worker = null;
      workerUrl = '';
      workerReady = false;
      workerPaused = false;
      disposeWorkerInstance(oldW, oldUrl, false);
      if (canvas && canvas.parentNode) {
        try { canvas.parentNode.removeChild(canvas); } catch (e) {}
      }
      canvas = null;
      shown = false;
      built = null;
      cw = 0;
      ch = 0;
      fullW = 0;
      fullH = 0;
      if (mounted && targetMain && targetMain.isConnected !== false && rect.width >= MIN_W && rect.height >= MIN_H) {
        show(targetMain, rect.width, rect.height);
      }
    }

    function requestSync() {
      if (!mounted || syncRafId !== null) return;
      if (win && typeof win.requestAnimationFrame === 'function') {
        let ran = false;
        let returned = false;
        const id = win.requestAnimationFrame(function () {
          if (!returned) {
            ran = true;
            return;
          }
          syncRafId = null;
          sync();
        });
        returned = true;
        if (ran) sync();
        else syncRafId = id;
      } else {
        sync();
      }
    }

    function clearSettleTimer() {
      if (settleTimerId && win && typeof win.clearTimeout === 'function') {
        try { win.clearTimeout(settleTimerId); } catch (e) {}
      }
      settleTimerId = 0;
      settleAttempt = 0;
    }

    function scheduleSettleRecheck(reset) {
      if (!mounted || !win || typeof win.setTimeout !== 'function') return;
      if (reset) clearSettleTimer();
      if (settleTimerId || settleAttempt >= SETTLE_DELAYS.length) return;
      const delay = SETTLE_DELAYS[settleAttempt++];
      settleTimerId = win.setTimeout(function () {
        settleTimerId = 0;
        if (mounted) requestSync();
      }, delay);
    }

    function observeMainHost(main) {
      if (!resizeObserver) return;
      if (main && main !== observedHost) {
        try {
          if (observedHost) resizeObserver.unobserve(observedHost);
          resizeObserver.observe(main);
          observedHost = main;
        } catch (e) {}
      } else if (!main && observedHost) {
        try { resizeObserver.unobserve(observedHost); } catch (e) {}
        observedHost = null;
      }
    }

    function watchHiddenAnchor(node) {
      const IoCtor = (win && typeof win.IntersectionObserver === 'function' && win.IntersectionObserver) ||
        (typeof IntersectionObserver === 'function' ? IntersectionObserver : null);
      if (!node || !IoCtor) {
        if (anchorIo) {
          try { anchorIo.disconnect(); } catch (e) {}
          anchorIo = null;
        }
        observedAnchor = null;
        return;
      }
      if (node === observedAnchor && anchorIo) return;
      if (anchorIo) {
        try { anchorIo.disconnect(); } catch (e) {}
        anchorIo = null;
      }
      observedAnchor = node;
      try {
        anchorIo = new IoCtor(function (entries) {
          if (!mounted) return;
          for (let i = 0; i < entries.length; i++) {
            if (entries[i] && entries[i].isIntersecting) {
              scheduleSettleRecheck(true);
              requestSync();
              return;
            }
          }
        });
        anchorIo.observe(node);
      } catch (e) {
        anchorIo = null;
        observedAnchor = null;
      }
    }

    function watchHoleNode(node) {
      const bodyEl = getBody();
      const MoCtor = (win && typeof win.MutationObserver === 'function' && win.MutationObserver) ||
        (typeof MutationObserver === 'function' ? MutationObserver : null);
      if (!node || node === bodyEl || node === rootEl || !MoCtor) {
        if (holeAttrObserver) {
          try { holeAttrObserver.disconnect(); } catch (e) {}
          holeAttrObserver = null;
        }
        observedHoleNode = null;
        return;
      }
      if (node === observedHoleNode && holeAttrObserver) return;
      if (holeAttrObserver) {
        try { holeAttrObserver.disconnect(); } catch (e) {}
        holeAttrObserver = null;
      }
      observedHoleNode = node;
      try {
        holeAttrObserver = new MoCtor(requestSync);
        holeAttrObserver.observe(node, {
          attributes: true,
          subtree: false,
          attributeFilter: ['data-has-browser-hole']
        });
      } catch (e) {
        holeAttrObserver = null;
        observedHoleNode = null;
      }
    }

    function syncSidebarOffset() {
      if (!rootEl || !rootEl.style || !doc || typeof doc.querySelector !== 'function') return;
      try {
        const sb = doc.querySelector('.bg-sidebar:not(.agy-inset-shell .bg-sidebar, [role="dialog"] .bg-sidebar)');
        if (!sb || typeof sb.getBoundingClientRect !== 'function') return;
        const r = sb.getBoundingClientRect();
        if (!r || !r.width || !r.height) return;
        const pos = Math.round(-r.left) + 'px ' + Math.round(-r.top) + 'px';
        if (pos !== lastSidebarArtPos) {
          rootEl.style.setProperty('--ag-sidebar-art-pos', pos);
          lastSidebarArtPos = pos;
        }
      } catch (e) {}
    }

    function sync() {
      if (syncRafId !== null && win && typeof win.cancelAnimationFrame === 'function') {
        try { win.cancelAnimationFrame(syncRafId); } catch (e) {}
        syncRafId = null;
      }
      if (!mounted) return;
      const nextResKey = readSceneResolution();
      const nextQualityKey = readSceneQuality();
      const prefsChanged = nextResKey !== sceneResKey || nextQualityKey !== sceneQualityKey;
      if (prefsChanged) {
        sceneResKey = nextResKey;
        sceneQualityKey = nextQualityKey;
        sceneQualityProfile = SCENE_QUALITY_PROFILES[sceneQualityKey];
        sceneQualityLevel = sceneQualityProfile.level;
        syncKitQuality();
      }
      const info = readInfo();
      if (!info.plugin) {
        syncSidebarOffset();
        const cachedArt = artCache.get(mode);
        if (cachedArt) {
          if (artAppliedKey !== artCache.key(mode)) applyArt();
        } else if (!artTimer && !artIdleId && !artBusy) {
          scheduleArt();
        }
      }
      dialogPaused = Boolean(info.dialog);
      observeMainHost(info.main);
      if (rootEl) {
        if (info.hole) {
          if (attr(rootEl, 'data-ag-has-hole') !== 'true') rootEl.setAttribute('data-ag-has-hole', 'true');
        } else if (attr(rootEl, 'data-ag-has-hole') !== null) {
          rootEl.removeAttribute('data-ag-has-hole');
        }
      }
      if (typeof spec.onSync === 'function') {
        try { spec.onSync(info, api); } catch (e) {}
      }
      const blocked = info.plugin || info.hole || !info.enabled || !info.home || !info.main;
      if (blocked) {
        lastBlockReason = info.plugin
          ? 'plugin'
          : info.hole
          ? 'browser-hole'
          : !info.enabled
          ? 'disabled'
          : !info.home
          ? 'not-home'
          : 'no-main';
        watchHoleNode(info.hole ? findBrowserHoleNode() : null);
        if (!info.plugin && !info.hole && info.enabled && !info.home) {
          const hiddenAnchor = findAnyHomeAnchor();
          if (hiddenAnchor) {
            watchHiddenAnchor(hiddenAnchor);
            scheduleSettleRecheck(false);
          } else {
            watchHiddenAnchor(null);
          }
        } else {
          watchHiddenAnchor(null);
        }
        const leavingHome = !info.plugin && !info.hole && info.enabled && !info.home && Boolean(info.main);
        teardown(leavingHome);
        if (!info.plugin && !artCache.get(mode) && !artTimer && !artIdleId && !artBusy) {
          scheduleArt();
        }
        return;
      }
      watchHoleNode(null);
      watchHiddenAnchor(null);
      let r = null;
      try { r = info.main.getBoundingClientRect(); } catch (e) {}
      if (!r || r.width < MIN_W || r.height < MIN_H) {
        lastBlockReason = 'too-small';
        scheduleSettleRecheck(false);
        teardown();
        return;
      }
      clearSettleTimer();
      lastBlockReason = '';
      rect = { left: r.left, top: r.top, width: r.width, height: r.height };
      show(info.main, r.width, r.height, prefsChanged);
    }

    const supportsFbo = AG_SCENE_GL.supportsFbo;

    function hasStaticPass(m, g) {
      return Boolean(staticFloatOk && typeof spec.staticFragment === 'function' && spec.staticFragment(m, sceneQualityLevel) && supportsFbo(g));
    }

    const linkProgram = AG_SCENE_GL.linkProgram;
    const programReady = AG_SCENE_GL.programReady;
    const compile = AG_SCENE_GL.compile;

    function programFor(m) {
      const useStatic = hasStaticPass(m, gl);
      const src = useStatic && typeof spec.liveFragment === 'function'
        ? spec.liveFragment(m, sceneQualityLevel)
        : spec.fragment(m, sceneQualityLevel);
      if (programs[m] && programs[m].src === src) return programs[m];
      if (programs[m]) {
        deleteEntry(programs[m]);
        delete programs[m];
      }
      const entry = linkProgram(gl, src);
      entry.src = src;
      programs[m] = entry;
      return entry;
    }

    function staticProgramFor(m) {
      const src = spec.staticFragment(m, sceneQualityLevel);
      if (staticPrograms[m] && staticPrograms[m].src === src) return staticPrograms[m];
      if (staticPrograms[m]) {
        deleteEntry(staticPrograms[m]);
        delete staticPrograms[m];
      }
      const entry = linkProgram(gl, src);
      entry.src = src;
      staticPrograms[m] = entry;
      return entry;
    }

    function uniformLoc(entry, name) {
      return AG_SCENE_GL.uniformLoc(gl, entry, name);
    }

    function initGl() {
      try {
        gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
      } catch (e) {
        gl = null;
      }
      if (!gl) return false;
      vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      parallelExt = null;
      try { parallelExt = typeof gl.getExtension === 'function' ? gl.getExtension('KHR_parallel_shader_compile') : null; } catch (e) {}
      staticFloatOk = AG_SCENE_GL.supportsStaticFloat(gl);
      return true;
    }

    function clearLostRetryTimer() {
      if (lostRetryTimer && win && typeof win.clearTimeout === 'function') {
        try { win.clearTimeout(lostRetryTimer); } catch (e) {}
      }
      lostRetryTimer = 0;
    }

    function onContextLost(e) {
      try { if (e && typeof e.preventDefault === 'function') e.preventDefault(); } catch (err) {}
      lostAt = Date.now();
      teardown(false);
      clearLostRetryTimer();
      if (mounted && win && typeof win.setTimeout === 'function') {
        lostRetryTimer = win.setTimeout(function () {
          lostRetryTimer = 0;
          if (mounted) requestSync();
        }, LOST_RETRY_MS + 50);
      }
    }

    function clearCanvasScrollVars(cv) {
      if (!cv || !cv.style) return;
      if (typeof cv.style.removeProperty === 'function') {
        cv.style.removeProperty('--ag-scene-scroll-x');
        cv.style.removeProperty('--ag-scene-scroll-y');
      } else if (typeof cv.style.setProperty === 'function') {
        cv.style.setProperty('--ag-scene-scroll-x', '0px');
        cv.style.setProperty('--ag-scene-scroll-y', '0px');
      }
    }

    function detachScrollHost() {
      if (scrollHost && hostScrollHandler && typeof scrollHost.removeEventListener === 'function') {
        try { scrollHost.removeEventListener('scroll', hostScrollHandler, { passive: true }); } catch (e) {
          try { scrollHost.removeEventListener('scroll', hostScrollHandler); } catch (err) {}
        }
      }
      scrollHost = null;
    }

    function syncHostScroll(recheckOverflow) {
      if (!canvas || !host || !canvas.style || typeof canvas.style.setProperty !== 'function') return;
      const maxX = Math.max(0, (host.scrollWidth || 0) - (host.clientWidth || 0));
      const maxY = Math.max(0, (host.scrollHeight || 0) - (host.clientHeight || 0));
      const sx = Math.max(0, Math.min(host.scrollLeft || 0, maxX));
      const sy = Math.max(0, Math.min(host.scrollTop || 0, maxY));
      if (recheckOverflow || sx !== lastScrollX) {
        canvas.style.setProperty('--ag-scene-scroll-x', sx + 'px');
        lastScrollX = sx;
      }
      if (recheckOverflow || sy !== lastScrollY) {
        canvas.style.setProperty('--ag-scene-scroll-y', sy + 'px');
        lastScrollY = sy;
      }
    }

    function bindScrollHost(nextHost) {
      if (scrollHost === nextHost) return;
      detachScrollHost();
      scrollHost = nextHost;
      if (scrollHost && typeof scrollHost.addEventListener === 'function') {
        if (!hostScrollHandler) {
          hostScrollHandler = function () { syncHostScroll(false); };
        }
        try { scrollHost.addEventListener('scroll', hostScrollHandler, { passive: true }); } catch (e) {}
      }
    }

    function buildMatchesSize(b, wPx, hPx) {
      if (!b || b.mode !== mode || b.quality !== sceneQualityKey) return false;
      if (REUSE_ON_RESIZE) {
        const curAsp = wPx / Math.max(1, hPx);
        const oldAsp = b.w / Math.max(1, b.h);
        return wPx <= b.w * 1.25 && hPx <= b.h * 1.25 && Math.abs(curAsp - oldAsp) / Math.max(0.1, oldAsp) <= 0.22;
      }
      return (
        Math.abs(wPx - b.w) / Math.max(1, b.w) <= REBUILD_TOLERANCE &&
        Math.abs(hPx - b.h) / Math.max(1, b.h) <= REBUILD_TOLERANCE
      );
    }

    function ensureBuiltCache(wPx, hPx, nextDpr, targetMode) {
      let cache = getBuildCache(targetMode);
      const matches = cache && cache.mode === targetMode && cache.quality === sceneQualityKey && (
        REUSE_ON_RESIZE
          ? wPx <= cache.w * 1.25 && hPx <= cache.h * 1.25 && Math.abs(wPx / Math.max(1, hPx) - cache.w / Math.max(1, cache.h)) / Math.max(0.1, cache.w / Math.max(1, cache.h)) <= 0.22
          : Math.abs(wPx - cache.w) / Math.max(1, cache.w) <= REBUILD_TOLERANCE && Math.abs(hPx - cache.h) / Math.max(1, cache.h) <= REBUILD_TOLERANCE
      );
      if (!matches) {
        const out = typeof spec.build === 'function' ? spec.build(wPx, hPx, nextDpr, targetMode, kit) || {} : {};
        cache = { w: wPx, h: hPx, mode: targetMode, quality: sceneQualityKey, tex: out.tex || {}, uni: out.uni || {} };
        setBuildCache(targetMode, cache);
      }
      return cache;
    }

    function clearResizeTimer() {
      if (resizeDebounceTimer && win && typeof win.clearTimeout === 'function') {
        try { win.clearTimeout(resizeDebounceTimer); } catch (e) {}
      }
      resizeDebounceTimer = 0;
      pendingSize = null;
    }

    function sendWorkerResize(nw, nh, nfw, nfh, nextDpr, forceFirstFrame) {
      cw = nw;
      ch = nh;
      fullW = nfw;
      fullH = nfh;
      dpr = nextDpr;
      const view = [viewU, viewV, viewDu, viewDv];
      const stale = !buildMatchesSize(built, fullW, fullH);
      const resizeGen = ++workerResizeSeq;
      const wantFirstFrame = Boolean(forceFirstFrame) && !(doc && doc.hidden) && !dialogPaused;
      if (!stale) {
        workerResizePending = false;
        try {
          worker.postMessage({
            type: 'resize',
            w: nw,
            h: nh,
            fullW: nfw,
            fullH: nfh,
            dpr: nextDpr,
            view: view,
            forceFirstFrame: wantFirstFrame
          });
          if (wantFirstFrame) workerPaused = false;
        } catch (e) {}
        return;
      }
      const cache = ensureBuiltCache(nfw, nfh, nextDpr, mode);
      built = { w: cache.w, h: cache.h, mode: mode, quality: sceneQualityKey, uni: cache.uni };
      const wRef = worker;
      const gen = workerSeq;
      workerResizePending = true;
      serializeTextures(cache.tex, function (texDescs, transfer) {
        if (!mounted || worker !== wRef || gen !== workerSeq || resizeGen !== workerResizeSeq || !texDescs) {
          if (worker === wRef && gen === workerSeq && resizeGen === workerResizeSeq) workerResizePending = false;
          closeSerializedTextures(texDescs);
          return;
        }
        workerResizePending = false;
        const drawNow = Boolean(forceFirstFrame) && !(doc && doc.hidden) && !dialogPaused;
        try {
          worker.postMessage(
            {
              type: 'resize',
              w: nw,
              h: nh,
              fullW: nfw,
              fullH: nfh,
              dpr: nextDpr,
              view: view,
              uni: cache.uni,
              textures: texDescs,
              forceFirstFrame: drawNow
            },
            transfer
          );
          if (drawNow) workerPaused = false;
        } catch (e) {
          closeSerializedTextures(texDescs);
        }
      });
    }

    function sendWorkerMode(nextMode, nw, nh, nfw, nfh, nextDpr) {
      workerResizeSeq++;
      workerResizePending = false;
      if (typeof nw === 'number' && nw > 0 && typeof nh === 'number' && nh > 0) {
        cw = nw;
        ch = nh;
        fullW = nfw || nw;
        fullH = nfh || nh;
        dpr = nextDpr || dpr;
      }
      const view = [viewU, viewV, viewDu, viewDv];
      const cache = ensureBuiltCache(fullW, fullH, dpr, nextMode);
      built = { w: cache.w, h: cache.h, mode: nextMode, quality: sceneQualityKey, uni: cache.uni };
      const wRef = worker;
      const gen = workerSeq;
      const modeGen = ++workerModeSeq;
      workerModePending = true;
      serializeTextures(cache.tex, function (texDescs, transfer) {
        if (!mounted || worker !== wRef || gen !== workerSeq || modeGen !== workerModeSeq || !texDescs) {
          if (worker === wRef && gen === workerSeq && modeGen === workerModeSeq) workerModePending = false;
          closeSerializedTextures(texDescs);
          return;
        }
        workerModePending = false;
        const wantFrame = !(doc && doc.hidden);
        try {
          worker.postMessage(
            {
              type: 'mode',
              mode: nextMode,
              w: cw,
              h: ch,
              fullW: fullW,
              fullH: fullH,
              dpr: dpr,
              view: view,
              idleMs: idleMs(nextMode),
              activeMs: activeMs(),
              staticScale: staticScaleFor(nextMode),
              quality: sceneQualityLevel,
              stillOnly: stillOnly,
              shaders: shadersForMode(nextMode),
              uni: cache.uni,
              textures: texDescs,
              forceFirstFrame: wantFrame
            },
            transfer
          );
          if (wantFrame) workerPaused = false;
        } catch (e) {
          closeSerializedTextures(texDescs);
        }
      });
    }

    function startWorkerCanvas(main, nw, nh, nfw, nfh, nextDpr) {
      const gen = ++workerSeq;
      const cv = doc.createElement('canvas');
      cv.setAttribute('data-ag-scene-bg', '1');
      cv.setAttribute('data-ag-theme-node', spec.id);
      cv.setAttribute('aria-hidden', 'true');
      cv.id = 'ag-' + spec.id + '-live-bg';
      cv.style.opacity = '0';
      cv.style.transition = 'opacity 900ms ease';

      let url = '';
      let w = null;
      try {
        url = win.URL.createObjectURL(new win.Blob([WORKER_SRC], { type: 'application/javascript' }));
        w = new win.Worker(url);
      } catch (e) {
        if (url && win.URL && typeof win.URL.revokeObjectURL === 'function') {
          try { win.URL.revokeObjectURL(url); } catch (err) {}
        }
        if (win) win.__agSceneWorkerBlocked = true;
        return false;
      }

      let offscreen = null;
      try {
        offscreen = cv.transferControlToOffscreen();
      } catch (e) {
        disposeWorkerInstance(w, url, false);
        if (win) win.__agSceneWorkerBlocked = true;
        return false;
      }

      try {
        main.appendChild(cv);
      } catch (e) {
        disposeWorkerInstance(w, url, false);
        return false;
      }

      canvas = cv;
      worker = w;
      workerUrl = url;
      workerReady = false;
      workerModeSeq++;
      workerModePending = false;
      workerResizeSeq++;
      workerResizePending = false;
      workerPaused = Boolean(doc && doc.hidden);
      host = main;
      shown = false;
      cw = nw;
      ch = nh;
      fullW = nfw;
      fullH = nfh;
      dpr = nextDpr;
      stillOnly = isReducedMotion();

      w.onmessage = function (ev) {
        if (!mounted || worker !== w || gen !== workerSeq) return;
        const msg = ev && ev.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'ready') {
          clearWorkerReadyTimer();
          workerReady = true;
          if (!artCache.get(mode) && !artTimer && !artIdleId && !artBusy) scheduleArt();
        } else if (msg.type === 'firstFrame') {
          drawCount = Math.max(drawCount + 1, msg.draws || 1);
          if (msg.mode === mode) {
            if (canvas && !shown) {
              shown = true;
              canvas.style.transition = 'opacity 900ms ease';
              canvas.style.opacity = '1';
            }
            if (dialogPaused || !focused || (doc && doc.hidden)) {
              postWorkerPause();
            }
          }
        } else if (msg.type === 'artResult') {
          const cb = workerArtCallbacks[msg.id];
          delete workerArtCallbacks[msg.id];
          if (cb) {
            let artUrl = '';
            if (msg.blob && msg.blob.size > 0 && win && win.URL && typeof win.URL.createObjectURL === 'function') {
              try { artUrl = win.URL.createObjectURL(msg.blob); } catch (e) { artUrl = ''; }
            }
            cb(artUrl, false);
          }
        } else if (msg.type === 'contextLost') {
          onContextLost();
        } else if (msg.type === 'error') {
          if (!workerReady) {
            fallbackFromWorker(main);
          } else if (msg.fatal) {
            glFailed = true;
            lastError = msg.reason || 'worker-webgl-error';
            teardown(false);
          }
        }
      };

      w.onerror = function () {
        if (!mounted || worker !== w || gen !== workerSeq) return;
        if (!workerReady) {
          fallbackFromWorker(main);
        } else {
          teardown(false);
        }
      };

      clearWorkerReadyTimer();
      const cache = ensureBuiltCache(fullW, fullH, dpr, mode);
      built = { w: cache.w, h: cache.h, mode: mode, quality: sceneQualityKey, uni: cache.uni };
      const initView = [viewU, viewV, viewDu, viewDv];
      serializeTextures(cache.tex, function (texDescs, transfer) {
        if (!mounted || worker !== w || gen !== workerSeq) {
          closeSerializedTextures(texDescs);
          return;
        }
        if (!texDescs) {
          fallbackFromWorker(main);
          return;
        }
        try {
          w.postMessage(
            {
              type: 'init',
              canvas: offscreen,
              w: cw,
              h: ch,
              fullW: fullW,
              fullH: fullH,
              dpr: dpr,
              view: initView,
              mode: mode,
              premultiplyAlpha: Boolean(spec.premultiplyAlpha),
              staticIdle: STATIC_IDLE,
              staticScale: staticScaleFor(mode),
              quality: sceneQualityLevel,
              idleMs: idleMs(mode),
              activeMs: activeMs(),
              pointerLiveMs: POINTER_LIVE_MS,
              timeOffset: spec.timeOffset || 0,
              artTime: typeof spec.artTime === 'number' ? spec.artTime : null,
              vs: VS,
              packVs: PACK_VS,
              head: HEAD,
              packFs: PACK_FS,
              shaders: shadersForMode(mode),
              uni: cache.uni,
              textures: texDescs,
              stillOnly: stillOnly,
              paused: workerPaused
            },
            [offscreen].concat(transfer)
          );
          if (!workerReady && win && typeof win.setTimeout === 'function') {
            clearWorkerReadyTimer();
            workerReadyTimer = win.setTimeout(function () {
              workerReadyTimer = 0;
              if (mounted && worker === w && gen === workerSeq && !workerReady) {
                fallbackFromWorker(main);
              }
            }, WORKER_HANDSHAKE_MS);
          }
        } catch (e) {
          closeSerializedTextures(texDescs);
          fallbackFromWorker(main);
        }
      });
      return true;
    }

    function applyCanvasSize(nw, nh, nfw, nfh, nextDpr) {
      cw = nw;
      ch = nh;
      fullW = nfw;
      fullH = nfh;
      dpr = nextDpr;
      needsResize = true;
      const stale = !buildMatchesSize(built, fullW, fullH);
      if (stale) needsBuild = true;
      if (hasStaticPass(mode, gl)) {
        const sScale = staticScaleFor(mode);
        const wantSW = Math.max(1, Math.round(fullW * sScale));
        const wantSH = Math.max(1, Math.round(fullH * sScale));
        if (stale || !staticTex || wantSW !== staticW || wantSH !== staticH) {
          needsStaticBake = true;
        }
      } else {
        needsStaticBake = false;
        if (staticTex || staticFbo) freeStaticFbo();
      }
    }

    function show(main, w, h, immediatePrefs) {
      if (glFailed) return;
      if (lostAt) {
        if (Date.now() - lostAt < LOST_RETRY_MS) return;
        lostAt = 0;
        clearLostRetryTimer();
      }
      flushRetiring();

      const wantWorker = canUseWorker(mode);
      if ((worker && !wantWorker) || (gl && wantWorker)) {
        teardown(false);
      }

      const ws = readWindowSize(w, h);
      winW = ws.w;
      winH = ws.h;
      const fullMetrics = computeCanvasMetrics(winW, winH);
      const nextDpr = fullMetrics.dpr;
      const nfw = fullMetrics.w;
      const nfh = fullMetrics.h;
      // Snap sub-viewport to integer texels of the full-window grid so uStatic samples exact texel centers.
      const x0 = Math.max(0, Math.min(nfw - 1, Math.round((rect.left / winW) * nfw)));
      const x1 = Math.max(x0 + 1, Math.min(nfw, Math.round(((rect.left + rect.width) / winW) * nfw)));
      const yTop = Math.max(0, Math.min(nfh - 1, Math.round((rect.top / winH) * nfh)));
      const yBot = Math.max(yTop + 1, Math.min(nfh, Math.round(((rect.top + rect.height) / winH) * nfh)));
      const nw = x1 - x0;
      const nh = yBot - yTop;
      const nextU = x0 / nfw;
      const nextV = (nfh - yBot) / nfh;
      const nextDu = nw / nfw;
      const nextDv = nh / nfh;
      const viewChanged =
        Math.abs(nextU - viewU) > 1e-4 ||
        Math.abs(nextV - viewV) > 1e-4 ||
        Math.abs(nextDu - viewDu) > 1e-4 ||
        Math.abs(nextDv - viewDv) > 1e-4;
      viewU = nextU;
      viewV = nextV;
      viewDu = nextDu;
      viewDv = nextDv;

      let freshlyAttached = false;
      if (!canvas || canvas.parentNode !== main) {
        teardown(false);
        if (wantWorker && startWorkerCanvas(main, nw, nh, nfw, nfh, nextDpr)) {
          bindScrollHost(main);
          lastScrollX = 0;
          lastScrollY = 0;
          syncHostScroll(false);
          return;
        }
        canvas = doc.createElement('canvas');
        canvas.setAttribute('data-ag-scene-bg', '1');
        canvas.setAttribute('data-ag-theme-node', spec.id);
        canvas.setAttribute('aria-hidden', 'true');
        canvas.id = 'ag-' + spec.id + '-live-bg';
        canvas.style.opacity = '0';
        canvas.style.transition = 'opacity 900ms ease';
        if (!initGl()) {
          glFailed = true;
          lastError = 'webgl2-unavailable';
          canvas = null;
          return;
        }
        if (typeof canvas.addEventListener === 'function') canvas.addEventListener('webglcontextlost', onContextLost, false);
        try {
          main.appendChild(canvas);
        } catch (e) {
          teardown(false);
          return;
        }
        host = main;
        shown = false;
        freshlyAttached = true;
      }

      bindScrollHost(main);
      const fullChanged = nfw !== fullW || nfh !== fullH || Math.abs(nextDpr - dpr) > 0.005;
      const canvasChanged = nw !== cw || nh !== ch;
      if (freshlyAttached) {
        lastScrollX = 0;
        lastScrollY = 0;
        syncHostScroll(false);
      } else if (fullChanged || canvasChanged) {
        syncHostScroll(true);
      }

      stillOnly = isReducedMotion();

      if (worker) {
        let resizeTriggeredFrame = false;
        const modeOrQualityChanged = Boolean(built && (built.mode !== mode || built.quality !== sceneQualityKey));
        if (modeOrQualityChanged) {
          clearResizeTimer();
          sendWorkerMode(mode, nw, nh, nfw, nfh, nextDpr);
        } else if (fullChanged) {
          if (!immediatePrefs && shown && built && fullW > 0 && fullH > 0 && win && typeof win.setTimeout === 'function') {
            pendingSize = { w: nw, h: nh, fw: nfw, fh: nfh, dpr: nextDpr };
            if (resizeDebounceTimer) { try { win.clearTimeout(resizeDebounceTimer); } catch (e) {} }
            resizeDebounceTimer = win.setTimeout(function () {
              resizeDebounceTimer = 0;
              if (!mounted || !worker || !pendingSize) return;
              const ps = pendingSize;
              pendingSize = null;
              sendWorkerResize(ps.w, ps.h, ps.fw, ps.fh, ps.dpr, false);
              if (workerReady && !artCache.get(mode) && !artTimer && !artIdleId && !artBusy) scheduleArt();
              if (!(doc && doc.hidden) && !dialogPaused && focused) postWorkerResume(true, false);
            }, RESIZE_DEBOUNCE_MS);
          } else {
            clearResizeTimer();
            resizeTriggeredFrame = Boolean((immediatePrefs || !shown || freshlyAttached || focused) && !dialogPaused);
            sendWorkerResize(nw, nh, nfw, nfh, nextDpr, resizeTriggeredFrame);
          }
        } else if (canvasChanged || viewChanged) {
          // Sidebar toggle/resize only changes the visible sub-rect while full-window textures and uStatic stay valid.
          clearResizeTimer();
          resizeTriggeredFrame = Boolean((immediatePrefs || !shown || freshlyAttached || focused) && !dialogPaused);
          sendWorkerResize(nw, nh, nfw, nfh, nextDpr, resizeTriggeredFrame);
        } else {
          clearResizeTimer();
        }
        if (doc && doc.hidden) {
          postWorkerPause();
        } else if (workerModePending || workerResizePending) {
          // Wait for async sendWorkerMode()/sendWorkerResize() to post updated textures before drawing.
        } else if (resizeTriggeredFrame) {
          // sendWorkerResize() already requested one refreshed frame with forceFirstFrame.
        } else if (immediatePrefs && !dialogPaused) {
          // Draw one refreshed frame immediately even if focus sits inside the Studio side pane.
          postWorkerResume(true, true);
        } else if ((dialogPaused && shown) || (!focused && shown)) {
          postWorkerPause();
        } else if (!shown || freshlyAttached || (!dialogPaused && focused)) {
          postWorkerResume(!shown || freshlyAttached || viewChanged || canvasChanged, !shown || freshlyAttached);
        }
        if (workerReady && !artCache.get(mode) && !artTimer && !artIdleId && !artBusy) scheduleArt();
        return;
      }

      if (fullChanged) {
        if (!immediatePrefs && shown && built && fullW > 0 && fullH > 0 && win && typeof win.setTimeout === 'function') {
          pendingSize = { w: nw, h: nh, fw: nfw, fh: nfh, dpr: nextDpr };
          if (resizeDebounceTimer) {
            try { win.clearTimeout(resizeDebounceTimer); } catch (e) {}
          }
          resizeDebounceTimer = win.setTimeout(function () {
            resizeDebounceTimer = 0;
            if (!mounted || !gl || !pendingSize) return;
            const ps = pendingSize;
            pendingSize = null;
            applyCanvasSize(ps.w, ps.h, ps.fw, ps.fh, ps.dpr);
            lastDraw = 0;
            if (!artCache.get(mode) && !artTimer && !artIdleId && !artBusy) scheduleArt();
            if (!(doc && doc.hidden) && !dialogPaused) startLoop();
          }, RESIZE_DEBOUNCE_MS);
        } else {
          clearResizeTimer();
          applyCanvasSize(nw, nh, nfw, nfh, nextDpr);
        }
      } else {
        clearResizeTimer();
        if (canvasChanged) {
          cw = nw;
          ch = nh;
          needsResize = true;
        }
        const stale = !buildMatchesSize(built, fullW, fullH);
        if (stale) needsBuild = true;
        if (hasStaticPass(mode, gl)) {
          const sScale = staticScaleFor(mode);
          const wantSW = Math.max(1, Math.round(fullW * sScale));
          const wantSH = Math.max(1, Math.round(fullH * sScale));
          if (stale || !staticTex || wantSW !== staticW || wantSH !== staticH) {
            needsStaticBake = true;
          }
        } else {
          needsStaticBake = false;
          if (staticTex || staticFbo) freeStaticFbo();
        }
      }
      if (doc.hidden) {
        stopLoop();
        return;
      }
      if (dialogPaused && shown) {
        stopLoop();
        return;
      }
      const needsFrame = !shown || Boolean(immediatePrefs) || needsBuild || needsStaticBake || needsResize || viewChanged || canvasChanged || (fullChanged && !pendingSize);
      if (needsFrame) lastDraw = 0;
      if ((!focused || dialogPaused) && !needsFrame) {
        stopLoop();
        return;
      }
      if (!t0) t0 = clock();
      if (!running || stillOnly || needsFrame) startLoop();
      if (!artCache.get(mode) && !artTimer && !artIdleId && !artBusy) scheduleArt();
    }

    const livePackHolder = { entry: null };

    function uploadTo(g, quadVao, packHolder, src) {
      return AG_SCENE_GL.uploadTo(g, quadVao, packHolder, src, Boolean(spec.premultiplyAlpha), win);
    }

    function upload(src) {
      return uploadTo(gl, vao, livePackHolder, src);
    }

    function deleteEntry(entry) {
      AG_SCENE_GL.deleteEntry(gl, entry);
    }

    function freeTextures() {
      if (gl) {
        for (const k in textures) {
          try { gl.deleteTexture(textures[k]); } catch (e) {}
        }
      }
      textures = Object.create(null);
    }

    function freeStaticFbo() {
      if (gl) {
        if (staticTex) {
          try { gl.deleteTexture(staticTex); } catch (e) {}
        }
        if (staticFbo) {
          try { gl.deleteFramebuffer(staticFbo); } catch (e) {}
        }
      }
      staticTex = null;
      staticFbo = null;
      staticW = 0;
      staticH = 0;
    }

    function bakeStaticLayer() {
      needsStaticBake = false;
      if (!gl || !built || !hasStaticPass(mode, gl)) {
        freeStaticFbo();
        return;
      }
      const scale = staticScaleFor(mode);
      const sw = Math.max(1, Math.round(fullW * scale));
      const sh = Math.max(1, Math.round(fullH * scale));
      if (!staticTex || !staticFbo || staticW !== sw || staticH !== sh) {
        freeStaticFbo();
        staticTex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, staticTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, sw, sh, 0, gl.RGBA, gl.HALF_FLOAT, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        staticFbo = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, staticFbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, staticTex, 0);
        if (typeof gl.checkFramebufferStatus === 'function' && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          staticFloatOk = false;
          freeStaticFbo();
          for (const m in programs) {
            deleteEntry(programs[m]);
            delete programs[m];
          }
          return;
        }
        staticW = sw;
        staticH = sh;
      } else {
        gl.bindFramebuffer(gl.FRAMEBUFFER, staticFbo);
      }
      const entry = staticProgramFor(mode);
      gl.viewport(0, 0, sw, sh);
      gl.useProgram(entry.p);
      gl.bindVertexArray(vao);
      if (typeof gl.uniform4f === 'function') gl.uniform4f(uniformLoc(entry, 'uView'), 0, 0, 1, 1);
      gl.uniform2f(uniformLoc(entry, 'uRes'), sw, sh);
      gl.uniform1f(uniformLoc(entry, 'uTime'), typeof spec.artTime === 'number' ? spec.artTime : (spec.timeOffset || 0));
      gl.uniform1f(uniformLoc(entry, 'uDpr'), dpr * scale);
      gl.uniform2f(uniformLoc(entry, 'uMouse'), 0.5, 0.5);
      gl.uniform1f(uniformLoc(entry, 'uAct'), 0);
      gl.uniform1f(uniformLoc(entry, 'uDark'), mode === 'dark' ? 1 : 0);
      gl.uniform1f(uniformLoc(entry, 'uQuality'), sceneQualityLevel);
      for (const k in built.uni) gl.uniform1f(uniformLoc(entry, k), built.uni[k]);
      let unit = 0;
      for (const k in textures) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, textures[k]);
        gl.uniform1i(uniformLoc(entry, k), unit);
        unit++;
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    function build() {
      needsBuild = false;
      freeTextures();
      const cache = ensureBuiltCache(fullW, fullH, dpr, mode);
      for (const k in cache.tex) textures[k] = upload(cache.tex[k]);
      built = { w: cache.w, h: cache.h, mode, quality: sceneQualityKey, uni: cache.uni };
      if (hasStaticPass(mode, gl)) needsStaticBake = true;
      else if (staticTex || staticFbo) freeStaticFbo();
    }

    function encodeCanvasArt(cv, onDone, webpQ) {
      const q = typeof webpQ === 'number' && webpQ > 0 && webpQ <= 1 ? webpQ : 0.88;
      const jq = Math.min(0.95, q + 0.04);
      try {
        if (typeof cv.toBlob === 'function' && win && win.URL && typeof win.URL.createObjectURL === 'function') {
          cv.toBlob(function (blob) {
            if (blob && blob.size > 0) {
              try { onDone(win.URL.createObjectURL(blob)); return; } catch (e) {}
            }
            try {
              cv.toBlob(function (jb) {
                if (jb && jb.size > 0) {
                  try { onDone(win.URL.createObjectURL(jb)); return; } catch (e) {}
                }
                onDone('');
              }, 'image/jpeg', jq);
            } catch (e) {
              onDone('');
            }
          }, 'image/webp', q);
          return;
        }
        if (typeof cv.toDataURL === 'function') {
          let url = cv.toDataURL('image/webp', q);
          if (url.indexOf('data:image/webp') !== 0) url = cv.toDataURL('image/jpeg', jq);
          onDone(url || '');
          return;
        }
      } catch (e) {}
      onDone('');
    }

    function runPrepass(g, frame) {
      if (typeof spec.prepass !== 'function') return null;
      const extra = spec.prepass(g, frame);
      if (extra) g.bindFramebuffer(g.FRAMEBUFFER, null);
      return extra;
    }

    function releasePrepass(g) {
      if (!g || typeof spec.release !== 'function') return;
      try { spec.release(g); } catch (e) {}
    }

    function draw(now, neutral) {
      if (!gl || !built) return false;
      let entry = programFor(mode);
      const bakeEntry = needsStaticBake && hasStaticPass(mode, gl) ? staticProgramFor(mode) : null;
      if (typeof spec.warmup === 'function') {
        try { spec.warmup(gl, mode); } catch (e) {}
      }
      const mainReady = programReady(gl, entry, parallelExt);
      if (bakeEntry && !programReady(gl, bakeEntry, parallelExt)) return false;
      if (!mainReady) return false;
      if (needsStaticBake) {
        bakeStaticLayer();
        entry = programFor(mode);
        if (!programReady(gl, entry, parallelExt)) return false;
      }
      const useNeutral = Boolean(neutral);
      const time = (now - t0) / 1000 + (spec.timeOffset || 0);
      frameCtx.mode = mode;
      frameCtx.w = fullW;
      frameCtx.h = fullH;
      frameCtx.dpr = dpr;
      frameCtx.time = time;
      frameCtx.mouse = useNeutral ? NEUTRAL_PTR : ptr;
      frameCtx.act = useNeutral ? 0 : act;
      frameCtx.still = useNeutral ? true : stillOnly;
      frameCtx.quality = sceneQualityLevel;
      const extra = runPrepass(gl, frameCtx);
      if (extra === false) return false;
      if (canvas && (needsResize || canvas.width !== cw || canvas.height !== ch)) {
        if (canvas.width !== cw) canvas.width = cw;
        if (canvas.height !== ch) canvas.height = ch;
        needsResize = false;
      }
      gl.viewport(0, 0, cw, ch);
      gl.useProgram(entry.p);
      gl.bindVertexArray(vao);
      if (typeof gl.uniform4f === 'function') gl.uniform4f(uniformLoc(entry, 'uView'), viewU, viewV, viewDu, viewDv);
      gl.uniform2f(uniformLoc(entry, 'uRes'), fullW, fullH);
      gl.uniform1f(uniformLoc(entry, 'uTime'), time);
      gl.uniform1f(uniformLoc(entry, 'uDpr'), dpr);
      gl.uniform2f(uniformLoc(entry, 'uMouse'), useNeutral ? 0.5 : ptr.x, useNeutral ? 0.5 : ptr.y);
      gl.uniform1f(uniformLoc(entry, 'uAct'), useNeutral ? 0 : act);
      gl.uniform1f(uniformLoc(entry, 'uDark'), mode === 'dark' ? 1 : 0);
      gl.uniform1f(uniformLoc(entry, 'uQuality'), sceneQualityLevel);
      for (const k in built.uni) gl.uniform1f(uniformLoc(entry, k), built.uni[k]);
      let unit = 0;
      for (const k in textures) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, textures[k]);
        gl.uniform1i(uniformLoc(entry, k), unit);
        unit++;
      }
      if (staticTex) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, staticTex);
        gl.uniform1i(uniformLoc(entry, 'uStatic'), unit);
        unit++;
      }
      for (const k in extra) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, extra[k]);
        gl.uniform1i(uniformLoc(entry, k), unit);
        unit++;
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      drawCount++;
      if (!shown && canvas) {
        shown = true;
        canvas.style.transition = 'opacity 900ms ease';
        canvas.style.opacity = '1';
      }
      return true;
    }

    function frame(ts) {
      rafId = 0;
      if (!running || !mounted || !gl) return;
      if (doc && doc.hidden) {
        stopLoop();
        return;
      }
      const now = typeof ts === 'number' && ts > 0 ? ts : clock();
      const dt = lastTick > 0 ? Math.min(0.1, Math.max(0.008, (now - lastTick) / 1000)) : 0.016;
      lastTick = now;
      let live = false;
      let settled = false;
      let pending = false;
      try {
        if (needsBuild) build();
        live = now - ptr.last < POINTER_LIVE_MS;
        const rate = live ? 6.5 : 4.2;
        const alpha = 1 - Math.exp(-rate * dt);
        act += ((live ? 1 : 0) - act) * alpha;
        if (!live && act < 0.004) act = 0;
        const pAlpha = 1 - Math.exp(-7.5 * dt);
        ptr.x += (ptr.tx - ptr.x) * pAlpha;
        ptr.y += (ptr.ty - ptr.y) * pAlpha;
        const ptrSettled = Math.abs(ptr.tx - ptr.x) < 0.0015 && Math.abs(ptr.ty - ptr.y) < 0.0015;
        if (ptrSettled) {
          ptr.x = ptr.tx;
          ptr.y = ptr.ty;
        }
        settled = !live && act === 0 && ptrSettled;
        const active = live || act > 0 || !ptrSettled;
        const activeBudget = activeMs();
        const budget = active ? activeBudget : idleMs(mode);
        if (stillOnly || !focused || dialogPaused || !shown || needsResize || now - lastDraw >= budget - 2) {
          lastDraw = now;
          pending = !draw(now);
        }
      } catch (e) {
        glFailed = true;
        lastError = e && e.message ? String(e.message) : String(e);
        try { console.warn('[agytheme] live scene disabled:', lastError); } catch (err) {}
        teardown();
        return;
      }
      if (pending) {
        schedule();
        return;
      }
      if (stillOnly || !focused || dialogPaused) {
        running = false;
        return;
      }
      const hasTimers = Boolean(win && typeof win.setTimeout === 'function');
      if (STATIC_IDLE && settled && shown && hasTimers) {
        running = false;
        return;
      }
      if (settled && shown && hasTimers) {
        scheduleIdle(idleMs(mode));
      } else if (shown && hasTimers) {
        scheduleIdle(Math.max(12, activeMs() - 12));
      } else {
        schedule();
      }
    }

    function scheduleIdle(ms) {
      if (!running || rafId || idleTimerId || !win || typeof win.setTimeout !== 'function') return;
      idleTimerId = win.setTimeout(function () {
        idleTimerId = 0;
        if (!running || !mounted || !gl || (doc && doc.hidden) || !focused || dialogPaused) return;
        schedule();
      }, ms);
    }

    function schedule() {
      if (!running || rafId || !win || typeof win.requestAnimationFrame !== 'function') return;
      if (idleTimerId && win && typeof win.clearTimeout === 'function') {
        try { win.clearTimeout(idleTimerId); } catch (e) {}
        idleTimerId = 0;
      }
      let ran = false;
      let returned = false;
      const id = win.requestAnimationFrame(function (ts) {
        if (!returned) {
          ran = true;
          return;
        }
        frame(ts);
      });
      returned = true;
      if (!ran) rafId = id;
    }

    function startLoop() {
      running = true;
      lastTick = 0;
      schedule();
    }

    function stopLoop() {
      running = false;
      lastTick = 0;
      if (idleTimerId && win && typeof win.clearTimeout === 'function') {
        try { win.clearTimeout(idleTimerId); } catch (e) {}
      }
      idleTimerId = 0;
      if (rafId && win && typeof win.cancelAnimationFrame === 'function') {
        try { win.cancelAnimationFrame(rafId); } catch (e) {}
      }
      rafId = 0;
    }

    function loseContext(g) {
      try {
        const ext = g.getExtension('WEBGL_lose_context');
        if (ext) ext.loseContext();
      } catch (e) {}
    }

    function finishRetire(item) {
      const idx = retiring.indexOf(item);
      if (idx === -1) return;
      retiring.splice(idx, 1);
      if (item.timer && win && typeof win.clearTimeout === 'function') {
        try { win.clearTimeout(item.timer); } catch (e) {}
      }
      if (item.canvas && item.canvas.parentNode) {
        try { item.canvas.parentNode.removeChild(item.canvas); } catch (e) {}
      }
      if (item.gl) loseContext(item.gl);
      if (item.worker) disposeWorkerInstance(item.worker, item.workerUrl, Boolean(item.workerReady));
    }

    function flushRetiring() {
      while (retiring.length) finishRetire(retiring[0]);
    }

    function teardown(fade) {
      detachScrollHost();
      lastScrollX = 0;
      lastScrollY = 0;
      clearResizeTimer();
      clearWorkerReadyTimer();
      stopLoop();
      if (!fade) flushRetiring();
      workerSeq++;
      workerModeSeq++;
      workerModePending = false;
      workerResizeSeq++;
      workerResizePending = false;
      failWorkerArtCallbacks(true);
      if (gl) {
        releasePrepass(gl);
        freeTextures();
        freeStaticFbo();
        for (const m in programs) {
          deleteEntry(programs[m]);
          delete programs[m];
        }
        for (const m in staticPrograms) {
          deleteEntry(staticPrograms[m]);
          delete staticPrograms[m];
        }
        if (livePackHolder.entry) {
          deleteEntry(livePackHolder.entry);
          livePackHolder.entry = null;
        }
        try { if (vbo) gl.deleteBuffer(vbo); } catch (e) {}
        try { if (vao) gl.deleteVertexArray(vao); } catch (e) {}
      }
      if (canvas) {
        if (typeof canvas.removeEventListener === 'function') {
          try { canvas.removeEventListener('webglcontextlost', onContextLost, false); } catch (e) {}
        }
        if (fade && shown && canvas.parentNode && win && typeof win.setTimeout === 'function') {
          if (worker) postWorkerPause();
          const item = { canvas, gl, worker, workerUrl, workerReady, timer: 0 };
          retiring.push(item);
          canvas.style.transition = 'opacity ' + FADE_OUT_MS + 'ms ease';
          canvas.style.opacity = '0';
          item.timer = win.setTimeout(function () { finishRetire(item); }, FADE_OUT_MS + 60);
        } else {
          if (canvas.parentNode) {
            try { canvas.parentNode.removeChild(canvas); } catch (e) {}
          }
          if (gl) loseContext(gl);
          if (worker) disposeWorkerInstance(worker, workerUrl, workerReady);
        }
      } else {
        if (gl) loseContext(gl);
        if (worker) disposeWorkerInstance(worker, workerUrl, workerReady);
      }
      canvas = null;
      gl = null;
      worker = null;
      workerUrl = '';
      workerReady = false;
      workerPaused = false;
      vao = null;
      vbo = null;
      host = null;
      built = null;
      staticFloatOk = false;
      needsBuild = false;
      needsStaticBake = false;
      needsResize = false;
      shown = false;
      cw = 0;
      ch = 0;
      fullW = 0;
      fullH = 0;
    }

    function isSceneNode(n) {
      return Boolean(
        n &&
        n.nodeType === 1 &&
        typeof n.getAttribute === 'function' &&
        (n.getAttribute('data-ag-scene-bg') || n.getAttribute('data-ag-probe'))
      );
    }

    function isOnlySceneMutation(rec) {
      if (!rec || rec.type !== 'childList') return false;
      const added = rec.addedNodes || [];
      const removed = rec.removedNodes || [];
      if (!added.length && !removed.length) return false;
      for (let i = 0; i < added.length; i++) if (!isSceneNode(added[i])) return false;
      for (let i = 0; i < removed.length; i++) if (!isSceneNode(removed[i])) return false;
      return true;
    }

    let quietCache = typeof WeakMap === 'function' ? new WeakMap() : null;
    const QUIET_SELECTOR =
      '.bg-sidebar, aside, [data-testid="sidebar"], [data-testid="conversation-row-sidebar"], ' +
      '[role="dialog"], [role="alertdialog"], [data-base-ui-portal], [data-radix-popper-content-wrapper], ' +
      '[data-markdown-root], .prose, .markdown, .monaco-editor, .monaco-diff-editor, .xterm, ' +
      '[data-testid="user-message-content"], [data-lexical-editor="true"], [role="listbox"], [role="menu"], ' +
      '#ag-live-metrics-pill, .ag-live-metrics-pill, #ag-live-metrics-tooltip, [data-ag-probe="1"]';

    function isQuietTarget(node) {
      if (!node || node.nodeType !== 1 || !node.closest) return false;
      if (quietCache) {
        const hit = quietCache.get(node);
        if (hit !== undefined) return hit;
      }
      const res = Boolean(node.closest(QUIET_SELECTOR));
      if (quietCache && node.isConnected !== false) quietCache.set(node, res);
      return res;
    }

    function touchesDialogNode(list) {
      if (!list || !list.length) return false;
      for (let i = 0; i < list.length; i++) {
        const n = list[i];
        if (!n || n.nodeType !== 1) continue;
        const r = attr(n, 'role');
        if (r === 'dialog' || r === 'alertdialog') return true;
        if (typeof n.querySelector === 'function' && n.querySelector('[role="dialog"], [role="alertdialog"]')) return true;
      }
      return false;
    }

    function onPointer(e) {
      if ((!gl && !worker) || !shown || dialogPaused || !rect.width || !focused || (doc && doc.hidden)) return;
      if (e.clientX < rect.left || e.clientX > rect.left + rect.width || e.clientY < rect.top || e.clientY > rect.top + rect.height) return;
      const tx = e.clientX / Math.max(1, winW);
      const ty = 1 - e.clientY / Math.max(1, winH);
      ptr.tx = tx;
      ptr.ty = ty;
      ptr.last = clock();
      if (worker) {
        if (!stillOnly && !workerPaused) {
          try { worker.postMessage({ type: 'pointer', tx: tx, ty: ty }); } catch (err) {}
        }
        return;
      }
      if (!running && !stillOnly) startLoop();
      else if (idleTimerId) schedule();
    }

    function attach() {
      const bodyEl = getBody();
      if (!bodyEl) return;
      if (typeof MutationObserver !== 'undefined') {
        domObserver = new MutationObserver(function (records) {
          for (let i = 0; i < records.length; i++) {
            const rec = records[i];
            if (isOnlySceneMutation(rec)) continue;
            const target = rec.target;
            if (isQuietTarget(target)) {
              // Catch dialog mount/unmount inside portal wrappers without waking on in-dialog edits.
              if (
                target &&
                target.nodeType === 1 &&
                (!target.closest || !target.closest('[role="dialog"], [role="alertdialog"]')) &&
                (touchesDialogNode(rec.addedNodes) || touchesDialogNode(rec.removedNodes))
              ) {
                requestSync();
                return;
              }
              continue;
            }
            requestSync();
            return;
          }
        });
        try { domObserver.observe(bodyEl, { childList: true, subtree: true }); } catch (e) {}
        bodyAttrObserver = new MutationObserver(requestSync);
        try {
          bodyAttrObserver.observe(bodyEl, {
            attributes: true,
            subtree: false,
            attributeFilter: ['data-has-browser-hole']
          });
        } catch (e) {}
        if (rootEl) {
          rootAttrObserver = new MutationObserver(requestSync);
          try {
            rootAttrObserver.observe(rootEl, {
              attributes: true,
              attributeFilter: ['data-has-browser-hole', 'data-ag-dynamic-bg', 'data-ag-scene-res', 'data-ag-scene-quality']
            });
          } catch (e) {}
        }
      }
      if (typeof ResizeObserver !== 'undefined') {
        try {
          resizeObserver = new ResizeObserver(requestSync);
          resizeObserver.observe(bodyEl);
        } catch (e) {}
      }
      if (win && typeof win.addEventListener === 'function') {
        resizeHandler = requestSync;
        routeHandler = function () {
          scheduleSettleRecheck(true);
          requestSync();
        };
        pointerHandler = onPointer;
        focusHandler = function () {
          focused = true;
          requestSync();
        };
        blurHandler = function () {
          focused = false;
          if (shown) {
            stopLoop();
            postWorkerPause();
          }
        };
        win.addEventListener('resize', resizeHandler, { passive: true });
        win.addEventListener('popstate', routeHandler, { passive: true });
        win.addEventListener('agytheme:route-change', routeHandler, { passive: true });
        win.addEventListener('pointermove', pointerHandler, { passive: true });
        win.addEventListener('focus', focusHandler, { passive: true });
        win.addEventListener('blur', blurHandler, { passive: true });
        if (typeof win.matchMedia === 'function') {
          try {
            motionMql = win.matchMedia('(prefers-reduced-motion: reduce)');
            motionHandler = requestSync;
            if (motionMql && typeof motionMql.addEventListener === 'function') motionMql.addEventListener('change', motionHandler);
          } catch (e) {}
        }
      }
      if (doc && typeof doc.addEventListener === 'function') {
        visibilityHandler = function () {
          if (doc.hidden) {
            stopLoop();
            postWorkerPause();
          } else {
            requestSync();
          }
        };
        doc.addEventListener('visibilitychange', visibilityHandler, { passive: true });
      }
      sync();
    }

    function detach() {
      clearSettleTimer();
      watchHiddenAnchor(null);
      watchHoleNode(null);
      if (syncRafId !== null && win && typeof win.cancelAnimationFrame === 'function') {
        try { win.cancelAnimationFrame(syncRafId); } catch (e) {}
      }
      syncRafId = null;
      for (const o of [domObserver, bodyAttrObserver, rootAttrObserver, resizeObserver]) {
        if (o) {
          try { o.disconnect(); } catch (e) {}
        }
      }
      domObserver = bodyAttrObserver = rootAttrObserver = resizeObserver = null;
      observedHost = null;
      detachScrollHost();
      hostScrollHandler = null;
      if (quietCache) quietCache = new WeakMap();
      if (win && typeof win.removeEventListener === 'function') {
        try {
          if (resizeHandler) win.removeEventListener('resize', resizeHandler);
          if (routeHandler) {
            win.removeEventListener('popstate', routeHandler);
            win.removeEventListener('agytheme:route-change', routeHandler);
          }
          if (pointerHandler) win.removeEventListener('pointermove', pointerHandler);
          if (focusHandler) win.removeEventListener('focus', focusHandler);
          if (blurHandler) win.removeEventListener('blur', blurHandler);
          if (dclHandler) win.removeEventListener('DOMContentLoaded', dclHandler);
        } catch (e) {}
      }
      resizeHandler = routeHandler = pointerHandler = focusHandler = blurHandler = dclHandler = null;
      if (motionMql && motionHandler && typeof motionMql.removeEventListener === 'function') {
        try { motionMql.removeEventListener('change', motionHandler); } catch (e) {}
      }
      motionMql = motionHandler = null;
      if (visibilityHandler && doc && typeof doc.removeEventListener === 'function') {
        try { doc.removeEventListener('visibilitychange', visibilityHandler); } catch (e) {}
      }
      visibilityHandler = null;
    }

    // Renders one full-window aspect-matched still for --ag-scene-art so chrome surfaces align pixel-for-pixel
    // with the live home sub-viewport (uView).
    const STILL_POLL_MS = 60;
    const STILL_GIVE_UP_MS = 120000;
    function renderStill(m, art, done) {
      if (!doc || typeof spec.fragment !== 'function') {
        done('');
        return;
      }
      const aw = art.w;
      const ah = art.h;
      const artDpr = art.dpr;
      const c = kit.canvas(aw, ah);
      let g = null;
      try {
        g = c.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true, powerPreference: 'low-power' });
      } catch (e) {
        g = null;
      }
      if (!g) {
        done('');
        return;
      }
      let ext = null;
      try { ext = typeof g.getExtension === 'function' ? g.getExtension('KHR_parallel_shader_compile') : null; } catch (e) {}
      const started = clock();
      const artT = typeof spec.artTime === 'number' ? spec.artTime : 24 + (spec.timeOffset || 0);
      const made = [];
      let entry = null;
      let out = null;
      let stillQuad = null;
      let stillVbo = null;
      const stillPackHolder = { entry: null };
      let finished = false;

      function finish(url) {
        if (finished) return;
        finished = true;
        releasePrepass(g);
        for (const t of made) {
          try { g.deleteTexture(t); } catch (e) {}
        }
        if (stillPackHolder.entry) {
          try { g.deleteProgram(stillPackHolder.entry.p); } catch (e) {}
          stillPackHolder.entry = null;
        }
        if (stillVbo) {
          try { g.deleteBuffer(stillVbo); } catch (e) {}
          stillVbo = null;
        }
        if (stillQuad) {
          try { g.deleteVertexArray(stillQuad); } catch (e) {}
          stillQuad = null;
        }
        if (entry) {
          try { g.deleteProgram(entry.p); } catch (e) {}
          try { if (entry.vs) g.deleteShader(entry.vs); } catch (e) {}
          try { if (entry.fs) g.deleteShader(entry.fs); } catch (e) {}
        }
        try {
          const lose = g.getExtension('WEBGL_lose_context');
          if (lose) lose.loseContext();
        } catch (e) {}
        done(url);
      }

      function later() {
        if (!win || typeof win.setTimeout !== 'function' || clock() - started > STILL_GIVE_UP_MS) {
          finish('');
          return;
        }
        win.setTimeout(attempt, STILL_POLL_MS);
      }

      function paint(extra) {
        const p = entry.p;
        stillQuad = g.createVertexArray();
        g.bindVertexArray(stillQuad);
        stillVbo = g.createBuffer();
        g.bindBuffer(g.ARRAY_BUFFER, stillVbo);
        g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
        g.enableVertexAttribArray(0);
        g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
        const tex = out.tex || {};
        const boundTex = [];
        for (const k in tex) {
          const t = uploadTo(g, stillQuad, stillPackHolder, tex[k]);
          made.push(t);
          boundTex.push([k, t]);
        }
        g.useProgram(p);
        g.bindVertexArray(stillQuad);
        let unit = 0;
        for (let i = 0; i < boundTex.length; i++) {
          g.activeTexture(g.TEXTURE0 + unit);
          g.bindTexture(g.TEXTURE_2D, boundTex[i][1]);
          g.uniform1i(g.getUniformLocation(p, boundTex[i][0]), unit);
          unit++;
        }
        if (extra) {
          for (const k in extra) {
            g.activeTexture(g.TEXTURE0 + unit);
            g.bindTexture(g.TEXTURE_2D, extra[k]);
            g.uniform1i(g.getUniformLocation(p, k), unit);
            unit++;
          }
        }
        g.viewport(0, 0, aw, ah);
        if (typeof g.uniform4f === 'function') g.uniform4f(g.getUniformLocation(p, 'uView'), 0, 0, 1, 1);
        g.uniform2f(g.getUniformLocation(p, 'uRes'), aw, ah);
        g.uniform1f(g.getUniformLocation(p, 'uTime'), artT);
        g.uniform1f(g.getUniformLocation(p, 'uDpr'), artDpr);
        g.uniform2f(g.getUniformLocation(p, 'uMouse'), 0.5, 0.5);
        g.uniform1f(g.getUniformLocation(p, 'uAct'), 0);
        g.uniform1f(g.getUniformLocation(p, 'uDark'), m === 'dark' ? 1 : 0);
        g.uniform1f(g.getUniformLocation(p, 'uQuality'), sceneQualityLevel);
        const uni = out.uni || {};
        for (const k in uni) g.uniform1f(g.getUniformLocation(p, k), uni[k]);
        g.drawArrays(g.TRIANGLES, 0, 3);
        encodeCanvasArt(c, finish, art.webpQ);
      }

      function attempt() {
        if (finished) return;
        if (!mounted) {
          finish('');
          return;
        }
        try {
          if (!entry) {
            entry = linkProgram(g, spec.fragment(m, sceneQualityLevel));
            const cached = getBuildCache(m);
            const cachedAspectOk = Boolean(
              cached && cached.tex && cached.quality === sceneQualityKey && cached.w > 0 && cached.h > 0 &&
              Math.abs(cached.w / cached.h - aw / ah) <= 0.04
            );
            out = cachedAspectOk ? cached : (typeof spec.build === 'function' ? spec.build(aw, ah, artDpr, m, kit) || {} : {});
          }
          if (!programReady(g, entry, ext)) {
            later();
            return;
          }
          const extra = runPrepass(g, { mode: m, w: aw, h: ah, dpr: artDpr, time: artT, mouse: { x: 0.5, y: 0.5 }, act: 0, still: true, offscreen: true, quality: sceneQualityLevel });
          if (extra === false) {
            later();
            return;
          }
          paint(extra);
        } catch (e) {
          try { console.warn('[agytheme] scene art skipped:', e && e.message ? e.message : e); } catch (err) {}
          finish('');
        }
      }

      attempt();
    }

    function requestWorkerArt(m, art, done) {
      if (!worker || !workerReady || typeof spec.fragment !== 'function') {
        done('', false);
        return;
      }
      const aw = art.w;
      const ah = art.h;
      const artDpr = art.dpr;
      const cached = getBuildCache(m);
      const cachedAspectOk = Boolean(
        cached && cached.tex && cached.quality === sceneQualityKey && cached.w > 0 && cached.h > 0 &&
        Math.abs(cached.w / cached.h - aw / ah) <= 0.04
      );
      const out = cachedAspectOk ? cached : (typeof spec.build === 'function' ? spec.build(aw, ah, artDpr, m, kit) || {} : {});
      const artT = typeof spec.artTime === 'number' ? spec.artTime : 24 + (spec.timeOffset || 0);
      const wRef = worker;
      const gen = workerSeq;
      serializeTextures(out.tex || {}, function (texDescs, transfer) {
        if (!mounted || worker !== wRef || gen !== workerSeq || !texDescs) {
          closeSerializedTextures(texDescs);
          done('', !mounted || worker !== wRef || gen !== workerSeq);
          return;
        }
        const reqId = ++workerArtSeq;
        workerArtCallbacks[reqId] = done;
        try {
          worker.postMessage(
            {
              type: 'bakeArt',
              id: reqId,
              mode: m,
              w: aw,
              h: ah,
              dpr: artDpr,
              quality: sceneQualityLevel,
              webpQ: art.webpQ,
              artTime: artT,
              frag: spec.fragment(m, sceneQualityLevel),
              uni: out.uni || {},
              textures: texDescs
            },
            transfer
          );
        } catch (e) {
          delete workerArtCallbacks[reqId];
          closeSerializedTextures(texDescs);
          done('', false);
        }
      });
    }

    function applyArt() {
      if (!mounted || !rootEl || !rootEl.style) return;
      const k = artCache.key(mode);
      const url = artStore[k] || '';
      if (!url) return;
      if (artAppliedKey !== k) {
        rootEl.style.setProperty('--ag-scene-art', 'url("' + agBlobUrl(url, win) + '")');
        artAppliedKey = k;
        artAppliedMode = mode;
      }
      if (attr(rootEl, 'data-ag-scene-art') !== spec.id) rootEl.setAttribute('data-ag-scene-art', spec.id);
    }

    function clearArt() {
      if (artTimer && win) {
        try { win.clearTimeout(artTimer); } catch (e) {}
      }
      artTimer = 0;
      if (artIdleId && win && typeof win.cancelIdleCallback === 'function') {
        try { win.cancelIdleCallback(artIdleId); } catch (e) {}
      }
      artIdleId = 0;
      artAppliedKey = '';
      artAppliedMode = '';
      lastSidebarArtPos = '';
      if (!rootEl) return;
      try {
        rootEl.style.removeProperty('--ag-scene-art');
        rootEl.style.removeProperty('--ag-sidebar-art-pos');
        if (attr(rootEl, 'data-ag-scene-art') === spec.id) rootEl.removeAttribute('data-ag-scene-art');
      } catch (e) {}
    }

    function scheduleArt() {
      if (!mounted || !doc || !win || typeof win.setTimeout !== 'function' || isPluginContext()) return;
      if (artCache.get(mode)) {
        applyArt();
        return;
      }
      if (artTimer || artIdleId || artBusy) return;
      artTimer = win.setTimeout(function () {
        artTimer = 0;
        if (!mounted) return;
        const m = mode;
        const run = function () {
          artIdleId = 0;
          if (!mounted || artCache.get(m)) return;
          const art = computeArtSize();
          const artKey = artCache.key(m);
          if (worker && workerReady && !modeNeedsPrepass(m)) {
            artBusy = true;
            requestWorkerArt(m, art, function (url, aborted) {
              artBusy = false;
              if (!mounted) {
                revokeBlobUrl(url);
                return;
              }
              if (url) {
                artCache.set(m, url, artKey);
                if (m === mode && artKey === artCache.key(mode)) applyArt();
                else scheduleArt();
              } else if (!aborted && !glFailed && !lostAt && !hasBrowserHole()) {
                artBusy = true;
                renderStill(m, art, function (fbUrl) {
                  artBusy = false;
                  if (!mounted) {
                    revokeBlobUrl(fbUrl);
                    return;
                  }
                  if (!fbUrl) return;
                  artCache.set(m, fbUrl, artKey);
                  if (m === mode && artKey === artCache.key(mode)) applyArt();
                  else scheduleArt();
                });
              }
            });
            return;
          }
          artBusy = true;
          renderStill(m, art, function (url) {
            artBusy = false;
            if (!mounted) {
              revokeBlobUrl(url);
              return;
            }
            if (!url) return;
            artCache.set(m, url, artKey);
            if (m === mode && artKey === artCache.key(mode)) applyArt();
            else scheduleArt();
          });
        };
        if (typeof win.requestIdleCallback === 'function') artIdleId = win.requestIdleCallback(run, { timeout: 2500 });
        else run();
      }, ART_DELAY_MS);
    }

    function mount() {
      if (mounted) unmount();
      mounted = true;
      glFailed = false;
      lastBlockReason = '';
      lastError = '';
      drawCount = 0;
      lostAt = 0;
      needsResize = false;
      clearLostRetryTimer();
      if (!doc || isPluginContext()) return;
      scheduleArt();
      if (getBody()) {
        attach();
      } else if (win && typeof win.addEventListener === 'function') {
        dclHandler = function () {
          dclHandler = null;
          if (mounted) attach();
        };
        win.addEventListener('DOMContentLoaded', dclHandler, { once: true });
      }
    }

    function update(next) {
      const prevMode = mode;
      if (next === 'dark' || next === 'light') mode = next;
      if (mode !== prevMode) flushRetiring();
      if (mode !== prevMode && canvas && shown) {
        shown = false;
        canvas.style.transition = 'none';
        canvas.style.opacity = '0';
      }
      if (artAppliedMode && artAppliedMode !== mode && !artCache.get(mode)) clearArt();
      if (mounted) scheduleArt();
      if (typeof spec.onMode === 'function') {
        try { spec.onMode(mode, api); } catch (e) {}
      }
      if (mounted && !isPluginContext()) sync();
    }

    function unmount() {
      mounted = false;
      lastBlockReason = '';
      artBusy = false;
      dialogPaused = false;
      clearLostRetryTimer();
      clearArt();
      detach();
      teardown(false);
      flushRetiring();
      if (rootEl && attr(rootEl, 'data-ag-has-hole') !== null) {
        try { rootEl.removeAttribute('data-ag-has-hole'); } catch (e) {}
      }
      t0 = 0;
      act = 0;
      if (typeof spec.onUnmount === 'function') {
        try { spec.onUnmount(api); } catch (e) {}
      }
    }

    function getStatus() {
      let state = 'idle';
      const hasBackend = Boolean(gl || (worker && workerReady));
      if (!mounted) state = 'unmounted';
      else if (glFailed) state = 'error';
      else if (lastBlockReason) state = 'blocked:' + lastBlockReason;
      else if (shown && canvas && hasBackend) state = 'active';
      else if (canvas && (gl || worker)) state = 'compiling';
      return {
        id: spec.id || '',
        mode,
        resolution: sceneResKey,
        quality: sceneQualityKey,
        dpr,
        fullW,
        fullH,
        state,
        mounted,
        shown,
        worker: Boolean(worker && workerReady),
        hasCanvas: Boolean(canvas && canvas.parentNode),
        hasGl: hasBackend,
        hasArt: Boolean(artAppliedMode === mode && artAppliedKey === artCache.key(mode) && artCache.get(mode)),
        draws: drawCount,
        blockReason: lastBlockReason || null,
        error: lastError || null
      };
    }

    const api = {
      kit,
      requestSync,
      getMode: function () { return mode; },
      isMounted: function () { return mounted; },
      getStatus,
      doc,
      win,
      root: rootEl,
      body: getBody
    };

    return { mount, update, unmount, getStatus };
  }

  if (typeof AG_THEME_SDK === 'object' && AG_THEME_SDK) {
    AG_THEME_SDK.createLiveScene = agLiveScene;
    AG_THEME_SDK.blobUrl = agBlobUrl;
    AG_THEME_SDK.sceneGL = AG_SCENE_GL;
  }
  if (typeof window !== 'undefined' && window) {
    window.__AG_LIVE_SCENE_CORE__ = AG_SCENE_GL;
  }
