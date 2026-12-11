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

  if (typeof window !== 'undefined' && window) {
    window.__AG_LIVE_SCENE_CORE__ = AG_SCENE_GL;
  }
