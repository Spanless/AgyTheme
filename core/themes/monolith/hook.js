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
var LIVE_CANVAS_ID = 'ag-monolith-live-bg';
var COMPACT_MIN_W = 420;
var COMPACT_MIN_H = 300;
var HOME_FRAME_MS = 36;
var CHAT_FRAME_MS = 52;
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
var visibilityHandler = null;
var routeHandler = null;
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

var liveCanvas = null;
var liveCtx = null;
var liveState = '';
var liveMode = '';
var liveStageW = 0;
var liveStageH = 0;
var liveDpr = 1;
var liveRafId = 0;
var liveRunning = false;
var liveLastTs = 0;
var liveStartTs = 0;
var liveSeedKey = '';
var liveMotes = [];
var liveGlints = [];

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

function encodeCompactDataUrl(canvas) {
  if (!canvas || typeof canvas.toDataURL !== 'function') return '';
  var MAX_CSS_URI_LEN = 1600000;
  try {
    var webp = canvas.toDataURL('image/webp', 0.86);
    if (webp && webp.indexOf('data:image/webp') === 0 && webp.length <= MAX_CSS_URI_LEN) return webp;
  } catch (e) {}
  try {
    var jpeg = canvas.toDataURL('image/jpeg', 0.88);
    if (jpeg && jpeg.indexOf('data:image/jpeg') === 0 && jpeg.length <= MAX_CSS_URI_LEN) return jpeg;
  } catch (e) {}
  try {
    var png = canvas.toDataURL('image/png');
    if (png && png.indexOf('data:image/') === 0 && png.length <= MAX_CSS_URI_LEN) return png;
  } catch (e) {}
  return '';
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

  return encodeCompactDataUrl(bufferCanvas);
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

function stopLiveLoop() {
  liveRunning = false;
  if (liveRafId && win && typeof win.cancelAnimationFrame === 'function') {
    try { win.cancelAnimationFrame(liveRafId); } catch (e) {}
  }
  liveRafId = 0;
}

function teardownLiveCanvas() {
  stopLiveLoop();
  if (liveCanvas && liveCanvas.parentNode) {
    try { liveCanvas.parentNode.removeChild(liveCanvas); } catch (e) {}
  }
  liveCanvas = null;
  liveCtx = null;
  liveState = '';
  liveMode = '';
  liveStageW = 0;
  liveStageH = 0;
}

function rebuildAtelierParticles(W, H, state) {
  var key = state + '|' + Math.round(W / 64) + 'x' + Math.round(H / 64);
  if (key === liveSeedKey && liveMotes.length > 0) return;
  liveSeedKey = key;

  var rand = mulberry32(state === 'home' ? 0xA7E11E55 : 0xA7E11E19);
  var motePalette = [
    PIGMENTS.cream,
    PIGMENTS.cadmium,
    PIGMENTS.viridianHi,
    PIGMENTS.rose,
    PIGMENTS.tangerine
  ];
  var glintPalette = [
    PIGMENTS.cream,
    PIGMENTS.cadmium,
    PIGMENTS.rose,
    PIGMENTS.viridianHi,
    PIGMENTS.cobalt,
    PIGMENTS.tangerine
  ];
  liveMotes = [];
  liveGlints = [];

  if (state === 'home') {
    // 28 warm sunlit atelier dust & pigment motes floating lazily through diagonal light
    for (var i = 0; i < 28; i++) {
      liveMotes.push({
        x: rand() * W,
        y: rand() * H,
        r: 1.0 + rand() * 1.9,
        vx: 1.4 + rand() * 3.4,
        vy: -2.2 - rand() * 3.6,
        swayAmp: 6 + rand() * 16,
        swayFreq: 0.28 + rand() * 0.44,
        phase: rand() * Math.PI * 2,
        rgb: motePalette[i % motePalette.length],
        alpha: 0.14 + rand() * 0.22
      });
    }
    // 22 perimeter palette-knife specular ridge glints that catch the moving skylight
    for (var g = 0; g < 22; g++) {
      var side = g % 4;
      var gx;
      var gy;
      if (side === 0) {
        gx = (0.04 + rand() * 0.24) * W;
        gy = (0.08 + rand() * 0.80) * H;
      } else if (side === 1) {
        gx = (0.72 + rand() * 0.24) * W;
        gy = (0.08 + rand() * 0.80) * H;
      } else if (side === 2) {
        gx = (0.14 + rand() * 0.72) * W;
        gy = (0.04 + rand() * 0.20) * H;
      } else {
        gx = (0.14 + rand() * 0.72) * W;
        gy = (0.76 + rand() * 0.19) * H;
      }
      liveGlints.push({
        x: gx,
        y: gy,
        len: 18 + rand() * 34,
        thick: 1.4 + rand() * 2.2,
        angle: -0.45 + rand() * 0.9,
        phase: rand() * Math.PI * 2,
        speed: 0.32 + rand() * 0.42,
        rgb: glintPalette[g % glintPalette.length]
      });
    }
  } else {
    // Active Chat: gentle floating atelier motes strictly in top & outer margins
    for (var c = 0; c < 14; c++) {
      var mx;
      var my;
      if (c < 6) {
        mx = (0.06 + rand() * 0.88) * W;
        my = 10 + rand() * 78;
      } else {
        mx = c % 2 === 0 ? (0.015 + rand() * 0.085) * W : (0.90 + rand() * 0.085) * W;
        my = 40 + rand() * Math.max(120, H - 120);
      }
      liveMotes.push({
        x: mx,
        y: my,
        r: 0.9 + rand() * 1.4,
        vx: (c % 2 === 0 ? 1 : -1) * (0.6 + rand() * 1.4),
        vy: -1.4 - rand() * 2.0,
        swayAmp: 4 + rand() * 8,
        swayFreq: 0.25 + rand() * 0.35,
        phase: rand() * Math.PI * 2,
        rgb: motePalette[c % motePalette.length],
        alpha: 0.08 + rand() * 0.12
      });
    }
  }
}

function paintLiveAtelierFrame(tSec) {
  if (!liveCtx || liveStageW <= 0 || liveStageH <= 0) return;
  var ctx2d = liveCtx;
  var W = liveStageW;
  var H = liveStageH;
  var isDark = currentThemeMode === 'dark';

  ctx2d.save();
  ctx2d.setTransform(liveDpr, 0, 0, liveDpr, 0, 0);
  ctx2d.clearRect(0, 0, W, H);

  if (liveState === 'home') {
    // Direct GPU texture blit of the baked 8-pigment rough impasto oil painting (zero 2MB CSS limit, true screen/optical skylight blending)
    if (bufferCanvas && bufferCanvas.width > 0 && bufferCanvas.height > 0 && typeof ctx2d.drawImage === 'function') {
      try { ctx2d.drawImage(bufferCanvas, 0, 0, W, H); } catch (e) {}
    }

    // 1. Living Mediterranean oblique studio skylight shafts sweeping slowly across the canvas
    var sweep = Math.sin(tSec * 0.22);
    var breath = 0.5 + 0.5 * Math.sin(tSec * 0.38 + 0.6);
    var beam1X = W * (0.28 + sweep * 0.14);
    var beam2X = W * (0.72 - sweep * 0.11);

    ctx2d.save();
    if (isDark) ctx2d.globalCompositeOperation = 'screen';

    // Primary warm cream-ochre diagonal shaft
    ctx2d.save();
    ctx2d.translate(beam1X, H * 0.12);
    ctx2d.rotate(-0.46 + Math.sin(tSec * 0.16) * 0.04);
    var shaft1W = Math.min(W * 0.36, 360);
    var shaft1 = ctx2d.createLinearGradient(-shaft1W, 0, shaft1W, 0);
    if (isDark) {
      shaft1.addColorStop(0, 'rgba(245, 239, 226, 0)');
      shaft1.addColorStop(0.45, 'rgba(242, 198, 90, ' + (0.032 + breath * 0.026).toFixed(3) + ')');
      shaft1.addColorStop(0.58, 'rgba(245, 239, 226, ' + (0.042 + breath * 0.028).toFixed(3) + ')');
      shaft1.addColorStop(1, 'rgba(160, 226, 192, 0)');
    } else {
      shaft1.addColorStop(0, 'rgba(255, 252, 244, 0)');
      shaft1.addColorStop(0.5, 'rgba(242, 198, 90, ' + (0.055 + breath * 0.038).toFixed(3) + ')');
      shaft1.addColorStop(1, 'rgba(255, 252, 244, 0)');
    }
    ctx2d.fillStyle = shaft1;
    ctx2d.fillRect(-shaft1W, -H * 0.5, shaft1W * 2, H * 1.6);
    ctx2d.restore();

    // Secondary soft sage-rose botanical counter-light
    ctx2d.save();
    ctx2d.translate(beam2X, H * 0.24);
    ctx2d.rotate(-0.52 - Math.sin(tSec * 0.19) * 0.03);
    var shaft2W = Math.min(W * 0.28, 280);
    var shaft2 = ctx2d.createLinearGradient(-shaft2W, 0, shaft2W, 0);
    if (isDark) {
      shaft2.addColorStop(0, 'rgba(160, 226, 192, 0)');
      shaft2.addColorStop(0.5, 'rgba(160, 226, 192, ' + (0.026 + (1 - breath) * 0.022).toFixed(3) + ')');
      shaft2.addColorStop(0.75, 'rgba(230, 88, 130, ' + (0.016 + breath * 0.014).toFixed(3) + ')');
      shaft2.addColorStop(1, 'rgba(160, 226, 192, 0)');
    } else {
      shaft2.addColorStop(0, 'rgba(110, 175, 142, 0)');
      shaft2.addColorStop(0.5, 'rgba(110, 175, 142, ' + (0.042 + (1 - breath) * 0.028).toFixed(3) + ')');
      shaft2.addColorStop(1, 'rgba(110, 175, 142, 0)');
    }
    ctx2d.fillStyle = shaft2;
    ctx2d.fillRect(-shaft2W, -H * 0.5, shaft2W * 2, H * 1.6);
    ctx2d.restore();

    // 2. Living specular crest gleams grazing across the thick impasto ridges
    for (var g = 0; g < liveGlints.length; g++) {
      var gl = liveGlints[g];
      var wave = 0.5 + 0.5 * Math.sin(tSec * gl.speed + gl.phase + (gl.x / Math.max(1, W)) * 2.4);
      var intensity = Math.pow(wave, 3);
      if (intensity < 0.06) continue;
      ctx2d.save();
      ctx2d.translate(gl.x, gl.y);
      ctx2d.rotate(gl.angle);
      var gAlpha = intensity * (isDark ? 0.26 : 0.18);
      var grad = ctx2d.createLinearGradient(-gl.len * 0.5, 0, gl.len * 0.5, 0);
      grad.addColorStop(0, rgbaOf(gl.rgb, 0));
      grad.addColorStop(0.5, rgbaOf(gl.rgb, gAlpha));
      grad.addColorStop(1, rgbaOf(gl.rgb, 0));
      ctx2d.strokeStyle = grad;
      ctx2d.lineWidth = gl.thick;
      ctx2d.lineCap = 'round';
      ctx2d.beginPath();
      ctx2d.moveTo(-gl.len * 0.5, 0);
      ctx2d.quadraticCurveTo(0, -gl.thick * 1.4, gl.len * 0.5, 0);
      ctx2d.stroke();
      ctx2d.restore();
    }

    // 3. Drifting sunlit atelier motes brightening softly inside skylight beams
    for (var i = 0; i < liveMotes.length; i++) {
      var m = liveMotes[i];
      var mx = ((m.x + m.vx * tSec + Math.sin(tSec * m.swayFreq + m.phase) * m.swayAmp) % W + W) % W;
      var my = ((m.y + m.vy * tSec) % H + H) % H;
      var distBeam = Math.min(Math.abs(mx - beam1X), Math.abs(mx - beam2X));
      var beamBoost = Math.max(0, 1 - distBeam / (W * 0.24));
      var pulse = 0.55 + 0.45 * Math.sin(tSec * 0.8 + m.phase);
      var ma = (m.alpha + beamBoost * 0.22) * pulse * (isDark ? 1 : 0.72);
      ctx2d.fillStyle = rgbaOf(m.rgb, ma);
      ctx2d.beginPath();
      ctx2d.arc(mx, my, m.r * (0.85 + beamBoost * 0.35), 0, Math.PI * 2);
      ctx2d.fill();
    }
    ctx2d.restore();
  } else {
    // Active Chat View: whisper-subtle breathing diagonal skylight along top edge + outer margin motes
    var cBreath = 0.5 + 0.5 * Math.sin(tSec * 0.36);
    var cShift = W * (0.48 + Math.sin(tSec * 0.18) * 0.10);
    ctx2d.save();
    ctx2d.translate(cShift, 0);
    ctx2d.scale(1, 0.24);
    var cr = Math.min(W * 0.44, 480);
    var cGrad = ctx2d.createRadialGradient(0, 0, 10, 0, 0, cr);
    if (isDark) {
      cGrad.addColorStop(0, 'rgba(160, 226, 192, ' + (0.028 + cBreath * 0.024).toFixed(3) + ')');
      cGrad.addColorStop(0.45, 'rgba(242, 198, 90, ' + (0.016 + cBreath * 0.014).toFixed(3) + ')');
      cGrad.addColorStop(0.78, 'rgba(230, 88, 130, ' + (0.008 + cBreath * 0.008).toFixed(3) + ')');
      cGrad.addColorStop(1, 'rgba(21, 26, 22, 0)');
    } else {
      cGrad.addColorStop(0, 'rgba(99, 158, 126, ' + (0.036 + cBreath * 0.024).toFixed(3) + ')');
      cGrad.addColorStop(0.5, 'rgba(242, 198, 90, ' + (0.022 + cBreath * 0.016).toFixed(3) + ')');
      cGrad.addColorStop(1, 'rgba(245, 247, 243, 0)');
    }
    ctx2d.fillStyle = cGrad;
    ctx2d.beginPath();
    ctx2d.arc(0, 0, cr, 0, Math.PI * 2);
    ctx2d.fill();
    ctx2d.restore();

    for (var j = 0; j < liveMotes.length; j++) {
      var cm = liveMotes[j];
      var cmx = cm.x + Math.sin(tSec * cm.swayFreq + cm.phase) * cm.swayAmp;
      var cmy = ((cm.y + cm.vy * tSec) % H + H) % H;
      var cma = cm.alpha * (0.5 + 0.5 * Math.sin(tSec * 0.6 + cm.phase)) * (isDark ? 1 : 0.65);
      ctx2d.fillStyle = rgbaOf(cm.rgb, cma);
      ctx2d.beginPath();
      ctx2d.arc(cmx, cmy, cm.r, 0, Math.PI * 2);
      ctx2d.fill();
    }
  }

  ctx2d.restore();
}

function scheduleNextLiveFrame() {
  if (!mounted || !liveRunning || !win || typeof win.requestAnimationFrame !== 'function') return;
  var ranSync = false;
  var returned = false;
  var id = win.requestAnimationFrame(function (ts) {
    if (!returned) {
      ranSync = true;
      return;
    }
    liveRafId = 0;
    runLiveFrame(ts);
  });
  returned = true;
  if (!ranSync) {
    liveRafId = id;
  }
}

function runLiveFrame(ts) {
  if (!mounted || !liveRunning) return;
  if (doc && doc.hidden) {
    stopLiveLoop();
    return;
  }
  var now = typeof ts === 'number' && ts > 0 ? ts : Date.now();
  if (!liveStartTs) liveStartTs = now;
  var minDelta = liveState === 'home' ? HOME_FRAME_MS : CHAT_FRAME_MS;
  if (!liveLastTs || now - liveLastTs >= minDelta) {
    liveLastTs = now;
    try {
      paintLiveAtelierFrame((now - liveStartTs) * 0.001);
    } catch (e) {}
  }
  scheduleNextLiveFrame();
}

function ensureLiveCanvas(mainTarget, state, stageW, stageH) {
  if (!doc || !mainTarget || typeof doc.createElement !== 'function' || typeof mainTarget.appendChild !== 'function') {
    teardownLiveCanvas();
    return;
  }
  if (isReducedMotion()) {
    teardownLiveCanvas();
    return;
  }

  if (!liveCanvas || liveCanvas.parentNode !== mainTarget) {
    if (liveCanvas && liveCanvas.parentNode) {
      try { liveCanvas.parentNode.removeChild(liveCanvas); } catch (e) {}
    }
    liveCanvas = doc.createElement('canvas');
    liveCanvas.id = LIVE_CANVAS_ID;
    liveCanvas.setAttribute('data-ag-scene-bg', '1');
    liveCanvas.setAttribute(LAYER_ATTR, 'true');
    liveCanvas.setAttribute('aria-hidden', 'true');
    liveCanvas.style.position = 'absolute';
    liveCanvas.style.inset = '0';
    liveCanvas.style.width = '100%';
    liveCanvas.style.height = '100%';
    liveCanvas.style.pointerEvents = 'none';
    liveCanvas.style.zIndex = '-1';
    try {
      mainTarget.appendChild(liveCanvas);
    } catch (e) {
      teardownLiveCanvas();
      return;
    }
    try {
      liveCtx = typeof liveCanvas.getContext === 'function' ? liveCanvas.getContext('2d') : null;
    } catch (e) {
      liveCtx = null;
    }
  }

  if (!liveCtx) {
    teardownLiveCanvas();
    return;
  }

  var nextDpr = Math.min(1.5, Math.max(1, (win && win.devicePixelRatio) || 1));
  var nextW = Math.max(1, Math.round(stageW));
  var nextH = Math.max(1, Math.round(stageH));
  if (liveStageW !== nextW || liveStageH !== nextH || liveDpr !== nextDpr) {
    liveStageW = nextW;
    liveStageH = nextH;
    liveDpr = nextDpr;
    liveCanvas.width = Math.max(1, Math.round(nextW * nextDpr));
    liveCanvas.height = Math.max(1, Math.round(nextH * nextDpr));
  }

  var changed = liveState !== state || liveMode !== currentThemeMode;
  liveState = state;
  liveMode = currentThemeMode;
  rebuildAtelierParticles(nextW, nextH, state);

  if (doc && doc.hidden) {
    stopLiveLoop();
    return;
  }

  if (!liveRunning || changed) {
    liveRunning = true;
    liveLastTs = 0;
    try {
      var elapsed = liveStartTs ? (Date.now() - liveStartTs) * 0.001 : 0;
      paintLiveAtelierFrame(elapsed);
    } catch (e) {}
    if (!liveRafId) {
      scheduleNextLiveFrame();
    }
  }
}

function syncLayout() {
  if (!mounted) return;

  var isBrowserHole = hasAnyBrowserHole();
  var isStudioOpen = isStudioVisible();

  if (isBrowserHole || isStudioOpen) {
    clearHomeArt();
    teardownLiveCanvas();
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
    teardownLiveCanvas();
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
    ensureLiveCanvas(nextTarget, 'home', stageRect.width, stageRect.height);
  } else {
    // Active Chat: clear full-canvas Home painting so Soft Tuscan Olive ground stays crisp, keep gentle ambient skylight & margin motes
    clearHomeArt();
    ensureLiveCanvas(nextTarget, 'chat', stageRect.width, stageRect.height);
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

function isSceneBgNode(n) {
  return Boolean(n && n.nodeType === 1 && typeof n.getAttribute === 'function' && n.getAttribute('data-ag-scene-bg') === '1');
}

function isOnlySceneBgMutation(rec) {
  if (!rec || rec.type !== 'childList') return false;
  var added = rec.addedNodes || [];
  var removed = rec.removedNodes || [];
  if (added.length === 0 && removed.length === 0) return false;
  for (var i = 0; i < added.length; i++) {
    if (!isSceneBgNode(added[i])) return false;
  }
  for (var j = 0; j < removed.length; j++) {
    if (!isSceneBgNode(removed[j])) return false;
  }
  return true;
}

function isIgnoredMutationTarget(node) {
  if (!node || node.nodeType !== 1) return false;
  if (isSceneBgNode(node)) return true;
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
    LEGACY_BEAM_ID,
    LIVE_CANVAS_ID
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
  teardownLiveCanvas();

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
  if (routeHandler && win && typeof win.removeEventListener === 'function') {
    try {
      win.removeEventListener('popstate', routeHandler);
      win.removeEventListener('agytheme:route-change', routeHandler);
    } catch (e) {}
  }
  routeHandler = null;
  if (visibilityHandler && doc && typeof doc.removeEventListener === 'function') {
    try { doc.removeEventListener('visibilitychange', visibilityHandler); } catch (e) {}
  }
  visibilityHandler = null;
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

  // Immediately bake & mount the Chat-View Composer Impasto Rim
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
    routeHandler = function () {
      scheduleSync();
    };
    win.addEventListener('popstate', routeHandler, { passive: true });
    win.addEventListener('agytheme:route-change', routeHandler, { passive: true });
  }

  if (doc && typeof doc.addEventListener === 'function') {
    visibilityHandler = function () {
      if (doc.hidden) {
        stopLiveLoop();
      } else {
        scheduleSync();
      }
    };
    doc.addEventListener('visibilitychange', visibilityHandler, { passive: true });
  }

  if (win && typeof win.matchMedia === 'function') {
    try {
      reducedMotionMql = win.matchMedia('(prefers-reduced-motion: reduce)');
      reducedMotionHandler = function () {
        scheduleSync();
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
          if (isOnlySceneBgMutation(rec)) continue;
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
