// 印象油画 (Monolith Impasto Atelier v6) runtime hook
// Plain function body compiled into THEME_HOOKS["monolith"] = function(ctx) { ... }
// 1. Procedural Multi-Bristle Impasto Oil Painting Engine (#ag-oil-stage-canvas):
//    - Baked ONCE offscreen per resize/mode onto a 2x DPR canvas (0% continuous CPU, <80ms deterministic Mulberry32 render).
//    - Analytical celestial-swirl + horizontal shimmering-water flow field, 5-11 hog-hair bristle filaments per stroke,
//      wet-on-wet mixed museum pigments, bottom-right cast paint shadow, upper-left raking specular highlight ridge & Belgian linen weave.
//    - Empty Home Screen (data-mode="home"): Full 1,670-stroke impasto masterpiece with subtle radial center softening.
//    - Active Chat Mode (data-mode="chat"): Restrained top-edge gallery frieze (top 22% only, smoothly dissolving to 100% spotless ground).
// 2. Sculpted Impasto Oil-Stroke Composer Crest (#ag-oil-composer-crest):
//    - 3 layered oil-paint strokes (Ultramarine, Cadmium Gold, Alizarin Vermilion + Titanium highlight ridges) on composer top-right shoulder.
// 3. Hard invariants: data-ag-scene-bg="true" on all injected nodes, strictly hidden on browser-hole & Studio, pure canvas strokes only.

var SVG_NS = 'http://www.w3.org/2000/svg';
var CANVAS_ID = 'ag-oil-stage-canvas';
var CREST_ID = 'ag-oil-composer-crest';
var LEGACY_HOME_STAGE_ID = 'ag-monolith-home-stage';
var LEGACY_SKYLIGHT_ID = 'ag-monolith-skylight';
var LEGACY_OVERLAY_ID = 'ag-monolith-overlay';
var LEGACY_BEAM_ID = 'ag-monolith-beam-layer';
var LAYER_ATTR = 'data-ag-monolith-layer';
var COMPACT_MIN_W = 420;
var COMPACT_MIN_H = 300;
var CHAT_FRIEZE_RATIO = 0.22;

var rootEl = (ctx && ctx.root) || (typeof document !== 'undefined' ? document.documentElement : null);
var doc = (rootEl && rootEl.ownerDocument) || (typeof document !== 'undefined' ? document : null);
var win = (doc && doc.defaultView) || (typeof window !== 'undefined' ? window : null);
var isPluginFrame = Boolean(
  (ctx && ctx.isPluginFrame) ||
  (rootEl && typeof rootEl.getAttribute === 'function' && rootEl.getAttribute('data-ag-page-type') === 'plugin')
);

var stageCanvas = null;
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

// Authentic Musée d'Orsay Nocturne & Giverny Dawn pigment tables ([R, G, B])
var PALETTES = {
  dark: {
    ground: '#0D0F14',
    linenLight: 'rgba(246, 226, 184, 0.026)',
    linenDark: 'rgba(4, 6, 12, 0.05)',
    shadow: 'rgba(4, 5, 11, 0.38)',
    spec: [252, 245, 228],
    skyBase: [
      [16, 24, 46],
      [21, 34, 68],
      [28, 48, 96],
      [24, 40, 74],
      [35, 56, 108]
    ],
    skyMid: [
      [38, 76, 158],
      [56, 112, 210],
      [34, 72, 118],
      [62, 100, 178],
      [54, 50, 104]
    ],
    waterBase: [
      [14, 21, 38],
      [20, 34, 62],
      [26, 48, 82],
      [30, 56, 94]
    ],
    gold: [
      [242, 184, 75],
      [226, 158, 52],
      [248, 210, 122],
      [246, 236, 212]
    ],
    vermilion: [
      [235, 76, 62],
      [216, 62, 52],
      [244, 112, 78]
    ],
    crest: {
      shadow: 'rgba(4, 6, 12, 0.56)',
      blue: '#3A74DF',
      blueDeep: '#234C9E',
      gold: '#F2B84B',
      goldDeep: '#C98A28',
      red: '#EB4C3E',
      redDeep: '#B93125',
      ridge: '#FFF8E8'
    }
  },
  light: {
    ground: '#FAF8F4',
    linenLight: 'rgba(255, 255, 255, 0.40)',
    linenDark: 'rgba(136, 122, 98, 0.042)',
    shadow: 'rgba(54, 44, 30, 0.14)',
    spec: [255, 253, 246],
    skyBase: [
      [234, 239, 246],
      [216, 229, 244],
      [242, 236, 224],
      [224, 234, 240],
      [244, 232, 216]
    ],
    skyMid: [
      [108, 158, 212],
      [82, 134, 202],
      [148, 176, 214],
      [158, 182, 176],
      [172, 168, 208]
    ],
    waterBase: [
      [218, 230, 240],
      [172, 198, 218],
      [196, 210, 206],
      [236, 228, 214]
    ],
    gold: [
      [232, 168, 72],
      [212, 143, 24],
      [244, 202, 118],
      [255, 250, 238]
    ],
    vermilion: [
      [220, 59, 46],
      [226, 102, 88],
      [238, 138, 104]
    ],
    crest: {
      shadow: 'rgba(38, 30, 20, 0.18)',
      blue: '#2E6BD8',
      blueDeep: '#1E4EA8',
      gold: '#DFA028',
      goldDeep: '#B57B14',
      red: '#DC3B2E',
      redDeep: '#AE281E',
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
  if (stageCanvas) stageCanvas.setAttribute('data-reduced-motion', reduced);
  if (crestEl) crestEl.setAttribute('data-reduced-motion', reduced);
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
      var turn = scope.querySelector('[data-testid="user-message-content"], .agy-user-bubble, [data-markdown-root]');
      if (turn && isElementVisible(turn)) return true;
    }
  } catch (e) {}
  return false;
}

function findHomeDatumPosition(anchorEl, stageRect) {
  var cx = stageRect.width * 0.5;
  var cy = stageRect.height * 0.40;
  try {
    if (anchorEl && typeof anchorEl.getBoundingClientRect === 'function') {
      var r = anchorEl.getBoundingClientRect();
      if (r && r.width > 0 && r.height > 0) {
        var rawCx = r.left + r.width * 0.5 - stageRect.left;
        var rawCy = r.top + r.height * 0.5 - stageRect.top;
        cx = clamp(rawCx, stageRect.width * 0.28, stageRect.width * 0.72);
        cy = clamp(rawCy, stageRect.height * 0.24, stageRect.height * 0.54);
      }
    }
  } catch (e) {}
  return { cx: Math.round(cx), cy: Math.round(cy) };
}

// Analytical Musée d'Orsay flow field: swirling celestial eddies above + shimmering Monet water below
function sampleFlowAngle(nx, ny, sceneMode) {
  if (sceneMode === 'chat') {
    // Graceful horizontal gallery frieze current across the top band
    return (
      0.11 * Math.sin(nx * 6.8 + ny * 3.4) -
      0.07 * Math.cos(nx * 11.2 - ny * 8.0) +
      0.04 * Math.sin((nx - 0.5) * 4.0)
    );
  }

  // Primary celestial vortex (upper-right moon/star swirl) + counter-vortex (upper-left)
  var dx1 = nx - 0.76;
  var dy1 = (ny - 0.24) * 0.78;
  var r1Sq = dx1 * dx1 + dy1 * dy1 + 0.012;
  var w1 = Math.exp(-r1Sq * 10.5);
  var vx1 = -dy1 / Math.sqrt(r1Sq) * 1.15;
  var vy1 = dx1 / Math.sqrt(r1Sq) * 1.15;

  var dx2 = nx - 0.22;
  var dy2 = (ny - 0.28) * 0.82;
  var r2Sq = dx2 * dx2 + dy2 * dy2 + 0.016;
  var w2 = Math.exp(-r2Sq * 8.5);
  var vx2 = dy2 / Math.sqrt(r2Sq) * 0.95;
  var vy2 = -dx2 / Math.sqrt(r2Sq) * 0.95;

  // Sweeping Mistral sky wind ribbon linking both swirls
  var windX = 0.92 + 0.26 * Math.cos(nx * 4.4 + ny * 2.5);
  var windY = 0.34 * Math.sin(nx * 5.6 - ny * 3.8) - 0.14 * Math.cos(nx * 2.8);

  var skyX = windX + vx1 * w1 * 1.65 + vx2 * w2 * 1.35;
  var skyY = windY + vy1 * w1 * 1.65 + vy2 * w2 * 1.35;
  var skyAngle = Math.atan2(skyY, skyX);

  // Shimmering horizontal Impressionist water below horizon (ny ~ 0.64)
  var waterAngle = 0.06 * Math.sin(nx * 14.0 + ny * 18.0) + 0.03 * Math.cos(nx * 7.5);
  var blend = clamp((ny - 0.56) / 0.16, 0, 1);
  // Smoothstep blend from celestial swirls into tranquil horizontal water
  blend = blend * blend * (3 - 2 * blend);

  return skyAngle * (1 - blend) + waterAngle * blend;
}

// Subtle Belgian linen canvas weave (fast procedural pattern)
function paintLinenWeave(g, w, h, pal, maxY) {
  try {
    if (!doc || typeof doc.createElement !== 'function') return;
    var tile = doc.createElement('canvas');
    tile.width = 10;
    tile.height = 10;
    var tg = typeof tile.getContext === 'function' ? tile.getContext('2d') : null;
    if (!tg) return;
    tg.fillStyle = pal.linenLight;
    tg.fillRect(0, 1, 10, 1);
    tg.fillRect(1, 0, 1, 10);
    tg.fillRect(0, 6, 10, 1);
    tg.fillRect(6, 0, 1, 10);
    tg.fillStyle = pal.linenDark;
    tg.fillRect(0, 3, 10, 1);
    tg.fillRect(3, 0, 1, 10);
    tg.fillRect(0, 8, 10, 1);
    tg.fillRect(8, 0, 1, 10);
    var pat = g.createPattern(tile, 'repeat');
    if (pat) {
      g.fillStyle = pat;
      g.fillRect(0, 0, w, maxY);
    }
  } catch (e) {}
}

// Single multi-bristle impasto oil stroke: cast shadow + base paste + 5-11 hog-hair bristles + raking specular ridge
function paintImpastoStroke(g, x0, y0, len, width, angle0, angle1, cMain, cMix, alpha, bristles, pal, rand) {
  var halfLen = len * 0.5;
  var xm = x0 + Math.cos(angle0) * halfLen;
  var ym = y0 + Math.sin(angle0) * halfLen;
  var x1 = xm + Math.cos(angle1) * halfLen;
  var y1 = ym + Math.sin(angle1) * halfLen;

  var midAngle = (angle0 + angle1) * 0.5;
  var perpX = -Math.sin(midAngle);
  var perpY = Math.cos(midAngle);

  // 1. Bottom-right cast impasto paint shadow (gallery light from upper-left)
  var shOff = Math.max(0.85, width * 0.16);
  g.strokeStyle = pal.shadow;
  g.lineWidth = width * 0.94;
  g.beginPath();
  g.moveTo(x0 + shOff * 0.9, y0 + shOff * 1.25);
  g.quadraticCurveTo(xm + shOff * 0.9, ym + shOff * 1.25, x1 + shOff * 0.9, y1 + shOff * 1.25);
  g.stroke();

  // 2. Loaded oil-paint under-body
  g.strokeStyle = mixRgb(cMain, cMix, 0.25, alpha * 0.72);
  g.lineWidth = width * 0.96;
  g.beginPath();
  g.moveTo(x0, y0);
  g.quadraticCurveTo(xm, ym, x1, y1);
  g.stroke();

  // 3. 5-11 individual hog-hair bristle filaments with wet-on-wet pigment variation
  var inv = bristles > 1 ? 1 / (bristles - 1) : 0;
  var bristleBaseW = Math.max(0.72, (width / bristles) * 1.18);
  for (var b = 0; b < bristles; b++) {
    var frac = bristles > 1 ? (b * inv - 0.5) : 0;
    var off = frac * width * 0.88 + (rand() - 0.5) * 0.55;
    var ox = perpX * off;
    var oy = perpY * off;
    // Slight bristle taper and wet-on-wet pigment pull across the brush width
    var pull = clamp(0.5 + frac * 0.75 + (rand() - 0.5) * 0.35, 0, 1);
    var bAlpha = clamp(alpha * (0.64 + rand() * 0.36), 0.12, 0.95);
    g.strokeStyle = mixRgb(cMain, cMix, pull, bAlpha);
    g.lineWidth = bristleBaseW * (0.72 + rand() * 0.48);
    g.beginPath();
    g.moveTo(x0 + ox, y0 + oy);
    g.quadraticCurveTo(xm + ox * 1.06, ym + oy * 1.06, x1 + ox * 0.92, y1 + oy * 0.92);
    g.stroke();
  }

  // 4. Upper-left raking gallery specular highlight ridge along impasto crest
  var dirSign = (perpX * -0.72 + perpY * -0.69) >= 0 ? 1 : -1;
  var ridgeOff = dirSign * width * 0.31;
  var rx = perpX * ridgeOff;
  var ry = perpY * ridgeOff;
  g.strokeStyle = mixRgb(cMain, pal.spec, 0.72, clamp(alpha * 0.46, 0.08, 0.52));
  g.lineWidth = Math.max(0.65, width * 0.15);
  g.beginPath();
  g.moveTo(x0 + rx, y0 + ry);
  g.quadraticCurveTo(xm + rx, ym + ry, x1 + rx * 0.88, y1 + ry * 0.88);
  g.stroke();
}

function pickPalettePair(nx, ny, pass, pal, rand, sceneMode) {
  var isWater = sceneMode === 'home' && ny > 0.62;
  var nearVortex1 = Math.hypot(nx - 0.76, (ny - 0.24) * 0.82);
  var nearVortex2 = Math.hypot(nx - 0.22, (ny - 0.28) * 0.82);

  if (pass === 0) {
    // Pass 0: Ébauche foundation strokes
    var baseList = isWater ? pal.waterBase : pal.skyBase;
    var c0 = baseList[(rand() * baseList.length) | 0];
    var c1 = (nearVortex1 < 0.26 || nearVortex2 < 0.22) && rand() < 0.38
      ? pal.skyMid[(rand() * pal.skyMid.length) | 0]
      : baseList[(rand() * baseList.length) | 0];
    return [c0, c1];
  }

  if (pass === 1) {
    // Pass 1: Rich Impressionist midtone body strokes
    if (isWater) {
      var reflectBand = Math.abs(nx - 0.76) < 0.13 || Math.abs(nx - 0.24) < 0.10;
      if (reflectBand && rand() < 0.34) {
        return [pal.gold[(rand() * 2) | 0], pal.skyMid[(rand() * pal.skyMid.length) | 0]];
      }
      if (Math.abs(nx - 0.56) < 0.10 && rand() < 0.18) {
        return [pal.vermilion[0], pal.waterBase[(rand() * pal.waterBase.length) | 0]];
      }
      return [
        pal.waterBase[(rand() * pal.waterBase.length) | 0],
        pal.skyMid[(rand() * pal.skyMid.length) | 0]
      ];
    }
    var roll = rand();
    if (nearVortex1 < 0.22 && roll < 0.44) {
      return [pal.gold[(rand() * pal.gold.length) | 0], pal.skyMid[(rand() * pal.skyMid.length) | 0]];
    }
    if (nearVortex2 < 0.20 && roll < 0.30) {
      return [pal.skyMid[(rand() * pal.skyMid.length) | 0], pal.gold[0]];
    }
    return [
      pal.skyMid[(rand() * pal.skyMid.length) | 0],
      pal.skyBase[(rand() * pal.skyBase.length) | 0]
    ];
  }

  // Pass 2: Sculptural impasto focal highlights — Cadmium Gold, Alizarin Vermilion & Titanium Cream
  var r2 = rand();
  if (nearVortex1 < 0.19 && r2 < 0.68) {
    return [pal.gold[(rand() * pal.gold.length) | 0], pal.spec];
  }
  if ((isWater && Math.abs(nx - 0.76) < 0.15 && r2 < 0.56) || (sceneMode === 'chat' && nx > 0.58 && r2 < 0.42)) {
    return [pal.gold[(rand() * pal.gold.length) | 0], pal.skyMid[1]];
  }
  if (r2 < 0.24) {
    // Curated Alizarin Vermilion painterly accents
    return [pal.vermilion[(rand() * pal.vermilion.length) | 0], pal.gold[0]];
  }
  if (r2 < 0.56) {
    return [pal.gold[(rand() * 3) | 0], pal.skyMid[(rand() * pal.skyMid.length) | 0]];
  }
  return [pal.skyMid[(rand() * pal.skyMid.length) | 0], pal.spec];
}

function bakeOilPainting(w, h, dpr, themeMode, sceneMode, datum) {
  if (!stageCanvas || typeof stageCanvas.getContext !== 'function') return;
  var visCtx = stageCanvas.getContext('2d');
  if (!visCtx) return;

  var isChat = sceneMode === 'chat';
  var renderH = isChat ? Math.max(72, Math.round(h * CHAT_FRIEZE_RATIO)) : h;
  var pixW = Math.max(1, Math.round(w * dpr));
  var pixH = Math.max(1, Math.round(renderH * dpr));

  if (!bufferCanvas && doc && typeof doc.createElement === 'function') {
    bufferCanvas = doc.createElement('canvas');
  }
  var targetCanvas = bufferCanvas || stageCanvas;
  var g = typeof targetCanvas.getContext === 'function' ? targetCanvas.getContext('2d') : visCtx;
  if (!g) return;

  targetCanvas.width = pixW;
  targetCanvas.height = pixH;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, renderH);

  var pal = themeMode === 'dark' ? PALETTES.dark : PALETTES.light;
  var seed = (themeMode === 'dark' ? 0x0D0F14 : 0xFAF8F4) ^ (isChat ? 0x6A09E667 : 0xBB67AE85);
  var rand = mulberry32(seed);

  // Subtle primed linen canvas texture
  paintLinenWeave(g, w, renderH, pal, renderH);

  g.lineCap = 'round';
  g.lineJoin = 'round';

  var scale = clamp(Math.min(w, h) / 900, 0.72, 1.38);

  if (!isChat) {
    // EMPTY HOME SCREEN: Full 1,650+ multi-bristle impasto oil masterpiece
    var passes = [
      { count: 360, lenMin: 34, lenMax: 66, wMin: 11, wMax: 21, alphaMin: 0.24, alphaMax: 0.42, bMin: 5, bMax: 7 },
      { count: 920, lenMin: 20, lenMax: 44, wMin: 6.5, wMax: 13.5, alphaMin: 0.36, alphaMax: 0.62, bMin: 6, bMax: 9 },
      { count: 460, lenMin: 12, lenMax: 28, wMin: 4.2, wMax: 9.2, alphaMin: 0.46, alphaMax: 0.78, bMin: 6, bMax: 11 }
    ];

    var dcx = datum ? datum.cx / Math.max(1, w) : 0.5;
    var dcy = datum ? datum.cy / Math.max(1, h) : 0.40;

    for (var p = 0; p < passes.length; p++) {
      var spec = passes[p];
      for (var i = 0; i < spec.count; i++) {
        var nx = rand() * 1.06 - 0.03;
        var ny = rand() * 1.06 - 0.03;

        // Concentrate expressive accents along outer gallery frame & celestial vortices, easing directly behind greeting
        var cdx = nx - dcx;
        var cdy = (ny - dcy) * 1.15;
        var cDist = Math.sqrt(cdx * cdx + cdy * cdy);
        if (p === 2 && cDist < 0.20 && rand() < 0.65) continue;

        var x0 = nx * w;
        var y0 = ny * renderH;
        var a0 = sampleFlowAngle(clamp(nx, 0, 1), clamp(ny, 0, 1), 'home') + (rand() - 0.5) * 0.16;
        var len = (spec.lenMin + rand() * (spec.lenMax - spec.lenMin)) * scale;
        var mx = clamp((x0 + Math.cos(a0) * len * 0.5) / w, 0, 1);
        var my = clamp((y0 + Math.sin(a0) * len * 0.5) / renderH, 0, 1);
        var a1 = sampleFlowAngle(mx, my, 'home') + (rand() - 0.5) * 0.14;
        var sw = (spec.wMin + rand() * (spec.wMax - spec.wMin)) * scale;
        var alpha = spec.alphaMin + rand() * (spec.alphaMax - spec.alphaMin);
        if (themeMode === 'light') alpha *= 0.86;
        if (cDist < 0.26) alpha *= 0.55 + (cDist / 0.26) * 0.45;
        var bristles = spec.bMin + ((rand() * (spec.bMax - spec.bMin + 1)) | 0);
        var pair = pickPalettePair(clamp(nx, 0, 1), clamp(ny, 0, 1), p, pal, rand, 'home');

        paintImpastoStroke(g, x0, y0, len, sw, a0, a1, pair[0], pair[1], alpha, bristles, pal, rand);
      }
    }

    // Subtle radial center softening around greeting so title & composer stay razor-sharp
    var cxPx = datum ? datum.cx : w * 0.5;
    var cyPx = datum ? datum.cy : renderH * 0.42;
    var softR = Math.max(240, Math.min(w, renderH) * 0.44);
    g.globalCompositeOperation = 'destination-out';
    var radGrad = g.createRadialGradient(cxPx, cyPx, softR * 0.08, cxPx, cyPx, softR);
    radGrad.addColorStop(0, themeMode === 'dark' ? 'rgba(0,0,0,0.82)' : 'rgba(0,0,0,0.85)');
    radGrad.addColorStop(0.55, themeMode === 'dark' ? 'rgba(0,0,0,0.52)' : 'rgba(0,0,0,0.56)');
    radGrad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = radGrad;
    g.fillRect(0, 0, w, renderH);

    // Gentle bottom composer breathing cushion
    var botGrad = g.createLinearGradient(0, renderH * 0.72, 0, renderH);
    botGrad.addColorStop(0, 'rgba(0,0,0,0)');
    botGrad.addColorStop(1, themeMode === 'dark' ? 'rgba(0,0,0,0.46)' : 'rgba(0,0,0,0.52)');
    g.fillStyle = botGrad;
    g.fillRect(0, renderH * 0.72, w, renderH * 0.28);
    g.globalCompositeOperation = 'source-over';
  } else {
    // ACTIVE CHAT MODE: Subtle, museum-restrained top-edge gallery frieze (top 22% only)
    var chatPasses = [
      { count: 110, lenMin: 30, lenMax: 58, wMin: 9, wMax: 16, alphaMin: 0.20, alphaMax: 0.34, bMin: 5, bMax: 7 },
      { count: 150, lenMin: 18, lenMax: 36, wMin: 5.5, wMax: 11, alphaMin: 0.28, alphaMax: 0.46, bMin: 6, bMax: 9 },
      { count: 80, lenMin: 11, lenMax: 22, wMin: 3.6, wMax: 7.2, alphaMin: 0.36, alphaMax: 0.58, bMin: 6, bMax: 10 }
    ];

    for (var cp = 0; cp < chatPasses.length; cp++) {
      var cSpec = chatPasses[cp];
      for (var ci = 0; ci < cSpec.count; ci++) {
        var cnx = rand() * 1.04 - 0.02;
        // Bias stroke placement toward upper rim of the 22% frieze so lower edge dissolves effortlessly
        var cnyLocal = Math.pow(rand(), 1.48) * 0.84;
        var cx0 = cnx * w;
        var cy0 = cnyLocal * renderH;
        var ca0 = sampleFlowAngle(clamp(cnx, 0, 1), cnyLocal * CHAT_FRIEZE_RATIO, 'chat') + (rand() - 0.5) * 0.14;
        var clen = (cSpec.lenMin + rand() * (cSpec.lenMax - cSpec.lenMin)) * scale;
        var cmx = clamp((cx0 + Math.cos(ca0) * clen * 0.5) / w, 0, 1);
        var ca1 = sampleFlowAngle(cmx, cnyLocal * CHAT_FRIEZE_RATIO, 'chat') + (rand() - 0.5) * 0.12;
        var csw = (cSpec.wMin + rand() * (cSpec.wMax - cSpec.wMin)) * scale;
        var calpha = (cSpec.alphaMin + rand() * (cSpec.alphaMax - cSpec.alphaMin)) * (1 - cnyLocal * 0.65);
        if (themeMode === 'light') calpha *= 0.80;
        var cbristles = cSpec.bMin + ((rand() * (cSpec.bMax - cSpec.bMin + 1)) | 0);
        var cpair = pickPalettePair(clamp(cnx, 0, 1), cnyLocal * CHAT_FRIEZE_RATIO, cp, pal, rand, 'chat');

        paintImpastoStroke(g, cx0, cy0, clen, csw, ca0, ca1, cpair[0], cpair[1], calpha, cbristles, pal, rand);
      }
    }

    // Smooth vertical dissolve into 100% spotless solid ground before reading text (0 pixels below 22%)
    g.globalCompositeOperation = 'destination-out';
    var fadeGrad = g.createLinearGradient(0, 0, 0, renderH);
    fadeGrad.addColorStop(0, themeMode === 'dark' ? 'rgba(0,0,0,0.34)' : 'rgba(0,0,0,0.38)');
    fadeGrad.addColorStop(0.38, themeMode === 'dark' ? 'rgba(0,0,0,0.62)' : 'rgba(0,0,0,0.68)');
    fadeGrad.addColorStop(0.76, 'rgba(0,0,0,0.92)');
    fadeGrad.addColorStop(1, 'rgba(0,0,0,1)');
    g.fillStyle = fadeGrad;
    g.fillRect(0, 0, w, renderH);
    g.globalCompositeOperation = 'source-over';
  }

  // Blit baked offscreen buffer onto visible canvas cleanly in one operation
  stageCanvas.width = pixW;
  stageCanvas.height = pixH;
  if (targetCanvas !== stageCanvas) {
    visCtx.setTransform(1, 0, 0, 1, 0, 0);
    visCtx.clearRect(0, 0, pixW, pixH);
    visCtx.drawImage(targetCanvas, 0, 0);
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

function buildStageCanvas(mode) {
  var canvas = doc.createElement('canvas');
  canvas.id = CANVAS_ID;
  canvas.setAttribute(LAYER_ATTR, 'true');
  canvas.setAttribute('data-ag-scene-bg', 'true');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.setAttribute('data-theme-mode', mode === 'dark' ? 'dark' : 'light');
  canvas.setAttribute('data-mode', 'chat');
  canvas.setAttribute('data-visible', 'false');
  canvas.setAttribute('data-compact', 'false');
  return canvas;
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

  // Stroke 1: Sweeping Ultramarine base impasto ribbon + bristle striations + white specular ridge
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

  // Stroke 2: Cadmium Gold overlapping mid-stroke with bristle texture & highlight ridge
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

  // Stroke 3: Alizarin Vermilion sculpted palette-knife crest stroke + luminous titanium ridge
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

function applyCanvasRect(canvas, rect, sceneMode) {
  if (!canvas) return;
  var isChat = sceneMode === 'chat';
  if (rect && rect.width > 0 && rect.height > 0) {
    var displayH = isChat ? Math.max(72, Math.round(rect.height * CHAT_FRIEZE_RATIO)) : Math.round(rect.height);
    canvas.style.top = Math.round(rect.top) + 'px';
    canvas.style.left = Math.round(rect.left) + 'px';
    canvas.style.width = Math.round(rect.width) + 'px';
    canvas.style.height = displayH + 'px';
    canvas.style.right = 'auto';
    canvas.style.bottom = 'auto';
  } else {
    canvas.style.top = '0';
    canvas.style.left = '0';
    canvas.style.width = '100vw';
    canvas.style.height = isChat ? '22vh' : '100vh';
    canvas.style.right = 'auto';
    canvas.style.bottom = 'auto';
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
  if (!mounted || !stageCanvas) return;

  if (hasAnyBrowserHole() || isStudioVisible()) {
    stageCanvas.style.display = 'none';
    stageCanvas.setAttribute('data-visible', 'false');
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
  var isHome = Boolean(homeAnchor && !convActive);
  var sceneMode = isHome ? 'home' : 'chat';
  lastIsHome = isHome;

  stageCanvas.style.display = '';
  stageCanvas.setAttribute('data-compact', isCompact ? 'true' : 'false');
  stageCanvas.setAttribute('data-mode', sceneMode);
  stageCanvas.setAttribute('data-theme-mode', currentThemeMode);

  if (isCompact) {
    stageCanvas.setAttribute('data-visible', 'false');
    syncComposerCrest(null, true);
    return;
  }

  applyCanvasRect(stageCanvas, rect, sceneMode);

  var bakeW = Math.max(320, Math.round(stageRect.width / 8) * 8);
  var bakeH = Math.max(240, Math.round(stageRect.height / 8) * 8);
  var dpr = bakeW > 1800 ? 1.5 : 2;
  var datum = isHome ? findHomeDatumPosition(homeAnchor, stageRect) : null;
  var datumKey = datum ? (Math.round(datum.cx / 16) + ',' + Math.round(datum.cy / 16)) : 'none';
  var nextBakeKey = sceneMode + '|' + currentThemeMode + '|' + bakeW + 'x' + bakeH + '@' + dpr + '|' + datumKey;

  if (nextBakeKey !== lastBakeKey) {
    lastBakeKey = nextBakeKey;
    bakeOilPainting(bakeW, bakeH, dpr, currentThemeMode, sceneMode, datum);
  }

  stageCanvas.setAttribute('data-visible', 'true');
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
  if (node === stageCanvas || node === crestEl) return true;
  if (typeof node.closest === 'function') {
    var selector =
      '#' + CANVAS_ID +
      ', #' + CREST_ID +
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
    CANVAS_ID,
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

  if (stageCanvas && stageCanvas.parentNode) {
    try { stageCanvas.parentNode.removeChild(stageCanvas); } catch (e) {}
  }
  stageCanvas = null;
  bufferCanvas = null;

  if (crestEl && crestEl.parentNode) {
    try { crestEl.parentNode.removeChild(crestEl); } catch (e) {}
  }
  crestEl = null;

  removeStaleLayers();
}

function mount() {
  unmount();
  if (!doc || isPluginFrame) return;
  var body = getBody();
  if (!body) return;

  mounted = true;
  currentThemeMode = resolveThemeMode(ctx && ctx.mode);

  stageCanvas = buildStageCanvas(currentThemeMode);
  crestEl = buildComposerCrest(currentThemeMode);
  applyReducedMotionState();
  body.appendChild(stageCanvas);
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
  if (!mounted || !stageCanvas) return;
  var nextMode = mode === 'dark' ? 'dark' : 'light';
  if (nextMode === currentThemeMode) {
    scheduleSync();
    return;
  }
  currentThemeMode = nextMode;
  lastBakeKey = '';
  stageCanvas.setAttribute('data-theme-mode', nextMode);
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
