const SVG_NS = 'http://www.w3.org/2000/svg';
const HOME_CANVAS_ID = 'ag-washi-home-canvas';
const LIVE_CANVAS_ID = 'ag-washi-live-bg';
const CREST_ID = 'ag-washi-composer-crest';
const HOME_FRAME_MS = 36;
const CHAT_FRAME_MS = 52;
const LEGACY_NODE_IDS = [
  HOME_CANVAS_ID,
  CREST_ID,
  'ag-washi-scene',
  'ag-washi-grain',
  'ag-washi-fiber'
];
const SEAL_ATTR = 'data-ag-washi-seal-host';
const MIN_SCENE_W = 260;
const MIN_SCENE_H = 380;
const CREST_W = 108;
const CREST_H = 36;

const HOME_ANCHOR_SELECTOR = '[data-testid="home-greeting"], [data-testid="home-splash-content"]';
const COMPOSER_SELECTOR = '#antigravity\\.agentSidePanelInputBox, [id="antigravity.agentSidePanelInputBox"], .surface-composer';
const COMPOSER_POPOVER_SELECTOR = '[role="listbox"], [role="menu"], [class*="bottom-full"], [data-radix-popper-content-wrapper], .bg-popover';
const CHAT_MSG_SELECTOR = [
  '[data-testid="user-message-content"]',
  '.agy-user-bubble',
  '[data-markdown-root]',
  '[data-testid="conversation-navigator-turn"]',
  '[class*="chat-message"]',
  '[data-testid*="tool-call"]',
  '[data-testid*="thinking"]',
  '[data-testid*="thought"]'
].join(', ');

const safeCtx = ctx && typeof ctx === 'object' ? ctx : {};
const rootEl = safeCtx.root || (typeof document !== 'undefined' ? document.documentElement : null);
const doc = (rootEl && rootEl.ownerDocument) || (typeof document !== 'undefined' ? document : null);
const win = (doc && doc.defaultView) || (typeof window !== 'undefined' ? window : null);

function isPluginContext() {
  if (safeCtx.isPluginFrame) return true;
  if (rootEl && typeof rootEl.getAttribute === 'function' && rootEl.getAttribute('data-ag-page-type') === 'plugin') {
    return true;
  }
  return false;
}

const isPlugin = isPluginContext();

let currentMode = safeCtx.mode === 'dark' ? 'dark' : 'light';
let crestEl = null;
let crestRefs = null;
let sealHost = null;
let targetEl = null;
let composerEl = null;
let domObserver = null;
let bodyAttrObserver = null;
let rootAttrObserver = null;
let resizeObserver = null;
let dclHandler = null;
let resizeHandler = null;
let visibilityHandler = null;
let routeHandler = null;
let motionMql = null;
let motionHandler = null;
let rafId = 0;
let rafPending = false;
let lastBakeKey = '';
let lastBakedUrl = '';
let lastBakedCanvas = null;
let artApplied = false;
let appliedArtUrl = '';
let lastCrestKey = '';
let mounted = false;

let liveCanvas = null;
let liveCtx = null;
let liveState = '';
let liveMode = '';
let liveStageW = 0;
let liveStageH = 0;
let liveDpr = 1;
let liveRafId = 0;
let liveRunning = false;
let liveLastTs = 0;
let liveStartTs = 0;
let liveSeedKey = '';
let livePetals = [];
let liveMists = [];
let liveGoldDust = [];

const SCROLL_PALETTES = {
  dark: {
    mistRgb: [17, 17, 19],
    farTop: 'rgba(214, 216, 224, 0.095)',
    farMid: 'rgba(156, 160, 172, 0.035)',
    midTop: 'rgba(198, 200, 210, 0.145)',
    midMid: 'rgba(116, 120, 132, 0.055)',
    midShadow: 'rgba(8, 8, 10, 0.48)',
    cunfaLight: 'rgba(228, 230, 238, 0.165)',
    cunfaDark: 'rgba(6, 6, 8, 0.54)',
    nearTop: 'rgba(38, 39, 46, 0.84)',
    nearMid: 'rgba(17, 17, 19, 0.94)',
    nearEdge: 'rgba(220, 222, 232, 0.20)',
    goldRgb: [242, 190, 66],
    goldAlpha: 0.42,
    moss: 'rgba(206, 208, 218, 0.22)',
    branchCore: 'rgba(154, 152, 160, 0.52)',
    branchDark: 'rgba(24, 24, 29, 0.86)',
    branchRim: 'rgba(232, 230, 236, 0.26)',
    petalMain: 'rgba(242, 92, 59, 0.92)',
    petalSoft: 'rgba(247, 150, 107, 0.58)',
    petalBud: 'rgba(217, 70, 38, 0.94)',
    stamen: 'rgba(242, 190, 66, 0.96)',
    sealColor: 'rgba(242, 92, 59, 0.86)',
    sealPaperRgb: [17, 17, 19]
  },
  light: {
    mistRgb: [250, 247, 241],
    farTop: 'rgba(42, 38, 34, 0.095)',
    farMid: 'rgba(66, 60, 54, 0.032)',
    midTop: 'rgba(30, 27, 24, 0.165)',
    midMid: 'rgba(54, 48, 42, 0.055)',
    midShadow: 'rgba(20, 18, 16, 0.19)',
    cunfaLight: 'rgba(250, 247, 241, 0.42)',
    cunfaDark: 'rgba(22, 19, 16, 0.24)',
    nearTop: 'rgba(28, 25, 22, 0.23)',
    nearMid: 'rgba(48, 42, 36, 0.072)',
    nearEdge: 'rgba(20, 18, 16, 0.28)',
    goldRgb: [201, 138, 20],
    goldAlpha: 0.38,
    moss: 'rgba(26, 22, 18, 0.26)',
    branchCore: 'rgba(40, 35, 30, 0.58)',
    branchDark: 'rgba(20, 18, 16, 0.72)',
    branchRim: 'rgba(98, 88, 78, 0.28)',
    petalMain: 'rgba(217, 62, 30, 0.88)',
    petalSoft: 'rgba(224, 100, 60, 0.50)',
    petalBud: 'rgba(184, 48, 20, 0.90)',
    stamen: 'rgba(201, 138, 20, 0.95)',
    sealColor: 'rgba(217, 62, 30, 0.82)',
    sealPaperRgb: [250, 247, 241]
  }
};

const CREST_PALETTES = {
  dark: {
    twig: '#7B7880',
    twigHighlight: '#B8B3AA',
    petal: '#F25C3B',
    petalInner: '#F7966B',
    bud: '#D94626',
    stamen: '#F2BE42'
  },
  light: {
    twig: '#38332D',
    twigHighlight: '#7A7267',
    petal: '#D93E1E',
    petalInner: '#ED6A47',
    bud: '#B83014',
    stamen: '#C98A14'
  }
};

function getBody() {
  return (doc && doc.body) || safeCtx.body || null;
}

function svgEl(tag, attrs) {
  const node = doc.createElementNS(SVG_NS, tag);
  if (attrs) {
    const keys = Object.keys(attrs);
    for (let i = 0; i < keys.length; i++) {
      node.setAttribute(keys[i], String(attrs[keys[i]]));
    }
  }
  return node;
}

/* Deterministic Mulberry32 PRNG — zero randomness jitter, reproducible Song craft */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeNoise1D(rand, tableSize) {
  const size = tableSize || 64;
  const vals = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    vals[i] = rand();
  }
  return function sample(t) {
    const x = ((t % size) + size) % size;
    const i0 = Math.floor(x);
    const i1 = (i0 + 1) % size;
    const f = x - i0;
    const u = f * f * (3 - 2 * f);
    return vals[i0] * (1 - u) + vals[i1] * u;
  };
}

function fbm1D(noise, x, octaves) {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    val += amp * noise(x * freq);
    norm += amp;
    amp *= 0.5;
    freq *= 2.04;
  }
  return norm > 0 ? val / norm : 0.5;
}

function rgbaStr(rgb, a) {
  return 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + a.toFixed(3) + ')';
}

function isElementVisible(el) {
  if (!el || !el.isConnected) return false;
  try {
    if (win && typeof win.getComputedStyle === 'function') {
      const cs = win.getComputedStyle(el);
      if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0')) {
        return false;
      }
    }
    if (typeof el.getBoundingClientRect === 'function') {
      const r = el.getBoundingClientRect();
      if (r && r.width === 0 && r.height === 0) return false;
    }
  } catch (e) {}
  return true;
}

function hasBrowserHoleActive() {
  if (rootEl && typeof rootEl.getAttribute === 'function' && rootEl.getAttribute('data-has-browser-hole') === 'true') {
    return true;
  }
  const hostBody = getBody();
  if (hostBody && typeof hostBody.getAttribute === 'function' && hostBody.getAttribute('data-has-browser-hole') === 'true') {
    return true;
  }
  try {
    if (doc && typeof doc.querySelector === 'function' && doc.querySelector('[data-has-browser-hole="true"]')) {
      return true;
    }
  } catch (e) {}
  return false;
}

function isStudioVisible() {
  if (rootEl && typeof rootEl.getAttribute === 'function' && rootEl.getAttribute('data-ag-studio-open') === 'true') {
    return true;
  }
  try {
    if (doc && typeof doc.getElementById === 'function') {
      const overlay = doc.getElementById('ag-studio-overlay');
      if (overlay && isElementVisible(overlay)) return true;
      const iframe = doc.getElementById('ag-studio-iframe');
      if (iframe && isElementVisible(iframe)) return true;
    }
  } catch (e) {}
  return false;
}

function findMainContentTarget() {
  if (!doc || typeof doc.querySelector !== 'function') return null;
  const selectors = [
    '[data-main-content-body]:not([data-has-browser-hole="true"])',
    '[data-testid="conversation-view"]:not([data-has-browser-hole="true"])',
    'main:not([data-has-browser-hole="true"])'
  ];
  for (let i = 0; i < selectors.length; i++) {
    try {
      const found = doc.querySelector(selectors[i]);
      if (found) return found;
    } catch (e) {}
  }
  return null;
}

function findComposerElement() {
  if (!doc || typeof doc.querySelector !== 'function') return null;
  try {
    const found = doc.querySelector(COMPOSER_SELECTOR);
    if (found && isElementVisible(found)) return found;
  } catch (e) {}
  return null;
}

function hasOpenComposerPopover(composer) {
  if (!composer || typeof composer.querySelectorAll !== 'function') return false;
  try {
    const pops = composer.querySelectorAll(COMPOSER_POPOVER_SELECTOR);
    for (let i = 0; i < pops.length; i++) {
      if (isElementVisible(pops[i])) return true;
    }
  } catch (e) {}
  return false;
}

function hasConversationMessages(scopeEl) {
  const scope = scopeEl || doc;
  if (!scope || typeof scope.querySelectorAll !== 'function') return false;
  try {
    const nodes = scope.querySelectorAll(CHAT_MSG_SELECTOR);
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (!node || !isElementVisible(node)) continue;
      if (node.closest && node.closest('[data-testid="side-question-tab-content"], .bg-sidebar, aside, [role="dialog"], [role="menu"]')) {
        continue;
      }
      return true;
    }
  } catch (e) {}
  return false;
}

function hasVisibleHomeAnchor() {
  if (!doc || typeof doc.querySelector !== 'function') return false;
  try {
    const anchor = doc.querySelector(HOME_ANCHOR_SELECTOR);
    if (anchor && isElementVisible(anchor)) return true;
  } catch (e) {}
  return false;
}

function isEmptyHomeScreen(mainTarget) {
  if (isStudioVisible() || hasBrowserHoleActive()) return false;
  if (hasConversationMessages(mainTarget)) return false;
  return hasVisibleHomeAnchor();
}

/* ============================================================================
 * Procedural Song Dynasty Sumi-e Cunfa Canvas Engine (Baked Once Offscreen)
 * Layers:
 *   1. Far wet-ink mountain range (远山淡墨)
 *   2. Valley cloud mist band 1 (云气留白)
 *   3. Mid mountain + dry-brush Axe-Cut Cunfa (斧劈皴) + mineral-gold ridge (泥金勾勒)
 *   4. Valley cloud mist band 2 + foreground rocky spurs + moss dots (近石点苔)
 *   5. Gnarled right-edge ink-plum branch + 5-petal vermilion blossoms (寒梅探枝)
 *   6. Carved cinnabar 宣墨 collector's seal (朱文鉴藏印)
 * ============================================================================ */

function buildMountainRidge(count, W, baseY, amp, peaks, noise, noiseScale, noiseAmp) {
  const pts = new Array(count);
  for (let i = 0; i < count; i++) {
    const u = i / (count - 1);
    const x = u * W;
    let y = baseY;
    for (let p = 0; p < peaks.length; p++) {
      const pk = peaks[p];
      const d = (u - pk.c) / pk.w;
      const shape = Math.exp(-d * d * (pk.sharp || 1.6));
      y -= pk.h * amp * shape;
    }
    const n = (fbm1D(noise, u * noiseScale, 4) - 0.5) * 2;
    const edgeFade = Math.sin(Math.min(1, Math.max(0, u)) * Math.PI);
    y += n * noiseAmp * (0.45 + 0.55 * edgeFade);
    pts[i] = { x: x, y: y, u: u };
  }
  return pts;
}

function fillMountainPlane(c, pts, W, H, topColor, midColor, bottomY) {
  let minY = H;
  for (let i = 0; i < pts.length; i++) {
    if (pts[i].y < minY) minY = pts[i].y;
  }
  const grad = c.createLinearGradient(0, minY, 0, bottomY);
  grad.addColorStop(0, topColor);
  grad.addColorStop(0.56, midColor);
  grad.addColorStop(1, 'rgba(0,0,0,0)');

  c.beginPath();
  c.moveTo(-4, bottomY + 4);
  c.lineTo(-4, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i].x + pts[i + 1].x) * 0.5;
    const my = (pts[i].y + pts[i + 1].y) * 0.5;
    c.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
  }
  const last = pts[pts.length - 1];
  c.lineTo(last.x + 4, last.y);
  c.lineTo(W + 4, bottomY + 4);
  c.closePath();
  c.fillStyle = grad;
  c.fill();
}

function paintValleyMist(c, W, yCenter, bandH, mistRgb, peakAlpha, rand) {
  const grad = c.createLinearGradient(0, yCenter - bandH, 0, yCenter + bandH);
  grad.addColorStop(0, rgbaStr(mistRgb, 0));
  grad.addColorStop(0.45, rgbaStr(mistRgb, peakAlpha));
  grad.addColorStop(0.65, rgbaStr(mistRgb, peakAlpha * 0.78));
  grad.addColorStop(1, rgbaStr(mistRgb, 0));
  c.fillStyle = grad;
  c.fillRect(0, yCenter - bandH, W, bandH * 2);

  // Sculpted drifting silk cloud pillows (云气留白)
  for (let i = 0; i < 5; i++) {
    const cx = W * (0.12 + i * 0.19 + (rand() - 0.5) * 0.08);
    const cy = yCenter + (rand() - 0.5) * bandH * 0.45;
    const rx = W * (0.15 + rand() * 0.14);
    const ry = bandH * (0.42 + rand() * 0.34);
    c.save();
    c.translate(cx, cy);
    c.scale(1, ry / Math.max(1, rx));
    const rg = c.createRadialGradient(0, 0, rx * 0.08, 0, 0, rx);
    rg.addColorStop(0, rgbaStr(mistRgb, peakAlpha * 0.82));
    rg.addColorStop(0.55, rgbaStr(mistRgb, peakAlpha * 0.36));
    rg.addColorStop(1, rgbaStr(mistRgb, 0));
    c.fillStyle = rg;
    c.beginPath();
    c.arc(0, 0, rx, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }
}

/* Dry-Brush Axe-Cut Cunfa (斧劈皴) — angled chisel strokes along rocky leeward facets */
function paintAxeCutCunfa(c, pts, H, pal, rand, densityScale) {
  c.save();
  // Clip strictly beneath the mountain contour so chisel strokes hug the cliff face
  c.beginPath();
  c.moveTo(pts[0].x, H + 4);
  for (let i = 0; i < pts.length; i++) {
    c.lineTo(pts[i].x, pts[i].y);
  }
  c.lineTo(pts[pts.length - 1].x, H + 4);
  c.closePath();
  c.clip();

  const stride = Math.max(2, Math.round(3 / (densityScale || 1)));
  for (let i = 2; i < pts.length - 2; i += stride) {
    const p = pts[i];
    const slope = (pts[i + 1].y - pts[i - 1].y) / Math.max(1, pts[i + 1].x - pts[i - 1].x);
    // Concentrate Axe-Cut facets on steep cliffs & shoulders (Ma Yuan / Li Tang style)
    const elevationWeight = Math.max(0, 1 - (p.y / H - 0.56) * 2.2);
    if (rand() > 0.36 + Math.abs(slope) * 0.55 + elevationWeight * 0.35) continue;

    const dir = slope >= -0.05 ? -1 : 1;
    const baseAngle = dir < 0 ? (Math.PI * 0.68 + (rand() - 0.5) * 0.24) : (Math.PI * 0.32 + (rand() - 0.5) * 0.24);
    const len = 18 + rand() * 44;
    const width = 4.5 + rand() * 9.5;
    const ox = p.x + (rand() - 0.5) * 6;
    const oy = p.y + 2 + rand() * 26;
    const dx = Math.cos(baseAngle) * len;
    const dy = Math.sin(baseAngle) * len;
    const nx = -Math.sin(baseAngle) * width;
    const ny = Math.cos(baseAngle) * width;

    // Tapered angular axe-head chisel stroke
    c.beginPath();
    c.moveTo(ox, oy);
    c.lineTo(ox + nx * 0.85, oy + ny * 0.85);
    c.lineTo(ox + dx + nx * 0.12, oy + dy + ny * 0.12);
    c.lineTo(ox + dx * 0.94, oy + dy * 0.94);
    c.closePath();
    c.fillStyle = rand() > 0.38 ? pal.cunfaDark : pal.midShadow;
    c.globalAlpha = 0.24 + rand() * 0.36;
    c.fill();

    // Dry-bristle split scratch streaks (飞白枯笔) inside the chisel cut
    c.lineCap = 'round';
    const bristles = 2 + Math.floor(rand() * 3);
    for (let b = 0; b < bristles; b++) {
      const f = 0.15 + (b / bristles) * 0.72;
      const sx = ox + nx * f;
      const sy = oy + ny * f;
      const blen = 0.58 + rand() * 0.42;
      c.beginPath();
      c.moveTo(sx, sy);
      c.lineTo(sx + dx * blen, sy + dy * blen);
      c.strokeStyle = b === 0 ? pal.cunfaLight : pal.cunfaDark;
      c.lineWidth = 0.65 + rand() * 0.7;
      c.globalAlpha = 0.22 + rand() * 0.28;
      c.stroke();
    }
  }
  c.restore();
}

/* Subtle Mineral-Gold Ridge Calligraphy (泥金勾勒) */
function paintGoldRidgeCalligraphy(c, pts, pal) {
  c.save();
  c.lineCap = 'round';
  c.lineJoin = 'round';
  for (let i = 1; i < pts.length - 1; i++) {
    const p0 = pts[i - 1];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const slope = (p2.y - p0.y) / Math.max(1, p2.x - p0.x);
    // Sun-kissed crests & rising windward ridges catch fine Song mineral gold
    const sunCatch = Math.max(0, 0.58 - slope * 0.95);
    const edgeFade = Math.sin(p1.u * Math.PI);
    const alpha = pal.goldAlpha * sunCatch * (0.28 + 0.72 * edgeFade);
    if (alpha < 0.025) continue;

    c.beginPath();
    c.moveTo(p0.x, p0.y - 0.4);
    c.lineTo(p1.x, p1.y - 0.4);
    c.strokeStyle = rgbaStr(pal.goldRgb, Math.min(0.45, alpha));
    c.lineWidth = 0.65 + sunCatch * 0.95;
    c.stroke();
  }
  c.restore();
}

/* Calligraphic Moss Dots (米点苔) along rocky promontory crests */
function paintMossDots(c, pts, pal, rand) {
  c.save();
  c.fillStyle = pal.moss;
  for (let i = 3; i < pts.length - 3; i += 4) {
    const p = pts[i];
    if (p.u > 0.26 && p.u < 0.72) continue;
    if (rand() > 0.44) continue;
    const cluster = 2 + Math.floor(rand() * 3);
    for (let k = 0; k < cluster; k++) {
      const mx = p.x + (rand() - 0.5) * 14;
      const my = p.y - 1.5 + rand() * 6;
      c.save();
      c.translate(mx, my);
      c.rotate((rand() - 0.5) * 0.55);
      c.beginPath();
      c.ellipse(0, 0, 1.6 + rand() * 2.1, 0.8 + rand() * 0.9, 0, 0, Math.PI * 2);
      c.globalAlpha = 0.45 + rand() * 0.45;
      c.fill();
      c.restore();
    }
  }
  c.restore();
}

/* Five-Petal Vermilion Plum Blossom (朱砂五瓣寒梅) */
function drawPlumBlossom(c, cx, cy, radius, rot, pal, rand) {
  c.save();
  c.translate(cx, cy);
  c.rotate(rot);

  for (let i = 0; i < 5; i++) {
    const a = (i * Math.PI * 2) / 5 + (rand() - 0.5) * 0.14;
    const dist = radius * (0.58 + rand() * 0.12);
    const prx = radius * (0.46 + rand() * 0.08);
    const pry = radius * (0.39 + rand() * 0.08);
    c.save();
    c.rotate(a);
    c.beginPath();
    c.ellipse(dist, 0, prx, pry, 0, 0, Math.PI * 2);
    c.fillStyle = i % 2 === 0 ? pal.petalMain : pal.petalSoft;
    c.fill();
    c.restore();
  }

  // Warm Song gold stamen filaments & pollen tips
  c.strokeStyle = pal.stamen;
  c.fillStyle = pal.stamen;
  c.lineWidth = 0.65;
  for (let s = 0; s < 5; s++) {
    const sa = (s * Math.PI * 2) / 5 + 0.3;
    const sr = radius * 0.42;
    const sx = Math.cos(sa) * sr;
    const sy = Math.sin(sa) * sr;
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(sx, sy);
    c.stroke();
    c.beginPath();
    c.arc(sx, sy, 0.72, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}

/* Gnarled Right-Edge Ink-Plum Branch (寒梅探枝) */
function paintRightPlumBranch(c, W, H, pal, rand) {
  const reach = W < 640 ? Math.min(W * 0.17, 118) : Math.min(W * 0.21, 224);
  const startX = W + 8;
  const startY = Math.max(76, Math.min(H * 0.22, 195));

  const mainNodes = [
    { x: startX, y: startY, w: 5.6 },
    { x: startX - reach * 0.28, y: startY + 18, w: 4.1 },
    { x: startX - reach * 0.52, y: startY + 9, w: 3.0 },
    { x: startX - reach * 0.78, y: startY + 34, w: 1.9 },
    { x: startX - reach * 0.98, y: startY + 26, w: 1.0 }
  ];

  const twigA = [
    { x: mainNodes[1].x, y: mainNodes[1].y, w: 2.5 },
    { x: mainNodes[1].x - reach * 0.16, y: mainNodes[1].y - 30, w: 1.5 },
    { x: mainNodes[1].x - reach * 0.30, y: mainNodes[1].y - 44, w: 0.85 }
  ];

  const twigB = [
    { x: mainNodes[2].x, y: mainNodes[2].y, w: 2.2 },
    { x: mainNodes[2].x - reach * 0.10, y: mainNodes[2].y + 38, w: 1.3 },
    { x: mainNodes[2].x - reach * 0.22, y: mainNodes[2].y + 58, w: 0.75 }
  ];

  const twigC = [
    { x: mainNodes[3].x, y: mainNodes[3].y, w: 1.4 },
    { x: mainNodes[3].x - reach * 0.10, y: mainNodes[3].y - 22, w: 0.75 }
  ];

  function strokeBranch(nodes) {
    c.lineCap = 'round';
    c.lineJoin = 'round';
    for (let i = 0; i < nodes.length - 1; i++) {
      const a = nodes[i];
      const b = nodes[i + 1];
      const cx = (a.x + b.x) * 0.5 + (rand() - 0.5) * 6;
      const cy = (a.y + b.y) * 0.5 + (rand() - 0.5) * 5;

      // Shadowed dark core
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.quadraticCurveTo(cx, cy, b.x, b.y);
      c.strokeStyle = pal.branchDark;
      c.lineWidth = a.w;
      c.stroke();

      // Calligraphic bark body
      c.beginPath();
      c.moveTo(a.x, a.y - 0.4);
      c.quadraticCurveTo(cx, cy - 0.4, b.x, b.y - 0.4);
      c.strokeStyle = pal.branchCore;
      c.lineWidth = Math.max(0.8, a.w * 0.72);
      c.stroke();

      // Whisper upper-edge catchlight
      c.beginPath();
      c.moveTo(a.x, a.y - a.w * 0.28);
      c.quadraticCurveTo(cx, cy - a.w * 0.28, b.x, b.y - b.w * 0.28);
      c.strokeStyle = pal.branchRim;
      c.lineWidth = 0.65;
      c.stroke();
    }
  }

  c.save();
  strokeBranch(mainNodes);
  strokeBranch(twigA);
  strokeBranch(twigB);
  strokeBranch(twigC);

  const blossoms = [
    { x: twigA[1].x - 2, y: twigA[1].y - 3, r: 5.4 },
    { x: twigA[2].x + 2, y: twigA[2].y + 2, r: 4.1 },
    { x: mainNodes[2].x + 5, y: mainNodes[2].y - 6, r: 5.9 },
    { x: twigB[1].x + 3, y: twigB[1].y - 2, r: 4.9 },
    { x: twigB[2].x - 2, y: twigB[2].y - 3, r: 3.9 },
    { x: mainNodes[3].x - 3, y: mainNodes[3].y + 5, r: 5.1 },
    { x: twigC[1].x - 1, y: twigC[1].y + 1, r: 3.8 },
    { x: mainNodes[4].x + 4, y: mainNodes[4].y - 3, r: 4.3 }
  ];

  for (let i = 0; i < blossoms.length; i++) {
    const bl = blossoms[i];
    drawPlumBlossom(c, bl.x, bl.y, bl.r, rand() * Math.PI * 2, pal, rand);
  }

  // Unopened vermilion buds (梅蕾)
  const buds = [
    { x: mainNodes[1].x - 10, y: mainNodes[1].y + 8, r: 2.0 },
    { x: twigA[1].x + 11, y: twigA[1].y + 9, r: 1.8 },
    { x: twigB[1].x - 9, y: twigB[1].y + 14, r: 1.9 },
    { x: mainNodes[3].x + 12, y: mainNodes[3].y - 10, r: 1.7 }
  ];
  c.fillStyle = pal.petalBud;
  for (let i = 0; i < buds.length; i++) {
    c.beginPath();
    c.arc(buds[i].x, buds[i].y, buds[i].r, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}

/* Carved Cinnabar 宣墨 Collector's Seal (朱文鉴藏印) */
function paintCinnabarSeal(c, W, H, pal, rand) {
  if (W < 460 || H < 420) return;
  const sw = 20;
  const sh = 42;
  const sx = Math.round(W - 44);
  const sy = Math.round(Math.max(150, Math.min(H * 0.44, H - 200)));

  c.save();
  c.translate(sx, sy);

  // Subtle carved outer vermilion border (slightly softened stone corners)
  c.strokeStyle = pal.sealColor;
  c.lineWidth = 1.45;
  c.lineJoin = 'round';
  c.lineCap = 'round';

  c.beginPath();
  c.moveTo(2.4, 0.8);
  c.lineTo(sw - 2.4, 0.8);
  c.lineTo(sw - 0.8, 2.4);
  c.lineTo(sw - 0.8, sh - 2.4);
  c.lineTo(sw - 2.4, sh - 0.8);
  c.lineTo(2.4, sh - 0.8);
  c.lineTo(0.8, sh - 2.4);
  c.lineTo(0.8, 2.4);
  c.closePath();
  c.stroke();

  // Seal-script glyph 1: 「宣」 (top half, y: 4..19)
  c.lineWidth = 1.1;
  c.beginPath();
  // Roof dot & eaves 宀
  c.moveTo(10, 3.8);
  c.lineTo(10, 5.8);
  c.moveTo(4.2, 7.6);
  c.lineTo(4.2, 5.8);
  c.lineTo(15.8, 5.8);
  c.lineTo(15.8, 7.6);
  // Top bar of 亘
  c.moveTo(5.6, 8.6);
  c.lineTo(14.4, 8.6);
  // Central seal-scroll 日/回
  c.moveTo(6.6, 11);
  c.lineTo(13.4, 11);
  c.lineTo(13.4, 15.6);
  c.lineTo(6.6, 15.6);
  c.closePath();
  c.moveTo(6.8, 13.3);
  c.lineTo(13.2, 13.3);
  // Base bar of 宣
  c.moveTo(4.6, 18.2);
  c.lineTo(15.4, 18.2);
  c.stroke();

  // Whisper horizontal divider inside vertical collector's seal
  c.beginPath();
  c.moveTo(4.5, 20.9);
  c.lineTo(15.5, 20.9);
  c.lineWidth = 0.65;
  c.stroke();

  // Seal-script glyph 2: 「墨」 (bottom half, y: 23..39)
  c.lineWidth = 1.08;
  c.beginPath();
  // Upper 黑 frame + center vertical
  c.moveTo(5.4, 23.4);
  c.lineTo(14.6, 23.4);
  c.lineTo(14.6, 28.4);
  c.lineTo(5.4, 28.4);
  c.closePath();
  c.moveTo(10, 23.4);
  c.lineTo(10, 31.2);
  c.moveTo(5.6, 26);
  c.lineTo(14.4, 26);
  // Middle bar + 灬 seal strokes
  c.moveTo(5.2, 31.2);
  c.lineTo(14.8, 31.2);
  c.moveTo(5.6, 33.4);
  c.lineTo(5.6, 34.4);
  c.moveTo(8.5, 33.4);
  c.lineTo(8.5, 34.4);
  c.moveTo(11.5, 33.4);
  c.lineTo(11.5, 34.4);
  c.moveTo(14.4, 33.4);
  c.lineTo(14.4, 34.4);
  // Lower 土 earth base
  c.moveTo(6.4, 36.3);
  c.lineTo(13.6, 36.3);
  c.moveTo(10, 34.8);
  c.lineTo(10, 38.6);
  c.moveTo(4.6, 38.6);
  c.lineTo(15.4, 38.6);
  c.stroke();

  // Subtle carved-stone weathering specks (残破印意)
  c.fillStyle = rgbaStr(pal.sealPaperRgb, 0.72);
  for (let i = 0; i < 9; i++) {
    const px = 0.6 + rand() * (sw - 1.2);
    const py = 0.6 + rand() * (sh - 1.2);
    c.fillRect(px, py, 0.9, 0.9);
  }
  c.restore();
}

/* Soft tonal center-greeting clearing (留白护字) keeping hero greeting razor-sharp */
function paintCenterGreetingClearing(c, W, H, pal) {
  const cx = W * 0.5;
  const cy = H * 0.42;
  const rx = Math.min(W * 0.36, 420);
  const ry = Math.min(H * 0.27, 240);
  if (rx <= 1 || ry <= 1) return;
  c.save();
  c.translate(cx, cy);
  c.scale(1, ry / rx);
  const rg = c.createRadialGradient(0, 0, rx * 0.08, 0, 0, rx);
  rg.addColorStop(0, rgbaStr(pal.mistRgb, 0.86));
  rg.addColorStop(0.46, rgbaStr(pal.mistRgb, 0.68));
  rg.addColorStop(0.76, rgbaStr(pal.mistRgb, 0.26));
  rg.addColorStop(1, rgbaStr(pal.mistRgb, 0));
  c.fillStyle = rg;
  c.beginPath();
  c.arc(0, 0, rx, 0, Math.PI * 2);
  c.fill();
  c.restore();
}

function renderSongScroll(ctx2d, W, H, mode) {
  const pal = mode === 'dark' ? SCROLL_PALETTES.dark : SCROLL_PALETTES.light;
  const rand = mulberry32(mode === 'dark' ? 0x5069A127 : 0x5069A12B);
  const farNoise = makeNoise1D(rand, 64);
  const midNoise = makeNoise1D(rand, 64);
  const nearNoise = makeNoise1D(rand, 64);
  const steps = Math.max(72, Math.min(140, Math.round(W / 10)));

  ctx2d.clearRect(0, 0, W, H);

  // Plane 1: Distant wet-ink Song mountain range (远山淡墨)
  const farPeaks = [
    { c: 0.16, w: 0.15, h: 0.56, sharp: 1.35 },
    { c: 0.34, w: 0.12, h: 0.30, sharp: 1.6 },
    { c: 0.72, w: 0.17, h: 0.94, sharp: 1.55 },
    { c: 0.89, w: 0.13, h: 0.52, sharp: 1.4 }
  ];
  const farPts = buildMountainRidge(steps, W, H * 0.78, H * 0.22, farPeaks, farNoise, 6.5, H * 0.022);
  fillMountainPlane(ctx2d, farPts, W, H, pal.farTop, pal.farMid, H * 0.96);

  // Valley cloud mist band 1 separating far range from mid peaks
  paintValleyMist(ctx2d, W, H * 0.76, H * 0.085, pal.mistRgb, 0.78, rand);

  // Plane 2: Mid-ground sculpted peaks with dry-brush Axe-Cut Cunfa (斧劈皴) + Song gold crest
  const midPeaks = [
    { c: 0.09, w: 0.14, h: 0.78, sharp: 1.9 },
    { c: 0.24, w: 0.12, h: 0.44, sharp: 2.1 },
    { c: 0.78, w: 0.16, h: 0.88, sharp: 2.0 },
    { c: 0.94, w: 0.12, h: 0.62, sharp: 1.8 }
  ];
  const midPts = buildMountainRidge(steps, W, H * 0.86, H * 0.19, midPeaks, midNoise, 8.2, H * 0.026);
  fillMountainPlane(ctx2d, midPts, W, H, pal.midTop, pal.midMid, H);
  paintAxeCutCunfa(ctx2d, midPts, H, pal, rand, 1.0);
  paintGoldRidgeCalligraphy(ctx2d, midPts, pal);

  // Valley cloud mist band 2 (云气留白) keeping center horizon luminous & calm
  paintValleyMist(ctx2d, W, H * 0.87, H * 0.075, pal.mistRgb, 0.72, rand);

  // Plane 3: Foreground corner rocky promontories (近石坡崖) + dry-brush Cunfa + moss dots
  const nearPeaks = [
    { c: 0.03, w: 0.12, h: 0.92, sharp: 2.2 },
    { c: 0.15, w: 0.09, h: 0.36, sharp: 2.0 },
    { c: 0.87, w: 0.11, h: 0.48, sharp: 2.1 },
    { c: 0.98, w: 0.10, h: 0.86, sharp: 2.2 }
  ];
  const nearPts = buildMountainRidge(steps, W, H * 0.965, H * 0.14, nearPeaks, nearNoise, 9.5, H * 0.018);
  fillMountainPlane(ctx2d, nearPts, W, H, pal.nearTop, pal.nearMid, H + 4);
  paintAxeCutCunfa(ctx2d, nearPts, H, pal, rand, 0.85);
  paintMossDots(ctx2d, nearPts, pal, rand);

  // Crisp subtle contour ink stroke along foreground spurs
  ctx2d.save();
  ctx2d.beginPath();
  for (let i = 0; i < nearPts.length; i++) {
    if (i === 0) ctx2d.moveTo(nearPts[i].x, nearPts[i].y);
    else ctx2d.lineTo(nearPts[i].x, nearPts[i].y);
  }
  ctx2d.strokeStyle = pal.nearEdge;
  ctx2d.lineWidth = 0.85;
  ctx2d.stroke();
  ctx2d.restore();

  // Layer 5: Gnarled right-edge ink-plum branch with 5-petal vermilion blossoms
  paintRightPlumBranch(ctx2d, W, H, pal, rand);

  // Layer 6: Soft tonal center-greeting clearing so empty-home hero text stays razor-sharp
  paintCenterGreetingClearing(ctx2d, W, H, pal);

  // Layer 7: Authentic carved cinnabar 宣墨 collector's seal
  paintCinnabarSeal(ctx2d, W, H, pal, rand);
}

function encodeCompactWashiDataUrl(canvas) {
  if (!canvas || typeof canvas.toDataURL !== 'function') return '';
  const MAX_CSS_URI_LEN = 1600000;
  try {
    const webp = canvas.toDataURL('image/webp', 0.88);
    if (webp && webp.indexOf('data:image/webp') === 0 && webp.length <= MAX_CSS_URI_LEN) return webp;
  } catch (e) {}
  try {
    const png = canvas.toDataURL('image/png');
    if (png && png.indexOf('data:image/') === 0 && png.length <= MAX_CSS_URI_LEN) return png;
  } catch (e) {}
  return '';
}

function bakeHomeArtDataUrl(width, height, mode) {
  if (!doc || typeof doc.createElement !== 'function') return '';
  const bw = Math.min(1440, Math.max(MIN_SCENE_W, Math.round(width / 32) * 32));
  const bh = Math.min(960, Math.max(MIN_SCENE_H, Math.round(height / 32) * 32));
  const dpr = bw * bh > 1100000 ? 1.5 : 2;
  const bakeKey = mode + '|' + bw + 'x' + bh + '@' + dpr;
  if (bakeKey === lastBakeKey && lastBakedUrl && lastBakedCanvas) return lastBakedUrl;

  try {
    const pw = Math.max(1, Math.round(bw * dpr));
    const ph = Math.max(1, Math.round(bh * dpr));
    const bufferCanvas = doc.createElement('canvas');
    bufferCanvas.width = pw;
    bufferCanvas.height = ph;
    const offCtx = typeof bufferCanvas.getContext === 'function' ? bufferCanvas.getContext('2d') : null;
    if (!offCtx) return '';

    offCtx.save();
    offCtx.scale(dpr, dpr);
    renderSongScroll(offCtx, bw, bh, mode);
    offCtx.restore();

    lastBakedCanvas = bufferCanvas;
    const dataUrl = encodeCompactWashiDataUrl(bufferCanvas);
    if (!dataUrl) return '';

    lastBakeKey = bakeKey;
    lastBakedUrl = dataUrl;
    return dataUrl;
  } catch (e) {
    lastBakedCanvas = null;
    return '';
  }
}

function clearHomeArt() {
  if (!rootEl || !rootEl.style) {
    artApplied = false;
    appliedArtUrl = '';
    return;
  }
  try {
    const hasProp = typeof rootEl.style.getPropertyValue === 'function'
      ? Boolean(rootEl.style.getPropertyValue('--ag-home-art-bg'))
      : false;
    if (artApplied || hasProp) {
      rootEl.style.removeProperty('--ag-home-art-bg');
      rootEl.style.removeProperty('--ag-home-art-size');
      rootEl.style.removeProperty('--ag-home-art-pos');
    }
  } catch (e) {}
  artApplied = false;
  appliedArtUrl = '';
}

function applyHomeArt(dataUrl) {
  if (!rootEl || !rootEl.style || !dataUrl) {
    clearHomeArt();
    return;
  }
  if (artApplied && appliedArtUrl === dataUrl) return;
  try {
    rootEl.style.setProperty('--ag-home-art-bg', 'url("' + dataUrl + '")');
    rootEl.style.setProperty('--ag-home-art-size', 'cover');
    rootEl.style.setProperty('--ag-home-art-pos', 'center center');
    artApplied = true;
    appliedArtUrl = dataUrl;
  } catch (e) {}
}

/* ============================================================================
 * Sculpted Ink-Plum Blossom Composer Crest (#ag-washi-composer-crest)
 * Tiny razor-clean SVG: gnarled ink-plum twig + 3 five-petal vermilion blossoms
 * ============================================================================ */

function buildFivePetalFlower(cx, cy, r, rotDeg, petalEls, innerEls, stamenEls) {
  const g = svgEl('g', {
    transform: 'translate(' + cx + ' ' + cy + ') rotate(' + rotDeg + ')'
  });
  for (let i = 0; i < 5; i++) {
    const ang = (i * 72 * Math.PI) / 180;
    const px = (Math.cos(ang) * r * 0.62).toFixed(2);
    const py = (Math.sin(ang) * r * 0.62).toFixed(2);
    const petal = svgEl('ellipse', {
      cx: px,
      cy: py,
      rx: (r * 0.48).toFixed(2),
      ry: (r * 0.40).toFixed(2),
      transform: 'rotate(' + (i * 72) + ' ' + px + ' ' + py + ')',
      opacity: i % 2 === 0 ? '0.94' : '0.80'
    });
    if (i % 2 === 0) petalEls.push(petal);
    else innerEls.push(petal);
    g.appendChild(petal);
  }
  const core = svgEl('circle', { cx: '0', cy: '0', r: (r * 0.24).toFixed(2) });
  stamenEls.push(core);
  g.appendChild(core);
  return g;
}

function buildComposerCrest() {
  const wrap = doc.createElement('div');
  wrap.id = CREST_ID;
  wrap.setAttribute('aria-hidden', 'true');
  wrap.setAttribute('data-ag-scene-bg', 'true');
  wrap.setAttribute('data-ag-icon-ignore', 'true');
  wrap.setAttribute('data-mode', currentMode);
  wrap.setAttribute('data-visible', 'false');

  const svg = svgEl('svg', {
    viewBox: '0 0 108 36',
    width: String(CREST_W),
    height: String(CREST_H),
    fill: 'none',
    'aria-hidden': 'true',
    'data-ag-scene-bg': 'true',
    'data-ag-icon-ignore': 'true',
    focusable: 'false'
  });

  // Gnarled Song ink-plum twig hugging the top-right outer bevel of the composer
  const twigMain = svgEl('path', {
    d: 'M102 33.5 C91 27.5 83 25 72 24.2 C61 23.4 53 20.2 42 20.8 C32 21.3 24 18.8 14 19.6 M76 24.4 C70 19.4 64 15.2 55 12.6 M90 27 C93 21.5 96 17.5 98 13.5 M46 20.6 C41 16.5 38 14.2 33 13',
    'stroke-width': '1.85',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round'
  });
  const twigFine = svgEl('path', {
    d: 'M100 32.4 C90 26.8 82 24.2 72 23.5 C61 22.7 53 19.6 42 20.1',
    'stroke-width': '0.7',
    'stroke-linecap': 'round',
    opacity: '0.55'
  });
  svg.appendChild(twigMain);
  svg.appendChild(twigFine);

  const petalEls = [];
  const innerEls = [];
  const stamenEls = [];
  const budEls = [];

  // Exactly 3 sculpted five-petal vermilion blossoms along the twig
  svg.appendChild(buildFivePetalFlower(54, 12.2, 4.9, 14, petalEls, innerEls, stamenEls));
  svg.appendChild(buildFivePetalFlower(88.5, 16.2, 4.3, -22, petalEls, innerEls, stamenEls));
  svg.appendChild(buildFivePetalFlower(24.5, 18.2, 3.7, 32, petalEls, innerEls, stamenEls));

  // Two delicate unopened buds
  const bud1 = svgEl('circle', { cx: '72.5', cy: '18.2', r: '1.55' });
  const bud2 = svgEl('circle', { cx: '35.5', cy: '13.2', r: '1.35' });
  budEls.push(bud1, bud2);
  svg.appendChild(bud1);
  svg.appendChild(bud2);

  wrap.appendChild(svg);

  crestRefs = {
    twigMain,
    twigFine,
    petalEls,
    innerEls,
    stamenEls,
    budEls
  };
  applyCrestPalette(currentMode);
  return wrap;
}

function applyCrestPalette(mode) {
  if (!crestRefs) return;
  const p = mode === 'dark' ? CREST_PALETTES.dark : CREST_PALETTES.light;
  crestRefs.twigMain.setAttribute('stroke', p.twig);
  crestRefs.twigFine.setAttribute('stroke', p.twigHighlight);
  for (let i = 0; i < crestRefs.petalEls.length; i++) {
    crestRefs.petalEls[i].setAttribute('fill', p.petal);
  }
  for (let i = 0; i < crestRefs.innerEls.length; i++) {
    crestRefs.innerEls[i].setAttribute('fill', p.petalInner);
  }
  for (let i = 0; i < crestRefs.stamenEls.length; i++) {
    crestRefs.stamenEls[i].setAttribute('fill', p.stamen);
  }
  for (let i = 0; i < crestRefs.budEls.length; i++) {
    crestRefs.budEls[i].setAttribute('fill', p.bud);
  }
}

function clearSealHost() {
  if (sealHost) {
    try { sealHost.removeAttribute(SEAL_ATTR); } catch (e) {}
    sealHost = null;
  }
  try {
    if (doc && typeof doc.querySelectorAll === 'function') {
      const stale = doc.querySelectorAll('[' + SEAL_ATTR + ']');
      for (let i = 0; i < stale.length; i++) {
        stale[i].removeAttribute(SEAL_ATTR);
      }
    }
  } catch (e) {}
}

function syncHeroSeal() {
  if (!mounted || isPlugin || !doc || doc.hidden) return;
  if (sealHost && sealHost.isConnected) return;
  if (sealHost && !sealHost.isConnected) {
    sealHost = null;
  }
  try {
    const greeting = doc.querySelector('[data-testid="home-greeting"]');
    if (!greeting) return;
    const target = greeting.matches('h1, h2, h3, p, span')
      ? greeting
      : greeting.querySelector('h1, h2') || greeting;
    if (!target) return;
    target.setAttribute(SEAL_ATTR, '1');
    sealHost = target;
  } catch (e) {}
}

function rebindResizeObserver(nextTarget, nextComposer) {
  if (targetEl !== nextTarget) {
    if (resizeObserver && targetEl) {
      try { resizeObserver.unobserve(targetEl); } catch (e) {}
    }
    targetEl = nextTarget;
    if (resizeObserver && targetEl) {
      try { resizeObserver.observe(targetEl); } catch (e) {}
    }
  }
  if (composerEl !== nextComposer) {
    if (resizeObserver && composerEl) {
      try { resizeObserver.unobserve(composerEl); } catch (e) {}
    }
    composerEl = nextComposer;
    if (resizeObserver && composerEl) {
      try { resizeObserver.observe(composerEl); } catch (e) {}
    }
  }
}

function syncComposerCrest(hole, studioOpen, composer) {
  if (!crestEl) return;
  if (hole) {
    crestEl.setAttribute('data-visible', 'false');
    crestEl.style.display = 'none';
    return;
  }
  crestEl.style.display = '';

  if (studioOpen || !composer || hasOpenComposerPopover(composer)) {
    crestEl.setAttribute('data-visible', 'false');
    return;
  }

  let rect = null;
  try {
    if (typeof composer.getBoundingClientRect === 'function') {
      rect = composer.getBoundingClientRect();
    }
  } catch (e) {}

  if (!rect || rect.width < 180 || rect.height < 24 || rect.top < 26) {
    crestEl.setAttribute('data-visible', 'false');
    return;
  }

  const vw = win ? win.innerWidth : 0;
  if (vw > 0 && rect.right > vw + 12) {
    crestEl.setAttribute('data-visible', 'false');
    return;
  }

  const x = Math.round(rect.right - CREST_W + 2);
  const y = Math.round(rect.top - 26);
  const crestKey = x + ',' + y;
  if (crestKey !== lastCrestKey) {
    lastCrestKey = crestKey;
    crestEl.style.setProperty('--ag-washi-crest-x', x + 'px');
    crestEl.style.setProperty('--ag-washi-crest-y', y + 'px');
  }
  crestEl.setAttribute('data-visible', 'true');
}

function isReducedMotion() {
  try {
    if (win && typeof win.matchMedia === 'function') {
      return Boolean(win.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }
  } catch (e) {}
  return false;
}

function createWashiPrng(seed) {
  let s = seed >>> 0;
  return function () {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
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

function rebuildWashiMotion(W, H, state) {
  const key = state + '|' + Math.round(W / 64) + 'x' + Math.round(H / 64);
  if (key === liveSeedKey && liveMists.length > 0) return;
  liveSeedKey = key;

  const rand = createWashiPrng(state === 'home' ? 0x5A541088 : 0x5A541022);
  liveMists = [];
  livePetals = [];
  liveGoldDust = [];

  if (state === 'home') {
    // 3 slow horizontal mountain mist ribbons drifting across valleys
    for (let i = 0; i < 3; i++) {
      liveMists.push({
        baseX: rand() * W,
        y: H * (0.52 + i * 0.14),
        rx: W * (0.28 + i * 0.08),
        ry: H * (0.065 + i * 0.02),
        speed: (i % 2 === 0 ? 1 : -1) * (5.5 + i * 2.2),
        phase: rand() * Math.PI * 2,
        alpha: 0.045 + i * 0.015
      });
    }
    // 8 delicate vermilion plum petals detaching from upper-right bough and fluttering gently
    for (let p = 0; p < 8; p++) {
      livePetals.push({
        originX: W * (0.58 + rand() * 0.38),
        originY: H * (0.04 + rand() * 0.24),
        cycle: 11 + rand() * 8,
        offset: rand() * 18,
        driftX: -(W * (0.14 + rand() * 0.22)),
        fallY: H * (0.58 + rand() * 0.34),
        swayAmp: 14 + rand() * 24,
        swayFreq: 0.65 + rand() * 0.65,
        spinSpeed: 0.7 + rand() * 1.1,
        tumbleSpeed: 0.9 + rand() * 1.2,
        size: 3.4 + rand() * 2.6,
        phase: rand() * Math.PI * 2,
        soft: p % 3 === 0
      });
    }
    // 16 subtle gold-leaf flecks (洒金宣纸) shimmering softly
    for (let g = 0; g < 16; g++) {
      liveGoldDust.push({
        x: rand() * W,
        y: rand() * H * 0.9,
        r: 0.9 + rand() * 1.4,
        vx: (rand() - 0.5) * 2.2,
        vy: -1.0 - rand() * 1.8,
        phase: rand() * Math.PI * 2,
        speed: 0.45 + rand() * 0.75
      });
    }
  } else {
    // Active Chat: calm paper reading core, whisper-subtle margin mist + 3 solitary outer-edge plum petals
    liveMists.push({
      baseX: W * 0.5,
      y: 36,
      rx: W * 0.42,
      ry: 56,
      speed: 6.5,
      phase: 0.4,
      alpha: 0.032
    });
    for (let cp = 0; cp < 3; cp++) {
      const rightEdge = cp !== 1;
      livePetals.push({
        originX: rightEdge ? W * (0.93 + rand() * 0.05) : W * (0.02 + rand() * 0.05),
        originY: H * (0.05 + rand() * 0.14),
        cycle: 15 + rand() * 7,
        offset: cp * 5.2 + rand() * 3,
        driftX: (rightEdge ? -1 : 1) * (10 + rand() * 18),
        fallY: H * (0.68 + rand() * 0.24),
        swayAmp: 8 + rand() * 10,
        swayFreq: 0.5 + rand() * 0.4,
        spinSpeed: 0.6 + rand() * 0.8,
        tumbleSpeed: 0.8 + rand() * 0.9,
        size: 2.8 + rand() * 1.8,
        phase: rand() * Math.PI * 2,
        soft: cp === 2
      });
    }
  }
}

function drawPlumPetal(ctx2d, x, y, size, rot, tumble, color, alpha) {
  if (alpha <= 0.01) return;
  ctx2d.save();
  ctx2d.translate(x, y);
  ctx2d.rotate(rot);
  ctx2d.scale(1, Math.max(0.28, Math.abs(Math.cos(tumble))));
  ctx2d.globalAlpha = alpha;
  ctx2d.fillStyle = color;
  ctx2d.beginPath();
  ctx2d.moveTo(0, -size * 1.15);
  ctx2d.bezierCurveTo(size * 0.95, -size * 0.65, size * 0.85, size * 0.75, 0, size);
  ctx2d.bezierCurveTo(-size * 0.85, size * 0.75, -size * 0.95, -size * 0.65, 0, -size * 1.15);
  ctx2d.fill();
  ctx2d.restore();
}

function paintLiveWashiFrame(tSec) {
  if (!liveCtx || liveStageW <= 0 || liveStageH <= 0) return;
  const ctx2d = liveCtx;
  const W = liveStageW;
  const H = liveStageH;
  const isDark = currentMode === 'dark';
  const pal = SCROLL_PALETTES[currentMode] || SCROLL_PALETTES.light;

  ctx2d.save();
  ctx2d.setTransform(liveDpr, 0, 0, liveDpr, 0, 0);
  ctx2d.clearRect(0, 0, W, H);

  // Direct GPU texture blit of the baked Song-scroll sumi-e mountains, plum branch & collector's seal on Home
  if (liveState === 'home' && lastBakedCanvas && typeof ctx2d.drawImage === 'function') {
    try { ctx2d.drawImage(lastBakedCanvas, 0, 0, W, H); } catch (e) {}
  }

  // 1. Drifting cloud-mist ribbons (山岚烟云)
  const mistTone = isDark ? [216, 212, 206] : [132, 118, 102];
  for (let i = 0; i < liveMists.length; i++) {
    const ms = liveMists[i];
    const span = W + ms.rx * 2;
    const mx = ((ms.baseX + ms.speed * tSec) % span + span) % span - ms.rx;
    const my = ms.y + Math.sin(tSec * 0.25 + ms.phase) * 12;
    const breath = 0.68 + 0.32 * Math.sin(tSec * 0.34 + ms.phase);
    const a = ms.alpha * breath * (isDark ? 1 : 0.75);
    ctx2d.save();
    ctx2d.translate(mx, my);
    ctx2d.scale(1, ms.ry / Math.max(1, ms.rx));
    const grad = ctx2d.createRadialGradient(0, 0, ms.rx * 0.08, 0, 0, ms.rx);
    grad.addColorStop(0, 'rgba(' + mistTone[0] + ',' + mistTone[1] + ',' + mistTone[2] + ',' + a.toFixed(3) + ')');
    grad.addColorStop(0.58, 'rgba(' + mistTone[0] + ',' + mistTone[1] + ',' + mistTone[2] + ',' + (a * 0.42).toFixed(3) + ')');
    grad.addColorStop(1, 'rgba(' + mistTone[0] + ',' + mistTone[1] + ',' + mistTone[2] + ',0)');
    ctx2d.fillStyle = grad;
    ctx2d.beginPath();
    ctx2d.arc(0, 0, ms.rx, 0, Math.PI * 2);
    ctx2d.fill();
    ctx2d.restore();
  }

  // 2. Fluttering vermilion plum petals (落梅飞瓣)
  for (let p = 0; p < livePetals.length; p++) {
    const pt = livePetals[p];
    const prog = ((tSec + pt.offset) % pt.cycle) / pt.cycle;
    const px = pt.originX + pt.driftX * prog + Math.sin(tSec * pt.swayFreq + pt.phase) * pt.swayAmp;
    const py = pt.originY + pt.fallY * prog + Math.cos(tSec * pt.swayFreq * 0.7 + pt.phase) * 6;
    const fadeIn = Math.min(1, prog / 0.14);
    const fadeOut = Math.min(1, (1 - prog) / 0.22);
    const baseOp = liveState === 'home' ? (isDark ? 0.76 : 0.68) : (isDark ? 0.44 : 0.42);
    const alpha = fadeIn * fadeOut * baseOp;
    const rot = pt.phase + tSec * pt.spinSpeed + Math.sin(tSec * 0.9 + pt.phase) * 0.5;
    const tumble = pt.phase + tSec * pt.tumbleSpeed;
    drawPlumPetal(ctx2d, px, py, pt.size, rot, tumble, pt.soft ? pal.petalSoft : pal.petalMain, alpha);
  }

  // 3. Sajin gold-leaf flecks (洒金微尘) on Home
  if (liveState === 'home') {
    const gr = pal.goldRgb;
    for (let g = 0; g < liveGoldDust.length; g++) {
      const gd = liveGoldDust[g];
      const gx = ((gd.x + gd.vx * tSec) % W + W) % W;
      const gy = ((gd.y + gd.vy * tSec) % H + H) % H;
      const shimmer = 0.5 + 0.5 * Math.sin(tSec * gd.speed + gd.phase);
      const ga = (0.06 + shimmer * shimmer * 0.24) * (isDark ? 1 : 0.85);
      ctx2d.fillStyle = 'rgba(' + gr[0] + ',' + gr[1] + ',' + gr[2] + ',' + ga.toFixed(3) + ')';
      ctx2d.beginPath();
      ctx2d.arc(gx, gy, gd.r, 0, Math.PI * 2);
      ctx2d.fill();
    }
  }

  ctx2d.restore();
}

function scheduleNextLiveFrame() {
  if (!mounted || !liveRunning || !win || typeof win.requestAnimationFrame !== 'function') return;
  let ranSync = false;
  let returned = false;
  const id = win.requestAnimationFrame(function (ts) {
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
  const now = typeof ts === 'number' && ts > 0 ? ts : Date.now();
  if (!liveStartTs) liveStartTs = now;
  const minDelta = liveState === 'home' ? HOME_FRAME_MS : CHAT_FRAME_MS;
  if (!liveLastTs || now - liveLastTs >= minDelta) {
    liveLastTs = now;
    try {
      paintLiveWashiFrame((now - liveStartTs) * 0.001);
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
    liveCanvas.setAttribute('data-ag-theme-node', 'washi');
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

  const nextDpr = Math.min(1.5, Math.max(1, (win && win.devicePixelRatio) || 1));
  const nextW = Math.max(1, Math.round(stageW));
  const nextH = Math.max(1, Math.round(stageH));
  if (liveStageW !== nextW || liveStageH !== nextH || liveDpr !== nextDpr) {
    liveStageW = nextW;
    liveStageH = nextH;
    liveDpr = nextDpr;
    liveCanvas.width = Math.max(1, Math.round(nextW * nextDpr));
    liveCanvas.height = Math.max(1, Math.round(nextH * nextDpr));
  }

  const changed = liveState !== state || liveMode !== currentMode;
  liveState = state;
  liveMode = currentMode;
  rebuildWashiMotion(nextW, nextH, state);

  if (doc && doc.hidden) {
    stopLiveLoop();
    return;
  }

  if (!liveRunning || changed) {
    liveRunning = true;
    liveLastTs = 0;
    try {
      const elapsed = liveStartTs ? (Date.now() - liveStartTs) * 0.001 : 0;
      paintLiveWashiFrame(elapsed);
    } catch (e) {}
    if (!liveRafId) {
      scheduleNextLiveFrame();
    }
  }
}

function isSceneBgNode(n) {
  return Boolean(n && n.nodeType === 1 && typeof n.getAttribute === 'function' && n.getAttribute('data-ag-scene-bg') === '1');
}

function isOnlySceneBgMutation(rec) {
  if (!rec || rec.type !== 'childList') return false;
  const added = rec.addedNodes || [];
  const removed = rec.removedNodes || [];
  if (added.length === 0 && removed.length === 0) return false;
  for (let i = 0; i < added.length; i++) {
    if (!isSceneBgNode(added[i])) return false;
  }
  for (let j = 0; j < removed.length; j++) {
    if (!isSceneBgNode(removed[j])) return false;
  }
  return true;
}

function syncSceneLayout() {
  if (!mounted || isPlugin) return;

  const hole = hasBrowserHoleActive();
  const studioOpen = isStudioVisible();
  const nextTarget = targetEl && targetEl.isConnected
    ? targetEl
    : findMainContentTarget();
  const nextComposer = composerEl && composerEl.isConnected && isElementVisible(composerEl)
    ? composerEl
    : findComposerElement();
  rebindResizeObserver(nextTarget, nextComposer);

  syncComposerCrest(hole, studioOpen, nextComposer);

  if (hole || studioOpen) {
    clearHomeArt();
    teardownLiveCanvas();
    return;
  }

  let width = win ? win.innerWidth : 0;
  let height = win ? win.innerHeight : 0;

  if (nextTarget && typeof nextTarget.getBoundingClientRect === 'function') {
    try {
      const rect = nextTarget.getBoundingClientRect();
      if (rect && rect.width > 0 && rect.height > 0) {
        width = Math.round(rect.width);
        height = Math.round(rect.height);
      }
    } catch (e) {}
  }

  if (width < MIN_SCENE_W || height < MIN_SCENE_H) {
    clearHomeArt();
    teardownLiveCanvas();
    return;
  }

  const isHome = isEmptyHomeScreen(nextTarget);
  if (isHome) {
    const dataUrl = bakeHomeArtDataUrl(width, height, currentMode);
    applyHomeArt(dataUrl);
    ensureLiveCanvas(nextTarget, 'home', width, height);
  } else {
    clearHomeArt();
    ensureLiveCanvas(nextTarget, 'chat', width, height);
  }
}

function scheduleSceneSync() {
  if (!mounted || isPlugin || rafPending) return;
  rafPending = true;
  const run = () => {
    rafPending = false;
    rafId = 0;
    syncHeroSeal();
    syncSceneLayout();
  };
  if (win && typeof win.requestAnimationFrame === 'function') {
    rafId = win.requestAnimationFrame(run);
  } else {
    run();
  }
}

function purgeLegacyNodes(keepCrest) {
  if (!doc || typeof doc.getElementById !== 'function') return;
  for (let i = 0; i < LEGACY_NODE_IDS.length; i++) {
    const id = LEGACY_NODE_IDS[i];
    try {
      const node = doc.getElementById(id);
      if (!node) continue;
      if (keepCrest && node === keepCrest) continue;
      node.remove();
    } catch (e) {}
  }
}

function attachToBody() {
  if (!mounted || !doc || isPlugin) return;
  const hostBody = getBody();
  if (!hostBody) return;

  if (!crestEl) {
    crestEl = buildComposerCrest();
  }
  purgeLegacyNodes(crestEl);

  crestEl.setAttribute('data-mode', currentMode);
  applyCrestPalette(currentMode);

  if (crestEl.parentNode !== hostBody) {
    hostBody.appendChild(crestEl);
  }

  syncHeroSeal();
  syncSceneLayout();

  if (!resizeObserver && typeof ResizeObserver !== 'undefined') {
    try {
      resizeObserver = new ResizeObserver(() => {
        scheduleSceneSync();
      });
      if (targetEl) resizeObserver.observe(targetEl);
      if (composerEl) resizeObserver.observe(composerEl);
    } catch (e) {}
  }

  if (!resizeHandler && win && typeof win.addEventListener === 'function') {
    resizeHandler = () => scheduleSceneSync();
    win.addEventListener('resize', resizeHandler, { passive: true });
  }

  if (!routeHandler && win && typeof win.addEventListener === 'function') {
    routeHandler = () => scheduleSceneSync();
    win.addEventListener('popstate', routeHandler, { passive: true });
    win.addEventListener('agytheme:route-change', routeHandler, { passive: true });
  }

  if (!visibilityHandler && doc && typeof doc.addEventListener === 'function') {
    visibilityHandler = () => {
      if (doc.hidden) {
        stopLiveLoop();
      } else {
        scheduleSceneSync();
      }
    };
    doc.addEventListener('visibilitychange', visibilityHandler, { passive: true });
  }

  if (!motionMql && win && typeof win.matchMedia === 'function') {
    try {
      motionMql = win.matchMedia('(prefers-reduced-motion: reduce)');
      motionHandler = () => scheduleSceneSync();
      if (motionMql && typeof motionMql.addEventListener === 'function') {
        motionMql.addEventListener('change', motionHandler);
      }
    } catch (e) {}
  }

  if (!domObserver && typeof MutationObserver !== 'undefined') {
    try {
      domObserver = new MutationObserver((records) => {
        if (records && records.length > 0) {
          let relevant = false;
          for (let i = 0; i < records.length; i++) {
            if (!isOnlySceneBgMutation(records[i])) {
              relevant = true;
              break;
            }
          }
          if (!relevant) return;
        }
        scheduleSceneSync();
      });
      domObserver.observe(hostBody, { childList: true, subtree: true });
    } catch (e) {}
  }

  if (!bodyAttrObserver && typeof MutationObserver !== 'undefined') {
    try {
      bodyAttrObserver = new MutationObserver(() => {
        scheduleSceneSync();
      });
      bodyAttrObserver.observe(hostBody, {
        attributes: true,
        attributeFilter: ['data-has-browser-hole', 'class']
      });
    } catch (e) {}
  }

  if (!rootAttrObserver && rootEl && typeof MutationObserver !== 'undefined') {
    try {
      rootAttrObserver = new MutationObserver(() => {
        scheduleSceneSync();
      });
      rootAttrObserver.observe(rootEl, {
        attributes: true,
        attributeFilter: ['data-ag-studio-open', 'data-has-browser-hole']
      });
    } catch (e) {}
  }
}

return {
  mount() {
    if (mounted) {
      attachToBody();
      return;
    }
    mounted = true;
    const hostBody = getBody();
    if (hostBody) {
      attachToBody();
    } else if (doc && !dclHandler && typeof doc.addEventListener === 'function') {
      dclHandler = () => {
        if (dclHandler) {
          try { doc.removeEventListener('DOMContentLoaded', dclHandler); } catch (e) {}
          dclHandler = null;
        }
        attachToBody();
      };
      doc.addEventListener('DOMContentLoaded', dclHandler, { once: true });
    }
  },

  update(mode) {
    currentMode = mode === 'dark' ? 'dark' : 'light';
    lastBakeKey = '';
    lastBakedUrl = '';
    lastBakedCanvas = null;
    if (crestEl) {
      crestEl.setAttribute('data-mode', currentMode);
      applyCrestPalette(currentMode);
    }
    if (mounted && !isPlugin && (!crestEl || !crestEl.isConnected)) {
      attachToBody();
    } else if (mounted && !isPlugin) {
      scheduleSceneSync();
    }
  },

  unmount() {
    mounted = false;
    rafPending = false;
    if (rafId && win && typeof win.cancelAnimationFrame === 'function') {
      try { win.cancelAnimationFrame(rafId); } catch (e) {}
      rafId = 0;
    }
    if (dclHandler && doc) {
      try { doc.removeEventListener('DOMContentLoaded', dclHandler); } catch (e) {}
      dclHandler = null;
    }
    if (resizeHandler && win) {
      try { win.removeEventListener('resize', resizeHandler); } catch (e) {}
      resizeHandler = null;
    }
    if (routeHandler && win) {
      try {
        win.removeEventListener('popstate', routeHandler);
        win.removeEventListener('agytheme:route-change', routeHandler);
      } catch (e) {}
      routeHandler = null;
    }
    if (visibilityHandler && doc) {
      try { doc.removeEventListener('visibilitychange', visibilityHandler); } catch (e) {}
      visibilityHandler = null;
    }
    if (motionMql && motionHandler && typeof motionMql.removeEventListener === 'function') {
      try { motionMql.removeEventListener('change', motionHandler); } catch (e) {}
    }
    motionMql = null;
    motionHandler = null;
    if (resizeObserver) {
      try { resizeObserver.disconnect(); } catch (e) {}
      resizeObserver = null;
    }
    targetEl = null;
    composerEl = null;
    lastBakeKey = '';
    lastBakedUrl = '';
    lastCrestKey = '';
    if (domObserver) {
      try { domObserver.disconnect(); } catch (e) {}
      domObserver = null;
    }
    if (bodyAttrObserver) {
      try { bodyAttrObserver.disconnect(); } catch (e) {}
      bodyAttrObserver = null;
    }
    if (rootAttrObserver) {
      try { rootAttrObserver.disconnect(); } catch (e) {}
      rootAttrObserver = null;
    }
    teardownLiveCanvas();
    lastBakedCanvas = null;
    clearHomeArt();
    clearSealHost();
    if (crestEl) {
      try { crestEl.remove(); } catch (e) {}
      crestEl = null;
    }
    crestRefs = null;
    purgeLegacyNodes(null);
    if (doc && typeof doc.getElementById === 'function') {
      try {
        const stray = doc.getElementById(LIVE_CANVAS_ID);
        if (stray && stray.parentNode) stray.parentNode.removeChild(stray);
      } catch (e) {}
    }
  }
};
