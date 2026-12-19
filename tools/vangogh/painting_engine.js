// ---- Living Painting engine: Van Gogh's own brushstrokes, set in motion -------------------------------------
// The scene IS the painting (no re-modelling): every stroke is Van Gogh's. Motion is two-phase flow advection
// ALONG the direction each stroke was painted (structure-tensor flow map + wind/vortex reference), so pigment
// keeps travelling like wind and the swirls turn while strokes stay readable. Foliage and flowers sway in the
// same gusts; stars / sun breathe in pigment value only. No bloom, no mouse light.
var VG_PAINTING = (function () {
  // flowLen: art px a stroke travels per cycle; flowSpeed: cycles / s (wind speed = flowLen * flowSpeed px/s)
  // swirl: extra rotation around each vortex; gustAmt: how much wind strength varies across the sky
  var MODES = {
    dark: {
      vortices: [
        [0.500, 0.372, 0.095, 1], [0.637, 0.492, 0.065, -1], [0.790, 0.170, 0.080, -1], [0.170, 0.300, 0.070, 1]
      ],
      flowLen: 18.0, flowSpeed: 0.42, swirl: 0.65, gustAmt: 0.45,
      swayAmp: 3.0, swaySpeed: 0.55, relief: 0.045, pulse: 0.10, sheen: 0.0,
      exposure: 0.86, gamma: 1.08, vignette: 0.30, focal: [0.0, 0.02],
      // canvas pulled back: the painting sits at this rect (x, y, w, h fractions) inside an outpainted frame;
      // vortices / stars below stay in the old canvas coordinates and are mapped through it
      frame: [0.135700, 0.135916, 0.729182, 0.728697],
      // stars drawn a touch larger: local magnifier around each star (x, y image fractions y-down, radius)
      starMag: 0.15,
      stars: [
        [0.0725, 0.036, 0.055], [0.220, 0.040, 0.055], [0.310, 0.034, 0.032], [0.390, 0.040, 0.046], [0.4375, 0.062, 0.040],
        [0.580, 0.085, 0.060], [0.3125, 0.169, 0.052], [0.6475, 0.233, 0.060], [0.375, 0.324, 0.045], [0.0325, 0.422, 0.038],
        [0.105, 0.440, 0.045], [0.1775, 0.449, 0.036], [0.235, 0.476, 0.045], [0.395, 0.529, 0.080]
      ],
      crows: 0
    },
    light: {
      // Wheatfield with Crows (1890): storm sky lifted for the light theme, painted crows replaced by living ones
      vortices: [
        [0.262, 0.322, 0.051, 1], [0.578, 0.288, 0.063, 1]
      ],
      flowLen: 22.0, flowSpeed: 0.45, swirl: 0.30, gustAmt: 0.5,
      swayAmp: 4.6, swaySpeed: 0.95, relief: 0.0, pulse: 0.0, sheen: 0.04,
      exposure: 1.0, gamma: 1.0, vignette: 0.10, focal: [0.0, 0.0],
      frame: [0.105078, 0.103047, 0.790234, 0.788938],
      starMag: 0.0, stars: [],
      crows: 16
    }
  };

  function f(v) {
    var s = String(Math.round(v * 100000) / 100000);
    return s.indexOf('.') >= 0 || s.indexOf('e') >= 0 ? s : s + '.0';
  }

  function fragmentFor(mode) {
    var m = MODES[mode] || MODES.dark;
    if (m.frame && !m._framed) {
      var fr = m.frame;
      var mp = function (v) { var o = v.slice(); o[0] = fr[0] + v[0] * fr[2]; o[1] = fr[1] + v[1] * fr[3]; o[2] = v[2] * fr[3]; return o; };
      m.vortices = m.vortices.map(mp);
      m.stars = (m.stars || []).map(mp);
      m._framed = true;
    }
    var cf = m.frame || [0, 0, 1, 1];
    // explicit rotation around each swirl (p space: x * ASP, y down -- same convention as the flow-map builder)
    var swirl = m.vortices.map(function (v) {
      var tan = v[3] > 0 ? 'vec2(-d.y, d.x)' : 'vec2(d.y, -d.x)';
      return '  { vec2 d = p - vec2(' + f(v[0]) + ' * ASP, ' + f(v[1]) + '); float w = exp(-dot(d, d) / ' + f(2 * v[2] * v[2]) + ');' +
        ' vec2 tg = ' + tan + ' / (length(d) + 1e-4); sw2 += vec2(tg.x, -tg.y) * w; }';
    }).join('\n');
    return [
      'uniform sampler2D uVgArt;',
      'uniform sampler2D uVgFlow;',
      'uniform float uArtAsp;',
      'uniform float uArtH;',
      '#define ASP uArtAsp',
      'float vgSeg(vec2 p, vec2 a, vec2 b){ vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h); }',
      'float vgH1(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }',
      'float vgN(vec2 p){ vec2 i = floor(p); vec2 u = fract(p); u = u * u * (3.0 - 2.0 * u);',
      '  return mix(mix(vgH1(i), vgH1(i + vec2(1.0, 0.0)), u.x), mix(vgH1(i + vec2(0.0, 1.0)), vgH1(i + vec2(1.0, 1.0)), u.x), u.y); }',
      'vec3 vgArt(vec2 a, float tpp){',
      '  if (tpp < 1.25) return texture(uVgArt, a).rgb;',
      '  vec2 o = vec2(0.36 * tpp / (uArtH * uArtAsp), 0.36 * tpp / uArtH);',
      '  return 0.25 * (texture(uVgArt, a + vec2(o.x, o.y)).rgb + texture(uVgArt, a + vec2(-o.x, o.y)).rgb + texture(uVgArt, a + vec2(o.x, -o.y)).rgb + texture(uVgArt, a - o).rgb);',
      '}',
      'void main(){',
      '  float sAsp = uRes.x / max(uRes.y, 1.0);',
      '  float t = uTime;',
      '  vec2 uv = vUv;',
      // slow breathing camera (never reveals the canvas edge)
      '  float zoom = 1.03 + 0.01 * sin(t * 0.0785);',
      '  vec2 pan = vec2(0.0065 * sin(t * 0.027), 0.0045 * sin(t * 0.019 + 1.0));',
      '  vec2 sc = sAsp > uArtAsp ? vec2(1.0, uArtAsp / sAsp) : vec2(sAsp / uArtAsp, 1.0);',
      '  vec2 a = vec2(0.5) + (uv - vec2(0.5)) * sc / zoom + pan + vec2(' + f(m.focal[0]) + ', ' + f(m.focal[1]) + ') * (1.0 - sc);',
      '  a = clamp(a, vec2(0.002), vec2(0.998));',
      // stars a touch larger: smooth local magnifier (monotonic: r_src = r - s r (1 - r/R)^2)
      (m.stars.length && m.starMag > 0 ? ['  { vec2 q = vec2(a.x * ASP, 1.0 - a.y); vec2 acc = vec2(0.0);'].concat(m.stars.map(function (s) {
        return '    { vec2 d = q - vec2(' + f(s[0]) + ' * ASP, ' + f(s[1]) + '); float k = max(0.0, 1.0 - length(d) / ' + f(s[2]) + '); acc -= d * k * k; }';
      }), ['    q += acc * ' + f(m.starMag) + '; a = vec2(q.x / ASP, 1.0 - q.y); }']).join('\n') : ''),
      '  vec3 F = texture(uVgFlow, vec2(a.x, 0.5 + 0.5 * clamp(a.y, 0.004, 0.996))).rgb;',
      '  float sw = texture(uVgFlow, vec2(a.x, 0.5 * clamp(a.y, 0.004, 0.996))).r;',
      '  vec2 v = F.rg * 2.0 - 1.0;',
      '  v.y = -v.y;',
      '  float mot = clamp(length(v) * 1.25, 0.0, 1.0);',
      '  vec2 p = vec2(a.x * ASP, 1.0 - a.y);',
      '  vec2 sw2 = vec2(0.0);',
      swirl,
      '  v += sw2 * ' + f(m.swirl) + ' * mot;',
      '  float vl = length(v); if (vl > 1.0) v /= vl;',
      // wind: gusts drift across the sky, so the air speeds up and slows down in travelling patches
      '  float gust = 1.0 + ' + f(m.gustAmt) + ' * (vgN(p * 2.3 - vec2(t * 0.11, t * 0.02)) * 2.0 - 1.0);',
      // two-phase flow advection along the stroke direction: pigment keeps travelling, layers swap while invisible
      '  float off = vgN(p * 3.3 + vec2(17.0, 3.0));',
      '  float ph0 = fract(t * ' + f(m.flowSpeed) + ' + off);',
      '  float ph1 = fract(ph0 + 0.5);',
      '  float wgt = abs(2.0 * ph0 - 1.0);',
      '  vec2 pxuv = vec2(1.0 / (uArtH * uArtAsp), 1.0 / uArtH);',
      '  vec2 adv = v * ' + f(m.flowLen) + ' * gust * pxuv;',
      // foliage and flowers sway in the same wind (waves roll left to right)
      '  float wv = sin(a.x * 5.0 - t * ' + f(m.swaySpeed) + ' + vgN(p * 1.4 + vec2(t * 0.05, 0.0)) * 2.5);',
      '  float g2 = 0.64 * wv + 0.36 * sin(a.x * 15.0 - a.y * 4.0 - t * ' + f(m.swaySpeed * 1.9) + ' + 1.3);',
      '  vec2 swo = vec2(sw * ' + f(m.swayAmp) + ' * g2, sw * ' + f(m.swayAmp * 0.28) + ' * sin(a.x * 11.0 - t * ' + f(m.swaySpeed * 1.3) + ')) * pxuv;',
      '  float tpp = (sc.y / zoom) * uArtH / max(uRes.y, 1.0);',
      '  vec2 au = a + swo;',
      '  vec3 col = mix(vgArt(au - adv * (ph0 - 0.5), tpp), vgArt(au - adv * (ph1 - 0.5), tpp), wgt);',
      // gentle raking light (dark only); none on the light painting
      (m.relief > 0 ? [
        '  vec2 e = vec2(1.3 / (uArtH * uArtAsp), 1.3 / uArtH) * max(tpp, 1.0);',
        '  vec3 w3 = vec3(0.30, 0.59, 0.11);',
        '  float lc = dot(col, w3);',
        '  float lx = dot(texture(uVgArt, au + vec2(e.x, 0.0)).rgb, w3);',
        '  float ly = dot(texture(uVgArt, au + vec2(0.0, e.y)).rgb, w3);',
        '  vec3 N = normalize(vec3((lc - lx) * 3.2, (lc - ly) * 3.2, 1.0));',
        '  float la = 2.35 + 0.45 * sin(t * 0.045);',
        '  vec3 L = normalize(vec3(cos(la), sin(la), 1.6));',
        '  col *= 1.0 + ' + f(m.relief) + ' * (dot(N, L) - L.z) / (1.0 - L.z + 1e-3) * 2.2;'
      ].join('\n') : ''),
      // wind passing over the field: a soft travelling sheen on the swaying parts (pigment value only, no glow)
      (m.sheen > 0 ? '  col *= 1.0 + ' + f(m.sheen) + ' * sw * wv;' : ''),
      // breathing stars / sun / windows: pigment brightens and settles, no added glow
      '  if (F.b > 0.01){',
      '    float sp = dot(p, vec2(13.1, 7.7));',
      '    float br = 0.70 * sin(t * 0.85 + sp) + 0.30 * sin(t * 2.1 + sp * 1.9 + dot(p, vec2(41.0, 29.0)));',
      '    col *= 1.0 + F.b * ' + f(m.pulse) + ' * br;',
      '  }',
      // living crows: Van Gogh's own crow glyph (two dark wing strokes), flapping and gliding across the wind
      (m.crows > 0 ? [
        '  {',
        '    float pixA = (sc.y / zoom) / max(uRes.y, 1.0);',
        '    vec2 q = vec2(a.x * ASP, 1.0 - a.y);',
        '    float cw = 0.0; float cs = 0.0;',
        '    for (int i = 0; i < ' + Math.round(m.crows) + '; i++) {',
        '      float fi = float(i);',
        '      float h1 = vgH1(vec2(fi, 1.3)); float h2 = vgH1(vec2(fi, 7.1)); float h3 = vgH1(vec2(fi, 13.7)); float h4 = vgH1(vec2(fi, 21.9)); float h5 = vgH1(vec2(fi, 33.3));',
        '      float dir = h5 < 0.68 ? 1.0 : -1.0;',
        '      float span = ASP * 1.5;',
        '      float spd = (0.016 + 0.020 * h1) * (dir > 0.0 ? 1.0 : 0.65);',
        '      float x = mod(h2 * span + dir * spd * t, span) - ASP * 0.25;',
        '      float yb = ' + f(cf[1] + 0.15 * cf[3]) + ' + ' + f(0.28 * cf[3]) + ' * h3;',
        '      float y = yb + 0.022 * sin(t * (0.13 + 0.1 * h4) + 6.2832 * h4) + 0.010 * sin(x * 3.0 + h1 * 6.0);',
        '      float sz = (' + f(0.0128 * cf[3]) + ' + ' + f(0.011 * cf[3]) + ' * h4) * (0.9 + 1.0 * smoothstep(' + f(cf[1] + 0.16 * cf[3]) + ', ' + f(cf[1] + 0.44 * cf[3]) + ', yb));',
        '      vec2 d = (q - vec2(x, y)) / sz;',
        '      if (abs(d.x) > 1.4 || abs(d.y) > 1.2) continue;',
        '      float glide = smoothstep(0.38, 0.72, vgN(vec2(t * 0.2 + fi * 3.1, fi * 1.7)));',
        '      float flap = mix(sin(t * (7.0 + 3.0 * h1) + fi * 1.7), 0.15, glide);',
        '      float tl = 0.14 * sin(t * 0.45 + fi * 2.3) - 0.08 * dir;',
        '      d = vec2(d.x * cos(tl) - d.y * sin(tl), d.x * sin(tl) + d.y * cos(tl));',
        '      vec2 qa = vec2(abs(d.x), -d.y);',
        '      float ex = 0.42; float ey = 0.16 + 0.20 * flap; float ty = ey - 0.18 + 0.60 * flap;',
        '      float d1 = vgSeg(qa, vec2(0.04, 0.0), vec2(ex, ey)) - 0.15;',
        '      float d2 = vgSeg(qa, vec2(ex, ey), vec2(1.0, ty)) - 0.115 * (1.0 - 0.6 * clamp((qa.x - ex) / (1.0 - ex), 0.0, 1.0));',
        '      float bd = length((qa - vec2(0.0, -0.03)) * vec2(1.0, 1.6)) - 0.17;',
        // loaded-brush edge: ragged, with a few dry gaps along the wing
        '      float sd = min(min(d1, d2), bd) + (vgN(d * 3.5 + fi * 5.0) - 0.5) * 0.12 + (vgN(d * 9.0 - fi) - 0.5) * 0.05;',
        '      float aa = max(pixA / sz, 0.015) * 1.2;',
        '      float ci = smoothstep(aa, -aa, sd) * (0.84 + 0.16 * vgN(vec2(d.x * 4.0, d.y * 2.0) + fi * 9.0));',
        '      if (ci > cw) { cw = ci; cs = vgN(vec2(d.x * 2.5, d.y * 16.0) + fi * 3.7); }',
        '    }',
        // bristle streaks: black with Prussian-blue drag, like the painted crows
        '    vec3 crowCol = mix(vec3(0.035, 0.04, 0.065), vec3(0.10, 0.14, 0.25), smoothstep(0.45, 0.95, cs) * 0.7);',
        '    col = mix(col, crowCol, cw * 0.94);',
        '  }'
      ].join('\n') : ''),
      '  col = pow(max(col, vec3(0.0)), vec3(' + f(m.gamma) + ')) * ' + f(m.exposure) + ';',
      '  float vig = smoothstep(0.45, 1.25, length((uv - vec2(0.5, 0.52)) * vec2(sAsp * 0.62, 1.0)));',
      '  col *= 1.0 - ' + f(m.vignette) + ' * vig;',
      '  o = vec4(col + dith(), 1.0);',
      '}'
    ].join('\n');
  }

  var FRAG = { dark: fragmentFor('dark'), light: fragmentFor('light') };

  function decodeTo(win, b64, type) {
    var bin = win.atob(b64);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    var blob = new win.Blob([bytes], { type: type });
    return win.createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  }

  function loadAssets(win) {
    if (!win || typeof win.createImageBitmap !== 'function' || typeof win.atob !== 'function') {
      return Promise.reject(new Error('createImageBitmap unavailable'));
    }
    var store = win.__agVanGoghArt;
    if (store && store.ready && !store.error && !store.disposed) {
      if (!store.dark || (store.dark.art && store.dark.art.width > 0)) return store.ready;
    }
    store = win.__agVanGoghArt = { disposed: false };
    store.ready = Promise.all([
      decodeTo(win, VG_ASSETS.dark.art, 'image/avif'),
      decodeTo(win, VG_ASSETS.dark.flow, 'image/webp'),
      decodeTo(win, VG_ASSETS.light.art, 'image/avif'),
      decodeTo(win, VG_ASSETS.light.flow, 'image/webp')
    ]).then(function (bm) {
      if (store.disposed || win.__agVanGoghArt !== store) {
        for (var i = 0; i < bm.length; i++) {
          try { if (bm[i] && typeof bm[i].close === 'function') bm[i].close(); } catch (e) {}
        }
        return store;
      }
      store.dark = { art: bm[0], flow: bm[1] };
      store.light = { art: bm[2], flow: bm[3] };
      return store;
    }, function (err) {
      store.error = err || new Error('decode failed');
      throw store.error;
    });
    return store.ready;
  }

  function toCanvas(doc, bm) {
    var c = doc.createElement('canvas');
    c.width = bm.width;
    c.height = bm.height;
    var g = c.getContext('2d', { willReadFrequently: true });
    if (g) g.drawImage(bm, 0, 0);
    return c;
  }

  function assetUniforms(mode) {
    var a = VG_ASSETS[mode === 'light' ? 'light' : 'dark'];
    if (!a || !a.w || !a.h) return {};
    return { uArtAsp: a.w / a.h, uArtH: a.h };
  }

  function build(doc, win, mode) {
    var store = win && win.__agVanGoghArt;
    var set = store && store[mode === 'light' ? 'light' : 'dark'];
    if (!set || !set.art || !set.flow || !set.art.width || !set.flow.width) {
      return { tex: {}, uni: assetUniforms(mode) };
    }
    return {
      tex: { uVgArt: toCanvas(doc, set.art), uVgFlow: toCanvas(doc, set.flow) },
      uni: { uArtAsp: set.art.width / set.art.height, uArtH: set.art.height }
    };
  }

  var studioGpu = typeof WeakMap === 'function' ? new WeakMap() : null;

  function uploadStudioTex(gl, src) {
    var t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return t;
  }

  function releaseStudio(gl) {
    if (!studioGpu || !gl) return;
    var rec = studioGpu.get(gl);
    if (!rec) return;
    studioGpu.delete(gl);
    ['dark', 'light'].forEach(function (k) {
      var m = rec[k];
      if (!m) return;
      try { if (m.art) gl.deleteTexture(m.art); } catch (e) {}
      try { if (m.flow) gl.deleteTexture(m.flow); } catch (e) {}
    });
  }

  function prepass(gl, doc, win, mode) {
    if (!studioGpu || !gl) return false;
    var key = mode === 'light' ? 'light' : 'dark';
    var rec = studioGpu.get(gl);
    if (rec && rec[key]) {
      return { uVgArt: rec[key].art, uVgFlow: rec[key].flow };
    }
    var store = win && win.__agVanGoghArt;
    if (store && store.error) throw store.error;
    var set = store && store[key];
    if (!set || !set.art || !set.flow || !set.art.width || !set.flow.width) {
      if (!store || !store.ready) loadAssets(win).catch(function () {});
      return false;
    }
    if (!rec) {
      rec = Object.create(null);
      studioGpu.set(gl, rec);
    }
    var artCv = toCanvas(doc, set.art);
    var flowCv = toCanvas(doc, set.flow);
    var artTex = uploadStudioTex(gl, artCv);
    var flowTex = uploadStudioTex(gl, flowCv);
    try { artCv.width = 0; artCv.height = 0; flowCv.width = 0; flowCv.height = 0; } catch (e) {}
    rec[key] = { art: artTex, flow: flowTex };
    return { uVgArt: artTex, uVgFlow: flowTex };
  }

  return {
    fragment: function (mode) { return FRAG[mode === 'light' ? 'light' : 'dark']; },
    loadAssets: loadAssets,
    assetUniforms: assetUniforms,
    build: build,
    prepass: prepass,
    releaseStudio: releaseStudio,
    releaseAssets: function (win) {
      var store = win && win.__agVanGoghArt;
      if (!store) return;
      store.disposed = true;
      ['dark', 'light'].forEach(function (k) {
        if (store[k]) {
          try { store[k].art.close(); } catch (e) {}
          try { store[k].flow.close(); } catch (e) {}
        }
      });
      if (win.__agVanGoghArt === store) win.__agVanGoghArt = null;
    }
  };
})();

var createLiveScene =
  ctx && typeof ctx.createLiveScene === 'function'
    ? ctx.createLiveScene
    : typeof agLiveScene === 'function'
      ? agLiveScene
      : null;
if (typeof createLiveScene !== 'function') {
  throw new Error('[agytheme] live scene engine missing in vangogh theme hook ctx');
}

if (ctx && typeof ctx.registerDisposer === 'function') {
  ctx.registerDisposer('vangogh-art', function () { VG_PAINTING.releaseAssets(win); });
}

// Studio preview / plugin-frame path: Studio captures SCENE_SPEC synchronously without calling mount(),
// so register immediately and deliver the decoded paintings via prepass() (returns false while decoding).
if (ctx && ctx.isPluginFrame) {
  var syncedStore = null;
  var syncStudioArtOnce = function () {
    var cur = win && win.__agVanGoghArt;
    if (cur && !cur.disposed && cur.dark && cur.light && cur.studioSynced && syncedStore === cur) return;
    VG_PAINTING.loadAssets(win).then(function (st) {
      if (st && !st.disposed && syncedStore !== st && api && api.requestSync) {
        syncedStore = st;
        st.studioSynced = true;
        api.requestSync();
      }
    }, function () {});
  };
  var api = createLiveScene(ctx, {
    id: 'vangogh',
    staticIdle: false,
    idleMs: 66,
    artTime: 18,
    canonicalSize: { w: 1920, h: 1080 },
    framing: { minAspect: 1.35, maxAspect: 2.15, focalX: 0.5, focalY: 0.5 },
    fragment: function (mode) {
      return VG_PAINTING.fragment(mode);
    },
    warmup: function () {
      syncStudioArtOnce();
    },
    build: function (w, h, dpr, mode) {
      return { tex: {}, uni: VG_PAINTING.assetUniforms(mode) };
    },
    prepass: function (gl, frame) {
      return VG_PAINTING.prepass(gl, doc, win, frame && frame.mode);
    },
    release: function (gl) {
      VG_PAINTING.releaseStudio(gl);
    },
    onSync: function () {
      clearCrestStrip();
    },
    onMode: function (mode) {
      currentStripMode = mode === 'dark' ? 'dark' : 'light';
      syncStudioArtOnce();
    },
    onUnmount: function () {
      stripMounted = false;
      clearCrestStrip();
    }
  });
  syncStudioArtOnce();
  return api;
}

var SCENE_SPEC = {
  id: 'vangogh',
  staticIdle: false,
  idleMs: 66,
  artTime: 18,
  canonicalSize: { w: 1920, h: 1080 },
  framing: { minAspect: 1.35, maxAspect: 2.15, focalX: 0.5, focalY: 0.5 },
  fragment: function (mode) {
    return VG_PAINTING.fragment(mode);
  },
  build: function (w, h, dpr, mode) {
    return VG_PAINTING.build(doc, win, mode);
  },
  onSync: function (info) {
    if (info && (info.mode === 'dark' || info.mode === 'light')) {
      currentStripMode = info.mode;
    }
    if (info && info.plugin) {
      clearCrestStrip();
      return;
    }
    stripMounted = true;
    if (!info || !info.hole) ensureCrestStrip(resolveCurrentMode());
  },
  onMode: function (mode) {
    currentStripMode = mode === 'dark' ? 'dark' : 'light';
  },
  onUnmount: function () {
    stripMounted = false;
    clearCrestStrip();
  }
};

// Host lifecycle wrapper: decode the embedded artwork first (async), then hand the live scene to the Worker engine.
var scene = (function () {
  var inner = null;
  var mounted = false;
  var gen = 0;
  var curMode = ctx && (ctx.mode === 'dark' || ctx.mode === 'light') ? ctx.mode : 'light';
  var failed = '';
  return {
    mount: function () {
      if (mounted) return;
      mounted = true;
      var g = ++gen;
      VG_PAINTING.loadAssets(win).then(function () {
        if (!mounted || g !== gen || inner) return;
        inner = createLiveScene(Object.assign({}, ctx, { mode: curMode }), SCENE_SPEC);
        inner.mount();
      }, function (e) {
        failed = e && e.message ? String(e.message) : String(e);
        try { console.error('[agytheme] vangogh artwork decode failed:', e); } catch (err) {}
      });
    },
    update: function (nextMode) {
      if (nextMode === 'dark' || nextMode === 'light') curMode = nextMode;
      if (inner && typeof inner.update === 'function') inner.update(curMode);
    },
    unmount: function () {
      mounted = false;
      gen++;
      if (inner) {
        try { inner.unmount(); } catch (e) {}
        inner = null;
      }
    },
    getStatus: function () {
      if (inner && typeof inner.getStatus === 'function') return inner.getStatus();
      return { id: 'vangogh', mode: curMode, mounted: mounted, state: failed ? 'failed' : 'loading', error: failed || undefined };
    }
  };
})();

return scene;
