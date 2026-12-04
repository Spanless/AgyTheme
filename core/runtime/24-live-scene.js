  // Shared WebGL2 home-scene engine for theme hooks. It is a hoisted function declaration with zero top-level
  // statements because hooks compiled into 20-theme-sync.js mount synchronously before this file's body runs.
  // Scenes are generated procedurally at mount (no baked images) and lit per-pixel; only light moves.
  // Images handed to CSS through custom properties go in as short blob: URLs. A data: URL there is re-tokenised on
  // every style recalc that substitutes it, which made each streamed chat block pay for ~100 KB of base64.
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

  function agLiveScene(ctx, spec) {
    const safeCtx = ctx && typeof ctx === 'object' ? ctx : {};
    const doc = (safeCtx.root && safeCtx.root.ownerDocument) || (typeof document !== 'undefined' ? document : null);
    const rootEl = safeCtx.root || (doc ? doc.documentElement : null);
    const win = (doc && doc.defaultView) || (typeof window !== 'undefined' ? window : null);
    const DPR_CAP = 1.5;
    const ACTIVE_MS = 16;
    const IDLE_MS = 48;
    const POINTER_LIVE_MS = 2200;
    const REBUILD_TOLERANCE = 0.06;
    const MIN_W = 420;
    const MIN_H = 280;
    const LOST_RETRY_MS = 4000;
    const FADE_OUT_MS = 420;

    const VS = '#version 300 es\nin vec2 p; out vec2 vUv; void main(){ vUv=p*.5+.5; gl_Position=vec4(p,0.,1.); }';
    const HEAD = [
      '#version 300 es',
      'precision highp float;',
      'in vec2 vUv; out vec4 o;',
      'uniform vec2 uRes; uniform float uTime; uniform float uDpr; uniform vec2 uMouse; uniform float uAct; uniform float uDark;',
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
      canvas(w, h) {
        const c = doc.createElement('canvas');
        c.width = w;
        c.height = h;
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
      },
      // Height maps travel as half-float textures: 8-bit heights terrace visibly under raking light.
      heightField(c, r) {
        const W = c.width;
        const H = c.height;
        const img = c.getContext('2d').getImageData(0, 0, W, H);
        const d = img && img.data ? img.data : new Uint8ClampedArray(W * H * 4);
        const f = new Float32Array(W * H);
        for (let y = 0; y < H; y++) {
          const src = y * W;
          const dst = (H - 1 - y) * W;
          for (let x = 0; x < W; x++) f[dst + x] = d[(src + x) * 4] / 255;
        }
        boxBlur(f, W, H, r);
        boxBlur(f, W, H, r);
        return { w: W, h: H, data: f };
      }
    };

    function boxBlur(f, W, H, r) {
      const tmp = new Float32Array(f.length);
      const n = 2 * r + 1;
      for (let y = 0; y < H; y++) {
        const row = y * W;
        let acc = 0;
        for (let x = -r; x <= r; x++) acc += f[row + Math.min(W - 1, Math.max(0, x))];
        for (let x = 0; x < W; x++) {
          tmp[row + x] = acc / n;
          acc += f[row + Math.min(W - 1, x + r + 1)] - f[row + Math.max(0, x - r)];
        }
      }
      for (let x = 0; x < W; x++) {
        let acc = 0;
        for (let y = -r; y <= r; y++) acc += tmp[Math.min(H - 1, Math.max(0, y)) * W + x];
        for (let y = 0; y < H; y++) {
          f[y * W + x] = acc / n;
          acc += tmp[Math.min(H - 1, y + r + 1) * W + x] - tmp[Math.max(0, y - r) * W + x];
        }
      }
    }

    let mode = safeCtx.mode === 'dark' ? 'dark' : 'light';
    let mounted = false;
    let domObserver = null;
    let bodyAttrObserver = null;
    let rootAttrObserver = null;
    let resizeObserver = null;
    let observedHost = null;
    let resizeHandler = null;
    let routeHandler = null;
    let pointerHandler = null;
    let visibilityHandler = null;
    let motionMql = null;
    let motionHandler = null;
    let dclHandler = null;
    let syncRafId = null;

    let canvas = null;
    let gl = null;
    // Canvases fading out after the home route closes; each keeps its GL context until its fade has finished,
    // because losing the context blanks the frame that is still on screen.
    const retiring = [];
    let host = null;
    let vao = null;
    let vbo = null;
    const programs = Object.create(null);
    let textures = Object.create(null);
    let built = null;
    // Generated maps survive teardown so returning to home only re-uploads textures instead of repainting.
    let cache = null;
    let needsBuild = false;
    let shown = false;
    let lostAt = 0;
    let glFailed = false;
    let cw = 0;
    let ch = 0;
    let dpr = 1;
    let rect = { left: 0, top: 0, width: 1, height: 1 };

    let rafId = 0;
    let running = false;
    let stillOnly = false;
    let lastDraw = 0;
    const ART_W = 960;
    const ART_H = 600;
    const ART_DELAY_MS = 900;
    // Shared across hot re-injections so a remount re-applies the still instead of repainting it.
    const artStore = win ? (win.__agSceneArtStore = win.__agSceneArtStore || Object.create(null)) : Object.create(null);
    const artCache = {
      key(m) { return spec.id + ':' + m + ':' + (typeof spec.fragment === 'function' ? String(spec.fragment(m)).length : 0); },
      get(m) { return artStore[this.key(m)] || ''; },
      set(m, v) { artStore[this.key(m)] = v; }
    };
    let artTimer = 0;
    let artApplied = '';
    let t0 = 0;
    let act = 0;
    const ptr = { tx: 0.5, ty: 0.5, x: 0.5, y: 0.5, last: -1e9 };

    function clock() {
      return win && win.performance && typeof win.performance.now === 'function' ? win.performance.now() : Date.now();
    }

    function attr(el, name) {
      try {
        return el && el.getAttribute ? el.getAttribute(name) : null;
      } catch (e) {
        return null;
      }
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
        const gcs = win && typeof win.getComputedStyle === 'function' ? win.getComputedStyle.bind(win) : typeof getComputedStyle === 'function' ? getComputedStyle : null;
        const cs = gcs ? gcs(el) : null;
        if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') <= 0.01)) return false;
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

    function findHomeAnchor() {
      const primary = query('[data-testid="home-greeting"], [data-testid="home-splash-content"]');
      return primary && isVisible(primary) ? primary : null;
    }

    function hasBrowserHole() {
      if (attr(getBody(), 'data-has-browser-hole') === 'true') return true;
      if (attr(rootEl, 'data-has-browser-hole') === 'true') return true;
      return Boolean(query('[data-has-browser-hole="true"]'));
    }

    function isStudioOpen() {
      if (attr(rootEl, 'data-ag-studio-open') === 'true') return true;
      if (!doc || typeof doc.getElementById !== 'function') return false;
      return isVisible(doc.getElementById('ag-studio-overlay')) || isVisible(doc.getElementById('ag-studio-iframe'));
    }

    function readInfo() {
      const plugin = !doc || isPluginContext();
      const hole = !plugin && hasBrowserHole();
      const studio = !plugin && isStudioOpen();
      const compact = attr(rootEl, 'data-ag-compact') === 'true';
      const enabled = attr(rootEl, 'data-ag-dynamic-bg') !== 'off';
      const anchor = plugin ? null : findHomeAnchor();
      const conv = plugin ? null : query('[data-testid="conversation-view"][data-cascade-id], [data-testid="user-message-content"]');
      const home = Boolean(anchor && !(conv && isVisible(conv)));
      const main =
        (anchor && anchor.closest && anchor.closest('[data-main-content-body]')) ||
        query('[data-main-content-body]') ||
        null;
      return { mode, plugin, hole, studio, compact, enabled, home, main };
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

    function sync() {
      if (!mounted) return;
      const info = readInfo();
      if (typeof spec.onSync === 'function') {
        try { spec.onSync(info, api); } catch (e) {}
      }
      const blocked = info.plugin || info.hole || info.studio || info.compact || !info.enabled || !info.home || !info.main;
      if (blocked) {
        // Leaving home for a conversation fades the painting out; every other block (setting off, studio, holes,
        // compact, plugin) must clear it at once.
        const leavingHome = !info.home && info.main && !(info.plugin || info.hole || info.studio || info.compact || !info.enabled);
        teardown(Boolean(leavingHome));
        return;
      }
      if (resizeObserver && info.main !== observedHost) {
        try {
          if (observedHost) resizeObserver.unobserve(observedHost);
          resizeObserver.observe(info.main);
          observedHost = info.main;
        } catch (e) {}
      }
      let r = null;
      try { r = info.main.getBoundingClientRect(); } catch (e) {}
      if (!r || r.width < MIN_W || r.height < MIN_H) {
        teardown();
        return;
      }
      rect = { left: r.left, top: r.top, width: r.width, height: r.height };
      show(info.main, r.width, r.height);
    }

    function compile(type, src) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(s);
        gl.deleteShader(s);
        throw new Error('agytheme scene shader: ' + log);
      }
      return s;
    }

    function programFor(m) {
      if (programs[m]) return programs[m];
      const p = gl.createProgram();
      const vs = compile(gl.VERTEX_SHADER, VS);
      const fs = compile(gl.FRAGMENT_SHADER, HEAD + spec.fragment(m));
      gl.attachShader(p, vs);
      gl.attachShader(p, fs);
      gl.bindAttribLocation(p, 0, 'p');
      gl.linkProgram(p);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('agytheme scene link: ' + gl.getProgramInfoLog(p));
      programs[m] = { p, loc: Object.create(null) };
      return programs[m];
    }

    function uniformLoc(entry, name) {
      if (!(name in entry.loc)) entry.loc[name] = gl.getUniformLocation(entry.p, name);
      return entry.loc[name];
    }

    function initGl() {
      try {
        gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, powerPreference: 'low-power' });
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
      return true;
    }

    function onContextLost(e) {
      try { e.preventDefault(); } catch (err) {}
      lostAt = Date.now();
      teardown();
    }

    function show(main, w, h) {
      if (glFailed) return;
      if (lostAt && Date.now() - lostAt < LOST_RETRY_MS) return;
      if (!canvas || canvas.parentNode !== main) {
        teardown();
        canvas = doc.createElement('canvas');
        canvas.setAttribute('data-ag-scene-bg', '1');
        canvas.setAttribute('data-ag-theme-node', spec.id);
        canvas.setAttribute('aria-hidden', 'true');
        canvas.id = 'ag-' + spec.id + '-live-bg';
        canvas.style.opacity = '0';
        canvas.style.transition = 'opacity 900ms ease';
        if (!initGl()) {
          glFailed = true;
          canvas = null;
          return;
        }
        if (typeof canvas.addEventListener === 'function') canvas.addEventListener('webglcontextlost', onContextLost, false);
        try {
          main.appendChild(canvas);
        } catch (e) {
          teardown();
          return;
        }
        host = main;
        shown = false;
      }
      const nextDpr = Math.min(DPR_CAP, Math.max(1, (win && win.devicePixelRatio) || 1));
      const nw = Math.max(1, Math.round(w * nextDpr));
      const nh = Math.max(1, Math.round(h * nextDpr));
      if (nw !== cw || nh !== ch || nextDpr !== dpr) {
        cw = nw;
        ch = nh;
        dpr = nextDpr;
        canvas.width = cw;
        canvas.height = ch;
      }
      const stale =
        !built ||
        built.mode !== mode ||
        Math.abs(cw - built.w) / built.w > REBUILD_TOLERANCE ||
        Math.abs(ch - built.h) / built.h > REBUILD_TOLERANCE;
      if (stale) needsBuild = true;
      stillOnly = isReducedMotion();
      if (doc.hidden) {
        stopLoop();
        return;
      }
      if (!t0) t0 = clock();
      if (!running || stillOnly || needsBuild) startLoop();
    }

    function upload(src) {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      if (src && src.data) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, src.w, src.h, 0, gl.RED, gl.FLOAT, src.data);
      } else {
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        if (spec.premultiplyAlpha) gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      }
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    }

    function freeTextures() {
      if (gl) {
        for (const k in textures) {
          try { gl.deleteTexture(textures[k]); } catch (e) {}
        }
      }
      textures = Object.create(null);
    }

    function build() {
      needsBuild = false;
      freeTextures();
      let out = null;
      if (cache && cache.mode === mode && Math.abs(cw - cache.w) / cache.w <= REBUILD_TOLERANCE && Math.abs(ch - cache.h) / cache.h <= REBUILD_TOLERANCE) {
        out = cache.out;
      } else {
        out = typeof spec.build === 'function' ? spec.build(cw, ch, dpr, mode, kit) || {} : {};
        cache = { w: cw, h: ch, mode, out };
      }
      const tex = out.tex || {};
      for (const k in tex) textures[k] = upload(tex[k]);
      built = { w: cw, h: ch, mode, uni: out.uni || {} };
    }

    function draw(now) {
      if (!gl || !built) return;
      const entry = programFor(mode);
      gl.viewport(0, 0, cw, ch);
      gl.useProgram(entry.p);
      gl.bindVertexArray(vao);
      gl.uniform2f(uniformLoc(entry, 'uRes'), cw, ch);
      gl.uniform1f(uniformLoc(entry, 'uTime'), (now - t0) / 1000 + (spec.timeOffset || 0));
      gl.uniform1f(uniformLoc(entry, 'uDpr'), dpr);
      gl.uniform2f(uniformLoc(entry, 'uMouse'), ptr.x, ptr.y);
      gl.uniform1f(uniformLoc(entry, 'uAct'), act);
      gl.uniform1f(uniformLoc(entry, 'uDark'), mode === 'dark' ? 1 : 0);
      for (const k in built.uni) gl.uniform1f(uniformLoc(entry, k), built.uni[k]);
      let unit = 0;
      for (const k in textures) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, textures[k]);
        gl.uniform1i(uniformLoc(entry, k), unit);
        unit++;
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!shown && canvas) {
        shown = true;
        canvas.style.opacity = '1';
      }
    }

    function frame(ts) {
      rafId = 0;
      if (!running || !mounted || !gl) return;
      if (doc && doc.hidden) {
        stopLoop();
        return;
      }
      const now = typeof ts === 'number' && ts > 0 ? ts : clock();
      try {
        if (needsBuild) build();
        const live = now - ptr.last < POINTER_LIVE_MS;
        act += ((live ? 1 : 0) - act) * (live ? 0.06 : 0.015);
        if (act < 0.002) act = 0;
        ptr.x += (ptr.tx - ptr.x) * 0.07;
        ptr.y += (ptr.ty - ptr.y) * 0.07;
        const budget = live || act > 0 ? ACTIVE_MS : IDLE_MS;
        if (stillOnly || now - lastDraw >= budget - 2) {
          lastDraw = now;
          draw(now);
        }
      } catch (e) {
        glFailed = true;
        try { console.warn('[agytheme] live scene disabled:', e && e.message ? e.message : e); } catch (err) {}
        teardown();
        return;
      }
      if (stillOnly) {
        running = false;
        return;
      }
      schedule();
    }

    function schedule() {
      if (!running || rafId || !win || typeof win.requestAnimationFrame !== 'function') return;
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
      schedule();
    }

    function stopLoop() {
      running = false;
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
      if (item.canvas.parentNode) {
        try { item.canvas.parentNode.removeChild(item.canvas); } catch (e) {}
      }
      if (item.gl) loseContext(item.gl);
    }

    function teardown(fade) {
      stopLoop();
      if (gl) {
        freeTextures();
        for (const m in programs) {
          try { gl.deleteProgram(programs[m].p); } catch (e) {}
          delete programs[m];
        }
        try { if (vbo) gl.deleteBuffer(vbo); } catch (e) {}
        try { if (vao) gl.deleteVertexArray(vao); } catch (e) {}
      }
      if (canvas) {
        if (typeof canvas.removeEventListener === 'function') {
          try { canvas.removeEventListener('webglcontextlost', onContextLost, false); } catch (e) {}
        }
        if (fade && shown && canvas.parentNode && win && typeof win.setTimeout === 'function') {
          const item = { canvas, gl, timer: 0 };
          retiring.push(item);
          canvas.style.transition = 'opacity ' + FADE_OUT_MS + 'ms ease';
          canvas.style.opacity = '0';
          item.timer = win.setTimeout(function () { finishRetire(item); }, FADE_OUT_MS + 60);
        } else {
          if (canvas.parentNode) {
            try { canvas.parentNode.removeChild(canvas); } catch (e) {}
          }
          if (gl) loseContext(gl);
        }
      } else if (gl) {
        loseContext(gl);
      }
      canvas = null;
      gl = null;
      vao = null;
      vbo = null;
      host = null;
      built = null;
      needsBuild = false;
      shown = false;
      cw = 0;
      ch = 0;
    }

    function isSceneNode(n) {
      return Boolean(n && n.nodeType === 1 && typeof n.getAttribute === 'function' && n.getAttribute('data-ag-scene-bg'));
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

    function isQuietTarget(node) {
      if (!node || node.nodeType !== 1 || !node.closest) return false;
      return Boolean(
        node.closest(
          '[data-markdown-root], [data-lexical-editor="true"], [role="listbox"], [role="menu"], ' +
          '[data-radix-popper-content-wrapper], #ag-live-metrics-pill, .ag-live-metrics-pill, #ag-telemetry-dock'
        )
      );
    }

    function onPointer(e) {
      if (!running || !rect.width) return;
      ptr.tx = (e.clientX - rect.left) / rect.width;
      ptr.ty = 1 - (e.clientY - rect.top) / rect.height;
      ptr.last = clock();
    }

    function attach() {
      const bodyEl = getBody();
      if (!bodyEl) return;
      if (typeof MutationObserver !== 'undefined') {
        domObserver = new MutationObserver(function (records) {
          for (let i = 0; i < records.length; i++) {
            if (isOnlySceneMutation(records[i]) || isQuietTarget(records[i].target)) continue;
            requestSync();
            return;
          }
        });
        try { domObserver.observe(bodyEl, { childList: true, subtree: true }); } catch (e) {}
        bodyAttrObserver = new MutationObserver(requestSync);
        try { bodyAttrObserver.observe(bodyEl, { attributes: true, attributeFilter: ['data-has-browser-hole', 'class'] }); } catch (e) {}
        if (rootEl) {
          rootAttrObserver = new MutationObserver(requestSync);
          try {
            rootAttrObserver.observe(rootEl, {
              attributes: true,
              attributeFilter: ['data-ag-studio-open', 'data-has-browser-hole', 'data-ag-compact', 'data-ag-dynamic-bg']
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
        routeHandler = requestSync;
        pointerHandler = onPointer;
        win.addEventListener('resize', resizeHandler, { passive: true });
        win.addEventListener('popstate', routeHandler, { passive: true });
        win.addEventListener('agytheme:route-change', routeHandler, { passive: true });
        win.addEventListener('pointermove', pointerHandler, { passive: true });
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
          if (doc.hidden) stopLoop();
          else requestSync();
        };
        doc.addEventListener('visibilitychange', visibilityHandler, { passive: true });
      }
      sync();
    }

    function detach() {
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
      if (win && typeof win.removeEventListener === 'function') {
        try {
          if (resizeHandler) win.removeEventListener('resize', resizeHandler);
          if (routeHandler) {
            win.removeEventListener('popstate', routeHandler);
            win.removeEventListener('agytheme:route-change', routeHandler);
          }
          if (pointerHandler) win.removeEventListener('pointermove', pointerHandler);
          if (dclHandler) win.removeEventListener('DOMContentLoaded', dclHandler);
        } catch (e) {}
      }
      resizeHandler = routeHandler = pointerHandler = dclHandler = null;
      if (motionMql && motionHandler && typeof motionMql.removeEventListener === 'function') {
        try { motionMql.removeEventListener('change', motionHandler); } catch (e) {}
      }
      motionMql = motionHandler = null;
      if (visibilityHandler && doc && typeof doc.removeEventListener === 'function') {
        try { doc.removeEventListener('visibilitychange', visibilityHandler); } catch (e) {}
      }
      visibilityHandler = null;
    }

    // One still frame of the scene, exported as --ag-scene-art so chrome surfaces (sidebar, shell, dialogs) can
    // reveal the same painting as the home canvas without running a second render loop.
    function renderStill(m) {
      if (!doc || typeof spec.fragment !== 'function') return '';
      const c = kit.canvas(ART_W, ART_H);
      let g = null;
      try {
        g = c.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true, powerPreference: 'low-power' });
      } catch (e) {
        g = null;
      }
      if (!g) return '';
      const made = [];
      try {
        const shader = function (type, src) {
          const s = g.createShader(type);
          g.shaderSource(s, src);
          g.compileShader(s);
          if (!g.getShaderParameter(s, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(s));
          return s;
        };
        const p = g.createProgram();
        g.attachShader(p, shader(g.VERTEX_SHADER, VS));
        g.attachShader(p, shader(g.FRAGMENT_SHADER, HEAD + spec.fragment(m)));
        g.bindAttribLocation(p, 0, 'p');
        g.linkProgram(p);
        if (!g.getProgramParameter(p, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(p));
        g.useProgram(p);
        g.bindVertexArray(g.createVertexArray());
        g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
        g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
        g.enableVertexAttribArray(0);
        g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
        const out = typeof spec.build === 'function' ? spec.build(ART_W, ART_H, 1, m, kit) || {} : {};
        const tex = out.tex || {};
        let unit = 0;
        for (const k in tex) {
          const t = g.createTexture();
          made.push(t);
          g.activeTexture(g.TEXTURE0 + unit);
          g.bindTexture(g.TEXTURE_2D, t);
          const src = tex[k];
          if (src && src.data) {
            g.texImage2D(g.TEXTURE_2D, 0, g.R16F, src.w, src.h, 0, g.RED, g.FLOAT, src.data);
          } else {
            g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, true);
            if (spec.premultiplyAlpha) g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
            g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, src);
            g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
            g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false);
          }
          g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
          g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
          g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
          g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
          g.uniform1i(g.getUniformLocation(p, k), unit);
          unit++;
        }
        g.viewport(0, 0, ART_W, ART_H);
        g.uniform2f(g.getUniformLocation(p, 'uRes'), ART_W, ART_H);
        g.uniform1f(g.getUniformLocation(p, 'uTime'), typeof spec.artTime === 'number' ? spec.artTime : 24 + (spec.timeOffset || 0));
        g.uniform1f(g.getUniformLocation(p, 'uDpr'), 1);
        g.uniform2f(g.getUniformLocation(p, 'uMouse'), 0.5, 0.5);
        g.uniform1f(g.getUniformLocation(p, 'uAct'), 0);
        g.uniform1f(g.getUniformLocation(p, 'uDark'), m === 'dark' ? 1 : 0);
        const uni = out.uni || {};
        for (const k in uni) g.uniform1f(g.getUniformLocation(p, k), uni[k]);
        g.drawArrays(g.TRIANGLES, 0, 3);
        const flat = kit.canvas(ART_W, ART_H);
        flat.getContext('2d').drawImage(c, 0, 0);
        let url = flat.toDataURL('image/webp', 0.8);
        if (url.indexOf('data:image/webp') !== 0) url = flat.toDataURL('image/jpeg', 0.82);
        return url;
      } catch (e) {
        try { console.warn('[agytheme] scene art skipped:', e && e.message ? e.message : e); } catch (err) {}
        return '';
      } finally {
        for (const t of made) {
          try { g.deleteTexture(t); } catch (e) {}
        }
        try {
          const lose = g.getExtension('WEBGL_lose_context');
          if (lose) lose.loseContext();
        } catch (e) {}
      }
    }

    function applyArt() {
      if (!mounted || !rootEl || !rootEl.style) return;
      const url = artCache.get(mode);
      if (!url) return;
      if (artApplied !== mode) {
        rootEl.style.setProperty('--ag-scene-art', 'url("' + agBlobUrl(url, win) + '")');
        artApplied = mode;
      }
      if (attr(rootEl, 'data-ag-scene-art') !== spec.id) rootEl.setAttribute('data-ag-scene-art', spec.id);
    }

    function clearArt() {
      if (artTimer && win) {
        try { win.clearTimeout(artTimer); } catch (e) {}
      }
      artTimer = 0;
      artApplied = '';
      if (!rootEl) return;
      try {
        rootEl.style.removeProperty('--ag-scene-art');
        if (attr(rootEl, 'data-ag-scene-art') === spec.id) rootEl.removeAttribute('data-ag-scene-art');
      } catch (e) {}
    }

    function scheduleArt() {
      if (!mounted || !doc || !win || typeof win.setTimeout !== 'function' || isPluginContext()) return;
      if (artCache.get(mode)) {
        applyArt();
        return;
      }
      if (artTimer) return;
      artTimer = win.setTimeout(function () {
        artTimer = 0;
        if (!mounted) return;
        const m = mode;
        const run = function () {
          if (!mounted || artCache.get(m)) return;
          const url = renderStill(m);
          if (!url) return;
          artCache.set(m, url);
          if (m === mode) applyArt();
          else scheduleArt();
        };
        if (typeof win.requestIdleCallback === 'function') win.requestIdleCallback(run, { timeout: 2500 });
        else run();
      }, ART_DELAY_MS);
    }

    function mount() {
      if (mounted) unmount();
      mounted = true;
      glFailed = false;
      lostAt = 0;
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
      if (next === 'dark' || next === 'light') mode = next;
      if (artApplied && artApplied !== mode && !artCache.get(mode)) clearArt();
      if (mounted) scheduleArt();
      if (typeof spec.onMode === 'function') {
        try { spec.onMode(mode, api); } catch (e) {}
      }
      if (mounted && !isPluginContext()) sync();
    }

    function unmount() {
      mounted = false;
      clearArt();
      detach();
      teardown();
      while (retiring.length) finishRetire(retiring[0]);
      cache = null;
      t0 = 0;
      act = 0;
      if (typeof spec.onUnmount === 'function') {
        try { spec.onUnmount(api); } catch (e) {}
      }
    }

    const api = {
      kit,
      requestSync,
      getMode: function () { return mode; },
      isMounted: function () { return mounted; },
      doc,
      win,
      root: rootEl,
      body: getBody
    };

    return { mount, update, unmount };
  }
