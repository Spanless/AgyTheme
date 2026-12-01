// 印象油画 (Monolith Impasto Atelier v8) runtime hook
// Plain function body compiled into THEME_HOOKS["monolith"] = function(ctx) { ... }
// 1. True Behind-UI Museum Impasto Oil Engine (--ag-home-art-bg on document.documentElement):
//    - Baked ONCE offscreen onto a 2x DPR buffer canvas -> bufferCanvas.toDataURL('image/png'),
//      applied as CSS background-image on [data-main-content-body] (physically behind EVERY UI layer).
//    - Layer 1: Full-canvas wet imprimatura oil underpainting washes (zero black voids or graph grid).
//    - Layer 2: 2,320 dense, overlapping curved multi-bristle impasto oil ribbons (zero tic-tac drop shadows).
//    - Layer 3: Ultra-subtle Belgian linen micro-weave (alpha <= 0.012).
//    - Layer 4: Organic museum gallery radial clearing vignette around center greeting (40%-58% Y)
//      and bottom composer landing zone (75%-95% Y) for effortless editorial legibility.
//    - Empty Home ONLY (isEmptyHome && !isBrowserHole && !isStudioOpen && !isCompact);
//      Active Chat / browser-hole / Studio / compact / unmount removes --ag-home-art-bg for a 100% spotless ground.
// 2. Sculpted Impasto Oil-Stroke Composer Crest (#ag-oil-composer-crest):
//    - 3 layered oil-paint strokes (Ultramarine, Cadmium Gold, Alizarin Crimson + Titanium ridge) on composer shoulder.
// 3. Hard invariants: ZERO fixed full-canvas DOM overlay, data-ag-scene-bg="true" on crest, pure canvas strokes, zero continuous rAF loops.

var SVG_NS = 'http://www.w3.org/2000/svg';
var LEGACY_STAGE_CANVAS_ID = 'ag-oil-stage-canvas';
var CREST_ID = 'ag-oil-composer-crest';
var LEGACY_HOME_STAGE_ID = 'ag-monolith-home-stage';
var LEGACY_SKYLIGHT_ID = 'ag-monolith-skylight';
var LEGACY_OVERLAY_ID = 'ag-monolith-overlay';
var LEGACY_BEAM_ID = 'ag-monolith-beam-layer';
var LAYER_ATTR = 'data-ag-monolith-layer';
var COMPACT_MIN_W = 420;
var COMPACT_MIN_H = 300;

var rootEl = (ctx && ctx.root) || (typeof document !== 'undefined' ? document.documentElement : null);
var doc = (rootEl && rootEl.ownerDocument) || (typeof document !== 'undefined' ? document : null);
var win = (doc && doc.defaultView) || (typeof window !== 'undefined' ? window : null);
var isPluginFrame = Boolean(
  (ctx && ctx.isPluginFrame) ||
  (rootEl && typeof rootEl.getAttribute === 'function' && rootEl.getAttribute('data-ag-page-type') === 'plugin')
);

var bufferCanvas = null;
var crestEl = null;
var targetEl = null;
var composerEl = null;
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

// Authentic Musée d'Orsay Nocturne & Giverny Dawn pigment tables ([R, G, B])
var PALETTES = {
  dark: {
    ground: '#0C0E14',
    groundRgb: [12, 14, 20],
    linenLight: 'rgba(248, 240, 224, 0.011)',
    linenDark: 'rgba(6, 8, 14, 0.012)',
    spec: [255, 248, 232],
    skyBase: [
      [15, 25, 52],
      [21, 36, 76],
      [28, 50, 102],
      [25, 42, 82],
      [34, 54, 108]
    ],
    skyMid: [
      [44, 88, 178],
      [78, 148, 255],
      [42, 82, 148],
      [74, 118, 208],
      [108, 92, 188]
    ],
    horizonWarm: [
      [182, 92, 62],
      [218, 132, 60],
      [242, 85, 71],
      [156, 78, 86]
    ],
    waterBase: [
      [13, 22, 44],
      [19, 35, 68],
      [26, 49, 92],
      [32, 60, 108]
    ],
    gold: [
      [245, 191, 62],
      [230, 162, 46],
      [252, 216, 116],
      [252, 238, 196]
    ],
    vermilion: [
      [242, 85, 71],
      [226, 68, 56],
      [242, 140, 56]
    ],
    crest: {
      shadow: 'rgba(4, 6, 12, 0.54)',
      blue: '#4E94FF',
      blueDeep: '#2556B8',
      gold: '#F5BF3E',
      goldDeep: '#C88D1E',
      red: '#F25547',
      redDeep: '#BF3124',
      ridge: '#FFFDF8'
    }
  },
  light: {
    ground: '#FAF8F4',
    groundRgb: [250, 248, 244],
    linenLight: 'rgba(255, 255, 255, 0.012)',
    linenDark: 'rgba(62, 54, 42, 0.011)',
    spec: [255, 253, 248],
    skyBase: [
      [222, 233, 246],
      [204, 222, 242],
      [238, 233, 222],
      [216, 228, 238],
      [242, 228, 214]
    ],
    skyMid: [
      [112, 162, 220],
      [78, 134, 212],
      [148, 178, 220],
      [166, 186, 182],
      [164, 154, 214]
    ],
    horizonWarm: [
      [234, 144, 118],
      [240, 178, 96],
      [224, 116, 102],
      [238, 196, 142]
    ],
    waterBase: [
      [214, 228, 240],
      [172, 198, 222],
      [194, 212, 208],
      [236, 226, 212]
    ],
    gold: [
      [236, 174, 66],
      [212, 139, 18],
      [246, 204, 112],
      [255, 248, 230]
    ],
    vermilion: [
      [217, 54, 41],
      [228, 106, 86],
      [217, 107, 22]
    ],
    crest: {
      shadow: 'rgba(38, 30, 20, 0.16)',
      blue: '#2563EB',
      blueDeep: '#1A48B2',
      gold: '#D48B12',
      goldDeep: '#A86B0A',
      red: '#D93629',
      redDeep: '#AB2318',
      ridge: '#FFFDF8'
    }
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
  var r = (c1[0] + (c2[0] - c1[0]) * t) | 0;
  var g = (c1[1] + (c2[1] - c1[1]) * t) | 0;
  var b = (c1[2] + (c2[2] - c1[2]) * t) | 0;
  return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha.toFixed(3) + ')';
}

function rgbaOf(rgb, alpha) {
  return 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + alpha.toFixed(3) + ')';
}

function getBody() {
  return (ctx && ctx.body) || (doc && doc.body) || null;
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

function applyReducedMotionState() {
  var reduced = isReducedMotion() ? 'true' : 'false';
  if (crestEl) crestEl.setAttribute('data-reduced-motion', reduced);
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

function findComposerBox() {
  if (!doc) return null;
  try {
    var el = typeof doc.getElementById === 'function'
      ? doc.getElementById('antigravity.agentSidePanelInputBox')
      : null;
    if (!el && typeof doc.querySelector === 'function') {
      el = doc.querySelector('[id="antigravity.agentSidePanelInputBox"], .surface-composer');
    }
    if (el && !hasBrowserHole(el) && isElementVisible(el)) return el;
  } catch (e) {}
  return null;
}

function hasOpenComposerPopup(box) {
  if (!box || typeof box.querySelector !== 'function') return false;
  try {
    var pop = box.querySelector('[role="listbox"], [role="menu"], [class*="bottom-full"]:not(:has([data-lexical-editor="true"]))');
    return Boolean(pop && isElementVisible(pop));
  } catch (e) {
    try {
      var fallback = box.querySelector('[role="listbox"], [role="menu"]');
      return Boolean(fallback && isElementVisible(fallback));
    } catch (e2) {
      return false;
    }
  }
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
  var cy = stageRect.height * 0.46;
  try {
    if (anchorEl && typeof anchorEl.getBoundingClientRect === 'function') {
      var r = anchorEl.getBoundingClientRect();
      if (r && r.width > 0 && r.height > 0) {
        var rawCx = r.left + r.width * 0.5 - stageRect.left;
        var rawCy = r.top + r.height * 0.5 - stageRect.top;
        cx = clamp(rawCx, stageRect.width * 0.30, stageRect.width * 0.70);
        cy = clamp(rawCy, stageRect.height * 0.34, stageRect.height * 0.58);
      }
    }
  } catch (e) {}
  return { cx: Math.round(cx), cy: Math.round(cy) };
}

// Analytical Musée d'Orsay flow field: swirling celestial eddies above + undulating Monet water below
function sampleFlowAngle(nx, ny) {
  // Primary celestial vortex (upper-right golden moon/star swirl)
  var dx1 = nx - 0.78;
  var dy1 = (ny - 0.22) * 0.78;
  var r1Sq = dx1 * dx1 + dy1 * dy1 + 0.011;
  var w1 = Math.exp(-r1Sq * 9.5);
  var vx1 = (-dy1 / Math.sqrt(r1Sq)) * 1.25;
  var vy1 = (dx1 / Math.sqrt(r1Sq)) * 1.25;

  // Counter-vortex (upper-left cerulean nebula swirl)
  var dx2 = nx - 0.19;
  var dy2 = (ny - 0.25) * 0.80;
  var r2Sq = dx2 * dx2 + dy2 * dy2 + 0.015;
  var w2 = Math.exp(-r2Sq * 8.0);
  var vx2 = (dy2 / Math.sqrt(r2Sq)) * 1.05;
  var vy2 = (-dx2 / Math.sqrt(r2Sq)) * 1.05;

  // Gentle lower-left atmospheric curl
  var dx3 = nx - 0.14;
  var dy3 = (ny - 0.54) * 0.85;
  var r3Sq = dx3 * dx3 + dy3 * dy3 + 0.022;
  var w3 = Math.exp(-r3Sq * 7.0);
  var vx3 = (-dy3 / Math.sqrt(r3Sq)) * 0.72;
  var vy3 = (dx3 / Math.sqrt(r3Sq)) * 0.72;

  // Sweeping Mistral sky wind ribbon connecting left and right vortices
  var windX = 0.94 + 0.24 * Math.cos(nx * 4.2 + ny * 2.4);
  var windY = 0.30 * Math.sin(nx * 5.2 - ny * 3.4) - 0.12 * Math.cos(nx * 2.6);

  var skyX = windX + vx1 * w1 * 1.75 + vx2 * w2 * 1.45 + vx3 * w3 * 0.85;
  var skyY = windY + vy1 * w1 * 1.75 + vy2 * w2 * 1.45 + vy3 * w3 * 0.85;
  var skyAngle = Math.atan2(skyY, skyX);

  // Shimmering horizontal Impressionist reflections below horizon (ny ~ 0.64)
  var waterAngle = 0.055 * Math.sin(nx * 12.0 + ny * 16.0) + 0.028 * Math.cos(nx * 6.8 - ny * 9.0);
  var blend = clamp((ny - 0.56) / 0.14, 0, 1);
  blend = blend * blend * (3 - 2 * blend);

  return skyAngle * (1 - blend) + waterAngle * blend;
}

// Helper: elliptical organic atmospheric oil wash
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
  g.fillRect(-1.1, -1.1, 2.2, 2.2);
  g.restore();
}

// Layer 1: Full-canvas rich wet imprimatura underpainting washes (0 black voids, 0 grid gaps)
function paintUnderpainting(g, w, h, themeMode, pal) {
  g.fillStyle = pal.ground;
  g.fillRect(0, 0, w, h);

  var baseGrad = g.createLinearGradient(0, 0, 0, h);
  if (themeMode === 'dark') {
    baseGrad.addColorStop(0, '#0D1632');
    baseGrad.addColorStop(0.24, '#152756');
    baseGrad.addColorStop(0.46, '#1E3364');
    baseGrad.addColorStop(0.60, '#2C2C46');
    baseGrad.addColorStop(0.72, '#172549');
    baseGrad.addColorStop(1, '#0C1222');
  } else {
    baseGrad.addColorStop(0, '#D7E5F5');
    baseGrad.addColorStop(0.26, '#E8EAF0');
    baseGrad.addColorStop(0.48, '#F3E9DC');
    baseGrad.addColorStop(0.60, '#F5E0D0');
    baseGrad.addColorStop(0.74, '#E0E9F1');
    baseGrad.addColorStop(1, '#EFECE3');
  }
  g.fillStyle = baseGrad;
  g.fillRect(0, 0, w, h);

  if (themeMode === 'dark') {
    // Upper-right luminous golden-ochre celestial swirl wash
    paintEllipticalWash(g, w * 0.78, h * 0.22, w * 0.36, h * 0.34, -0.22, [
      [0, 'rgba(248, 206, 98, 0.34)'],
      [0.26, 'rgba(232, 162, 52, 0.22)'],
      [0.58, 'rgba(72, 134, 240, 0.16)'],
      [1, 'rgba(12, 14, 20, 0)']
    ]);
    // Upper-left ultramarine & cobalt-violet atmospheric swirl wash
    paintEllipticalWash(g, w * 0.19, h * 0.25, w * 0.34, h * 0.32, 0.18, [
      [0, 'rgba(78, 148, 255, 0.30)'],
      [0.42, 'rgba(116, 98, 204, 0.18)'],
      [0.78, 'rgba(28, 52, 114, 0.12)'],
      [1, 'rgba(12, 14, 20, 0)']
    ]);
    // Sweeping upper Mistral cobalt sky band connecting swirls
    paintEllipticalWash(g, w * 0.48, h * 0.16, w * 0.46, h * 0.19, -0.08, [
      [0, 'rgba(64, 122, 228, 0.22)'],
      [0.55, 'rgba(92, 86, 174, 0.12)'],
      [1, 'rgba(12, 14, 20, 0)']
    ]);
    // Warm twilight horizon glow band (burnt sienna, alizarin dusk & cadmium ochre)
    paintEllipticalWash(g, w * 0.68, h * 0.60, w * 0.42, h * 0.14, 0, [
      [0, 'rgba(242, 140, 56, 0.20)'],
      [0.45, 'rgba(242, 85, 71, 0.15)'],
      [1, 'rgba(12, 14, 20, 0)']
    ]);
    paintEllipticalWash(g, w * 0.26, h * 0.62, w * 0.34, h * 0.13, 0, [
      [0, 'rgba(242, 85, 71, 0.14)'],
      [0.52, 'rgba(136, 96, 186, 0.12)'],
      [1, 'rgba(12, 14, 20, 0)']
    ]);
    // Deep cobalt & shimmering golden reflections below horizon
    paintEllipticalWash(g, w * 0.78, h * 0.82, w * 0.24, h * 0.22, 0, [
      [0, 'rgba(245, 191, 62, 0.18)'],
      [0.50, 'rgba(68, 128, 232, 0.14)'],
      [1, 'rgba(12, 14, 20, 0)']
    ]);
    paintEllipticalWash(g, w * 0.20, h * 0.84, w * 0.26, h * 0.20, 0, [
      [0, 'rgba(74, 134, 240, 0.20)'],
      [0.60, 'rgba(26, 48, 96, 0.12)'],
      [1, 'rgba(12, 14, 20, 0)']
    ]);
  } else {
    // Giverny Dawn: luminous morning sun golden-apricot glow upper-right
    paintEllipticalWash(g, w * 0.78, h * 0.21, w * 0.36, h * 0.34, -0.18, [
      [0, 'rgba(246, 198, 94, 0.36)'],
      [0.32, 'rgba(238, 154, 118, 0.22)'],
      [0.66, 'rgba(126, 174, 232, 0.14)'],
      [1, 'rgba(250, 248, 244, 0)']
    ]);
    // Giverny cerulean & soft lavender morning mist upper-left
    paintEllipticalWash(g, w * 0.19, h * 0.24, w * 0.34, h * 0.32, 0.16, [
      [0, 'rgba(104, 158, 224, 0.28)'],
      [0.46, 'rgba(156, 148, 214, 0.16)'],
      [1, 'rgba(250, 248, 244, 0)']
    ]);
    // Warm rose-gold Giverny dawn horizon mist
    paintEllipticalWash(g, w * 0.64, h * 0.59, w * 0.44, h * 0.14, 0, [
      [0, 'rgba(236, 180, 88, 0.22)'],
      [0.48, 'rgba(230, 126, 108, 0.16)'],
      [1, 'rgba(250, 248, 244, 0)']
    ]);
    paintEllipticalWash(g, w * 0.26, h * 0.61, w * 0.34, h * 0.13, 0, [
      [0, 'rgba(226, 134, 122, 0.16)'],
      [0.55, 'rgba(152, 166, 216, 0.12)'],
      [1, 'rgba(250, 248, 244, 0)']
    ]);
    // Lily-pond cerulean & warm gold shimmer below
    paintEllipticalWash(g, w * 0.78, h * 0.82, w * 0.26, h * 0.22, 0, [
      [0, 'rgba(236, 184, 84, 0.20)'],
      [0.55, 'rgba(116, 166, 220, 0.15)'],
      [1, 'rgba(250, 248, 244, 0)']
    ]);
    paintEllipticalWash(g, w * 0.20, h * 0.84, w * 0.28, h * 0.20, 0, [
      [0, 'rgba(108, 160, 220, 0.22)'],
      [0.62, 'rgba(176, 198, 204, 0.12)'],
      [1, 'rgba(250, 248, 244, 0)']
    ]);
  }
}

// Layer 2: Cohesive curved multi-bristle impasto oil ribbon (ZERO dark drop-shadow tic-tac pills!)
function paintOilRibbon(g, w, h, x0, y0, len, width, cMain, cMix, alpha, bristles, addHighlight, pal, rand) {
  var segLen = len / 3;
  var nx0 = clamp(x0 / w, 0, 1);
  var ny0 = clamp(y0 / h, 0, 1);
  var a0 = sampleFlowAngle(nx0, ny0) + (rand() - 0.5) * 0.13;

  var x1 = x0 + Math.cos(a0) * segLen;
  var y1 = y0 + Math.sin(a0) * segLen;
  var a1 = sampleFlowAngle(clamp(x1 / w, 0, 1), clamp(y1 / h, 0, 1)) + (rand() - 0.5) * 0.11;

  var x2 = x1 + Math.cos(a1) * segLen;
  var y2 = y1 + Math.sin(a1) * segLen;
  var a2 = sampleFlowAngle(clamp(x2 / w, 0, 1), clamp(y2 / h, 0, 1)) + (rand() - 0.5) * 0.11;

  var x3 = x2 + Math.cos(a2) * segLen;
  var y3 = y2 + Math.sin(a2) * segLen;

  // Smooth curve control midpoints & perpendicular brush normal
  var mx1 = (x1 + x2) * 0.5;
  var my1 = (y1 + y2) * 0.5;
  var avgAngle = Math.atan2(y3 - y0, x3 - x0);
  var perpX = -Math.sin(avgAngle);
  var perpY = Math.cos(avgAngle);
  var tanX = Math.cos(avgAngle);
  var tanY = Math.sin(avgAngle);

  // 1. Soft loaded wet-on-wet oil under-ribbon (butt cap avoids rounded tic-tac pill ends)
  g.lineCap = 'butt';
  g.strokeStyle = mixRgb(cMain, cMix, 0.30, alpha * 0.52);
  g.lineWidth = width * 0.96;
  g.beginPath();
  g.moveTo(x0, y0);
  g.quadraticCurveTo(x1, y1, mx1, my1);
  g.quadraticCurveTo(x2, y2, x3, y3);
  g.stroke();

  // 2. Feathered hog-hair bristle filaments with staggered tip overhangs
  var inv = bristles > 1 ? 1 / (bristles - 1) : 0;
  var bristleBaseW = Math.max(0.85, (width / bristles) * 1.24);
  for (var b = 0; b < bristles; b++) {
    var frac = bristles > 1 ? (b * inv - 0.5) : 0;
    var off = frac * width * 0.90 + (rand() - 0.5) * 0.6;
    var ox = perpX * off;
    var oy = perpY * off;
    // Slight feathering at brush entry/exit creates authentic tapered oil bristle tips
    var lead = (rand() - 0.45) * len * 0.14;
    var tail = (rand() - 0.45) * len * 0.16;
    var pull = clamp(0.45 + frac * 0.80 + (rand() - 0.5) * 0.36, 0, 1);
    var bAlpha = clamp(alpha * (0.56 + rand() * 0.42), 0.08, 0.88);
    g.strokeStyle = mixRgb(cMain, cMix, pull, bAlpha);
    g.lineWidth = bristleBaseW * (0.68 + rand() * 0.52);
    g.beginPath();
    g.moveTo(x0 + ox + tanX * lead, y0 + oy + tanY * lead);
    g.quadraticCurveTo(x1 + ox * 1.05, y1 + oy * 1.05, mx1 + ox, my1 + oy);
    g.quadraticCurveTo(x2 + ox * 0.96, y2 + oy * 0.96, x3 + ox + tanX * tail, y3 + oy + tanY * tail);
    g.stroke();
  }

  // 3. Delicate upper-left raking impasto specular highlight ridge (gallery lighting, zero harsh outline)
  if (addHighlight) {
    var dirSign = (perpX * -0.72 + perpY * -0.69) >= 0 ? 1 : -1;
    var ridgeOff = dirSign * width * 0.28;
    var rx = perpX * ridgeOff;
    var ry = perpY * ridgeOff;
    g.strokeStyle = mixRgb(cMain, pal.spec, 0.68, clamp(alpha * 0.34, 0.06, 0.42));
    g.lineWidth = Math.max(0.65, width * 0.14);
    g.beginPath();
    g.moveTo(x0 + rx + tanX * len * 0.08, y0 + ry + tanY * len * 0.08);
    g.quadraticCurveTo(x1 + rx, y1 + ry, mx1 + rx, my1 + ry);
    g.quadraticCurveTo(x2 + rx * 0.92, y2 + ry * 0.92, x3 + rx * 0.86 - tanX * len * 0.10, y3 + ry * 0.86 - tanY * len * 0.10);
    g.stroke();
  }
}

function pickPalettePair(nx, ny, pass, pal, rand) {
  var isWater = ny > 0.64;
  var isHorizon = ny >= 0.54 && ny <= 0.68;
  var nearVortex1 = Math.hypot(nx - 0.78, (ny - 0.22) * 0.82);
  var nearVortex2 = Math.hypot(nx - 0.19, (ny - 0.25) * 0.82);

  if (pass === 0) {
    // Pass 0: Broad ébauche oil sweeps knitting the underpainting
    if (isHorizon && rand() < 0.42) {
      return [pal.horizonWarm[(rand() * pal.horizonWarm.length) | 0], pal.skyBase[(rand() * pal.skyBase.length) | 0]];
    }
    var baseList = isWater ? pal.waterBase : pal.skyBase;
    var c0 = baseList[(rand() * baseList.length) | 0];
    var c1 = (nearVortex1 < 0.28 || nearVortex2 < 0.24) && rand() < 0.46
      ? pal.skyMid[(rand() * pal.skyMid.length) | 0]
      : baseList[(rand() * baseList.length) | 0];
    return [c0, c1];
  }

  if (pass === 1) {
    // Pass 1: Dense overlapping Impressionist midtone body ribbons
    if (isWater) {
      var reflectBand = Math.abs(nx - 0.78) < 0.15 || Math.abs(nx - 0.20) < 0.12;
      if (reflectBand && rand() < 0.36) {
        return [pal.gold[(rand() * 2) | 0], pal.skyMid[(rand() * pal.skyMid.length) | 0]];
      }
      if (Math.abs(nx - 0.60) < 0.12 && rand() < 0.20) {
        return [pal.horizonWarm[(rand() * pal.horizonWarm.length) | 0], pal.waterBase[(rand() * pal.waterBase.length) | 0]];
      }
      return [
        pal.waterBase[(rand() * pal.waterBase.length) | 0],
        pal.skyMid[(rand() * pal.skyMid.length) | 0]
      ];
    }
    if (isHorizon && rand() < 0.48) {
      return [pal.horizonWarm[(rand() * pal.horizonWarm.length) | 0], pal.gold[(rand() * 2) | 0]];
    }
    var roll = rand();
    if (nearVortex1 < 0.26 && roll < 0.50) {
      return [pal.gold[(rand() * pal.gold.length) | 0], pal.skyMid[(rand() * pal.skyMid.length) | 0]];
    }
    if (nearVortex2 < 0.24 && roll < 0.34) {
      return [pal.skyMid[(rand() * pal.skyMid.length) | 0], pal.gold[0]];
    }
    return [
      pal.skyMid[(rand() * pal.skyMid.length) | 0],
      pal.skyBase[(rand() * pal.skyBase.length) | 0]
    ];
  }

  // Pass 2: Expressive luminous impasto focal ribbons — Cadmium Gold, Alizarin Vermilion, Ultramarine & Titanium
  var r2 = rand();
  if (nearVortex1 < 0.24 && r2 < 0.72) {
    return [pal.gold[(rand() * pal.gold.length) | 0], pal.spec];
  }
  if (isWater && Math.abs(nx - 0.78) < 0.17 && r2 < 0.58) {
    return [pal.gold[(rand() * pal.gold.length) | 0], pal.skyMid[1]];
  }
  if (isHorizon && r2 < 0.46) {
    return [pal.vermilion[(rand() * pal.vermilion.length) | 0], pal.gold[0]];
  }
  if (r2 < 0.22) {
    return [pal.vermilion[(rand() * pal.vermilion.length) | 0], pal.gold[(rand() * 2) | 0]];
  }
  if (r2 < 0.54) {
    return [pal.gold[(rand() * 3) | 0], pal.skyMid[(rand() * pal.skyMid.length) | 0]];
  }
  return [pal.skyMid[(rand() * pal.skyMid.length) | 0], pal.spec];
}

// Layer 3: Ultra-subtle broken-thread Belgian linen weave (alpha <= 0.012, never a loud grid)
function paintLinenWeave(g, w, h, pal) {
  try {
    if (!doc || typeof doc.createElement !== 'function') return;
    var tile = doc.createElement('canvas');
    tile.width = 6;
    tile.height = 6;
    var tg = typeof tile.getContext === 'function' ? tile.getContext('2d') : null;
    if (!tg) return;
    tg.fillStyle = pal.linenLight;
    tg.fillRect(0, 1, 3, 1);
    tg.fillRect(3, 4, 3, 1);
    tg.fillRect(1, 0, 1, 3);
    tg.fillRect(4, 3, 1, 3);
    tg.fillStyle = pal.linenDark;
    tg.fillRect(3, 1, 2, 1);
    tg.fillRect(0, 4, 2, 1);
    tg.fillRect(1, 3, 1, 2);
    tg.fillRect(4, 0, 1, 2);
    var pat = g.createPattern(tile, 'repeat');
    if (pat) {
      g.fillStyle = pat;
      g.fillRect(0, 0, w, h);
    }
  } catch (e) {}
}

// Layer 4: Museum Gallery Radial Clearing Vignette (organic tonal quietening for hero greeting & solid composer)
function paintGalleryClearing(g, w, h, themeMode, pal, datum) {
  var rgb = pal.groundRgb;
  var cx = datum ? datum.cx : w * 0.5;
  var cy = datum ? datum.cy : h * 0.47;

  // 1. Center hero greeting clearing zone (40%-58% Y) — effortless editorial legibility
  var heroRx = Math.max(290, w * 0.37);
  var heroRy = Math.max(155, h * 0.23);
  var heroPeak = themeMode === 'dark' ? 0.80 : 0.82;
  paintEllipticalWash(g, cx, cy, heroRx, heroRy, 0, [
    [0, rgbaOf(rgb, heroPeak)],
    [0.42, rgbaOf(rgb, heroPeak * 0.74)],
    [0.74, rgbaOf(rgb, heroPeak * 0.30)],
    [1, rgbaOf(rgb, 0)]
  ]);

  // 2. Bottom composer landing zone (75%-95% Y) — grounds the 100% solid opaque gilt composer
  var compRx = Math.max(360, w * 0.46);
  var compRy = Math.max(125, h * 0.21);
  var compPeak = themeMode === 'dark' ? 0.76 : 0.78;
  paintEllipticalWash(g, w * 0.5, h * 0.87, compRx, compRy, 0, [
    [0, rgbaOf(rgb, compPeak)],
    [0.52, rgbaOf(rgb, compPeak * 0.56)],
    [0.82, rgbaOf(rgb, compPeak * 0.20)],
    [1, rgbaOf(rgb, 0)]
  ]);

  var bottomFade = g.createLinearGradient(0, h * 0.76, 0, h);
  bottomFade.addColorStop(0, rgbaOf(rgb, 0));
  bottomFade.addColorStop(1, rgbaOf(rgb, themeMode === 'dark' ? 0.46 : 0.50));
  g.fillStyle = bottomFade;
  g.fillRect(0, h * 0.76, w, h * 0.24);

  // 3. Soft gallery edge feather along left sidebar seam
  var leftFeather = g.createLinearGradient(0, 0, Math.min(84, w * 0.08), 0);
  leftFeather.addColorStop(0, rgbaOf(rgb, themeMode === 'dark' ? 0.36 : 0.32));
  leftFeather.addColorStop(1, rgbaOf(rgb, 0));
  g.fillStyle = leftFeather;
  g.fillRect(0, 0, Math.min(84, w * 0.08), h);
}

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
  var seed = themeMode === 'dark' ? 0x0C0E14A7 : 0xFAF8F4B3;
  var rand = mulberry32(seed);

  // Layer 1: Full-canvas wet imprimatura underpainting washes
  paintUnderpainting(g, w, h, themeMode, pal);

  // Layer 2: 2,320 dense, overlapping curved multi-bristle impasto oil ribbons
  g.lineJoin = 'round';
  var scale = clamp(Math.min(w, h) / 880, 0.76, 1.36);
  var dcx = datum ? datum.cx / Math.max(1, w) : 0.5;
  var dcy = datum ? datum.cy / Math.max(1, h) : 0.47;

  var passes = [
    { count: 620, lenMin: 56, lenMax: 112, wMin: 15, wMax: 28, alphaMin: 0.24, alphaMax: 0.42, bMin: 3, bMax: 4, hi: false },
    { count: 1120, lenMin: 34, lenMax: 74, wMin: 8.5, wMax: 17.5, alphaMin: 0.34, alphaMax: 0.58, bMin: 5, bMax: 7, hi: true },
    { count: 580, lenMin: 22, lenMax: 48, wMin: 4.8, wMax: 10.2, alphaMin: 0.42, alphaMax: 0.74, bMin: 4, bMax: 6, hi: true }
  ];

  for (var p = 0; p < passes.length; p++) {
    var spec = passes[p];
    for (var i = 0; i < spec.count; i++) {
      var nx = rand() * 1.08 - 0.04;
      var ny = rand() * 1.08 - 0.04;

      // Gently reduce high-contrast focal impasto directly behind hero greeting text while keeping rich brushwork across the entire frame
      var cdx = (nx - dcx) * 0.92;
      var cdy = (ny - dcy) * 1.25;
      var cDist = Math.sqrt(cdx * cdx + cdy * cdy);
      if (p === 2 && cDist < 0.20 && rand() < 0.68) continue;

      var x0 = nx * w;
      var y0 = ny * h;
      var len = (spec.lenMin + rand() * (spec.lenMax - spec.lenMin)) * scale;
      var sw = (spec.wMin + rand() * (spec.wMax - spec.wMin)) * scale;
      var alpha = spec.alphaMin + rand() * (spec.alphaMax - spec.alphaMin);
      if (themeMode === 'light') alpha *= 0.84;
      if (cDist < 0.24) alpha *= 0.62 + (cDist / 0.24) * 0.38;
      var bristles = spec.bMin + ((rand() * (spec.bMax - spec.bMin + 1)) | 0);
      var pair = pickPalettePair(clamp(nx, 0, 1), clamp(ny, 0, 1), p, pal, rand);

      paintOilRibbon(g, w, h, x0, y0, len, sw, pair[0], pair[1], alpha, bristles, spec.hi && rand() < 0.65, pal, rand);
    }
  }

  // Layer 3: Ultra-subtle Belgian linen canvas weave (alpha <= 0.012)
  paintLinenWeave(g, w, h, pal);

  // Layer 4: Organic museum gallery radial clearing vignette around center greeting & composer landing zone
  paintGalleryClearing(g, w, h, themeMode, pal, datum);

  try {
    return bufferCanvas.toDataURL('image/png') || '';
  } catch (e) {
    return '';
  }
}

function svgEl(tag, attrs) {
  var node = typeof doc.createElementNS === 'function'
    ? doc.createElementNS(SVG_NS, tag)
    : doc.createElement(tag);
  if (attrs) {
    var keys = Object.keys(attrs);
    for (var i = 0; i < keys.length; i++) {
      node.setAttribute(keys[i], String(attrs[keys[i]]));
    }
  }
  return node;
}

function populateCrestSvg(svg, mode) {
  while (svg.firstChild) {
    svg.removeChild(svg.firstChild);
  }
  var c = (mode === 'dark' ? PALETTES.dark : PALETTES.light).crest;

  // Cast drop shadow under the 3 layered impasto paint strokes
  svg.appendChild(svgEl('path', {
    d: 'M7 16.4 C19 10.2 35 12.6 49 14.2 C58 15.2 66 12.8 73 10.6',
    fill: 'none',
    stroke: c.shadow,
    'stroke-width': '6.2',
    'stroke-linecap': 'round'
  }));

  // Stroke 1: Sweeping Ultramarine base impasto ribbon + white specular ridge
  svg.appendChild(svgEl('path', {
    d: 'M6 15.2 C17 9.4 30 10.4 41 13.4 C46 14.8 51 14.8 55 13.6',
    fill: 'none',
    stroke: c.blueDeep,
    'stroke-width': '6.2',
    'stroke-linecap': 'round'
  }));
  svg.appendChild(svgEl('path', {
    d: 'M6.5 14.6 C17.5 9.0 30 10.1 40.8 13.0 C45.8 14.3 50.6 14.3 54.4 13.2',
    fill: 'none',
    stroke: c.blue,
    'stroke-width': '4.4',
    'stroke-linecap': 'round'
  }));
  svg.appendChild(svgEl('path', {
    d: 'M8.5 13.2 C18.5 8.6 29.8 9.6 39.8 12.0',
    fill: 'none',
    stroke: c.ridge,
    'stroke-width': '1.05',
    'stroke-linecap': 'round',
    'stroke-opacity': '0.62'
  }));

  // Stroke 2: Cadmium Gold overlapping mid-stroke with highlight ridge
  svg.appendChild(svgEl('path', {
    d: 'M24 13.2 C35 7.4 47 7.8 59 11.4 C62.5 12.4 65.5 12.2 68 11.2',
    fill: 'none',
    stroke: c.goldDeep,
    'stroke-width': '5.8',
    'stroke-linecap': 'round'
  }));
  svg.appendChild(svgEl('path', {
    d: 'M24.6 12.6 C35.2 7.0 47.0 7.4 58.6 10.8 C62.0 11.8 64.8 11.6 67.2 10.7',
    fill: 'none',
    stroke: c.gold,
    'stroke-width': '4.1',
    'stroke-linecap': 'round'
  }));
  svg.appendChild(svgEl('path', {
    d: 'M26.5 11.2 C36.2 6.6 46.8 7.0 57.2 9.8',
    fill: 'none',
    stroke: c.ridge,
    'stroke-width': '1.1',
    'stroke-linecap': 'round',
    'stroke-opacity': '0.74'
  }));

  // Stroke 3: Alizarin Crimson sculpted palette-knife crest stroke + titanium ridge
  svg.appendChild(svgEl('path', {
    d: 'M46 11.8 C54 6.6 63 6.2 72.5 8.6',
    fill: 'none',
    stroke: c.redDeep,
    'stroke-width': '5.2',
    'stroke-linecap': 'round'
  }));
  svg.appendChild(svgEl('path', {
    d: 'M46.5 11.2 C54.2 6.2 63.0 5.9 72.0 8.1',
    fill: 'none',
    stroke: c.red,
    'stroke-width': '3.6',
    'stroke-linecap': 'round'
  }));
  svg.appendChild(svgEl('path', {
    d: 'M48.5 9.8 C55.2 5.9 62.6 5.6 70.2 7.3',
    fill: 'none',
    stroke: c.ridge,
    'stroke-width': '1.05',
    'stroke-linecap': 'round',
    'stroke-opacity': '0.78'
  }));
}

function buildComposerCrest(mode) {
  var wrap = doc.createElement('div');
  wrap.id = CREST_ID;
  wrap.setAttribute(LAYER_ATTR, 'true');
  wrap.setAttribute('data-ag-scene-bg', 'true');
  wrap.setAttribute('aria-hidden', 'true');
  wrap.setAttribute('data-theme-mode', mode === 'dark' ? 'dark' : 'light');
  wrap.setAttribute('data-visible', 'false');

  var svg = svgEl('svg', {
    width: '78',
    height: '22',
    viewBox: '0 0 78 22',
    'data-ag-scene-bg': 'true',
    'aria-hidden': 'true',
    focusable: 'false'
  });
  populateCrestSvg(svg, mode);
  wrap.appendChild(svg);
  return wrap;
}

function rebindObserved(nextTarget, nextComposer) {
  if (resizeObs) {
    if (targetEl && targetEl !== nextTarget) {
      try { resizeObs.unobserve(targetEl); } catch (e) {}
    }
    if (composerEl && composerEl !== nextComposer) {
      try { resizeObs.unobserve(composerEl); } catch (e) {}
    }
  }
  targetEl = nextTarget;
  composerEl = nextComposer;
  if (resizeObs) {
    if (targetEl) {
      try { resizeObs.observe(targetEl); } catch (e) {}
    }
    if (composerEl) {
      try { resizeObs.observe(composerEl); } catch (e) {}
    }
  }
}

function syncComposerCrest(box, isCompact) {
  if (!crestEl) return;
  if (isCompact || !box || !box.isConnected || hasOpenComposerPopup(box)) {
    crestEl.setAttribute('data-visible', 'false');
    return;
  }
  try {
    var r = typeof box.getBoundingClientRect === 'function' ? box.getBoundingClientRect() : null;
    if (!r || r.width < 180 || r.height < 28 || r.top < 16) {
      crestEl.setAttribute('data-visible', 'false');
      return;
    }
    crestEl.style.display = '';
    crestEl.style.left = Math.round(r.right - 92) + 'px';
    crestEl.style.top = Math.round(r.top - 11) + 'px';
    crestEl.setAttribute('data-visible', 'true');
  } catch (e) {
    crestEl.setAttribute('data-visible', 'false');
  }
}

function syncLayout() {
  if (!mounted) return;

  var isBrowserHole = hasAnyBrowserHole();
  var isStudioOpen = isStudioVisible();

  if (isBrowserHole || isStudioOpen) {
    clearHomeArt();
    if (crestEl) {
      crestEl.style.display = 'none';
      crestEl.setAttribute('data-visible', 'false');
    }
    lastIsHome = false;
    return;
  }

  var nextTarget = targetEl && targetEl.isConnected && !hasBrowserHole(targetEl)
    ? targetEl
    : findMainContentTarget();
  var nextComposer = findComposerBox();
  rebindObserved(nextTarget, nextComposer);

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
    syncComposerCrest(null, true);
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
    // Active Chat: 100% spotless solid reading ground (zero background oil behind conversation text!)
    clearHomeArt();
  }

  syncComposerCrest(nextComposer, false);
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
  if (node === crestEl) return true;
  if (typeof node.closest === 'function') {
    var selector =
      '#' + CREST_ID +
      ', [data-lexical-editor="true"]' +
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
    CREST_ID,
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
  composerEl = null;
  bufferCanvas = null;

  if (crestEl && crestEl.parentNode) {
    try { crestEl.parentNode.removeChild(crestEl); } catch (e) {}
  }
  crestEl = null;

  clearHomeArt();
  removeStaleLayers();
}

function mount() {
  unmount();
  if (!doc || isPluginFrame) return;
  var body = getBody();
  if (!body) return;

  mounted = true;
  currentThemeMode = resolveThemeMode(ctx && ctx.mode);

  crestEl = buildComposerCrest(currentThemeMode);
  applyReducedMotionState();
  body.appendChild(crestEl);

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
        applyReducedMotionState();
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
  if (crestEl) {
    crestEl.setAttribute('data-theme-mode', nextMode);
    var svg = crestEl.firstChild;
    if (svg && svg.tagName && svg.tagName.toLowerCase() === 'svg') {
      populateCrestSvg(svg, nextMode);
    }
  }
  scheduleSync();
}

return {
  mount: mount,
  update: update,
  unmount: unmount
};
