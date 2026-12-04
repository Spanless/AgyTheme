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
    const MAX_PIXELS = 2400000;
    const ACTIVE_MS = 33;
    const POINTER_LIVE_MS = 900;
    const REBUILD_TOLERANCE = 0.06;
    const MIN_W = 420;
    const MIN_H = 280;
    const LOST_RETRY_MS = 4000;
    const FADE_OUT_MS = 420;
    const PARK_IDLE_MS = 90000;
    const RESIZE_DEBOUNCE_MS = 150;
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
      }
    };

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
    // KHR_parallel_shader_compile lets a program finish compiling across frames instead of blocking the window.
    let parallelExt = null;
    // Canvases fading out after the home route closes; each keeps its GL context until its fade has finished,
    // because losing the context blanks the frame that is still on screen.
    const retiring = [];
    let host = null;
    let vao = null;
    let vbo = null;
    const programs = Object.create(null);
    const staticPrograms = Object.create(null);
    let packEntry = null;
    let textures = Object.create(null);
    let staticFbo = null;
    let staticTex = null;
    let staticW = 0;
    let staticH = 0;
    let staticFloatOk = false;
    let built = null;
    // Bounded LRU build cache shared across theme switches so returning to a theme skips CPU canvas rebuilds.
    const buildStore = win ? (win.__agSceneBuildCache = win.__agSceneBuildCache || new Map()) : new Map();
    function getBuildCache(m) {
      const k = spec.id + ':' + m;
      const v = buildStore.get(k);
      if (v) {
        buildStore.delete(k);
        buildStore.set(k, v);
      }
      return v || null;
    }
    function setBuildCache(m, v) {
      const k = spec.id + ':' + m;
      buildStore.delete(k);
      buildStore.set(k, v);
      while (buildStore.size > 4) {
        const oldest = buildStore.keys().next().value;
        if (oldest === undefined) break;
        buildStore.delete(oldest);
      }
    }
    let needsBuild = false;
    let needsStaticBake = false;
    let shown = false;
    let parked = false;
    let parkFadeTimer = 0;
    let parkDropTimer = 0;
    let resizeDebounceTimer = 0;
    let pendingSize = null;
    let pendingArtCapture = false;
    let lostAt = 0;
    let glFailed = false;
    let cw = 0;
    let ch = 0;
    let dpr = 1;
    let rect = { left: 0, top: 0, width: 1, height: 1 };
    const frameCtx = { mode: mode, w: 0, h: 0, dpr: 1, time: 0, mouse: null, act: 0, still: false };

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
    let artBusy = false;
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
      if (syncRafId !== null && win && typeof win.cancelAnimationFrame === 'function') {
        try { win.cancelAnimationFrame(syncRafId); } catch (e) {}
        syncRafId = null;
      }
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
        if (info.studio && !info.plugin && !info.hole && !info.compact && info.enabled && canvas && gl) {
          park(false);
        } else {
          const leavingHome = !info.plugin && !info.hole && !info.studio && !info.compact && info.enabled && !info.home && Boolean(info.main);
          teardown(leavingHome);
        }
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

    // Links without asking for the result; programReady() collects it once the driver is done, so a heavy shader
    // (the D3D compiler behind ANGLE unrolls every loop) compiles across frames instead of freezing the window.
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

    function compile(g, type, src) {
      const s = g.createShader(type);
      g.shaderSource(s, src);
      g.compileShader(s);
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

    function clearParkTimers() {
      if (parkFadeTimer && win && typeof win.clearTimeout === 'function') {
        try { win.clearTimeout(parkFadeTimer); } catch (e) {}
      }
      if (parkDropTimer && win && typeof win.clearTimeout === 'function') {
        try { win.clearTimeout(parkDropTimer); } catch (e) {}
      }
      parkFadeTimer = 0;
      parkDropTimer = 0;
    }

    function clearResizeTimer() {
      if (resizeDebounceTimer && win && typeof win.clearTimeout === 'function') {
        try { win.clearTimeout(resizeDebounceTimer); } catch (e) {}
      }
      resizeDebounceTimer = 0;
      pendingSize = null;
    }

    function park(fade) {
      if (!canvas || !gl) {
        teardown(false);
        return;
      }
      if (parked) return;
      parked = true;
      stopLoop();
      clearResizeTimer();
      clearParkTimers();
      const cv = canvas;
      const detachParked = function () {
        parkFadeTimer = 0;
        if (!parked || canvas !== cv) return;
        if (cv.parentNode) {
          try { cv.parentNode.removeChild(cv); } catch (e) {}
        }
      };
      if (fade && shown && cv.parentNode && win && typeof win.setTimeout === 'function') {
        cv.style.transition = 'opacity ' + FADE_OUT_MS + 'ms ease';
        cv.style.opacity = '0';
        parkFadeTimer = win.setTimeout(detachParked, FADE_OUT_MS + 40);
      } else {
        cv.style.transition = 'none';
        cv.style.opacity = '0';
        detachParked();
      }
      shown = false;
      if (win && typeof win.setTimeout === 'function') {
        parkDropTimer = win.setTimeout(function () {
          parkDropTimer = 0;
          if (parked) teardown(false);
        }, PARK_IDLE_MS);
      }
    }

    function applyCanvasSize(nw, nh, nextDpr) {
      cw = nw;
      ch = nh;
      dpr = nextDpr;
      if (canvas) {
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
    }

    function show(main, w, h) {
      if (glFailed) return;
      if (lostAt && Date.now() - lostAt < LOST_RETRY_MS) return;
      if (parked && canvas && gl) {
        parked = false;
        clearParkTimers();
        if (canvas.parentNode !== main) {
          try { main.appendChild(canvas); } catch (e) { teardown(false); return; }
        }
        host = main;
        shown = false;
        canvas.style.transition = 'none';
        canvas.style.opacity = '0';
      } else if (!canvas || canvas.parentNode !== main) {
        teardown(false);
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
          teardown(false);
          return;
        }
        host = main;
        shown = false;
      }
      const rawDpr = Math.min(DPR_CAP, Math.max(1, (win && win.devicePixelRatio) || 1));
      const area = Math.max(1, w * h);
      const nextDpr = Math.max(1, Math.min(rawDpr, Math.sqrt(MAX_PIXELS / area)));
      const nw = Math.max(1, Math.round(w * nextDpr));
      const nh = Math.max(1, Math.round(h * nextDpr));
      const sizeChanged = nw !== cw || nh !== ch || Math.abs(nextDpr - dpr) > 0.005;
      if (sizeChanged) {
        if (shown && built && cw > 0 && ch > 0 && win && typeof win.setTimeout === 'function') {
          pendingSize = { w: nw, h: nh, dpr: nextDpr };
          if (resizeDebounceTimer) {
            try { win.clearTimeout(resizeDebounceTimer); } catch (e) {}
          }
          resizeDebounceTimer = win.setTimeout(function () {
            resizeDebounceTimer = 0;
            if (!mounted || !gl || parked || !pendingSize) return;
            const ps = pendingSize;
            pendingSize = null;
            applyCanvasSize(ps.w, ps.h, ps.dpr);
            lastDraw = 0;
            if (!(doc && doc.hidden)) startLoop();
          }, RESIZE_DEBOUNCE_MS);
        } else {
          clearResizeTimer();
          applyCanvasSize(nw, nh, nextDpr);
        }
      } else {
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
      }
      stillOnly = isReducedMotion();
      if (doc.hidden) {
        stopLoop();
        return;
      }
      const needsFrame = !shown || needsBuild || needsStaticBake || (sizeChanged && !pendingSize);
      if (needsFrame) lastDraw = 0;
      if (!focused && !needsFrame) {
        stopLoop();
        return;
      }
      if (!t0) t0 = clock();
      if (!running || stillOnly || needsFrame) startLoop();
      if (!artCache.get(mode) && !artTimer && !artBusy) scheduleArt();
    }

    const PACK_FS =
      '#version 300 es\nprecision mediump float;\nin vec2 vUv; out vec4 o;\n' +
      'uniform sampler2D u0, u1, u2, u3;\n' +
      'void main(){ o=vec4(texture(u0,vUv).r,texture(u1,vUv).r,texture(u2,vUv).r,texture(u3,vUv).r); }';

    const livePackHolder = { entry: null };

    function uploadCanvasChannelTo(g, cv) {
      const t = g.createTexture();
      g.bindTexture(g.TEXTURE_2D, t);
      g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, true);
      g.texImage2D(g.TEXTURE_2D, 0, g.R8, g.RED, g.UNSIGNED_BYTE, cv);
      g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
      return t;
    }

    // Packs 4 single-channel canvases into one RGBA8 texture on GPU to avoid CPU getImageData readbacks.
    function uploadPackedTo(g, quadVao, packHolder, src) {
      if (!supportsFbo(g)) return uploadTo(g, quadVao, packHolder, src.pack[0]);
      if (!packHolder.entry) {
        const p = g.createProgram();
        const vs = compile(g, g.VERTEX_SHADER, VS);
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
          return uploadTo(g, quadVao, packHolder, src.pack[0]);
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
        return uploadTo(g, quadVao, packHolder, src.pack[0]);
      }
      const temps = [];
      for (let i = 0; i < 4; i++) temps.push(uploadCanvasChannelTo(g, src.pack[i]));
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

    function uploadTo(g, quadVao, packHolder, src) {
      if (src && Array.isArray(src.pack) && src.pack.length === 4) {
        return uploadPackedTo(g, quadVao, packHolder, src);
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
        g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, true);
        if (spec.premultiplyAlpha) g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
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

    function upload(src) {
      return uploadTo(gl, vao, livePackHolder, src);
    }

    function deleteEntry(entry) {
      try { gl.deleteProgram(entry.p); } catch (e) {}
      try { if (entry.vs) gl.deleteShader(entry.vs); } catch (e) {}
      try { if (entry.fs) gl.deleteShader(entry.fs); } catch (e) {}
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
      let cache = getBuildCache(mode);
      if (!buildMatchesSize(cache, cw, ch)) {
        const out = typeof spec.build === 'function' ? spec.build(cw, ch, dpr, mode, kit) || {} : {};
        cache = { w: cw, h: ch, mode, tex: out.tex || {}, uni: out.uni || {} };
        setBuildCache(mode, cache);
      }
      for (const k in cache.tex) textures[k] = upload(cache.tex[k]);
      built = { w: cache.w, h: cache.h, mode, uni: cache.uni };
      if (hasStaticPass(mode, gl)) needsStaticBake = true;
      else if (staticTex || staticFbo) freeStaticFbo();
    }

    function encodeCanvasArt(cv, onDone) {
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
              }, 'image/jpeg', 0.78);
            } catch (e) {
              onDone('');
            }
          }, 'image/webp', 0.72);
          return;
        }
        if (typeof cv.toDataURL === 'function') {
          let url = cv.toDataURL('image/webp', 0.72);
          if (url.indexOf('data:image/webp') !== 0) url = cv.toDataURL('image/jpeg', 0.78);
          onDone(url || '');
          return;
        }
      } catch (e) {}
      onDone('');
    }

    function captureStillFromLiveCanvas() {
      if (!canvas || !doc || artBusy || artCache.get(mode)) return false;
      try {
        const m = mode;
        const flat = kit.canvas(ART_W, ART_H);
        const fctx = flat.getContext('2d');
        if (!fctx || typeof fctx.drawImage !== 'function') return false;
        fctx.drawImage(canvas, 0, 0, ART_W, ART_H);
        artBusy = true;
        encodeCanvasArt(flat, function (url) {
          artBusy = false;
          if (!url || !mounted) return;
          artCache.set(m, url);
          if (m === mode) applyArt();
          else scheduleArt();
        });
        return true;
      } catch (e) {
        artBusy = false;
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

    // Returns false when nothing was drawn because a shader or the theme's prepass is still getting ready; the
    // canvas then keeps whatever it showed (or stays hidden) and the loop tries again next frame.
    function draw(now) {
      if (!gl || !built) return false;
      // Kick off every program this frame needs (including prepass shaders via spec.warmup) before waiting on any,
      // so the driver compiles main, static, and prepass shaders side by side in Wave 1.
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
        // A failed float target drops the static pass and its programs; the plain fragment is compiled next.
        entry = programFor(mode);
        if (!programReady(gl, entry, parallelExt)) return false;
      }
      const time = (now - t0) / 1000 + (spec.timeOffset || 0);
      frameCtx.mode = mode;
      frameCtx.w = cw;
      frameCtx.h = ch;
      frameCtx.dpr = dpr;
      frameCtx.time = time;
      frameCtx.mouse = ptr;
      frameCtx.act = act;
      frameCtx.still = stillOnly;
      const extra = runPrepass(gl, frameCtx);
      if (extra === false) return false;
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
      if (pendingArtCapture && !artCache.get(mode)) {
        pendingArtCapture = false;
        captureStillFromLiveCanvas();
      }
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
        const budget = active ? ACTIVE_MS : idleMs(mode);
        if (stillOnly || !focused || !shown || now - lastDraw >= budget - 2) {
          lastDraw = now;
          pending = !draw(now);
        }
      } catch (e) {
        glFailed = true;
        try { console.warn('[agytheme] live scene disabled:', e && e.message ? e.message : e); } catch (err) {}
        teardown();
        return;
      }
      // Still waiting on a shader: poll on the next frame even when the scene would otherwise go still.
      if (pending) {
        schedule();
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
      } else if (shown && hasTimers) {
        scheduleIdle(Math.max(12, ACTIVE_MS - 12));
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
      parked = false;
      clearParkTimers();
      clearResizeTimer();
      stopLoop();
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
        if (packEntry) {
          deleteEntry(packEntry);
          packEntry = null;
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
      if (pendingArtCapture) {
        pendingArtCapture = false;
        if (mounted && !artCache.get(mode)) scheduleArt();
      }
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
      '[data-markdown-root], .prose, .markdown, .monaco-editor, .monaco-diff-editor, .xterm, ' +
      '[data-testid="user-message-content"], [data-lexical-editor="true"], [role="listbox"], [role="menu"], ' +
      '[data-radix-popper-content-wrapper], #ag-live-metrics-pill, .ag-live-metrics-pill, ' +
      '#ag-live-metrics-tooltip, #ag-telemetry-dock, #ag-studio-overlay, [data-ag-probe="1"]';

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

    function onPointer(e) {
      if (!gl || !shown || parked || !rect.width || !focused || (doc && doc.hidden)) return;
      if (e.clientX < rect.left || e.clientX > rect.left + rect.width || e.clientY < rect.top || e.clientY > rect.top + rect.height) return;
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
        try { bodyAttrObserver.observe(bodyEl, { attributes: true, attributeFilter: ['data-has-browser-hole'] }); } catch (e) {}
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
          // Until the first frame is up (shaders may still be compiling) keep polling; frame() stops the loop
          // itself once it has drawn while unfocused.
          if (shown) stopLoop();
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

    // One still frame of the scene, exported as --ag-scene-art so chrome surfaces (sidebar, shell, dialogs) can
    // reveal the same painting as the home canvas without running a second render loop. The URL (or '' on failure)
    // goes to done(). Shaders compile across timer ticks when the driver can compile in parallel, so a still that
    // needs seconds of D3D compiling never blocks the window; without that extension it finishes synchronously.
    const STILL_POLL_MS = 60;
    const STILL_GIVE_UP_MS = 120000;
    function renderStill(m, done) {
      if (!doc || typeof spec.fragment !== 'function') {
        done('');
        return;
      }
      const c = kit.canvas(ART_W, ART_H);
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
        encodeCanvasArt(c, finish);
      }

      function attempt() {
        if (finished) return;
        if (!mounted) {
          finish('');
          return;
        }
        try {
          if (!entry) {
            entry = linkProgram(g, spec.fragment(m));
            const cached = getBuildCache(m);
            out = (cached && cached.tex) ? cached : (typeof spec.build === 'function' ? spec.build(ART_W, ART_H, 1, m, kit) || {} : {});
          }
          if (!programReady(g, entry, ext)) {
            later();
            return;
          }
          const extra = runPrepass(g, { mode: m, w: ART_W, h: ART_H, dpr: 1, time: artT, mouse: { x: 0.5, y: 0.5 }, act: 0, still: true, offscreen: true });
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
      if (artTimer || artBusy) return;
      artTimer = win.setTimeout(function () {
        artTimer = 0;
        if (!mounted) return;
        const m = mode;
        const run = function () {
          if (!mounted || artCache.get(m)) return;
          // Reuse the live home canvas instead of spinning up a 2nd WebGL2 context; if live shaders are still
          // compiling, wait for the first drawn live frame rather than racing it.
          if (m === mode && gl && canvas && !parked && !glFailed && !(doc && doc.hidden)) {
            if (built && shown) {
              try {
                if (draw(clock()) && captureStillFromLiveCanvas()) return;
              } catch (e) {}
            } else {
              pendingArtCapture = true;
              return;
            }
          }
          // When Studio is open over Home, defer art capture until Studio closes so the live canvas captures it
          // instead of spinning up a separate WebGL2 context while the user is browsing themes.
          if (m === mode && isStudioOpen() && findHomeAnchor() && !hasBrowserHole() && attr(rootEl, 'data-ag-dynamic-bg') !== 'off' && attr(rootEl, 'data-ag-compact') !== 'true') {
            return;
          }
          artBusy = true;
          renderStill(m, function (url) {
            artBusy = false;
            if (!url || !mounted) return;
            artCache.set(m, url);
            if (m === mode) applyArt();
            else scheduleArt();
          });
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
      const prevMode = mode;
      if (next === 'dark' || next === 'light') mode = next;
      // The old painting would sit on the new palette until the other mode's scene is ready: hide it at once and
      // let the first frame of the new mode fade in.
      if (mode !== prevMode && canvas && shown) {
        shown = false;
        canvas.style.transition = 'none';
        canvas.style.opacity = '0';
      }
      if (artApplied && artApplied !== mode && !artCache.get(mode)) clearArt();
      if (mounted) scheduleArt();
      if (typeof spec.onMode === 'function') {
        try { spec.onMode(mode, api); } catch (e) {}
      }
      if (mounted && !isPluginContext()) sync();
    }

    function unmount() {
      mounted = false;
      artBusy = false;
      pendingArtCapture = false;
      clearArt();
      detach();
      teardown(false);
      while (retiring.length) finishRetire(retiring[0]);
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
