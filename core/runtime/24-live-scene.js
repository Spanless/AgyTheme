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
    const ACTIVE_MS = 33;
    const POINTER_LIVE_MS = 900;
    const REBUILD_TOLERANCE = 0.06;
    const MIN_W = 420;
    const MIN_H = 280;
    const LOST_RETRY_MS = 4000;
    const FADE_OUT_MS = 420;
    const REUSE_ON_RESIZE = Boolean(spec.reuseOnResize);
    const STATIC_IDLE = Boolean(spec.staticIdle);
    function idleMs(m) {
      const v = typeof spec.idleMs === 'function' ? spec.idleMs(m) : spec.idleMs;
      return typeof v === 'number' && v > 0 ? v : 100;
    }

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
    let focusHandler = null;
    let blurHandler = null;
    let motionMql = null;
    let motionHandler = null;
    let dclHandler = null;
    let syncRafId = null;
    let idleTimerId = 0;
    let focused = !doc || typeof doc.hasFocus !== 'function' ? true : Boolean(doc.hasFocus());

    let canvas = null;
    let gl = null;
    // Canvases fading out after the home route closes; each keeps its GL context until its fade has finished,
    // because losing the context blanks the frame that is still on screen.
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
    // Generated maps survive teardown so returning to home only re-uploads textures instead of repainting.
    let cache = null;
    let needsBuild = false;
    let needsStaticBake = false;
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
    let lastTick = 0;
    const ART_W = 960;
    const ART_H = 600;
    const ART_DELAY_MS = 900;
    // Shared across hot re-injections so a remount re-applies the still instead of repainting it.
    const artStore = win ? (win.__agSceneArtStore = win.__agSceneArtStore || Object.create(null)) : Object.create(null);
    const artCache = {
      key(m) {
        const fragLen = typeof spec.fragment === 'function' ? String(spec.fragment(m)).length : 0;
        const statLen = typeof spec.staticFragment === 'function' ? String(spec.staticFragment(m)).length : 0;
        return spec.id + ':' + m + ':' + fragLen + ':' + statLen;
      },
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
      return Boolean(staticFloatOk && typeof spec.staticFragment === 'function' && spec.staticFragment(m) && supportsFbo(g));
    }

    function linkProgram(g, fragSrc) {
      const p = g.createProgram();
      const vs = compile(g, g.VERTEX_SHADER, VS);
      const fs = compile(g, g.FRAGMENT_SHADER, HEAD + fragSrc);
      g.attachShader(p, vs);
      g.attachShader(p, fs);
      g.bindAttribLocation(p, 0, 'p');
      g.linkProgram(p);
      g.deleteShader(vs);
      g.deleteShader(fs);
      if (!g.getProgramParameter(p, g.LINK_STATUS)) throw new Error('agytheme scene link: ' + g.getProgramInfoLog(p));
      return { p, loc: Object.create(null) };
    }

    function compile(g, type, src) {
      const s = g.createShader(type);
      g.shaderSource(s, src);
      g.compileShader(s);
      if (!g.getShaderParameter(s, g.COMPILE_STATUS)) {
        const log = g.getShaderInfoLog(s);
        g.deleteShader(s);
        throw new Error('agytheme scene shader: ' + log);
      }
      return s;
    }

    function programFor(m) {
      if (programs[m]) return programs[m];
      const useStatic = hasStaticPass(m, gl);
      const src = useStatic && typeof spec.liveFragment === 'function' ? spec.liveFragment(m) : spec.fragment(m);
      programs[m] = linkProgram(gl, src);
      return programs[m];
    }

    function staticProgramFor(m) {
      if (staticPrograms[m]) return staticPrograms[m];
      staticPrograms[m] = linkProgram(gl, spec.staticFragment(m));
      return staticPrograms[m];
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
      staticFloatOk = false;
      if (gl.RGBA16F && gl.HALF_FLOAT && supportsFbo(gl) && typeof gl.getExtension === 'function') {
        try {
          staticFloatOk = Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
        } catch (e) {
          staticFloatOk = false;
        }
      }
      return true;
    }

    function onContextLost(e) {
      try { e.preventDefault(); } catch (err) {}
      lostAt = Date.now();
      teardown();
    }

    function buildMatchesSize(b, wPx, hPx) {
      if (!b || b.mode !== mode) return false;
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
      const sizeChanged = nw !== cw || nh !== ch || nextDpr !== dpr;
      if (sizeChanged) {
        cw = nw;
        ch = nh;
        dpr = nextDpr;
        canvas.width = cw;
        canvas.height = ch;
      }
      const stale = !buildMatchesSize(built, cw, ch);
      if (stale) needsBuild = true;
      if (hasStaticPass(mode, gl)) {
        const sScale = typeof spec.staticScale === 'number' && spec.staticScale > 0 && spec.staticScale <= 1 ? spec.staticScale : 1;
        const wantSW = Math.max(1, Math.round(cw * sScale));
        const wantSH = Math.max(1, Math.round(ch * sScale));
        if (stale || !staticTex || wantSW !== staticW || wantSH !== staticH) {
          needsStaticBake = true;
        }
      } else {
        needsStaticBake = false;
        if (staticTex || staticFbo) freeStaticFbo();
      }
      stillOnly = isReducedMotion();
      if (doc.hidden) {
        stopLoop();
        return;
      }
      const needsFrame = !shown || needsBuild || needsStaticBake || sizeChanged;
      if (needsFrame) lastDraw = 0;
      if (!focused && !needsFrame) {
        stopLoop();
        return;
      }
      if (!t0) t0 = clock();
      if (!running || stillOnly || needsFrame) startLoop();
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
      const scale = typeof spec.staticScale === 'number' && spec.staticScale > 0 && spec.staticScale <= 1 ? spec.staticScale : 1;
      const sw = Math.max(1, Math.round(cw * scale));
      const sh = Math.max(1, Math.round(ch * scale));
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
            try { gl.deleteProgram(programs[m].p); } catch (e) {}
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
      gl.uniform2f(uniformLoc(entry, 'uRes'), sw, sh);
      gl.uniform1f(uniformLoc(entry, 'uTime'), typeof spec.artTime === 'number' ? spec.artTime : (spec.timeOffset || 0));
      gl.uniform1f(uniformLoc(entry, 'uDpr'), dpr * scale);
      gl.uniform2f(uniformLoc(entry, 'uMouse'), 0.5, 0.5);
      gl.uniform1f(uniformLoc(entry, 'uAct'), 0);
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
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    function build() {
      needsBuild = false;
      freeTextures();
      if (!buildMatchesSize(cache, cw, ch)) {
        const out = typeof spec.build === 'function' ? spec.build(cw, ch, dpr, mode, kit) || {} : {};
        cache = { w: cw, h: ch, mode, tex: out.tex || {}, uni: out.uni || {} };
      }
      for (const k in cache.tex) textures[k] = upload(cache.tex[k]);
      built = { w: cache.w, h: cache.h, mode, uni: cache.uni };
      if (hasStaticPass(mode, gl)) needsStaticBake = true;
      else if (staticTex || staticFbo) freeStaticFbo();
    }

    function captureStillFromLiveCanvas() {
      if (!canvas || !doc || artCache.get(mode)) return false;
      try {
        const flat = kit.canvas(ART_W, ART_H);
        const fctx = flat.getContext('2d');
        if (!fctx || typeof fctx.drawImage !== 'function' || typeof flat.toDataURL !== 'function') return false;
        fctx.drawImage(canvas, 0, 0, ART_W, ART_H);
        let url = flat.toDataURL('image/webp', 0.72);
        if (url.indexOf('data:image/webp') !== 0) url = flat.toDataURL('image/jpeg', 0.78);
        if (!url) return false;
        artCache.set(mode, url);
        applyArt();
        return true;
      } catch (e) {
        return false;
      }
    }

    // spec.prepass(gl, frame) may render into its own framebuffers before the main pass; the textures it returns
    // are bound for the main pass under their keys. It must leave blending off. spec.release(gl) frees its objects.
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

    function draw(now) {
      if (!gl || !built) return;
      if (needsStaticBake) bakeStaticLayer();
      const time = (now - t0) / 1000 + (spec.timeOffset || 0);
      const extra = runPrepass(gl, { mode, w: cw, h: ch, dpr, time, mouse: ptr, act, still: stillOnly });
      const entry = programFor(mode);
      gl.viewport(0, 0, cw, ch);
      gl.useProgram(entry.p);
      gl.bindVertexArray(vao);
      gl.uniform2f(uniformLoc(entry, 'uRes'), cw, ch);
      gl.uniform1f(uniformLoc(entry, 'uTime'), time);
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
      const dt = lastTick > 0 ? Math.min(0.1, Math.max(0.008, (now - lastTick) / 1000)) : 0.016;
      lastTick = now;
      let live = false;
      let settled = false;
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
        const budget = active ? ACTIVE_MS : idleMs(mode);
        if (stillOnly || !focused || !shown || now - lastDraw >= budget - 2) {
          lastDraw = now;
          draw(now);
        }
      } catch (e) {
        glFailed = true;
        try { console.warn('[agytheme] live scene disabled:', e && e.message ? e.message : e); } catch (err) {}
        teardown();
        return;
      }
      if (stillOnly || !focused) {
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
      } else {
        schedule();
      }
    }

    function scheduleIdle(ms) {
      if (!running || rafId || idleTimerId || !win || typeof win.setTimeout !== 'function') return;
      idleTimerId = win.setTimeout(function () {
        idleTimerId = 0;
        if (!running || !mounted || !gl || (doc && doc.hidden) || !focused) return;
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
      if (item.canvas.parentNode) {
        try { item.canvas.parentNode.removeChild(item.canvas); } catch (e) {}
      }
      if (item.gl) loseContext(item.gl);
    }

    function teardown(fade) {
      stopLoop();
      if (gl) {
        releasePrepass(gl);
        freeTextures();
        freeStaticFbo();
        for (const m in programs) {
          try { gl.deleteProgram(programs[m].p); } catch (e) {}
          delete programs[m];
        }
        for (const m in staticPrograms) {
          try { gl.deleteProgram(staticPrograms[m].p); } catch (e) {}
          delete staticPrograms[m];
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
      staticFloatOk = false;
      needsBuild = false;
      needsStaticBake = false;
      shown = false;
      cw = 0;
      ch = 0;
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

    function isQuietTarget(node) {
      if (!node || node.nodeType !== 1 || !node.closest) return false;
      return Boolean(
        node.closest(
          '.bg-sidebar, aside, [data-testid="sidebar"], [data-testid="conversation-row-sidebar"], ' +
          '[data-markdown-root], [data-lexical-editor="true"], [role="listbox"], [role="menu"], ' +
          '[data-radix-popper-content-wrapper], #ag-live-metrics-pill, .ag-live-metrics-pill, ' +
          '#ag-telemetry-dock, [data-ag-probe="1"]'
        )
      );
    }

    function onPointer(e) {
      if (!gl || !shown || !rect.width || !focused || (doc && doc.hidden)) return;
      ptr.tx = (e.clientX - rect.left) / rect.width;
      ptr.ty = 1 - (e.clientY - rect.top) / rect.height;
      ptr.last = clock();
      if (!running && !stillOnly) startLoop();
      else if (idleTimerId) schedule();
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
        focusHandler = function () {
          focused = true;
          requestSync();
        };
        blurHandler = function () {
          focused = false;
          stopLoop();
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
        const quad = g.createVertexArray();
        g.bindVertexArray(quad);
        g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
        g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
        g.enableVertexAttribArray(0);
        g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
        const out = typeof spec.build === 'function' ? spec.build(ART_W, ART_H, 1, m, kit) || {} : {};
        const tex = out.tex || {};
        const artT = typeof spec.artTime === 'number' ? spec.artTime : 24 + (spec.timeOffset || 0);
        const extra = runPrepass(g, { mode: m, w: ART_W, h: ART_H, dpr: 1, time: artT, mouse: { x: 0.5, y: 0.5 }, act: 0, still: true });
        g.useProgram(p);
        g.bindVertexArray(quad);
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
        for (const k in extra) {
          g.activeTexture(g.TEXTURE0 + unit);
          g.bindTexture(g.TEXTURE_2D, extra[k]);
          g.uniform1i(g.getUniformLocation(p, k), unit);
          unit++;
        }
        g.viewport(0, 0, ART_W, ART_H);
        g.uniform2f(g.getUniformLocation(p, 'uRes'), ART_W, ART_H);
        g.uniform1f(g.getUniformLocation(p, 'uTime'), artT);
        g.uniform1f(g.getUniformLocation(p, 'uDpr'), 1);
        g.uniform2f(g.getUniformLocation(p, 'uMouse'), 0.5, 0.5);
        g.uniform1f(g.getUniformLocation(p, 'uAct'), 0);
        g.uniform1f(g.getUniformLocation(p, 'uDark'), m === 'dark' ? 1 : 0);
        const uni = out.uni || {};
        for (const k in uni) g.uniform1f(g.getUniformLocation(p, k), uni[k]);
        g.drawArrays(g.TRIANGLES, 0, 3);
        const flat = kit.canvas(ART_W, ART_H);
        flat.getContext('2d').drawImage(c, 0, 0);
        let url = flat.toDataURL('image/webp', 0.72);
        if (url.indexOf('data:image/webp') !== 0) url = flat.toDataURL('image/jpeg', 0.78);
        return url;
      } catch (e) {
        try { console.warn('[agytheme] scene art skipped:', e && e.message ? e.message : e); } catch (err) {}
        return '';
      } finally {
        releasePrepass(g);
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
          // Reuse the already-rendered live home canvas (zero extra WebGL context / shader compile / build).
          if (m === mode && gl && canvas && built && shown && !(doc && doc.hidden)) {
            try {
              draw(clock());
              if (captureStillFromLiveCanvas()) return;
            } catch (e) {}
          }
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
      if (rootEl && attr(rootEl, 'data-ag-has-hole') !== null) {
        try { rootEl.removeAttribute('data-ag-has-hole'); } catch (e) {}
      }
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
