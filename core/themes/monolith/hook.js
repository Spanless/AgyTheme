// 印象厚涂 (Monolith) runtime hook — compiled into THEME_HOOKS["monolith"] = function(ctx) { ... }
// Home: a bright, flat bristle-brush painting rendered live behind the UI by the shared scene engine
// (runtime/24-live-scene.js). Composer: a matching flat bristle rim strip exposed as
// --ag-monolith-impasto-strip, kept in both home and chat views.

var STRIP_W = 640;
var STRIP_H = 14;
var STRIP_DPR = 2;

var rootEl = (ctx && ctx.root) || (typeof document !== 'undefined' ? document.documentElement : null);
var doc = (rootEl && rootEl.ownerDocument) || (typeof document !== 'undefined' ? document : null);

var stripCanvas = null;
var lastStripMode = '';
var lastStripUrl = '';
var appliedStripMode = '';

// Curated, hue-ordered pigments [h, s, l] shared by the home painting and the composer rim. Saturation is held
// below neon so the full spectrum reads as paint rather than a gradient.
var SCENE_PIGMENTS = [[214, 0.52, 0.56], [184, 0.42, 0.50], [132, 0.30, 0.52], [50, 0.66, 0.64], [26, 0.68, 0.62], [346, 0.56, 0.64], [272, 0.36, 0.60]];
var BRUSH_DRY = 0.55;

function mulberry32(seed) {
  var a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    var t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function hsla(h, s, l, a) {
  return 'hsla(' + (((h % 360) + 360) % 360).toFixed(1) + ',' + (clamp(s, 0, 1) * 100).toFixed(1) + '%,' + (clamp(l, 0, 1) * 100).toFixed(1) + '%,' + a.toFixed(3) + ')';
}

// One flat dry-brush stroke: a fan of bristles that share the stroke colour with small value shifts. Outer bristles
// carry less paint and the tail thins out and breaks, which is what reads as a brush rather than a marker.
// u is the bristle scale unit in canvas pixels.
function paintBristle(g, rnd, u, x, y, ang, len, wid, col, alpha, lift) {
  var dry = BRUSH_DRY;
  var nb = Math.max(6, Math.round(wid / (0.42 * u))), ca = Math.cos(ang), sa = Math.sin(ang), nx = -sa, ny = ca, curv = (rnd() - 0.5) * 0.32;
  var H0 = col.h + (rnd() - 0.5) * 8, S0 = col.s + (rnd() - 0.5) * 0.06, L0 = col.l + (rnd() - 0.5) * 0.05 + lift;
  for (var bi = 0; bi < nb; bi++) {
    var t = (bi / (nb - 1) - 0.5) * wid + (rnd() - 0.5) * wid / nb * 0.5;
    var edge = Math.abs(bi / (nb - 1) - 0.5) * 2;
    var l0 = rnd() * 0.14 * len, l1 = len * (0.62 + rnd() * 0.38) * (1 - edge * 0.18), lw = wid / nb * (1.1 + rnd() * 0.5) * (1 - dry * 0.3);
    var bh = H0 + (rnd() - 0.5) * 5, bs = S0 + (rnd() - 0.5) * 0.06, bl = L0 + (rnd() - 0.5) * (0.05 + dry * 0.07);
    var dr = dry * (0.5 + rnd() * 0.7), K = 5;
    g.lineWidth = lw;
    for (var k = 0; k < K; k++) {
      var q = k / K;
      if (k > 1 && rnd() < dr * 0.44 * q) continue;
      g.strokeStyle = hsla(bh, bs, bl, alpha * (1 - Math.pow(q, 1.6) * dr * 0.85) * (1 - edge * 0.25));
      g.beginPath();
      for (var m = 0; m <= 3; m++) {
        var s = l0 + (l1 - l0) * (q + (1 / K) * m / 3 * 1.04), r = s / len, bend = curv * r * r * len;
        var px = x + ca * s + nx * (t + bend), py = y + sa * s + ny * (t + bend);
        if (m) g.lineTo(px, py); else g.moveTo(px, py);
      }
      g.stroke();
    }
  }
}

function applyImpastoStrip(dataUrl, mode) {
  if (!rootEl || !rootEl.style || typeof rootEl.style.setProperty !== 'function') return;
  if (!dataUrl) {
    clearImpastoStrip();
    return;
  }
  if (appliedStripMode === mode) return;
  rootEl.style.setProperty('--ag-monolith-impasto-strip', 'url("' + dataUrl + '")');
  appliedStripMode = mode;
}

function clearImpastoStrip() {
  appliedStripMode = '';
  if (!rootEl || !rootEl.style || typeof rootEl.style.removeProperty !== 'function') return;
  rootEl.style.removeProperty('--ag-monolith-impasto-strip');
}

function ensureImpastoStrip(mode) {
  if (lastStripMode !== mode || !lastStripUrl) {
    lastStripMode = mode;
    lastStripUrl = bakeImpastoStripDataUrl(mode);
  }
  if (lastStripUrl) {
    applyImpastoStrip(lastStripUrl, mode);
  } else {
    clearImpastoStrip();
  }
}

// The rim walks the same pigment spectrum left to right, in the same flat bristle hand as the home painting.
function bakeImpastoStripDataUrl(themeMode) {
  if (!doc || typeof doc.createElement !== 'function') return '';
  if (!stripCanvas) {
    stripCanvas = doc.createElement('canvas');
  }
  if (!stripCanvas || typeof stripCanvas.getContext !== 'function' || typeof stripCanvas.toDataURL !== 'function') {
    return '';
  }
  var g = stripCanvas.getContext('2d');
  if (!g) return '';

  stripCanvas.width = STRIP_W * STRIP_DPR;
  stripCanvas.height = STRIP_H * STRIP_DPR;
  g.setTransform(STRIP_DPR, 0, 0, STRIP_DPR, 0, 0);
  g.lineCap = 'round';
  g.lineJoin = 'round';

  var rand = mulberry32(themeMode === 'dark' ? 0xE658824E : 0xD43E6C2E);
  var lift = themeMode === 'dark' ? 0 : 0.03;
  var n = SCENE_PIGMENTS.length, k, i;
  function pigAt(t) {
    var p = SCENE_PIGMENTS[clamp(Math.floor(t * n), 0, n - 1)];
    return { h: p[0], s: p[1], l: p[2] + lift };
  }

  // Ground keeps every gap between bristles inside the local hue.
  var ground = g.createLinearGradient(0, 0, STRIP_W, 0);
  for (k = 0; k < n; k++) {
    var gp = SCENE_PIGMENTS[k];
    ground.addColorStop((k + 0.5) / n, hsla(gp[0], gp[1] * 0.92, gp[2] + lift - 0.06, 1));
  }
  g.fillStyle = ground;
  g.fillRect(0, 0, STRIP_W, STRIP_H);

  for (i = 0; i < 72; i++) {
    var t = i / 71;
    paintBristle(g, rand, 1.4, -14 + t * (STRIP_W + 20) + (rand() - 0.5) * 10, STRIP_H * (0.3 + rand() * 0.4), (rand() - 0.5) * 0.12,
      26 + rand() * 30, 9 + rand() * 6, pigAt(clamp(t + (rand() - 0.5) * 0.06, 0, 0.999)), 0.95, 0);
  }
  for (i = 0; i < 40; i++) {
    var u = rand();
    paintBristle(g, rand, 1.4, u * STRIP_W - 8, STRIP_H * (0.2 + rand() * 0.6), (rand() - 0.5) * 0.16,
      12 + rand() * 14, 4 + rand() * 3, pigAt(clamp(u + (rand() - 0.5) * 0.05, 0, 0.999)), 0.97, rand() < 0.3 ? 0.10 : 0.03);
  }

  try {
    return stripCanvas.toDataURL('image/png') || '';
  } catch (e) {
    return '';
  }
}

// ---- Live scene: flat bristle-brush painting -------------------------------------------------------------
// Opaque dry-brush strokes in a few curated pigments, with no lighting, relief or gloss. A broad base layer and a
// detail layer are baked once per size/mode; the shader only offsets them for a gentle pointer parallax. Neighbouring
// colour zones are hue-adjacent and interleave stroke by stroke rather than blending, so edges never turn muddy.
// The calm centre deepens to indigo in dark mode (light greeting text) and lifts to ivory in light mode (dark text).

var SCENE_CALM = {
  dark: { h: 230, s: 0.34, l: 0.33, edge: 0.56, lift: 0, centre: -0.06, ground: -0.07, tooth: 0.022 },
  light: { h: 38, s: 0.34, l: 0.93, edge: 0.80, lift: 0.03, centre: 0.06, ground: -0.04, tooth: 0.03, tint: true }
};
var PARALLAX_MARGIN = 16;

function buildPainting(W, H, dpr, mode, kit) {
  var rnd = kit.rng(23), noise2 = kit.noise2, u = H / 100;
  var tone = SCENE_CALM[mode === 'dark' ? 'dark' : 'light'];
  var M = Math.round(PARALLAX_MARGIN * dpr), CW = W + 2 * M, CH = H + 2 * M;
  function sm(a, b, v) { v = clamp((v - a) / (b - a), 0, 1); return v * v * (3 - 2 * v); }
  function cen(x, y) { var dx = (x / W - 0.5) / 0.40, dy = (y / H - 0.47) / 0.31; return Math.exp(-(dx * dx + dy * dy)); }
  // dith jitters the zone index per stroke so zone borders interleave instead of meeting on a seam.
  function field(x, y, dith, useRnd) {
    var n = noise2(x / (42 * u) + 3.1, y / (42 * u) + 1.7) * 0.8 + noise2(x / (16 * u) + 9, y / (16 * u) + 4) * 0.2;
    var e = clamp((n - 0.24) / 0.52 + (x / W - y / H) * 0.14 + (dith || 0), 0, 0.999);
    var c = cen(x, y), pg = SCENE_PIGMENTS[Math.floor(e * SCENE_PIGMENTS.length)];
    var calm = useRnd ? rnd() < sm(0.10, 0.62, c) : c > 0.4;
    if (calm) {
      var k = sm(0.2, 0.95, c), l = tone.edge + (tone.l - tone.edge) * k;
      if (!tone.tint) return { h: tone.h, s: tone.s, l: l, c: c, calm: true };
      // Ivory reads as chipped flakes against saturated zones, so the rim starts as a pale tint of the local pigment.
      var dh = ((tone.h - pg[0]) % 360 + 540) % 360 - 180;
      return { h: pg[0] + dh * k, s: pg[1] * 0.55 * (1 - k) + tone.s * k, l: l, c: c, calm: true };
    }
    return { h: pg[0], s: pg[1] * (1 - 0.2 * c), l: pg[2] + tone.lift + tone.centre * c, c: c, calm: false };
  }
  function flow(x, y) { return -0.30 + 0.20 * Math.sin(x / (44 * u) + y / (76 * u)) + (noise2(x / (28 * u), y / (28 * u)) - 0.5) * 0.36; }

  // Ground: a blurred low-res copy of the field, so gaps between bristles read as the same hue, a touch deeper.
  var LW = 96, LH = 54, lo = kit.canvas(LW, LH), lc = lo.getContext('2d'), i, j, f;
  for (j = 0; j < LH; j++) {
    for (i = 0; i < LW; i++) {
      f = field((i + 0.5) / LW * CW - M, (j + 0.5) / LH * CH - M, 0, false);
      lc.fillStyle = hsla(f.h, f.s * 0.92, f.l + tone.ground, 1);
      lc.fillRect(i, j, 1, 1);
    }
  }
  var B = kit.canvas(CW, CH), b = B.getContext('2d'), D = kit.canvas(CW, CH), d = D.getContext('2d');
  b.imageSmoothingEnabled = true;
  b.filter = 'blur(' + (3 * dpr) + 'px)';
  b.drawImage(lo, -8 * dpr, -8 * dpr, CW + 16 * dpr, CH + 16 * dpr);
  b.filter = 'none';
  b.translate(M, M); d.translate(M, M);
  b.lineCap = d.lineCap = 'round'; b.lineJoin = d.lineJoin = 'round';

  function dz() { return (rnd() - 0.5) * 0.09; }
  var area = (W / u) * (H / u), x, y;
  for (i = 0; i < area / 30; i++) {
    x = rnd() * W * 1.1 - W * 0.05; y = rnd() * H * 1.1 - H * 0.05; f = field(x, y, dz(), true);
    paintBristle(b, rnd, u, x, y, flow(x, y) + (rnd() - 0.5) * 0.14, (16 + rnd() * 12) * u, (5 + rnd() * 3.5) * u, f, 0.95, 0);
  }
  for (i = 0; i < area / 18; i++) {
    x = rnd() * W * 1.06 - W * 0.03; y = rnd() * H * 1.06 - H * 0.03; f = field(x, y, dz(), true);
    if (rnd() > 0.1 + 0.9 * (1 - f.c) * (1 - f.c)) continue;
    paintBristle(d, rnd, u, x, y, flow(x, y) + (rnd() - 0.5) * 0.24, (7 + rnd() * 8) * u, (2.4 + rnd() * 2) * u, f, 0.96, 0.02);
  }
  for (i = 0; i < area / 28; i++) {
    x = rnd() * W; y = rnd() * H; f = field(x, y, dz(), true);
    if ((f.calm && f.c > 0.5) || rnd() > Math.pow(1 - f.c, 2.4) * 0.7) continue;
    var pop = rnd() < 0.06;
    if (pop) { var pp = SCENE_PIGMENTS[Math.floor(rnd() * SCENE_PIGMENTS.length)]; f = { h: pp[0], s: pp[1], l: pp[2] + tone.lift }; }
    paintBristle(d, rnd, u, x, y, flow(x, y) + (rnd() - 0.5) * 0.3, (3.5 + rnd() * 4.5) * u, (1.4 + rnd() * 1.3) * u, f, 0.97, pop ? 0 : (rnd() < 0.3 ? 0.10 : 0.04));
  }
  return { tex: { uBase: B, uDet: D }, uni: { uMargin: M, uTooth: tone.tooth } };
}

// Textures arrive premultiplied (spec.premultiplyAlpha) so the detail layer's soft bristle edges filter cleanly.
var PAINTING_FRAGMENT = [
  'uniform sampler2D uBase; uniform sampler2D uDet; uniform float uMargin; uniform float uTooth;',
  'vec2 layerUv(float k){ vec2 off=(uMouse-.5)*k*uDpr*uAct; return (vUv*uRes+uMargin+off)/(uRes+2.*uMargin); }',
  'void main(){',
  '  vec3 col=texture(uBase,layerUv(6.)).rgb;',
  '  vec4 det=texture(uDet,layerUv(16.));',
  '  col=col*(1.-det.a)+det.rgb;',
  '  col+=(h12(floor(gl_FragCoord.xy/uDpr))-.5)*uTooth;',
  '  o=vec4(clamp(col,0.,1.)+dith(),1.);',
  '}'
].join('\n');

if (typeof agLiveScene !== 'function') {
  return { mount: function () {}, update: function () {}, unmount: function () {} };
}

var scene = agLiveScene(ctx, {
  id: 'monolith',
  premultiplyAlpha: true,
  fragment: function () { return PAINTING_FRAGMENT; },
  build: buildPainting,
  onSync: function (info) {
    if (info.plugin) {
      clearImpastoStrip();
      return;
    }
    if (!info.hole && !info.studio) ensureImpastoStrip(info.mode);
  },
  onUnmount: function () {
    clearImpastoStrip();
    lastStripMode = '';
    lastStripUrl = '';
  }
});

return scene;
