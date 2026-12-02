// 印象厚涂 (Monolith) runtime hook — compiled into THEME_HOOKS["monolith"] = function(ctx) { ... }
// Home: a bright impressionist impasto painting rendered live behind the UI by the shared scene engine
// (runtime/24-live-scene.js). Composer: a procedural palette-knife rim strip exposed as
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

var PIGMENTS = {
  rose: [230, 88, 130],
  viridian: [78, 163, 122],
  viridianHi: [160, 226, 192],
  cadmium: [242, 198, 90],
  tangerine: [236, 140, 82],
  cobalt: [86, 136, 218],
  violet: [168, 132, 220],
  teal: [78, 168, 168],
  cream: [245, 239, 226]
};

var PALETTES = {
  dark: { stripGround: '#1F2620', shadowRgb: [7, 10, 8], shadowAlpha: 0.54, spec: [245, 239, 226] },
  light: { stripGround: '#ECF0EA', shadowRgb: [18, 26, 19], shadowAlpha: 0.24, spec: [255, 252, 246] }
};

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

function mixRgb(c1, c2, t, alpha) {
  var r = Math.round(c1[0] + (c2[0] - c1[0]) * t);
  var g = Math.round(c1[1] + (c2[1] - c1[1]) * t);
  var b = Math.round(c1[2] + (c2[2] - c1[2]) * t);
  return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha.toFixed(3) + ')';
}

function shadeRgb(c, factor, alpha) {
  var r = clamp(Math.round(c[0] * factor), 0, 255);
  var g = clamp(Math.round(c[1] * factor), 0, 255);
  var b = clamp(Math.round(c[2] * factor), 0, 255);
  return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha.toFixed(3) + ')';
}

function tintRgb(c, amount, alpha) {
  var r = clamp(Math.round(c[0] + (255 - c[0]) * amount), 0, 255);
  var g = clamp(Math.round(c[1] + (255 - c[1]) * amount), 0, 255);
  var b = clamp(Math.round(c[2] + (255 - c[2]) * amount), 0, 255);
  return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha.toFixed(3) + ')';
}

function rgbaOf(rgb, alpha) {
  return 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + alpha.toFixed(3) + ')';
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

// Irregular palette-knife silhouette in local stroke space (x along the stroke, y across it).
function buildKnifePolygon(halfL, halfW, camber, rand) {
  var pts = [];
  var segs = 6;

  // Top edge (left to right) with rough knife-blade serration & organic camber
  for (var i = 0; i <= segs; i++) {
    var t = i / segs;
    var x = -halfL + t * halfL * 2;
    var arch = Math.sin(t * Math.PI) * camber;
    var taper = (i === 0 || i === segs) ? 0.68 + rand() * 0.24 : 0.84 + rand() * 0.34;
    var jitter = (rand() - 0.5) * halfW * 0.34;
    pts.push([x, -halfW * taper + arch + jitter]);
  }

  // Right chiseled / torn-paint knife lift-off edge (jagged teeth where thick paint breaks)
  var teeth = 3;
  for (var r = 1; r <= teeth; r++) {
    var rt = r / (teeth + 1);
    var rx = halfL + (rand() - 0.35) * halfW * 0.62;
    var ry = -halfW * 0.72 + rt * halfW * 1.44 + (rand() - 0.5) * halfW * 0.22;
    pts.push([rx, ry]);
  }

  // Bottom edge (right to left) with heavier dragged impasto ridge irregularity
  for (var j = segs; j >= 0; j--) {
    var bt = j / segs;
    var bx = -halfL + bt * halfL * 2;
    var bArch = Math.sin(bt * Math.PI) * camber;
    var bTaper = (j === 0 || j === segs) ? 0.70 + rand() * 0.26 : 0.86 + rand() * 0.36;
    var bJitter = (rand() - 0.5) * halfW * 0.38;
    pts.push([bx, halfW * bTaper + bArch + bJitter]);
  }

  // Left chiseled knife-entry edge
  pts.push([-halfL - (rand() * halfW * 0.34), (rand() - 0.5) * halfW * 0.42]);
  return pts;
}

function tracePoly(g, pts, ox, oy, scaleX, scaleY) {
  if (!pts.length) return;
  g.beginPath();
  g.moveTo(pts[0][0] * scaleX + ox, pts[0][1] * scaleY + oy);
  for (var i = 1; i < pts.length; i++) {
    g.lineTo(pts[i][0] * scaleX + ox, pts[i][1] * scaleY + oy);
  }
  g.closePath();
}

// REAL ROUGH 4-LAYER PALETTE-KNIFE IMPASTO DAB:
// (a) Dark 3D cast paint-thickness shadow underneath
// (b) Irregular jagged palette-knife opaque pigment body + wet-on-wet marbled pigment mix
// (c) Rough bristle / knife grooves carved along the stroke
// (d) Bright Titanium specular crest ridge on top
function paintImpastoDab(g, x, y, len, width, angle, cMain, cMix, alpha, relief, pal, rand) {
  var halfL = len * 0.5;
  var halfW = width * 0.5;
  var camber = (rand() - 0.5) * width * 0.44;
  var pts = buildKnifePolygon(halfL, halfW, camber, rand);

  // Studio skylight from upper-left -> cast shadow falls down-right in world space
  var worldShadowX = 1.6 + relief * 2.1;
  var worldShadowY = 2.0 + relief * 2.5;
  var cosA = Math.cos(-angle);
  var sinA = Math.sin(-angle);
  var localShX = worldShadowX * cosA - worldShadowY * sinA;
  var localShY = worldShadowX * sinA + worldShadowY * cosA;

  g.save();
  g.translate(x, y);
  g.rotate(angle);

  // (a) Dark 3D Cast Paint-Thickness Shadow Underneath
  tracePoly(g, pts, localShX, localShY, 1.03, 1.07);
  g.fillStyle = rgbaOf(pal.shadowRgb, clamp(pal.shadowAlpha * alpha * (0.72 + relief * 0.42), 0.14, 0.72));
  g.fill();

  // Dark thickened underside bevel lip (gives chunky extruded height)
  tracePoly(g, pts, localShX * 0.42, localShY * 0.45, 1.01, 1.03);
  g.fillStyle = shadeRgb(cMain, 0.52, clamp(alpha * 0.92, 0.35, 0.96));
  g.fill();

  // (b) Irregular Jagged Palette-Knife Opaque Pigment Body
  tracePoly(g, pts, 0, 0, 1, 1);
  g.fillStyle = rgbaOf(cMain, clamp(alpha, 0.48, 0.98));
  g.fill();

  // Clip internal marbling & carved grooves strictly to the jagged knife dab
  g.save();
  g.clip();

  // Wet-on-wet marbled secondary pigment smear dragged across the blade
  var marbleY = (rand() - 0.5) * halfW * 0.8;
  g.strokeStyle = mixRgb(cMain, cMix, 0.52 + rand() * 0.25, clamp(alpha * 0.66, 0.28, 0.84));
  g.lineWidth = Math.max(1.4, width * (0.28 + rand() * 0.22));
  g.lineCap = 'butt';
  g.beginPath();
  g.moveTo(-halfL * 0.92, marbleY - camber * 0.2);
  g.quadraticCurveTo(0, marbleY + camber * 0.95, halfL * 0.96, marbleY + (rand() - 0.5) * halfW * 0.35);
  g.stroke();

  // (c) Rough Bristle & Palette-Knife Scrape Grooves Carved Along the Stroke
  var grooves = 3 + ((rand() * 4) | 0);
  for (var b = 0; b < grooves; b++) {
    var frac = (b + 0.5) / grooves - 0.5;
    var gy = frac * width * 0.78 + (rand() - 0.5) * 1.1;
    var gStart = -halfL * (0.72 + rand() * 0.28);
    var gEnd = halfL * (0.68 + rand() * 0.32);
    var midY = gy + camber * 0.85 + (rand() - 0.5) * 1.6;
    var lw = clamp(width * (0.065 + rand() * 0.055), 0.65, 1.9);

    // Carved shadow trench
    g.strokeStyle = shadeRgb(cMain, 0.60, clamp(alpha * (0.34 + rand() * 0.24), 0.18, 0.62));
    g.lineWidth = lw;
    g.beginPath();
    g.moveTo(gStart, gy);
    g.quadraticCurveTo((gStart + gEnd) * 0.5, midY, gEnd, gy + (rand() - 0.5) * 1.8);
    g.stroke();

    // Adjacent raised micro-ridge catching light (Tuscan sage-emerald uses #A0E2C0 highlight)
    g.strokeStyle = cMain === PIGMENTS.viridian
      ? mixRgb(cMain, PIGMENTS.viridianHi, 0.56, clamp(alpha * (0.28 + rand() * 0.22), 0.14, 0.52))
      : tintRgb(cMain, 0.32, clamp(alpha * (0.28 + rand() * 0.22), 0.14, 0.52));
    g.lineWidth = Math.max(0.55, lw * 0.75);
    g.beginPath();
    g.moveTo(gStart + 1.2, gy - lw * 0.95);
    g.quadraticCurveTo((gStart + gEnd) * 0.5, midY - lw * 0.95, gEnd - 1.0, gy - lw * 0.95 + (rand() - 0.5) * 1.4);
    g.stroke();
  }

  g.restore();

  // (d) Bright Specular Crest Ridge on Top (Tuscan sage-emerald catches #A0E2C0; others catch Titanium Cream)
  var specAlpha = clamp((0.40 + relief * 0.38) * alpha, 0.24, 0.86);
  var crestTarget = cMain === PIGMENTS.viridian ? PIGMENTS.viridianHi : pal.spec;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = mixRgb(cMain, crestTarget, 0.72 + rand() * 0.22, specAlpha);
  g.lineWidth = clamp(width * (0.11 + relief * 0.07), 0.95, 2.5);
  g.beginPath();
  var topStart = rand() < 0.35 ? 1 : 0;
  g.moveTo(pts[topStart][0] * 0.92, pts[topStart][1] * 0.84);
  for (var k = topStart + 1; k <= 6; k++) {
    g.lineTo(pts[k][0] * 0.94, pts[k][1] * 0.84 + 0.55);
  }
  g.stroke();

  // Crisp bright titanium lift-off highlight bead on the knife's trailing ridge
  if (relief > 0.35 && pts.length > 9) {
    g.strokeStyle = rgbaOf(pal.spec, clamp(specAlpha * 0.85, 0.22, 0.78));
    g.lineWidth = clamp(width * 0.085, 0.8, 1.8);
    g.beginPath();
    g.moveTo(pts[6][0] * 0.95, pts[6][1] * 0.86);
    g.lineTo(pts[7][0] * 0.95, pts[7][1] * 0.86);
    g.lineTo(pts[8][0] * 0.95, pts[8][1] * 0.86);
    g.stroke();
  }

  g.restore();
}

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

  var pal = themeMode === 'dark' ? PALETTES.dark : PALETTES.light;
  var rand = mulberry32(themeMode === 'dark' ? 0xE658824E : 0xD43E6C2E);

  // Solid opaque composer-matched base so zero transparency gaps ever bleed through
  g.fillStyle = pal.stripGround;
  g.fillRect(0, 0, STRIP_W, STRIP_H);

  // Harmonic 8-pigment rhythm across the 640px rim:
  // Alizarin Rose -> Burnt Tangerine -> Cadmium Yellow -> Viridian -> Cerulean Teal -> Cobalt -> Iris Violet -> Alizarin Rose
  var sequence = [
    PIGMENTS.rose,
    PIGMENTS.tangerine,
    PIGMENTS.cadmium,
    PIGMENTS.viridian,
    PIGMENTS.teal,
    PIGMENTS.cobalt,
    PIGMENTS.violet,
    PIGMENTS.rose
  ];

  // Pass 1: Broad continuous overlapping horizontal palette-knife pigment smears
  var baseCount = 54;
  for (var i = 0; i < baseCount; i++) {
    var t = i / (baseCount - 1);
    var bx = -10 + t * (STRIP_W + 20) + (rand() - 0.5) * 14;
    var by = STRIP_H * (0.28 + rand() * 0.48);
    var idx = Math.floor(t * (sequence.length - 1));
    var c1 = sequence[clamp(idx, 0, sequence.length - 1)];
    var c2 = sequence[clamp(idx + 1, 0, sequence.length - 1)];
    var bLen = 28 + rand() * 34;
    var bW = 9 + rand() * 8;
    var bAngle = (rand() - 0.5) * 0.24;

    paintImpastoDab(g, bx, by, bLen, bW, bAngle, c1, c2, 0.92, 0.55, pal, rand);
  }

  // Pass 2: Chunky rough scraped accents & Titanium Cream specular palette-knife ridges
  var topCount = 46;
  for (var j = 0; j < topCount; j++) {
    var u = rand();
    var tx = u * STRIP_W;
    var ty = STRIP_H * (0.18 + rand() * 0.62);
    var sIdx = Math.floor(u * (sequence.length - 1));
    var mainC = rand() < 0.14
      ? PIGMENTS.cream
      : sequence[clamp(sIdx + (rand() < 0.35 ? 1 : 0), 0, sequence.length - 1)];
    var mixC = sequence[clamp((sIdx + 1) % sequence.length, 0, sequence.length - 1)];
    var tLen = 14 + rand() * 24;
    var tW = 4.5 + rand() * 5.5;
    var tAngle = (rand() - 0.5) * 0.30;

    paintImpastoDab(g, tx, ty, tLen, tW, tAngle, mainC, mixC, 0.95, 0.92, pal, rand);
  }

  // Subtle top specular catchlight & lower paint-bevel shadow across the rim
  var bevel = g.createLinearGradient(0, 0, 0, STRIP_H);
  bevel.addColorStop(0, 'rgba(255, 250, 242, 0.24)');
  bevel.addColorStop(0.28, 'rgba(255, 250, 242, 0.00)');
  bevel.addColorStop(0.76, 'rgba(4, 10, 7, 0.00)');
  bevel.addColorStop(1, themeMode === 'dark' ? 'rgba(4, 10, 7, 0.42)' : 'rgba(14, 28, 20, 0.24)');
  g.fillStyle = bevel;
  g.fillRect(0, 0, STRIP_W, STRIP_H);

  try {
    return stripCanvas.toDataURL('image/png') || '';
  } catch (e) {
    return '';
  }
}

// ---- Live scene: bright impressionist impasto -------------------------------------------------------------
// Albedo + half-float height maps are painted procedurally once per size/mode; the shader lights them per-pixel
// with self-shadowing so the brushwork reads as real paint. Dark mode shows the same canvas at dusk exposure.

function buildPainting(W, H, dpr, mode, kit) {
  var rng = kit.rng, noise2 = kit.noise2, mk = kit.canvas, cl = kit.cl, heightField = kit.heightField;
  var rnd = rng(29), u = H / 100;
  var A = mk(W, H), Hc = mk(W, H), a = A.getContext('2d'), h = Hc.getContext('2d');
  a.fillStyle = '#f3eee6'; a.fillRect(0, 0, W, H);
  h.fillStyle = '#000'; h.fillRect(0, 0, W, H);
  a.lineCap = h.lineCap = 'round'; a.lineJoin = h.lineJoin = 'round';
  h.globalCompositeOperation = 'lighter';
  function hsl(hh, s, l) {
    hh = (((hh % 360) + 360) % 360) / 360;
    var q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    function f(t) { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; }
    return [f(hh + 1 / 3) * 255, f(hh) * 255, f(hh - 1 / 3) * 255];
  }
  // Diagonal hue journey: lake blue (lower-left) -> misty violet (centre) -> coral and gold (upper-right).
  var hueStops = [[0, 190], [0.30, 205], [0.50, 232], [0.70, 320], [0.86, 16], [1, 44]];
  function hueAt(t) {
    t = Math.max(0, Math.min(1, t));
    for (var i = 1; i < hueStops.length; i++) {
      var t1 = hueStops[i][0], h1 = hueStops[i][1], t0 = hueStops[i - 1][0], h0 = hueStops[i - 1][1];
      if (t <= t1) { var d = h1 - h0; if (d > 180) d -= 360; if (d < -180) d += 360; return h0 + d * (t - t0) / (t1 - t0); }
    }
    return 44;
  }
  function cm(x, y) { var dx = (x / W - 0.5) / 0.34, dy = (y / H - 0.46) / 0.26; return Math.exp(-(dx * dx + dy * dy)); }
  function field(px, py) {
    var x = px / W, y = py / H, t = (x - y + 1) / 2 + (noise2(px / (30 * u), py / (30 * u)) - 0.5) * 0.22;
    var corner = Math.min(1, Math.pow(Math.abs(t - 0.5) * 2, 1.4) * 1.15), c = cm(px, py);
    return { hue: hueAt(t), sat: 0.28 + 0.52 * corner * (1 - 0.5 * c), lit: 0.83 - 0.18 * corner + 0.04 * c, w: corner, c: c };
  }
  function strokeCol(px, py, kind) {
    var f = field(px, py), hh = f.hue + (rnd() - 0.5) * 36, s = f.sat + (rnd() - 0.5) * 0.12, l = f.lit + (rnd() - 0.5) * 0.07;
    if (kind === 1 && rnd() < 0.07) { hh += 180; s = Math.min(0.8, s + 0.15); }
    if (kind === 2) { if (rnd() < 0.22) { l = Math.min(0.95, l + 0.12); s *= 0.6; } else { s = Math.min(0.85, s + 0.12); l -= 0.04; } }
    return { c: hsl(hh, Math.max(0.08, s), Math.max(0.35, Math.min(0.95, l))), w: f.w };
  }
  function rgb(c, j) { return 'rgb(' + cl(c[0] * j) + ',' + cl(c[1] * j) + ',' + cl(c[2] * j) + ')'; }
  function hv(v) { var g = cl(v); return 'rgb(' + g + ',' + g + ',' + g + ')'; }
  function flow(px, py) { return -0.06 + 0.14 * Math.sin(px / (40 * u) + py / (70 * u)) + (noise2(px / (30 * u), py / (30 * u)) - 0.5) * 0.32; }
  var SEGS = [[0, 0.6, 1, 1], [0.55, 1, 0.7, 0.55]];
  function brush(x, y, ang, len, wid, col, hmin, hmax, load) {
    var nb = Math.max(5, Math.round(wid / (0.5 * u))), ca = Math.cos(ang), sa = Math.sin(ang), nx = -sa, ny = ca, curv = (rnd() - 0.5) * 0.35;
    for (var i = 0; i < nb; i++) {
      var t = (i / (nb - 1) - 0.5) * wid + (rnd() - 0.5) * wid / nb * 0.6;
      var l0 = rnd() * 0.22 * len, l1 = len * (0.55 + rnd() * 0.45), lw = wid / nb * (1.6 + rnd() * 0.6), al = 0.62 + rnd() * 0.33;
      var cj = 1 + (rnd() - 0.5) * 0.07, hb = hmin + rnd() * (hmax - hmin);
      var pt = function (s) { var bend = curv * (s / len) * (s / len) * len; return [x + ca * s + nx * (t + bend), y + sa * s + ny * (t + bend)]; };
      for (var g = 0; g < SEGS.length; g++) {
        var s0 = SEGS[g][0], s1 = SEGS[g][1], wf = SEGS[g][2], hf = SEGS[g][3];
        a.strokeStyle = rgb(col, cj); a.globalAlpha = al * (hf < 1 ? 0.6 : 1); h.strokeStyle = hv(hb * hf * (load || 1));
        a.lineWidth = h.lineWidth = lw * wf; a.beginPath(); h.beginPath();
        for (var k = 0; k <= 5; k++) {
          var p = pt(l0 + (l1 - l0) * (s0 + (s1 - s0) * k / 5));
          if (k) { a.lineTo(p[0], p[1]); h.lineTo(p[0], p[1]); } else { a.moveTo(p[0], p[1]); h.moveTo(p[0], p[1]); }
        }
        a.stroke(); h.stroke();
      }
      h.fillStyle = hv(hb * 0.6); var e = pt(l1); h.beginPath(); h.arc(e[0], e[1], lw * 0.5, 0, Math.PI * 2); h.fill();
    }
    a.globalAlpha = 1;
  }
  var area = (W / u) * (H / u), i, x, y, f, sc;
  for (i = 0; i < area / 8; i++) {
    x = rnd() * W * 1.1 - W * 0.05; y = rnd() * H * 1.1 - H * 0.05; sc = strokeCol(x, y, 0);
    brush(x, y, flow(x, y) + (rnd() - 0.5) * 0.12, (14 + rnd() * 10) * u, (3.5 + rnd() * 3) * u, sc.c, 2, 5);
  }
  for (i = 0; i < area / 3.2; i++) {
    x = rnd() * W; y = rnd() * H; f = field(x, y);
    if (rnd() > (0.12 + 0.88 * f.w) * (1 - 0.8 * f.c)) continue;
    sc = strokeCol(x, y, 1);
    brush(x, y, flow(x, y) + (rnd() - 0.5) * 0.25, (5 + rnd() * 7) * u, (2 + rnd() * 2) * u, sc.c, 8, 18 + 14 * sc.w);
  }
  for (i = 0; i < area / 4; i++) {
    x = rnd() * W; y = rnd() * H; f = field(x, y);
    if (rnd() > Math.pow(f.w, 1.5) * 0.6 * (1 - 0.9 * f.c)) continue;
    sc = strokeCol(x, y, 2);
    brush(x, y, flow(x, y) + (rnd() - 0.5) * 0.3, (3 + rnd() * 4) * u, (1.3 + rnd() * 1.4) * u, sc.c, 22, 38 + 22 * sc.w, 1.05);
  }
  return { tex: { uAlb: A, uH: heightField(Hc, Math.max(1, Math.round(dpr))) } };
}

var PAINTING_FRAGMENT = [
  'uniform sampler2D uAlb; uniform sampler2D uH;',
  'float HS(vec2 uv){ return texture(uH,uv).r; }',
  'void main(){',
  '  vec2 px=1./uRes, uv=vUv; float asp=uRes.x/uRes.y, T=8.*uDpr, h=HS(uv);',
  '  float hx=HS(uv+vec2(px.x,0.))-HS(uv-vec2(px.x,0.)), hy=HS(uv+vec2(0.,px.y))-HS(uv-vec2(0.,px.y));',
  '  vec3 N=normalize(vec3(-hx*T*.5,-hy*T*.5,1.));',
  '  vec2 fc=gl_FragCoord.xy/uDpr; float wa=(1.-smoothstep(.04,.22,h))*.12;',
  '  N=normalize(N+vec3(sin(fc.x*2.1+1.3*sin(fc.y*.9))*wa,sin(fc.y*2.1+1.3*sin(fc.x*.9))*wa,0.));',
  '  vec2 amb=vec2(.5+.72*cos(uTime*.043),.68+.36*sin(uTime*.029));',
  '  vec2 lp=mix(amb,uMouse,uAct); float lz=mix(.55,.30,uAct);',
  '  vec3 P=vec3(uv.x*asp,uv.y,h*T/uRes.y), Lp=vec3(lp.x*asp,lp.y,lz), Lv=Lp-P; float dist=length(Lv); vec3 L=Lv/dist;',
  '  float diff=max(dot(N,L),0.), att=1./(1.+dist*dist*1.5);',
  '  vec2 d2=Lp.xy-P.xy; float hz=max(length(d2),1e-3); d2/=hz; float tanE=(Lp.z-P.z)/hz, stepPx=1.5*uDpr;',
  '  vec2 st=vec2(d2.x/asp,d2.y)*stepPx/uRes.y; float sh=1.;',
  '  for(int i=1;i<=16;i++){ float t=float(i); sh=min(sh,clamp(1.-(HS(uv+st*t)*T-(h*T+t*stepPx*tanE))/(3.*uDpr),0.,1.)); }',
  '  float r5=6.*uDpr, m=.25*(HS(uv+vec2(r5,0.)*px)+HS(uv-vec2(r5,0.)*px)+HS(uv+vec2(0.,r5)*px)+HS(uv-vec2(0.,r5)*px));',
  '  float ao=clamp(1.-(m-h)*2.5,.5,1.);',
  '  vec3 alb=pow(texture(uAlb,uv).rgb,vec3(2.2));',
  '  float shade=1.+.85*(diff-L.z)*(.65+.35*att);',
  '  vec3 col=alb*max(shade,.4)*mix(vec3(.86,.88,.97),vec3(1.),sh)*mix(.94,1.,ao);',
  '  col+=vec3(1.,.98,.94)*pow(max(dot(N,normalize(L+vec3(0,0,1))),0.),28.)*.10*sh*smoothstep(.1,.4,h);',
  '  vec2 dl=(uv-lp)*vec2(asp,1.); float near=exp(-dot(dl,dl)*10.);',
  '  col*=1.+.08*uAct*near;',
  // Dusk exposure: quiet centre for light text, jewel-toned corners, and a warmer lamp pool under the cursor.
  '  float r=length((uv-vec2(.5,.48))*vec2(asp*.8,1.));',
  '  float k=mix(.022,.085,smoothstep(.15,.95,r))*(1.+1.6*uAct*near);',
  '  float lum=dot(col,vec3(.3,.55,.15));',
  '  vec3 dusk=mix(col,vec3(lum),.18)*vec3(.88,.98,.90)*k;',
  '  o=vec4(outLin(mix(col,dusk,uDark)),1.);',
  '}'
].join('\n');

if (typeof agLiveScene !== 'function') {
  return { mount: function () {}, update: function () {}, unmount: function () {} };
}

var scene = agLiveScene(ctx, {
  id: 'monolith',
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
