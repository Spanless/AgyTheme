// 印象厚涂 (Monolith Impasto Atelier R11) runtime hook
// Plain function body compiled into THEME_HOOKS["monolith"] = function(ctx) { ... }
// 1. REAL ROUGH 8-PIGMENT PALETTE-KNIFE IMPASTO ENGINE (Two Procedural Outputs):
//    (A) Home Artwork (--ag-home-art-bg on document.documentElement):
//        - Baked ONCE offscreen onto a 2x DPR canvas -> toDataURL('image/png'), painted physically behind UI on [data-main-content-body].
//        - Layer 1: Woven Belgian linen canvas tooth over Soft Tuscan Olive (#151A16 dark) / Soft Tuscan Sage-Linen (#F5F7F3 light).
//        - Layer 2: Soft botanical imprimatura underpainting glazes (ZERO dark blue / Prussian navy, ZERO Washi sepia).
//        - Layer 3: Multi-pass chunky rough 8-pigment palette-knife impasto dabs:
//                   Alizarin Rose (#E65882), Tuscan Sage-Emerald (#4EA37A / #A0E2C0 highlight), Warm Ochre (#F2C65A),
//                   Warm Tangerine (#EC8C52), Cerulean (#5688DA), Iris Violet (#A884DC), Botanical Teal (#4EA8A8), Titanium Cream (#F5EFE2).
//                   Every dab paints: (a) dark 3D cast paint-thickness shadow underneath, (b) irregular jagged
//                   palette-knife opaque pigment body + wet-on-wet smear, (c) rough bristle/knife grooves carved along
//                   the stroke, (d) bright Titanium Cream (or #A0E2C0 sage) specular crest ridge on top.
//        - Layer 4: Smooth Soft Tuscan Olive center readability halo behind greeting text + composer landing vignette.
//        - Active on Empty Home ONLY (isEmptyHome && !isBrowserHole && !isStudioOpen && !isCompact).
//    (B) Chat-View Composer Impasto Rim (--ag-monolith-impasto-strip on document.documentElement):
//        - Compact high-DPI 640x14 (1280x28 @2x) procedural palette-knife multi-pigment smear strip.
//        - Alive in BOTH Chat View & Home Canvas along the composer top rim; cleanly removed on unmount().
// 2. Hard invariants: ZERO fixed DOM overlays, ZERO continuous rAF loops, strict CSP-safe pure canvas synthesis,
//    strict browser-hole / studio-open / plugin-frame / reduced-motion / unmount cleanup guards.

var LEGACY_STAGE_CANVAS_ID = 'ag-oil-stage-canvas';
var LEGACY_CREST_ID = 'ag-oil-composer-crest';
var LEGACY_HOME_STAGE_ID = 'ag-monolith-home-stage';
var LEGACY_SKYLIGHT_ID = 'ag-monolith-skylight';
var LEGACY_OVERLAY_ID = 'ag-monolith-overlay';
var LEGACY_BEAM_ID = 'ag-monolith-beam-layer';
var LAYER_ATTR = 'data-ag-monolith-layer';
var COMPACT_MIN_W = 420;
var COMPACT_MIN_H = 300;
var STRIP_W = 640;
var STRIP_H = 14;
var STRIP_DPR = 2;

var rootEl = (ctx && ctx.root) || (typeof document !== 'undefined' ? document.documentElement : null);
var doc = (rootEl && rootEl.ownerDocument) || (typeof document !== 'undefined' ? document : null);
var win = (doc && doc.defaultView) || (typeof window !== 'undefined' ? window : null);
var isPluginFrame = Boolean(
  (ctx && ctx.isPluginFrame) ||
  (rootEl && typeof rootEl.getAttribute === 'function' && rootEl.getAttribute('data-ag-page-type') === 'plugin')
);

var bufferCanvas = null;
var stripCanvas = null;
var targetEl = null;
var resizeObs = null;
var mutationObs = null;
var rootAttrObs = null;
var reducedMotionMql = null;
var reducedMotionHandler = null;
var resizeHandler = null;
var rafId = 0;
var rafPending = false;
var mounted = false;
var currentThemeMode = 'dark';
var lastIsHome = false;
var lastBakeKey = '';
var lastDataUrl = '';
var appliedHomeArtKey = '';
var lastStripMode = '';
var lastStripUrl = '';
var appliedStripMode = '';

// Authentic 8-Pigment Soft Tuscan Olive Impasto Tables ([R, G, B])
// 0: Alizarin Rose #E65882 | 1: Tuscan Sage-Emerald #4EA37A (#A0E2C0 hi) | 2: Warm Ochre #F2C65A | 3: Warm Tangerine #EC8C52
// 4: Cerulean #5688DA      | 5: Iris Violet #A884DC                      | 6: Botanical Teal #4EA8A8 | 7: Titanium Cream #F5EFE2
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

var PIGMENT_RING = [
  PIGMENTS.rose,
  PIGMENTS.tangerine,
  PIGMENTS.cadmium,
  PIGMENTS.viridian,
  PIGMENTS.teal,
  PIGMENTS.cobalt,
  PIGMENTS.violet,
  PIGMENTS.cream
];

var PALETTES = {
  dark: {
    ground: '#151A16',
    groundRgb: [21, 26, 22],
    stripGround: '#1F2620',
    shadowRgb: [7, 10, 8],
    shadowAlpha: 0.54,
    linenLight: 'rgba(245, 247, 243, 0.020)',
    linenDark: 'rgba(7, 10, 8, 0.030)',
    spec: [245, 239, 226],
    baseUnder: [
      [28, 40, 32],
      [34, 52, 40],
      [42, 60, 48],
      [38, 48, 44],
      [52, 44, 48]
    ],
    washCornerA: [54, 106, 80],
    washCornerB: [136, 52, 78],
    washCornerC: [52, 98, 102],
    washCornerD: [148, 96, 44]
  },
  light: {
    ground: '#F5F7F3',
    groundRgb: [245, 247, 243],
    stripGround: '#ECF0EA',
    shadowRgb: [18, 26, 19],
    shadowAlpha: 0.24,
    linenLight: 'rgba(255, 255, 255, 0.042)',
    linenDark: 'rgba(22, 28, 21, 0.020)',
    spec: [255, 252, 246],
    baseUnder: [
      [194, 216, 200],
      [204, 222, 210],
      [232, 218, 202],
      [200, 218, 224],
      [218, 208, 230]
    ],
    washCornerA: [132, 196, 164],
    washCornerB: [234, 152, 178],
    washCornerC: [136, 194, 198],
    washCornerD: [240, 196, 128]
  }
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

function getBody() {
  return (doc && doc.body) || null;
}

function resolveThemeMode(explicitMode) {
  if (explicitMode === 'dark' || explicitMode === 'light') return explicitMode;
  if (rootEl && typeof rootEl.getAttribute === 'function') {
    var attr = rootEl.getAttribute('data-ag-theme-mode');
    if (attr === 'dark' || attr === 'light') return attr;
  }
  var body = getBody();
  if (body && body.classList && typeof body.classList.contains === 'function') {
    if (body.classList.contains('dark') || body.classList.contains('theme-dark')) return 'dark';
  }
  return (ctx && ctx.mode === 'dark') ? 'dark' : 'light';
}

function isReducedMotion() {
  try {
    if (win && typeof win.matchMedia === 'function') {
      return Boolean(win.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }
  } catch (e) {}
  return false;
}

function applyHomeArt(dataUrl, key) {
  if (!rootEl || !rootEl.style || typeof rootEl.style.setProperty !== 'function') return;
  if (!dataUrl) {
    clearHomeArt();
    return;
  }
  if (appliedHomeArtKey === key) return;
  rootEl.style.setProperty('--ag-home-art-bg', 'url("' + dataUrl + '")');
  rootEl.style.setProperty('--ag-home-art-size', 'cover');
  rootEl.style.setProperty('--ag-home-art-pos', 'center center');
  appliedHomeArtKey = key;
}

function clearHomeArt() {
  appliedHomeArtKey = '';
  if (!rootEl || !rootEl.style || typeof rootEl.style.removeProperty !== 'function') return;
  rootEl.style.removeProperty('--ag-home-art-bg');
  rootEl.style.removeProperty('--ag-home-art-size');
  rootEl.style.removeProperty('--ag-home-art-pos');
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

function isElementVisible(el) {
  if (!el || !el.isConnected) return false;
  try {
    var getCS = (win && typeof win.getComputedStyle === 'function')
      ? win.getComputedStyle
      : (typeof getComputedStyle === 'function' ? getComputedStyle : null);
    if (getCS) {
      var cs = getCS(el);
      if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') <= 0.01)) {
        return false;
      }
    }
    if (typeof el.getBoundingClientRect === 'function') {
      var rect = el.getBoundingClientRect();
      if (rect && (rect.width <= 0 || rect.height <= 0)) return false;
    }
    return true;
  } catch (e) {
    return false;
  }
}

function hasBrowserHole(el) {
  if (!el || typeof el.getAttribute !== 'function') return false;
  if (el.getAttribute('data-has-browser-hole') === 'true') return true;
  if (typeof el.closest === 'function' && el.closest('[data-has-browser-hole="true"]')) return true;
  return false;
}

function hasAnyBrowserHole() {
  var body = getBody();
  if (!body || hasBrowserHole(body)) return true;
  if (doc && typeof doc.querySelector === 'function') {
    try {
      return Boolean(doc.querySelector('[data-has-browser-hole="true"]'));
    } catch (e) {}
  }
  return false;
}

function isStudioVisible() {
  if (rootEl && typeof rootEl.getAttribute === 'function' && rootEl.getAttribute('data-ag-studio-open') === 'true') {
    return true;
  }
  if (!doc || typeof doc.getElementById !== 'function') return false;
  var studioOverlay = doc.getElementById('ag-studio-overlay');
  if (studioOverlay && isElementVisible(studioOverlay)) return true;
  var studioIframe = doc.getElementById('ag-studio-iframe');
  if (studioIframe && isElementVisible(studioIframe)) return true;
  return false;
}

function findMainContentTarget() {
  if (!doc || typeof doc.querySelector !== 'function') return null;
  var candidates = [
    '[data-main-content-body]:not([data-has-browser-hole="true"])',
    '[data-testid="conversation-view"]:not([data-has-browser-hole="true"])',
    'main:not([data-has-browser-hole="true"])'
  ];
  for (var i = 0; i < candidates.length; i++) {
    try {
      var found = doc.querySelector(candidates[i]);
      if (found && !hasBrowserHole(found)) return found;
    } catch (e) {}
  }
  return null;
}

function findHomeAnchor() {
  if (!doc || typeof doc.querySelector !== 'function') return null;
  try {
    var primary = doc.querySelector('[data-testid="home-greeting"], [data-testid="home-splash-content"]');
    if (primary && isElementVisible(primary)) return primary;

    if (typeof doc.querySelectorAll === 'function') {
      var candidates = doc.querySelectorAll('[data-testid*="home"]');
      for (var i = 0; i < candidates.length; i++) {
        var el = candidates[i];
        if (!el || !isElementVisible(el)) continue;
        if (typeof el.closest === 'function' && el.closest('.bg-sidebar, aside, nav, header, [role="menu"], [role="dialog"]')) {
          continue;
        }
        return el;
      }
    }
  } catch (e) {}
  return null;
}

function isConversationActive(mainTarget) {
  if (!doc || typeof doc.querySelector !== 'function') return false;
  try {
    var activeConv = doc.querySelector('[data-testid="conversation-view"][data-cascade-id]');
    if (activeConv && isElementVisible(activeConv)) return true;

    var scope = mainTarget || doc;
    if (typeof scope.querySelector === 'function') {
      var turn = scope.querySelector(
        '[data-testid="user-message-content"], .agy-user-bubble, [data-markdown-root], [data-testid*="tool-call"], [data-testid*="assistant-message"]'
      );
      if (turn && isElementVisible(turn)) return true;
    }
  } catch (e) {}
  return false;
}

function findHomeDatumPosition(anchorEl, stageRect) {
  var cx = stageRect.width * 0.5;
  var cy = stageRect.height * 0.45;
  try {
    if (anchorEl && typeof anchorEl.getBoundingClientRect === 'function') {
      var r = anchorEl.getBoundingClientRect();
      if (r && r.width > 0 && r.height > 0) {
        var rawCx = r.left + r.width * 0.5 - stageRect.left;
        var rawCy = r.top + r.height * 0.5 - stageRect.top;
        cx = clamp(rawCx, stageRect.width * 0.30, stageRect.width * 0.70);
        cy = clamp(rawCy, stageRect.height * 0.32, stageRect.height * 0.56);
      }
    }
  } catch (e) {}
  return { cx: Math.round(cx), cy: Math.round(cy) };
}

// Botanical gestural flow field: expressive sweeping garden garlands & blooming corner arcs
function sampleBotanicalAngle(nx, ny, rand) {
  var dx = nx - 0.5;
  var dy = ny - 0.48;
  var radial = Math.atan2(dy, dx);
  var garland = radial + Math.PI * 0.44 + Math.sin(nx * 5.2 + ny * 3.4) * 0.42;
  var wave = -0.24 + Math.cos(nx * 4.4 - ny * 2.8) * 0.36 + Math.sin(ny * 6.0) * 0.22;
  var dist = Math.sqrt(dx * dx + dy * dy);
  var blend = clamp((dist - 0.14) / 0.38, 0, 1);
  var base = wave * (1 - blend) + garland * blend;
  // Add authentic rough palette-knife wrist variation
  return base + (rand() - 0.5) * 0.58;
}

function paintEllipticalWash(g, cx, cy, rx, ry, rot, stops) {
  g.save();
  g.translate(cx, cy);
  if (rot) g.rotate(rot);
  g.scale(rx, ry);
  var grad = g.createRadialGradient(0, 0, 0, 0, 0, 1);
  for (var i = 0; i < stops.length; i++) {
    grad.addColorStop(stops[i][0], stops[i][1]);
  }
  g.fillStyle = grad;
  g.beginPath();
  g.arc(0, 0, 1, 0, Math.PI * 2);
  g.fill();
  g.restore();
}

// Layer 1: Subtle Woven Belgian Linen Canvas Tooth
function paintLinenTooth(g, w, h, pal, rand) {
  g.fillStyle = pal.ground;
  g.fillRect(0, 0, w, h);

  g.lineWidth = 1;
  g.strokeStyle = pal.linenLight;
  g.beginPath();
  for (var y = 0; y < h; y += 4) {
    g.moveTo(0, y + 0.5);
    g.lineTo(w, y + 0.5);
  }
  g.stroke();

  g.strokeStyle = pal.linenDark;
  g.beginPath();
  for (var x = 0; x < w; x += 5) {
    g.moveTo(x + 0.5, 0);
    g.lineTo(x + 0.5, h);
  }
  g.stroke();

  // Subtle organic woven thread slubs across the canvas
  var slubs = Math.min(180, Math.round((w * h) / 6200));
  g.strokeStyle = pal.linenLight;
  g.beginPath();
  for (var i = 0; i < slubs; i++) {
    var sx = rand() * w;
    var sy = rand() * h;
    var sl = 18 + rand() * 54;
    if (rand() < 0.55) {
      g.moveTo(sx, sy);
      g.lineTo(sx + sl, sy);
    } else {
      g.moveTo(sx, sy);
      g.lineTo(sx, sy + sl);
    }
  }
  g.stroke();
}

// Layer 2: Soft Botanical Imprimatura Underpainting Glazes (zero blue wall, zero dark void)
function paintBotanicalUnderpainting(g, w, h, themeMode, pal) {
  var isDark = themeMode === 'dark';
  var a1 = isDark ? 0.28 : 0.24;
  var a2 = isDark ? 0.22 : 0.19;

  paintEllipticalWash(g, w * 0.10, h * 0.14, w * 0.38, h * 0.36, -0.22, [
    [0, rgbaOf(pal.washCornerB, a1)],
    [0.55, rgbaOf(pal.washCornerA, a2 * 0.72)],
    [1, rgbaOf(pal.groundRgb, 0)]
  ]);

  paintEllipticalWash(g, w * 0.90, h * 0.16, w * 0.40, h * 0.38, 0.28, [
    [0, rgbaOf(pal.washCornerC, a1)],
    [0.55, rgbaOf(pal.washCornerA, a2 * 0.76)],
    [1, rgbaOf(pal.groundRgb, 0)]
  ]);

  paintEllipticalWash(g, w * 0.12, h * 0.86, w * 0.42, h * 0.34, 0.18, [
    [0, rgbaOf(pal.washCornerD, a1 * 0.94)],
    [0.55, rgbaOf(pal.washCornerA, a2 * 0.70)],
    [1, rgbaOf(pal.groundRgb, 0)]
  ]);

  paintEllipticalWash(g, w * 0.88, h * 0.84, w * 0.42, h * 0.36, -0.24, [
    [0, rgbaOf(pal.washCornerA, a1 * 1.05)],
    [0.52, rgbaOf(pal.washCornerB, a2 * 0.68)],
    [1, rgbaOf(pal.groundRgb, 0)]
  ]);
}

// Build an irregular, jagged, chiseled palette-knife silhouette in local stroke coordinates
// (centered at 0,0, running along X from -halfL to +halfL, thickness -halfW to +halfW)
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

// Spatial botanical 8-pigment composer — all 8 pigments sing harmoniously across quadrants
function pickImpastoPair(nx, ny, pass, themeMode, pal, rand) {
  if (pass === 0) {
    var baseList = pal.baseUnder;
    var b1 = baseList[(rand() * baseList.length) | 0];
    var b2 = rand() < 0.45 ? PIGMENTS.viridian : (rand() < 0.5 ? PIGMENTS.teal : PIGMENTS.rose);
    return [b1, b2];
  }

  // Quadrant botanical garden clusters + living cross-pollination so ALL 8 pigments shine clearly
  var cluster;
  if (nx < 0.5 && ny < 0.5) {
    // Upper-left botanical blossom cluster
    cluster = [PIGMENTS.rose, PIGMENTS.viridian, PIGMENTS.cadmium, PIGMENTS.tangerine, PIGMENTS.cream, PIGMENTS.violet];
  } else if (nx >= 0.5 && ny < 0.5) {
    // Upper-right lush canopy & cool mineral mist cluster
    cluster = [PIGMENTS.viridian, PIGMENTS.teal, PIGMENTS.cobalt, PIGMENTS.violet, PIGMENTS.cadmium, PIGMENTS.cream];
  } else if (nx < 0.5 && ny >= 0.5) {
    // Lower-left sunlit garden ochre & blossom cluster
    cluster = [PIGMENTS.cadmium, PIGMENTS.tangerine, PIGMENTS.rose, PIGMENTS.viridian, PIGMENTS.teal, PIGMENTS.cream];
  } else {
    // Lower-right botanical meadow & iris cluster
    cluster = [PIGMENTS.viridian, PIGMENTS.violet, PIGMENTS.rose, PIGMENTS.teal, PIGMENTS.cobalt, PIGMENTS.cadmium];
  }

  // 22% chance to pull freely from the full 8-pigment ring for spontaneous impressionist vitality
  var cMain = rand() < 0.22
    ? PIGMENT_RING[(rand() * PIGMENT_RING.length) | 0]
    : cluster[(rand() * cluster.length) | 0];

  var cMix = rand() < 0.55
    ? cluster[(rand() * cluster.length) | 0]
    : PIGMENT_RING[(rand() * PIGMENT_RING.length) | 0];

  // In light mode, prevent pure titanium cream from blending invisibly into light linen unless edged by pigment
  if (themeMode === 'light' && cMain === PIGMENTS.cream && rand() < 0.55) {
    cMain = rand() < 0.5 ? PIGMENTS.cadmium : PIGMENTS.teal;
    cMix = PIGMENTS.cream;
  }

  return [cMain, cMix];
}

// Layer 4: Smooth Moss-Canvas Center Readability Halo (crisp greeting contrast + vibrant rough perimeter!)
function paintCenterReadabilityHalo(g, w, h, themeMode, pal, datum) {
  var rgb = pal.groundRgb;
  var cx = datum ? datum.cx : w * 0.5;
  var cy = datum ? datum.cy : h * 0.45;

  // 1. Center greeting readability halo (#151A16 dark / #F5F7F3 light)
  var heroRx = Math.max(280, w * 0.34);
  var heroRy = Math.max(150, h * 0.23);
  var heroPeak = themeMode === 'dark' ? 0.92 : 0.93;
  paintEllipticalWash(g, cx, cy, heroRx, heroRy, 0, [
    [0, rgbaOf(rgb, heroPeak)],
    [0.44, rgbaOf(rgb, heroPeak * 0.84)],
    [0.74, rgbaOf(rgb, heroPeak * 0.36)],
    [1, rgbaOf(rgb, 0)]
  ]);

  // 2. Bottom composer resting halo so the composer card & impasto strip anchor cleanly
  var compRx = Math.max(340, w * 0.42);
  var compRy = Math.max(110, h * 0.18);
  var compPeak = themeMode === 'dark' ? 0.80 : 0.82;
  paintEllipticalWash(g, w * 0.5, h * 0.87, compRx, compRy, 0, [
    [0, rgbaOf(rgb, compPeak)],
    [0.54, rgbaOf(rgb, compPeak * 0.52)],
    [0.84, rgbaOf(rgb, compPeak * 0.16)],
    [1, rgbaOf(rgb, 0)]
  ]);

  // 3. Soft edge feather along left sidebar seam
  var seamW = Math.min(64, w * 0.06);
  var leftFeather = g.createLinearGradient(0, 0, seamW, 0);
  leftFeather.addColorStop(0, rgbaOf(rgb, themeMode === 'dark' ? 0.34 : 0.28));
  leftFeather.addColorStop(1, rgbaOf(rgb, 0));
  g.fillStyle = leftFeather;
  g.fillRect(0, 0, seamW, h);
}

// Output 1: Full Home Impasto Painting Data URI
function bakeOilPaintingDataUrl(w, h, dpr, themeMode, datum) {
  if (!doc || typeof doc.createElement !== 'function') return '';
  if (!bufferCanvas) {
    bufferCanvas = doc.createElement('canvas');
  }
  if (!bufferCanvas || typeof bufferCanvas.getContext !== 'function' || typeof bufferCanvas.toDataURL !== 'function') {
    return '';
  }
  var g = bufferCanvas.getContext('2d');
  if (!g) return '';

  var pixW = Math.max(1, Math.round(w * dpr));
  var pixH = Math.max(1, Math.round(h * dpr));
  bufferCanvas.width = pixW;
  bufferCanvas.height = pixH;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);

  var pal = themeMode === 'dark' ? PALETTES.dark : PALETTES.light;
  var seed = themeMode === 'dark' ? 0x151A16E9 : 0xF5F7F3D1;
  var rand = mulberry32(seed);

  // Layer 1: Woven linen canvas tooth over Soft Tuscan Olive / Sage-Linen ground
  paintLinenTooth(g, w, h, pal, rand);

  // Layer 2: Soft botanical imprimatura underpainting washes
  paintBotanicalUnderpainting(g, w, h, themeMode, pal);

  // Layer 3: Multi-pass chunky rough 8-pigment palette-knife impasto dabs
  var scale = clamp(Math.min(w, h) / 880, 0.78, 1.35);
  var dcx = datum ? datum.cx / Math.max(1, w) : 0.5;
  var dcy = datum ? datum.cy / Math.max(1, h) : 0.45;

  var passes = [
    // Broad botanical oil under-knife slabs framing the canvas
    { count: 290, lenMin: 46, lenMax: 94, wMin: 17, wMax: 32, aMin: 0.50, aMax: 0.74, relMin: 0.25, relMax: 0.50 },
    // Expressive 8-pigment chunky palette-knife body dabs
    { count: 560, lenMin: 26, lenMax: 60, wMin: 10, wMax: 21, aMin: 0.70, aMax: 0.94, relMin: 0.48, relMax: 0.85 },
    // Crisp high-relief impasto highlights, torn paint lips & Titanium Cream crests
    { count: 310, lenMin: 14, lenMax: 36, wMin: 5.5, wMax: 12.5, aMin: 0.78, aMax: 0.98, relMin: 0.70, relMax: 1.00 }
  ];

  for (var p = 0; p < passes.length; p++) {
    var spec = passes[p];
    for (var i = 0; i < spec.count; i++) {
      var nx = rand() * 1.08 - 0.04;
      var ny = rand() * 1.08 - 0.04;

      var cdx = (nx - dcx) * 1.02;
      var cdy = (ny - dcy) * 1.36;
      var cDist = Math.sqrt(cdx * cdx + cdy * cdy);

      // Keep the center greeting core airy so text pops cleanly, concentrating bold rough brushwork around the living frame!
      if (cDist < 0.21 && rand() < (p === 0 ? 0.62 : 0.84)) continue;
      if (cDist < 0.30 && p === 2 && rand() < 0.52) continue;

      var x = nx * w;
      var y = ny * h;
      var len = (spec.lenMin + rand() * (spec.lenMax - spec.lenMin)) * scale;
      var sw = (spec.wMin + rand() * (spec.wMax - spec.wMin)) * scale;
      var alpha = spec.aMin + rand() * (spec.aMax - spec.aMin);
      if (themeMode === 'light') alpha *= 0.90;
      if (cDist < 0.30) alpha *= 0.56 + (cDist / 0.30) * 0.44;

      var relief = spec.relMin + rand() * (spec.relMax - spec.relMin);
      var angle = sampleBotanicalAngle(clamp(nx, 0, 1), clamp(ny, 0, 1), rand);
      var pair = pickImpastoPair(clamp(nx, 0, 1), clamp(ny, 0, 1), p, themeMode, pal, rand);

      paintImpastoDab(g, x, y, len, sw, angle, pair[0], pair[1], alpha, relief, pal, rand);
    }
  }

  // Layer 4: Smooth moss-canvas center readability halo
  paintCenterReadabilityHalo(g, w, h, themeMode, pal, datum);

  try {
    return bufferCanvas.toDataURL('image/png') || '';
  } catch (e) {
    return '';
  }
}

// Output 2: Compact High-DPI Chat-View Composer Palette-Knife Impasto Smear Strip (640x14 @2x)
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

function rebindObserved(nextTarget) {
  if (resizeObs && targetEl && targetEl !== nextTarget) {
    try { resizeObs.unobserve(targetEl); } catch (e) {}
  }
  targetEl = nextTarget;
  if (resizeObs && targetEl) {
    try { resizeObs.observe(targetEl); } catch (e) {}
  }
}

function syncLayout() {
  if (!mounted) return;

  var isBrowserHole = hasAnyBrowserHole();
  var isStudioOpen = isStudioVisible();

  if (isBrowserHole || isStudioOpen) {
    clearHomeArt();
    lastIsHome = false;
    return;
  }

  // Keep the Chat-View Composer Impasto Rim alive across BOTH Home Canvas & Active Chat
  ensureImpastoStrip(currentThemeMode);

  var nextTarget = targetEl && targetEl.isConnected && !hasBrowserHole(targetEl)
    ? targetEl
    : findMainContentTarget();
  rebindObserved(nextTarget);

  var vw = (win && win.innerWidth) || 1280;
  var vh = (win && win.innerHeight) || 800;
  var rect = null;
  if (nextTarget && typeof nextTarget.getBoundingClientRect === 'function') {
    try {
      var candidateRect = nextTarget.getBoundingClientRect();
      if (candidateRect && candidateRect.width > 0 && candidateRect.height > 0) {
        rect = candidateRect;
      }
    } catch (e) {
      rect = null;
    }
  }

  var stageRect = rect || { top: 0, left: 0, width: vw, height: vh };
  var isCompact = stageRect.width < COMPACT_MIN_W || stageRect.height < COMPACT_MIN_H;

  var homeAnchor = findHomeAnchor();
  var convActive = isConversationActive(nextTarget);
  var isEmptyHome = Boolean(homeAnchor && !convActive);
  lastIsHome = isEmptyHome;

  if (isCompact) {
    clearHomeArt();
    return;
  }

  if (isEmptyHome) {
    var bakeW = Math.max(320, Math.round(stageRect.width / 32) * 32);
    var bakeH = Math.max(240, Math.round(stageRect.height / 32) * 32);
    var dpr = bakeW > 1440 ? 1.5 : 2;
    var datum = findHomeDatumPosition(homeAnchor, stageRect);
    var datumKey = Math.round(datum.cx / 24) + ',' + Math.round(datum.cy / 24);
    var nextBakeKey = currentThemeMode + '|' + bakeW + 'x' + bakeH + '@' + dpr + '|' + datumKey;

    if (nextBakeKey !== lastBakeKey || !lastDataUrl) {
      lastBakeKey = nextBakeKey;
      lastDataUrl = bakeOilPaintingDataUrl(bakeW, bakeH, dpr, currentThemeMode, datum);
    }

    if (lastDataUrl) {
      applyHomeArt(lastDataUrl, nextBakeKey);
    } else {
      clearHomeArt();
    }
  } else {
    // Active Chat: clear full-canvas Home painting so woven linen canvas-tooth reading ground stays crisp
    clearHomeArt();
  }
}

function scheduleSync() {
  if (!mounted || rafPending) return;
  if (win && typeof win.requestAnimationFrame === 'function') {
    rafPending = true;
    var id = win.requestAnimationFrame(function () {
      rafPending = false;
      rafId = 0;
      syncLayout();
    });
    if (rafPending) {
      rafId = id;
    }
  } else {
    syncLayout();
  }
}

function isIgnoredMutationTarget(node) {
  if (!node || node.nodeType !== 1) return false;
  if (typeof node.closest === 'function') {
    var selector =
      '[data-lexical-editor="true"]' +
      ', #ag-live-metrics-pill, .ag-live-metrics-pill, #ag-telemetry-dock';
    if (!lastIsHome) {
      selector += ', [data-markdown-root]';
    }
    try {
      return Boolean(node.closest(selector));
    } catch (e) {}
  }
  return false;
}

function removeStaleLayers() {
  if (!doc) return;
  var ids = [
    LEGACY_STAGE_CANVAS_ID,
    LEGACY_CREST_ID,
    LEGACY_HOME_STAGE_ID,
    LEGACY_SKYLIGHT_ID,
    LEGACY_OVERLAY_ID,
    LEGACY_BEAM_ID
  ];
  for (var j = 0; j < ids.length; j++) {
    try {
      var existing = typeof doc.getElementById === 'function' ? doc.getElementById(ids[j]) : null;
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
    } catch (e) {}
  }
  try {
    if (typeof doc.querySelectorAll === 'function') {
      var nodes = doc.querySelectorAll('[' + LAYER_ATTR + '="true"], [data-ag-monolith-overlay="true"]');
      for (var i = 0; i < nodes.length; i++) {
        if (nodes[i] && nodes[i].parentNode) {
          nodes[i].parentNode.removeChild(nodes[i]);
        }
      }
    }
  } catch (e) {}
}

function unmount() {
  mounted = false;
  lastIsHome = false;
  lastBakeKey = '';
  lastDataUrl = '';
  lastStripMode = '';
  lastStripUrl = '';
  rafPending = false;
  if (rafId && win && typeof win.cancelAnimationFrame === 'function') {
    try { win.cancelAnimationFrame(rafId); } catch (e) {}
  }
  rafId = 0;

  if (resizeObs) {
    try { resizeObs.disconnect(); } catch (e) {}
    resizeObs = null;
  }
  if (mutationObs) {
    try { mutationObs.disconnect(); } catch (e) {}
    mutationObs = null;
  }
  if (rootAttrObs) {
    try { rootAttrObs.disconnect(); } catch (e) {}
    rootAttrObs = null;
  }
  if (reducedMotionMql && reducedMotionHandler) {
    try {
      if (typeof reducedMotionMql.removeEventListener === 'function') {
        reducedMotionMql.removeEventListener('change', reducedMotionHandler);
      } else if (typeof reducedMotionMql.removeListener === 'function') {
        reducedMotionMql.removeListener(reducedMotionHandler);
      }
    } catch (e) {}
  }
  reducedMotionMql = null;
  reducedMotionHandler = null;

  if (resizeHandler && win && typeof win.removeEventListener === 'function') {
    try { win.removeEventListener('resize', resizeHandler); } catch (e) {}
  }
  resizeHandler = null;
  targetEl = null;
  bufferCanvas = null;
  stripCanvas = null;

  clearHomeArt();
  clearImpastoStrip();
  removeStaleLayers();
}

function mount() {
  unmount();
  if (!doc || isPluginFrame) return;
  var body = getBody();
  if (!body) return;

  mounted = true;
  currentThemeMode = resolveThemeMode(ctx && ctx.mode);

  // Immediately bake & mount the Chat-View Composer Impasto Rim (zero animation, static high-DPI PNG)
  ensureImpastoStrip(currentThemeMode);

  if (typeof ResizeObserver !== 'undefined') {
    try {
      resizeObs = new ResizeObserver(function () {
        scheduleSync();
      });
      resizeObs.observe(body);
    } catch (e) {
      resizeObs = null;
    }
  }

  if (win && typeof win.addEventListener === 'function') {
    resizeHandler = function () {
      scheduleSync();
    };
    win.addEventListener('resize', resizeHandler, { passive: true });
  }

  if (win && typeof win.matchMedia === 'function') {
    try {
      reducedMotionMql = win.matchMedia('(prefers-reduced-motion: reduce)');
      reducedMotionHandler = function () {
        // Impasto outputs are static one-shot bakes; re-sync ensures state consistency
        if (isReducedMotion()) scheduleSync();
      };
      if (typeof reducedMotionMql.addEventListener === 'function') {
        reducedMotionMql.addEventListener('change', reducedMotionHandler);
      } else if (typeof reducedMotionMql.addListener === 'function') {
        reducedMotionMql.addListener(reducedMotionHandler);
      }
    } catch (e) {
      reducedMotionMql = null;
      reducedMotionHandler = null;
    }
  }

  if (typeof MutationObserver !== 'undefined') {
    try {
      mutationObs = new MutationObserver(function (records) {
        if (!mounted) return;
        for (var i = 0; i < records.length; i++) {
          var rec = records[i];
          if (isIgnoredMutationTarget(rec.target)) continue;
          if (rec.type === 'attributes' || rec.type === 'childList') {
            scheduleSync();
            return;
          }
        }
      });
      mutationObs.observe(body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['data-has-browser-hole', 'data-cascade-id', 'hidden', 'aria-hidden']
      });
    } catch (e) {
      mutationObs = null;
    }

    if (rootEl) {
      try {
        rootAttrObs = new MutationObserver(function () {
          if (!mounted) return;
          var nextMode = resolveThemeMode();
          if (nextMode !== currentThemeMode) {
            update(nextMode);
          } else {
            scheduleSync();
          }
        });
        rootAttrObs.observe(rootEl, {
          attributes: true,
          attributeFilter: ['data-ag-studio-open', 'data-ag-theme-mode']
        });
      } catch (e) {
        rootAttrObs = null;
      }
    }
  }

  syncLayout();
}

function update(mode) {
  if (!mounted) return;
  var nextMode = mode === 'dark' ? 'dark' : 'light';
  if (nextMode === currentThemeMode) {
    scheduleSync();
    return;
  }
  currentThemeMode = nextMode;
  lastBakeKey = '';
  lastDataUrl = '';
  appliedHomeArtKey = '';
  lastStripMode = '';
  lastStripUrl = '';
  appliedStripMode = '';
  ensureImpastoStrip(nextMode);
  scheduleSync();
}

return {
  mount: mount,
  update: update,
  unmount: unmount
};
