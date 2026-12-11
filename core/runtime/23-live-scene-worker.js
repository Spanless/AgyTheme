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
