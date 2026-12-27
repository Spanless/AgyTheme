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

  // Uses nothing from outside, so Studio can send it to a worker as text (workerSource).
  function agSceneGL() {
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

    // 1/4-resolution separable 9-tap Gaussian blur (5 bilinear fetches per pass).
    const BLUR_FS = [
      '#version 300 es',
      'precision mediump float;',
      'in vec2 vUv; out vec4 o;',
      'uniform sampler2D uSrc;',
      'uniform vec2 uStep;',
      'void main(){',
      '  vec3 c = texture(uSrc, vUv).rgb * 0.22702703;',
      '  vec2 o1 = uStep * 1.38461538;',
      '  vec2 o2 = uStep * 3.23076923;',
      '  c += (texture(uSrc, clamp(vUv + o1, 0.001, 0.999)).rgb + texture(uSrc, clamp(vUv - o1, 0.001, 0.999)).rgb) * 0.31621622;',
      '  c += (texture(uSrc, clamp(vUv + o2, 0.001, 0.999)).rgb + texture(uSrc, clamp(vUv - o2, 0.001, 0.999)).rgb) * 0.07027027;',
      '  o = vec4(c, 1.0);',
      '}'
    ].join('\n');

    // Static image/gradient wallpaper pass for themes supplying art.wallpaper without a custom hook.js.
    const STATIC_IMAGE_FS = [
      'uniform sampler2D uWallpaper;',
      'void main(){ o = vec4(texture(uWallpaper, vUv).rgb, 1.0); }'
    ].join('\n');

    // Stage 3 Unified Full-Window Compositor:
    // - Aspect-preserving cover UV projection from sceneFbo/blurTex onto the real window (zero stretch during resize or portrait mode)
    // - Exact anti-aliased rounded-rect SDF partitioning for main pane, right side panel, and outer topbar/sidebar chrome
    // - Content-aware Plan B dual-depth reading sanctuary measured from the real chat column, with C2 quintic feathering
    //   and smooth narrow-pane graceful tightening (eliminates vertical bars & narrow collapse)
    const PRESENT_FS = [
      '#version 300 es',
      'precision highp float;',
      'in vec2 vUv; out vec4 o;',
      'uniform sampler2D uScene;',
      'uniform sampler2D uBlur;',
      'uniform vec2 uWinSize;',
      'uniform float uDpr;',
      'uniform float uSceneAspect;',
      'uniform vec2 uFocal;',
      'uniform vec4 uMainRect;',
      'uniform vec4 uMainRad;',
      'uniform vec4 uSideRect;',
      'uniform vec4 uSideRad;',
      'uniform vec4 uChatCol;',
      'uniform vec4 uViewMix;',
      'uniform vec4 uVeilAlpha;',
      'uniform float uSideAlpha;',
      'uniform float uPaneBlurMix;',
      'uniform vec3 uBgColor;',
      'uniform vec3 uShellColor;',
      'uniform vec4 uHole0;',
      'uniform vec4 uHole0Rad;',
      'uniform vec4 uHole1;',
      'uniform vec4 uHole1Rad;',
      'float sdRoundedBox4(vec2 p, vec2 c, vec2 b, vec4 r){',
      '  vec2 rel = p - c;',
      '  float rad = rel.x > 0.0 ? (rel.y > 0.0 ? r.z : r.y) : (rel.y > 0.0 ? r.w : r.x);',
      '  rad = min(rad, min(b.x, b.y));',
      '  vec2 q = abs(rel) - b + vec2(rad);',
      '  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - rad;',
      '}',
      'float smoother5(float x){',
      '  float t = clamp(x, 0.0, 1.0);',
      '  return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);',
      '}',
      'vec2 coverUv(vec2 uv, float winAsp, float srcAsp, vec2 focal){',
      '  vec2 sc = vec2(1.0);',
      '  if(winAsp > srcAsp){ sc.y = srcAsp / winAsp; }',
      '  else { sc.x = winAsp / srcAsp; }',
      '  vec2 start = clamp(focal * (vec2(1.0) - sc), vec2(0.0), vec2(1.0) - sc);',
      '  return clamp(start + uv * sc, vec2(0.0005), vec2(0.9995));',
      '}',
      'void main(){',
      '  float winAsp = uWinSize.x / max(uWinSize.y, 1.0);',
      '  vec2 sUv = coverUv(vUv, winAsp, max(uSceneAspect, 0.1), uFocal);',
      '  vec3 sharpCol = texture(uScene, sUv).rgb;',
      '  vec3 blurCol = texture(uBlur, sUv).rgb;',
      '  vec2 px = vec2(vUv.x * uWinSize.x, (1.0 - vUv.y) * uWinSize.y);',
      '  float aa = 0.65 / max(uDpr, 1.0);',
      '  float chromeT = smoothstep(0.32, 1.0, px.y / max(uWinSize.y, 1.0));',
      '  float chromeA = mix(uVeilAlpha.x, uVeilAlpha.y, chromeT);',
      '  vec3 chromeOut = mix(mix(sharpCol, blurCol, uViewMix.w), uShellColor, chromeA);',
      '  vec3 finalCol = chromeOut;',
      '  if(uMainRect.z > 4.0 && uMainRect.w > 4.0){',
      '    vec2 mc = uMainRect.xy + uMainRect.zw * 0.5;',
      '    vec2 mb = uMainRect.zw * 0.5;',
      '    float sdM = sdRoundedBox4(px, mc, mb, uMainRad);',
      '    float inMain = 1.0 - smoothstep(-aa, aa, sdM);',
      '    if(inMain > 0.001){',
      '      vec3 mainOut = sharpCol;',
      '      if(uViewMix.x > 0.001){',
      '        vec3 chatOut;',
      '        if(uViewMix.z > 0.5){',
      '          chatOut = uBgColor;',
      '        } else {',
      '          float mLeft = uMainRect.x;',
      '          float mRight = uMainRect.x + uMainRect.z;',
      '          float availL = max(0.0, (uChatCol.x - uChatCol.y) - mLeft);',
      '          float availR = max(0.0, mRight - (uChatCol.x + uChatCol.y));',
      '          float availMin = min(availL, availR);',
      '          float marginFactor = smoothstep(28.0, 210.0, availMin);',
      '          float dx = px.x - uChatCol.x;',
      '          float dOut = max(0.0, abs(dx) - uChatCol.y);',
      '          float sideAvail = dx < 0.0 ? availL : availR;',
      '          float featherRatio = clamp(uChatCol.z, 0.0, 1.0);',
      '          float feather = max(1.0, sideAvail * featherRatio);',
      '          float wing = smoother5(dOut / feather);',
      '          float effEdge = mix(uVeilAlpha.z, uVeilAlpha.w, marginFactor);',
      '          float chatVeil = mix(uVeilAlpha.z, effEdge, wing);',
      '          float wingBlur = smoother5((dOut - feather * 0.10) / max(1.0, feather * 0.92));',
      '          float effReveal = uChatCol.w * marginFactor;',
      '          float blurMix = clamp(1.0 - wingBlur * effReveal, 0.0, 1.0) * uPaneBlurMix;',
      '          chatOut = mix(mix(sharpCol, blurCol, blurMix), uBgColor, chatVeil);',
      '        }',
      '        mainOut = mix(mainOut, chatOut, uViewMix.x);',
      '      }',
      '      if(uViewMix.y > 0.001){',
      '        vec3 otherOut = uViewMix.z > 0.5 ? uBgColor : mix(mix(sharpCol, blurCol, uPaneBlurMix), uBgColor, uVeilAlpha.z);',
      '        mainOut = mix(mainOut, otherOut, uViewMix.y);',
      '      }',
      '      finalCol = mix(finalCol, mainOut, inMain);',
      '    }',
      '  }',
      '  if(uSideRect.z > 4.0 && uSideRect.w > 4.0){',
      '    vec2 sc = uSideRect.xy + uSideRect.zw * 0.5;',
      '    vec2 sb = uSideRect.zw * 0.5;',
      '    float sdS = sdRoundedBox4(px, sc, sb, uSideRad);',
      '    float inSide = 1.0 - smoothstep(-aa, aa, sdS);',
      '    if(inSide > 0.001){',
      '      vec3 sideOut = uViewMix.z > 0.5 ? uBgColor : mix(mix(sharpCol, blurCol, uPaneBlurMix), uBgColor, uSideAlpha);',
      '      finalCol = mix(finalCol, sideOut, inSide);',
      '    }',
      '  }',
      '  float alpha = 1.0;',
      '  if(uHole0.z > 4.0 && uHole0.w > 4.0){',
      '    float sdH0 = sdRoundedBox4(px, uHole0.xy + uHole0.zw * 0.5, uHole0.zw * 0.5, uHole0Rad);',
      '    float inH0 = 1.0 - smoothstep(-aa, aa, sdH0);',
      '    alpha = min(alpha, 1.0 - inH0);',
      '  }',
      '  if(uHole1.z > 4.0 && uHole1.w > 4.0){',
      '    float sdH1 = sdRoundedBox4(px, uHole1.xy + uHole1.zw * 0.5, uHole1.zw * 0.5, uHole1Rad);',
      '    float inH1 = 1.0 - smoothstep(-aa, aa, sdH1);',
      '    alpha = min(alpha, 1.0 - inH1);',
      '  }',
      '  o = vec4(finalCol * alpha, alpha);',
      '}'
    ].join('\n');

    function computeCoverUv(u, v, winAsp, srcAsp, fx, fy) {
      let sx = 1;
      let sy = 1;
      if (winAsp > srcAsp) sy = srcAsp / winAsp;
      else sx = winAsp / srcAsp;
      const ox = Math.max(0, Math.min(1 - sx, fx * (1 - sx)));
      const oy = Math.max(0, Math.min(1 - sy, fy * (1 - sy)));
      return [ox + u * sx, oy + v * sy];
    }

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
      return linkRaw(g, VS, HEAD + fragSrc);
    }

    // Links are collected later by programReady, so several can compile at once.
    function linkRaw(g, vsSrc, fsSrc) {
      const p = g.createProgram();
      const vs = compile(g, g.VERTEX_SHADER, vsSrc);
      const fs = compile(g, g.FRAGMENT_SHADER, fsSrc);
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
      const channels = Array.isArray(src.bitmaps) ? src.bitmaps : src.pack;
      const baseFallback = () =>
        src.bitmaps
          ? uploadTo(g, quadVao, packHolder, { kind: 'bitmap', bitmap: channels[0], repeatX: src.repeatX, repeatY: src.repeatY }, false, win)
          : uploadTo(g, quadVao, packHolder, channels[0], premul, win);
      if (!supportsFbo(g)) return baseFallback();
      if (!packHolder.entry) {
        const entry = linkRaw(g, PACK_VS, PACK_FS);
        const ok = g.getProgramParameter(entry.p, g.LINK_STATUS);
        g.deleteShader(entry.vs);
        g.deleteShader(entry.fs);
        entry.vs = entry.fs = null;
        if (!ok) {
          deleteEntry(g, entry);
          return baseFallback();
        }
        packHolder.entry = entry;
      }
      const pe = packHolder.entry;
      const w = Math.max(1, src.w | 0);
      const h = Math.max(1, src.h | 0);
      const target = createFboTarget(g, w, h, { repeatX: src.repeatX, repeatY: src.repeatY });
      if (!target) return baseFallback();
      const temps = [];
      for (let i = 0; i < 4; i++) temps.push(uploadCanvasChannelTo(g, channels[i], win));
      g.bindFramebuffer(g.FRAMEBUFFER, target.fbo);
      g.viewport(0, 0, w, h);
      g.useProgram(pe.p);
      g.bindVertexArray(quadVao);
      for (let i = 0; i < 4; i++) {
        g.activeTexture(g.TEXTURE0 + i);
        g.bindTexture(g.TEXTURE_2D, temps[i]);
        g.uniform1i(uniformLoc(g, pe, 'u' + i), i);
      }
      g.drawArrays(g.TRIANGLES, 0, 3);
      g.bindFramebuffer(g.FRAMEBUFFER, null);
      g.activeTexture(g.TEXTURE0);
      try { g.deleteFramebuffer(target.fbo); } catch (e) {}
      for (let i = 0; i < temps.length; i++) {
        try { g.deleteTexture(temps[i]); } catch (e) {}
      }
      return target.tex;
    }

    function uploadTo(g, quadVao, packHolder, src, premul, win) {
      if (src && ((Array.isArray(src.pack) && src.pack.length === 4) || (src.kind === 'pack' && Array.isArray(src.bitmaps) && src.bitmaps.length === 4))) {
        return uploadPackedTo(g, quadVao, packHolder, src, premul, win);
      }
      const t = g.createTexture();
      g.bindTexture(g.TEXTURE_2D, t);
      if (src && (src.kind === 'r16f' || (src.data && src.kind !== 'r8'))) {
        g.texImage2D(g.TEXTURE_2D, 0, g.R16F, src.w, src.h, 0, g.RED, g.FLOAT, src.data);
      } else if (src && (src.kind === 'r8' || src.r8)) {
        g.pixelStorei(g.UNPACK_ALIGNMENT, 1);
        g.texImage2D(g.TEXTURE_2D, 0, g.R8, src.w, src.h, 0, g.RED, g.UNSIGNED_BYTE, src.r8 || src.data);
        g.pixelStorei(g.UNPACK_ALIGNMENT, 4);
      } else {
        const img = src && src.kind === 'bitmap' ? src.bitmap : src;
        if (img) {
          const isBmp = isImageBitmap(img, win);
          g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, !isBmp);
          g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, Boolean(premul && !isBmp));
          g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, img);
          g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
          g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false);
        }
      }
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, src && src.repeatX ? g.REPEAT : g.CLAMP_TO_EDGE);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, src && src.repeatY ? g.REPEAT : g.CLAMP_TO_EDGE);
      return t;
    }

    function createQuadVao(g) {
      const vao = g.createVertexArray();
      g.bindVertexArray(vao);
      const vbo = g.createBuffer();
      g.bindBuffer(g.ARRAY_BUFFER, vbo);
      g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
      g.enableVertexAttribArray(0);
      g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
      return { vao, vbo };
    }

    function createFboTarget(g, w, h, opts) {
      if (!supportsFbo(g)) return null;
      const o = opts || {};
      const tw = Math.max(1, w | 0);
      const th = Math.max(1, h | 0);
      const internalFormat = o.internalFormat || g.RGBA;
      const type = o.type || g.UNSIGNED_BYTE;
      const tex = g.createTexture();
      g.bindTexture(g.TEXTURE_2D, tex);
      g.texImage2D(g.TEXTURE_2D, 0, internalFormat, tw, th, 0, g.RGBA, type, null);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, o.repeatX ? g.REPEAT : g.CLAMP_TO_EDGE);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, o.repeatY ? g.REPEAT : g.CLAMP_TO_EDGE);
      const fbo = g.createFramebuffer();
      g.bindFramebuffer(g.FRAMEBUFFER, fbo);
      g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, tex, 0);
      const ok = typeof g.checkFramebufferStatus !== 'function' || g.checkFramebufferStatus(g.FRAMEBUFFER) === g.FRAMEBUFFER_COMPLETE;
      g.bindFramebuffer(g.FRAMEBUFFER, null);
      if (!ok) {
        try { g.deleteFramebuffer(fbo); } catch (e) {}
        try { g.deleteTexture(tex); } catch (e) {}
        return null;
      }
      return { fbo, tex, w: tw, h: th };
    }

    function freeFboTarget(g, target) {
      if (!g || !target) return;
      if (target.tex) { try { g.deleteTexture(target.tex); } catch (e) {} }
      if (target.fbo) { try { g.deleteFramebuffer(target.fbo); } catch (e) {} }
    }

    function bindScenePass(g, entry, params, uni, texSources) {
      const p = params || {};
      const v = p.view || [0, 0, 1, 1];
      if (typeof g.uniform4f === 'function') g.uniform4f(uniformLoc(g, entry, 'uView'), v[0], v[1], v[2], v[3]);
      g.uniform2f(uniformLoc(g, entry, 'uRes'), p.w, p.h);
      g.uniform1f(uniformLoc(g, entry, 'uTime'), p.time || 0);
      g.uniform1f(uniformLoc(g, entry, 'uDpr'), typeof p.dpr === 'number' ? p.dpr : 1);
      g.uniform2f(uniformLoc(g, entry, 'uMouse'), typeof p.mx === 'number' ? p.mx : 0.5, typeof p.my === 'number' ? p.my : 0.5);
      g.uniform1f(uniformLoc(g, entry, 'uAct'), p.act || 0);
      g.uniform1f(uniformLoc(g, entry, 'uDark'), p.dark ? 1 : 0);
      g.uniform1f(uniformLoc(g, entry, 'uQuality'), typeof p.quality === 'number' ? p.quality : 2);
      if (uni) {
        for (const k in uni) g.uniform1f(uniformLoc(g, entry, k), uni[k]);
      }
      let unit = 0;
      const list = texSources || [];
      for (let i = 0; i < list.length; i++) {
        const src = list[i];
        if (!src) continue;
        if (Array.isArray(src)) {
          for (let j = 0; j < src.length; j++) {
            const pair = src[j];
            if (!pair || !pair[1]) continue;
            g.activeTexture(g.TEXTURE0 + unit);
            g.bindTexture(g.TEXTURE_2D, pair[1]);
            g.uniform1i(uniformLoc(g, entry, pair[0]), unit);
            unit++;
          }
        } else {
          for (const tk in src) {
            if (!src[tk]) continue;
            g.activeTexture(g.TEXTURE0 + unit);
            g.bindTexture(g.TEXTURE_2D, src[tk]);
            g.uniform1i(uniformLoc(g, entry, tk), unit);
            unit++;
          }
        }
      }
      return unit;
    }

    // Declarative 1-shot GPU bakes. Returns null when empty or uncompilable, false while linking, or { [name]: WebGLTexture }.
    function bakeGpuList(g, vao, list, bakeCache, bakePrograms, parallelExt) {
      if (!Array.isArray(list) || list.length === 0) return null;
      const wanted = [];
      for (let i = 0; i < list.length; i++) {
        const b = list[i];
        if (!b || !b.name || !b.frag) continue;
        wanted.push(b);
        const cur = bakePrograms[b.name];
        if (!cur || cur.src !== b.frag) {
          if (cur) deleteEntry(g, cur);
          const next = linkRaw(g, PACK_VS, b.frag);
          next.src = b.frag;
          bakePrograms[b.name] = next;
        }
      }
      if (wanted.length === 0) return null;
      const out = Object.create(null);
      for (let i = 0; i < wanted.length; i++) {
        const b = wanted[i];
        const bw = Math.max(1, b.w | 0);
        const bh = Math.max(1, b.h | 0);
        const key = b.name + ':' + bw + 'x' + bh + ':' + b.frag.length;
        const hit = bakeCache[key];
        const hitTex = hit && (hit.tex || hit);
        if (hitTex) {
          out[b.name] = hitTex;
          continue;
        }
        const pe = bakePrograms[b.name];
        if (!pe || pe.failed) return null;
        try {
          if (!programReady(g, pe, parallelExt)) return false;
        } catch (e) {
          pe.failed = true;
          return null;
        }
        const target = createFboTarget(g, bw, bh, { repeatX: b.repeatX, repeatY: b.repeatY });
        if (!target) return null;
        g.bindFramebuffer(g.FRAMEBUFFER, target.fbo);
        g.viewport(0, 0, bw, bh);
        g.useProgram(pe.p);
        g.bindVertexArray(vao);
        g.drawArrays(g.TRIANGLES, 0, 3);
        g.bindFramebuffer(g.FRAMEBUFFER, null);
        try { g.deleteFramebuffer(target.fbo); } catch (e) {}
        bakeCache[key] = { tex: target.tex };
        out[b.name] = target.tex;
      }
      return out;
    }

    function bakeStaticPass(g, vao, staticEntry, prevTarget, w, h, params, uni, texSources, keepFbo) {
      const sw = Math.max(1, w | 0);
      const sh = Math.max(1, h | 0);
      let target = prevTarget;
      if (!target || !target.tex || (!target.fbo && keepFbo !== false) || target.w !== sw || target.h !== sh) {
        freeFboTarget(g, target);
        target = createFboTarget(g, sw, sh, { internalFormat: g.RGBA16F, type: g.HALF_FLOAT });
        if (!target) return null;
      }
      let tempFbo = null;
      const fbo = target.fbo || (tempFbo = g.createFramebuffer());
      g.bindFramebuffer(g.FRAMEBUFFER, fbo);
      if (tempFbo) g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, target.tex, 0);
      g.viewport(0, 0, sw, sh);
      g.useProgram(staticEntry.p);
      g.bindVertexArray(vao);
      bindScenePass(
        g,
        staticEntry,
        {
          w: sw,
          h: sh,
          time: params && typeof params.time === 'number' ? params.time : 0,
          dpr: params && typeof params.dpr === 'number' ? params.dpr : 1,
          mx: 0.5,
          my: 0.5,
          act: 0,
          dark: Boolean(params && params.dark),
          quality: params && typeof params.quality === 'number' ? params.quality : 2
        },
        uni,
        texSources
      );
      g.drawArrays(g.TRIANGLES, 0, 3);
      g.bindFramebuffer(g.FRAMEBUFFER, null);
      g.activeTexture(g.TEXTURE0);
      if (tempFbo) {
        try { g.deleteFramebuffer(tempFbo); } catch (e) {}
      } else if (keepFbo === false && target.fbo) {
        try { g.deleteFramebuffer(target.fbo); } catch (e) {}
        target.fbo = null;
      }
      return target;
    }

    function ensureBlurPair(g, prevPair, sceneW, sceneH) {
      const bw = Math.max(64, Math.round(sceneW * 0.25));
      const bh = Math.max(64, Math.round(sceneH * 0.25));
      if (prevPair && prevPair.a && prevPair.b && prevPair.w === bw && prevPair.h === bh) return prevPair;
      if (prevPair) {
        freeFboTarget(g, prevPair.a);
        freeFboTarget(g, prevPair.b);
      }
      const a = createFboTarget(g, bw, bh);
      const b = a ? createFboTarget(g, bw, bh) : null;
      if (!a || !b) {
        freeFboTarget(g, a);
        freeFboTarget(g, b);
        return null;
      }
      return { w: bw, h: bh, a, b };
    }

    function runSeparableBlur(g, vao, blurProgram, pair, srcTex, px, winW) {
      if (!pair || !pair.a || !pair.b || !srcTex || !(px > 0.5)) return null;
      const w = pair.w;
      const h = pair.h;
      const muls = px > 26 ? [1, 1.42, 1.95] : px > 14 ? [1, 1.42] : [1];
      const step = Math.max(0.55, Math.min(3.8, (px * 0.28) * (w / Math.max(320, winW || 1280))));
      const locSrc = uniformLoc(g, blurProgram, 'uSrc');
      const locStep = uniformLoc(g, blurProgram, 'uStep');
      g.useProgram(blurProgram.p);
      g.bindVertexArray(vao);
      let from = srcTex;
      for (let i = 0; i < muls.length; i++) {
        const mul = muls[i];
        g.bindFramebuffer(g.FRAMEBUFFER, pair.a.fbo);
        g.viewport(0, 0, w, h);
        g.activeTexture(g.TEXTURE0);
        g.bindTexture(g.TEXTURE_2D, from);
        g.uniform1i(locSrc, 0);
        g.uniform2f(locStep, (step * mul) / w, 0);
        g.drawArrays(g.TRIANGLES, 0, 3);

        g.bindFramebuffer(g.FRAMEBUFFER, pair.b.fbo);
        g.viewport(0, 0, w, h);
        g.activeTexture(g.TEXTURE0);
        g.bindTexture(g.TEXTURE_2D, pair.a.tex);
        g.uniform1i(locSrc, 0);
        g.uniform2f(locStep, 0, (step * mul) / h);
        g.drawArrays(g.TRIANGLES, 0, 3);
        from = pair.b.tex;
      }
      g.bindFramebuffer(g.FRAMEBUFFER, null);
      g.activeTexture(g.TEXTURE0);
      return pair.b.tex;
    }

    function bindPresentUniforms(g, presentProgram, sceneTex, blurTex, p) {
      const ZERO4 = [0, 0, 0, 0];
      const radOf = (r) => (Array.isArray(r) && r.length === 4 ? r : typeof r === 'number' ? [r, r, r, r] : ZERO4);
      const mr = p.mainRect || ZERO4;
      const mRad = radOf(p.mainRad !== undefined ? p.mainRad : p.mainRadius);
      const sr = p.sideRect || ZERO4;
      const sRad = radOf(p.sideRad !== undefined ? p.sideRad : p.sideRadius);
      const cc = p.chatCol || [0, 0];
      const vm = p.viewMix || ZERO4;
      const va = p.veilAlpha || ZERO4;
      const bg = p.bgColor || [0, 0, 0];
      const sh = p.shellColor || [0, 0, 0];
      const h0 = p.hole0 || ZERO4;
      const h0r = radOf(p.hole0Rad);
      const h1 = p.hole1 || ZERO4;
      const h1r = radOf(p.hole1Rad);
      const loc = (name) => uniformLoc(g, presentProgram, name);

      g.activeTexture(g.TEXTURE0);
      g.bindTexture(g.TEXTURE_2D, sceneTex);
      g.uniform1i(loc('uScene'), 0);

      g.activeTexture(g.TEXTURE1);
      g.bindTexture(g.TEXTURE_2D, blurTex || sceneTex);
      g.uniform1i(loc('uBlur'), 1);

      g.uniform2f(loc('uWinSize'), p.winW, p.winH);
      g.uniform1f(loc('uDpr'), typeof p.dpr === 'number' ? p.dpr : 1);
      g.uniform1f(loc('uSceneAspect'), p.sceneAspect);
      g.uniform2f(loc('uFocal'), typeof p.focalX === 'number' ? p.focalX : 0.5, typeof p.focalY === 'number' ? p.focalY : 0.5);

      g.uniform4f(loc('uMainRect'), mr[0], mr[1], mr[2], mr[3]);
      g.uniform4f(loc('uMainRad'), mRad[0], mRad[1], mRad[2], mRad[3]);
      g.uniform4f(loc('uSideRect'), sr[0], sr[1], sr[2], sr[3]);
      g.uniform4f(loc('uSideRad'), sRad[0], sRad[1], sRad[2], sRad[3]);
      g.uniform4f(loc('uChatCol'), cc[0], cc[1], typeof p.chatFeather === 'number' ? p.chatFeather : 0.8, typeof p.edgeReveal === 'number' ? p.edgeReveal : 1);
      g.uniform4f(loc('uViewMix'), vm[0], vm[1], vm[2], vm[3]);
      g.uniform4f(loc('uVeilAlpha'), va[0], va[1], va[2], va[3]);
      g.uniform1f(loc('uSideAlpha'), typeof p.sideAlpha === 'number' ? p.sideAlpha : 0.88);
      g.uniform1f(loc('uPaneBlurMix'), p.paneBlurMix || 0);
      g.uniform3f(loc('uBgColor'), bg[0], bg[1], bg[2]);
      g.uniform3f(loc('uShellColor'), sh[0], sh[1], sh[2]);
      g.uniform4f(loc('uHole0'), h0[0], h0[1], h0[2], h0[3]);
      g.uniform4f(loc('uHole0Rad'), h0r[0], h0r[1], h0r[2], h0r[3]);
      g.uniform4f(loc('uHole1'), h1[0], h1[1], h1[2], h1[3]);
      g.uniform4f(loc('uHole1Rad'), h1r[0], h1r[1], h1r[2], h1r[3]);
    }

    function releaseSingleSource(item) {
      if (!item || typeof item !== 'object') return;
      if (typeof item.close === 'function') {
        try { item.close(); } catch (e) {}
      } else if (typeof item.width === 'number' && typeof item.height === 'number' && !item.kind && !item.data && !item.r8) {
        try { item.width = 0; item.height = 0; } catch (e) {}
      }
    }

    function releaseTexSources(texMap) {
      if (!texMap || typeof texMap !== 'object') return;
      for (const k in texMap) {
        const d = texMap[k];
        if (!d || typeof d !== 'object') continue;
        if (d.bitmap) releaseSingleSource(d.bitmap);
        if (Array.isArray(d.bitmaps)) {
          for (let i = 0; i < d.bitmaps.length; i++) releaseSingleSource(d.bitmaps[i]);
        }
        if (Array.isArray(d.pack)) {
          for (let i = 0; i < d.pack.length; i++) releaseSingleSource(d.pack[i]);
        }
        releaseSingleSource(d);
      }
    }

    function disposeGlBag(g, bag) {
      if (!g || !bag) return;
      const delTex = (t) => { if (t) { try { g.deleteTexture(t); } catch (e) {} } };
      if (bag.textures) {
        for (const k in bag.textures) delTex(bag.textures[k]);
      }
      if (Array.isArray(bag.textureList)) {
        for (let i = 0; i < bag.textureList.length; i++) {
          const item = bag.textureList[i];
          delTex(Array.isArray(item) ? item[1] : item);
        }
      }
      if (bag.bakeCache) {
        for (const k in bag.bakeCache) {
          const hit = bag.bakeCache[k];
          delTex(hit && (hit.tex || hit));
        }
      }
      if (bag.bakePrograms) {
        for (const k in bag.bakePrograms) deleteEntry(g, bag.bakePrograms[k]);
      }
      if (Array.isArray(bag.targets)) {
        for (let i = 0; i < bag.targets.length; i++) freeFboTarget(g, bag.targets[i]);
      }
      if (bag.blurPair) {
        freeFboTarget(g, bag.blurPair.a);
        freeFboTarget(g, bag.blurPair.b);
      }
      if (Array.isArray(bag.programs)) {
        for (let i = 0; i < bag.programs.length; i++) {
          const map = bag.programs[i];
          if (!map) continue;
          for (const k in map) deleteEntry(g, map[k]);
        }
      }
      if (Array.isArray(bag.programList)) {
        for (let i = 0; i < bag.programList.length; i++) deleteEntry(g, bag.programList[i]);
      }
      if (bag.packHolder && bag.packHolder.entry) {
        deleteEntry(g, bag.packHolder.entry);
        bag.packHolder.entry = null;
      }
      if (bag.vbo) { try { g.deleteBuffer(bag.vbo); } catch (e) {} }
      if (bag.vao) { try { g.deleteVertexArray(bag.vao); } catch (e) {} }
      if (bag.loseContext) {
        try {
          const ext = typeof g.getExtension === 'function' ? g.getExtension('WEBGL_lose_context') : null;
          if (ext) ext.loseContext();
        } catch (e) {}
      }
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
        texMaxPx: 1600000,
        sceneMaxPx: 2200000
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
        texMaxPx: 3200000,
        sceneMaxPx: 4500000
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
        texMaxPx: 6400000,
        sceneMaxPx: 8000000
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
        texMaxPx: 10000000,
        sceneMaxPx: 12000000
      }
    };

    // Turns the textures of a build into descriptors that another thread can upload as they are: flipping and
    // premultiplying happen here. Resolves to { tex, transfer }.
    async function sendableTextures(texMap, premul, win) {
      const tex = Object.create(null);
      const transfer = [];
      const bitmapOf = async (src, premultiplyAlpha) => {
        const bitmap = await win.createImageBitmap(src, { imageOrientation: 'flipY', premultiplyAlpha });
        transfer.push(bitmap);
        return bitmap;
      };
      const results = await Promise.allSettled(Object.keys(texMap || {}).filter((name) => texMap[name]).map(async (name) => {
        const src = texMap[name];
        const desc = { w: src.w, h: src.h, repeatX: Boolean(src.repeatX), repeatY: Boolean(src.repeatY) };
        if (Array.isArray(src.pack) && src.pack.length === 4) {
          desc.kind = 'pack';
          desc.bitmaps = await Promise.all(src.pack.map((channel) => bitmapOf(channel, 'none')));
        } else if (src.data || src.r8) {
          // A copy: the theme may still use its own array.
          desc.kind = src.data ? 'r16f' : 'r8';
          desc.data = src.data ? new Float32Array(src.data) : new Uint8Array(src.r8);
          transfer.push(desc.data.buffer);
        } else {
          desc.kind = 'bitmap';
          desc.bitmap = await bitmapOf(src, premul ? 'premultiply' : 'none');
        }
        tex[name] = desc;
      }));
      const failed = results.find((r) => r.status === 'rejected');
      if (failed) {
        for (const item of transfer) if (typeof item.close === 'function') item.close();
        throw failed.reason;
      }
      return { tex, transfer };
    }

    return {
      PACK_VS,
      VS,
      HEAD,
      PACK_FS,
      BLUR_FS,
      STATIC_IMAGE_FS,
      PRESENT_FS,
      SCENE_RES_SCALES,
      SCENE_QUALITY_PROFILES,
      computeCoverUv,
      createKit,
      supportsFbo,
      supportsStaticFloat,
      compile,
      linkProgram,
      linkRaw,
      programReady,
      uniformLoc,
      deleteEntry,
      uploadTo,
      createQuadVao,
      createFboTarget,
      freeFboTarget,
      bindScenePass,
      bakeGpuList,
      bakeStaticPass,
      ensureBlurPair,
      runSeparableBlur,
      bindPresentUniforms,
      releaseTexSources,
      disposeGlBag,
      sendableTextures,
      workerSource() { return agSceneGL.toString(); }
    };
  }
  const AG_SCENE_GL = agSceneGL();

  if (typeof window !== 'undefined' && window) {
    window.__AG_LIVE_SCENE_CORE__ = AG_SCENE_GL;
  }
