// 宣纸朱砂 (Washi) runtime hook — compiled into THEME_HOOKS["washi"] = function(ctx) { ... }
// Home: "古卷泼墨" rendered live behind the UI by the shared scene engine (runtime/24-live-scene.js) — aged Xuan paper,
// Five Shades of Pine-Soot Ink fluid diffusion with capillary mulberry fiber feathering, hushed cinnabar ink-bleed,
// liquid imperial gold veins, weathered Song double vermilion border, faint outer-margin reverse-bleed calligraphy,
// and carved collector seals in both Dark (candlelit smoked Xuan) and Light (sunlit rice-ivory Xuan) modes.
// Composer: a small ink-plum crest; greeting: a cinnabar seal host attribute styled by base.css.

const SVG_NS = 'http://www.w3.org/2000/svg';
const CREST_ID = 'ag-washi-composer-crest';
const SEAL_ATTR = 'data-ag-washi-seal-host';
const CREST_W = 108;
const CREST_H = 36;

const COMPOSER_SELECTOR = '#antigravity\\.agentSidePanelInputBox, [id="antigravity.agentSidePanelInputBox"], .surface-composer';
const COMPOSER_POPOVER_SELECTOR = '[role="listbox"], [role="menu"], [class*="bottom-full"], [data-radix-popper-content-wrapper], .bg-popover';

const safeCtx = ctx && typeof ctx === 'object' ? ctx : {};
const rootEl = safeCtx.root || (typeof document !== 'undefined' ? document.documentElement : null);
const doc = (rootEl && rootEl.ownerDocument) || (typeof document !== 'undefined' ? document : null);
const win = (doc && doc.defaultView) || (typeof window !== 'undefined' ? window : null);
const isPlugin = Boolean(safeCtx.isPluginFrame) || Boolean(rootEl && typeof rootEl.getAttribute === 'function' && rootEl.getAttribute('data-ag-page-type') === 'plugin');

let currentMode = safeCtx.mode === 'dark' ? 'dark' : 'light';
let crestEl = null;
let crestRefs = null;
let sealHost = null;
let composerEl = null;
let composerObserver = null;
let lastCrestKey = '';
let sceneApi = null;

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
  if (!isMounted() || isPlugin || !doc || doc.hidden) return;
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

function isMounted() {
  return Boolean(sceneApi && sceneApi.isMounted());
}

function ensureCrest() {
  const hostBody = doc && doc.body;
  if (!hostBody) return;
  if (!crestEl) crestEl = buildComposerCrest();
  crestEl.setAttribute('data-mode', currentMode);
  if (crestEl.parentNode !== hostBody) hostBody.appendChild(crestEl);
}

function bindComposer(next) {
  if (composerEl === next) return;
  if (composerObserver && composerEl) {
    try { composerObserver.unobserve(composerEl); } catch (e) {}
  }
  composerEl = next;
  if (!composerEl || typeof ResizeObserver === 'undefined') return;
  if (!composerObserver) {
    try {
      composerObserver = new ResizeObserver(function () {
        if (sceneApi) sceneApi.requestSync();
      });
    } catch (e) {
      composerObserver = null;
    }
  }
  if (composerObserver) {
    try { composerObserver.observe(composerEl); } catch (e) {}
  }
}

function clearExtras() {
  if (composerObserver) {
    try { composerObserver.disconnect(); } catch (e) {}
    composerObserver = null;
  }
  composerEl = null;
  lastCrestKey = '';
  clearSealHost();
  if (crestEl) {
    try { crestEl.remove(); } catch (e) {}
    crestEl = null;
  }
  crestRefs = null;
}

// ---- Live scene -------------------------------------------------------------------------------------------

// Organic handmade aged Xuan paper texture:
// R = tangled organic mulberry fibers (centered 128), G = aged tea-water foxing stains, B = antique cold-gold micro-flecks
function buildAgedXuanPaper(W, H, dpr, seed, kit) {
  const rng = kit.rng, mk = kit.canvas, cl = kit.cl;
  const rnd = rng(seed || 1122), u = H / 100;
  const c = mk(W, H);
  const g = c.getContext('2d');
  g.fillStyle = 'rgb(128,128,0)';
  g.fillRect(0, 0, W, H);
  g.lineCap = 'round';

  for (let i = 0; i < 40; i++) {
    const fx = rnd() * W, fy = rnd() * H, fr = (6 + rnd() * 22) * u;
    const isEdge = fx < W * 0.28 || fx > W * 0.78 || fy < H * 0.16 || fy > H * 0.84;
    const val = isEdge ? cl(168 + rnd() * 68) : cl(104 + rnd() * 48);
    const rg = g.createRadialGradient(fx, fy, 0, fx, fy, fr);
    rg.addColorStop(0.0, 'rgba(128,' + val + ',0,0.16)');
    rg.addColorStop(1.0, 'rgba(128,128,0,0.0)');
    g.fillStyle = rg;
    g.beginPath();
    g.arc(fx, fy, fr, 0, Math.PI * 2);
    g.fill();
  }

  const nFibers = Math.min(5400, Math.round((W * H) / (135 * dpr)));
  for (let i = 0; i < nFibers; i++) {
    const x = rnd() * W, y = rnd() * H, an = rnd() * Math.PI * 2;
    const isLong = rnd() < 0.18;
    const len = isLong ? (2.2 + rnd() * 5.6) * u : (0.55 + rnd() * 2.0) * u;
    const bend = (rnd() - 0.5) * len * 0.68;
    const v = cl(128 + (rnd() < 0.52 ? 1 : -1) * (13 + rnd() * 34));
    const a = isLong ? 0.15 + rnd() * 0.22 : 0.15 + rnd() * 0.24;
    g.strokeStyle = 'rgba(' + v + ',128,0,' + a.toFixed(3) + ')';
    g.lineWidth = Math.max(0.55, (0.28 + rnd() * 0.45) * dpr);
    const ex = x + Math.cos(an) * len, ey = y + Math.sin(an) * len;
    g.beginPath();
    g.moveTo(x, y);
    g.quadraticCurveTo((x + ex) * 0.5 - Math.sin(an) * bend, (y + ey) * 0.5 + Math.cos(an) * bend, ex, ey);
    g.stroke();
  }

  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 240; i++) {
    let fx = rnd(), fy = rnd();
    if (rnd() < 0.46) {
      fx = rnd() * 0.30;
      fy = rnd();
    }
    const cdx = (fx - 0.56) / 0.23, cdy = (fy - 0.50) / 0.17;
    if (cdx * cdx + cdy * cdy < 1.0 && rnd() < 0.88) continue;
    const sz = (0.45 + Math.pow(rnd(), 2.8) * 1.45) * dpr;
    g.fillStyle = 'rgb(0,0,' + cl(75 + rnd() * 180) + ')';
    g.fillRect(fx * W, fy * H, sz, sz);
  }
  g.globalCompositeOperation = 'source-over';
  return c;
}

function drawSquareSeal(ctx, cx, cy, w, h, ch1, ch2, rnd, u, col, poly) {
  const sx = cx - w / 2, sy = cy - h / 2;
  const jr = function () { return (rnd() - 0.5) * 0.12 * u; };
  ctx.save();
  ctx.fillStyle = col;
  poly(ctx, [[sx + jr(), sy + jr()], [sx + w + jr(), sy + jr()], [sx + w + jr(), sy + h + jr()], [sx + jr(), sy + h + jr()]]);
  ctx.fill();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.strokeStyle = '#000';
  ctx.lineWidth = Math.max(0.65, 0.10 * u);
  const pad = 0.14 * u;
  poly(ctx, [[sx + pad, sy + pad], [sx + w - pad, sy + pad], [sx + w - pad, sy + h - pad], [sx + pad, sy + h - pad]]);
  ctx.stroke();
  ctx.fillStyle = '#000';
  ctx.font = 'bold ' + Math.round(w * 0.64) + 'px "Songti SC","STSong",serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(ch1, cx, sy + h * 0.31);
  ctx.fillText(ch2, cx, sy + h * 0.71);
  for (let k = 0; k < 26; k++) {
    ctx.beginPath();
    ctx.arc(sx + rnd() * w, sy + rnd() * h, (0.04 + rnd() * 0.12) * u, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawOvalLeadSeal(ctx, cx, cy, rx, ry, ch1, ch2, rnd, u, col) {
  ctx.save();
  ctx.strokeStyle = col;
  ctx.lineWidth = Math.max(0.9, 0.16 * u);
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = col;
  ctx.font = 'bold ' + Math.round(rx * 1.15) + 'px "Songti SC","STSong",serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(ch1, cx, cy - ry * 0.34);
  ctx.fillText(ch2, cx, cy + ry * 0.36);
  ctx.globalCompositeOperation = 'destination-out';
  for (let k = 0; k < 16; k++) {
    ctx.beginPath();
    ctx.arc(cx + (rnd() - 0.5) * rx * 2.1, cy + (rnd() - 0.5) * ry * 2.1, (0.05 + rnd() * 0.11) * u, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function woodblockLine(ctx, x0, y0, x1, y1, lw, alpha, seed, u, noise2) {
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const segs = Math.max(12, Math.round(dist / Math.max(1, 0.9 * u)));
  ctx.save();
  ctx.lineCap = 'round';
  const isVert = Math.abs(x1 - x0) < Math.abs(y1 - y0);
  for (let i = 0; i < segs; i++) {
    const t0 = i / segs, t1 = (i + 1) / segs;
    const n = noise2(i * 0.24, seed);
    if (n < 0.14) continue;
    const jit0 = (noise2(i * 0.48, seed + 5.1) - 0.5) * 0.16 * u;
    const jit1 = (noise2((i + 1) * 0.48, seed + 5.1) - 0.5) * 0.16 * u;
    const ax = x0 + (x1 - x0) * t0 + (isVert ? jit0 : 0);
    const ay = y0 + (y1 - y0) * t0 + (isVert ? 0 : jit0);
    const bx = x0 + (x1 - x0) * t1 + (isVert ? jit1 : 0);
    const by = y0 + (y1 - y0) * t1 + (isVert ? 0 : jit1);
    ctx.strokeStyle = 'rgba(255,0,0,' + (alpha * (0.55 + 0.45 * n)).toFixed(3) + ')';
    ctx.lineWidth = lw * (0.76 + 0.44 * n);
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
  }
  ctx.restore();
}

// Builds uPaper (fibers/foxing/gold-dust) and uOverlay (R=weathered double border, G=outer-margin reverse-bleed script, B=carved seals)
function buildScroll(W, H, dpr, mode, kit) {
  const rng = kit.rng, noise2 = kit.noise2, mk = kit.canvas, poly = kit.poly;
  const safeDpr = Math.max(1, dpr || 1);
  const rnd = rng(1122), u = H / 100;
  const X = function (x) { return x * W; };
  const Y = function (y) { return y * H; };

  const paper = buildAgedXuanPaper(W, H, safeDpr, 1122, kit);
  const ov = mk(W, H), oc = ov.getContext('2d');
  const ruleL = mk(W, H), tmpG = mk(W, H), ghostL = mk(W, H), sealL = mk(W, H);
  const rc = ruleL.getContext('2d'), tgc = tmpG.getContext('2d'), gc = ghostL.getContext('2d'), sc = sealL.getContext('2d');

  // Weathered Song double vermilion border inset cleanly around the scroll
  const mL = X(0.026), mR = X(0.974), mT = Y(0.068), mB = Y(0.944);
  const gap = Math.max(2.4, 0.52 * u);
  const thickW = Math.max(1.25, 0.24 * u), thinW = Math.max(0.7, 0.12 * u);

  woodblockLine(rc, mL, mT, mR, mT, thickW, 0.50, 1.1, u, noise2);
  woodblockLine(rc, mL, mB, mR, mB, thickW, 0.50, 2.2, u, noise2);
  woodblockLine(rc, mL, mT, mL, mB, thickW, 0.56, 3.3, u, noise2);
  woodblockLine(rc, mR, mT, mR, mB, thickW, 0.56, 4.4, u, noise2);
  woodblockLine(rc, mL + gap, mT + gap, mR - gap, mT + gap, thinW, 0.34, 5.5, u, noise2);
  woodblockLine(rc, mL + gap, mB - gap, mR - gap, mB - gap, thinW, 0.34, 6.6, u, noise2);
  woodblockLine(rc, mL + gap, mT + gap, mL + gap, mB - gap, thinW, 0.38, 7.7, u, noise2);
  woodblockLine(rc, mR - gap, mT + gap, mR - gap, mB - gap, thinW, 0.38, 8.8, u, noise2);

  // Spine divider tucked inside sidebar right edge + faint far-right column ticks (keeps center 100% open)
  const sx = X(0.194);
  woodblockLine(rc, sx, mT + gap, sx, mB - gap, thinW * 0.9, 0.28, 13.4, u, noise2);
  woodblockLine(rc, X(0.918), mT + gap, X(0.918), mB - gap, thinW * 0.85, 0.26, 15.2, u, noise2);
  woodblockLine(rc, X(0.864), mT + gap, X(0.864), mB - gap, thinW * 0.85, 0.16, 17.8, u, noise2);

  // Faint outer-margin vertical calligraphy bleeding softly from reverse side (透背墨影)
  const fs = Math.max(11, Math.round(2.35 * u));
  tgc.font = fs + 'px "Songti SC","STSong",serif';
  tgc.textAlign = 'center';
  tgc.textBaseline = 'top';
  const marginCols = [
    { x: 0.068, y: 0.14, txt: '清风徐来水波不兴白露横江水光接天', a: 0.42 },
    { x: 0.128, y: 0.18, txt: '浩浩乎如冯虚御风而不知其所止', a: 0.32 },
    { x: 0.946, y: 0.18, txt: '惟江上之清风与山间之明月取之无禁', a: 0.40 },
    { x: 0.892, y: 0.14, txt: '造物者之无尽藏也而吾与子之所共适', a: 0.26 }
  ];
  for (let ci = 0; ci < marginCols.length; ci++) {
    const col = marginCols[ci];
    const chars = Array.from(col.txt);
    for (let i = 0; i < chars.length; i++) {
      const cy = Y(col.y) + i * fs * 1.28;
      if (cy > mB - fs * 1.2) break;
      const n = 0.60 + 0.40 * noise2(col.x * 20, i * 0.65);
      tgc.fillStyle = 'rgba(0,255,0,' + (col.a * n).toFixed(3) + ')';
      tgc.fillText(chars[i], X(col.x), cy);
    }
  }
  gc.save();
  gc.filter = 'blur(' + Math.max(0.7, 0.16 * u) + 'px)';
  gc.drawImage(tmpG, 0, 0);
  gc.filter = 'none';
  gc.restore();

  // Hand-carved collector's cinnabar seals (引首椭圆印 + 左下/右下藏书方印)
  drawOvalLeadSeal(sc, X(0.946), Y(0.118), 0.95 * u, 1.85 * u, '墨', '缘', rnd, u, 'rgba(0,0,255,0.88)');
  drawSquareSeal(sc, X(0.082), Y(0.848), 2.35 * u, 4.10 * u, '宣', '和', rnd, u, 'rgba(0,0,255,0.92)', poly);
  drawSquareSeal(sc, X(0.892), Y(0.858), 2.10 * u, 3.65 * u, '墨', '韵', rnd, u, 'rgba(0,0,255,0.88)', poly);

  // Additive RGB channel pack (R=border, G=ghosted script, B=seals) without CPU imageData readback
  oc.fillStyle = '#000';
  oc.fillRect(0, 0, W, H);
  oc.globalCompositeOperation = 'lighter';
  oc.drawImage(ruleL, 0, 0);
  oc.drawImage(ghostL, 0, 0);
  oc.drawImage(sealL, 0, 0);
  oc.globalCompositeOperation = 'source-over';

  return { tex: { uPaper: paper, uOverlay: ov } };
}


var SCROLL_FRAGMENT = [
  'uniform sampler2D uPaper;',
  'uniform sampler2D uOverlay;',
  'float fbm6(vec2 p){ float a=0.5, s=0.0; for(int i=0;i<6;i++){ s+=a*vn(p); p=mat2(1.62,1.18,-1.18,1.62)*p; a*=0.5; } return s; }',
  'mat2 r2(float a){ float c=cos(a), s=sin(a); return mat2(c,-s,s,c); }',
  'float sq(float x){ return x*x; }',
  'vec3 softRoll(vec3 c){ float k=0.68; vec3 ex=max(c-k,0.0); return min(c,k)+(1.0-k)*ex/(ex+(1.0-k)); }',
  'void main(){',
  '  vec2 R=uRes/uDpr, P=gl_FragCoord.xy/uDpr, uv=vUv, px=1.0/uRes;',
  '  float asp=R.x/R.y, t=uTime;',
  '  vec3 pap=texture(uPaper,uv).rgb;',
  '  float fib=pap.r-0.5, fox=pap.g, goldDust=pap.b;',
  '  float fx=texture(uPaper,uv+vec2(px.x*1.4,0.0)).r-texture(uPaper,uv-vec2(px.x*1.4,0.0)).r;',
  '  float fy=texture(uPaper,uv+vec2(0.0,px.y*1.4)).r-texture(uPaper,uv-vec2(0.0,px.y*1.4)).r;',
  '  float deckle=(fbm(vec2(P.x*0.008,P.y*0.13))-0.5)*0.10;',
  '  float pulp=(vn(P*0.38)-0.5)*0.50+(vn(r2(0.77)*P*0.92)-0.5)*0.40;',
  '  vec3 Npap=normalize(vec3(-fx*2.4,-fy*2.4,1.0));',
  '  float flicker=0.975+0.025*sin(t*2.6)*sin(t*1.4+0.9);',
  '  vec2 amb=vec2(0.32+0.34*cos(t*0.032),0.58+0.22*sin(t*0.022));',
  '  vec2 lp=mix(amb,uMouse,uAct);',
  '  vec3 L=normalize(vec3((lp-uv)*vec2(asp,1.0),0.42));',
  '  vec3 H=normalize(L+vec3(0.0,0.0,1.0));',
  '  float ld=length((uv-lp)*vec2(asp,1.0));',
  '  float near=exp(-ld*ld/(0.32*0.32))*flicker;',
  '  vec2 curVec=(uv-uMouse)*vec2(asp,1.0);',
  '  vec2 curPush=curVec*exp(-dot(curVec,curVec)*9.0)*0.038*uAct;',
  '  vec2 p=(uv-vec2(0.34,0.48))*vec2(asp,1.0)*1.38-curPush;',
  '  float slow=t*0.0095;',
  '  vec2 q=vec2(fbm6(p+vec2(1.4,2.8)+vec2(slow*0.52,-slow*0.34)),fbm6(p+vec2(6.3,4.1)+vec2(-slow*0.40,slow*0.46)));',
  '  vec2 r=vec2(fbm6(p+1.82*q+vec2(2.7,8.9)+vec2(slow*0.26,slow*0.20)),fbm6(p+1.82*q+vec2(9.1,1.6)+vec2(-slow*0.24,-slow*0.28)));',
  '  vec2 cap=vec2(fib,pulp*0.25+deckle)*0.056;',
  '  float f=fbm6(p+2.12*r+cap);',
  '  float f2=fbm(p*1.65-1.32*q+vec2(3.5,6.2)+cap*1.4);',
  '  float centerR=length((uv-vec2(0.56,0.50))*vec2(asp*0.84,1.06));',
  '  float rimEnergy=smoothstep(0.14,0.84,centerR);',
  '  float leftFlow=exp(-sq((uv.x-0.12)/0.28));',
  '  vec2 rTop=(uv-vec2(0.90,0.20))*vec2(asp,1.0);',
  '  vec2 rBot=(uv-vec2(0.88,0.84))*vec2(asp,1.0);',
  '  float rightFlow=exp(-dot(rTop,rTop)*2.1)+exp(-dot(rBot,rBot)*2.2)*0.72;',
  '  float zoneRich=clamp(0.28+0.72*rimEnergy+0.48*leftFlow+0.36*rightFlow,0.0,1.28);',
  '  float wash1=smoothstep(0.26,0.70,f);',
  '  float waterEdge1=exp(-sq((f-0.43)/0.026));',
  '  float waterEdge2=exp(-sq((f-0.61)/0.020));',
  '  float capRing=clamp(waterEdge1*0.62+waterEdge2*0.46,0.0,0.88);',
  '  float darkCurl=smoothstep(0.52,0.82,f*0.62+(1.0-r.y)*0.48);',
  '  float vermPocket=smoothstep(0.54,0.84,q.y)*smoothstep(0.42,0.76,f2)*(0.20+0.95*leftFlow+0.55*rightFlow);',
  '  float gran=(vn(P*0.72+r*2.8)-0.5)*0.14+fib*0.30+deckle+pulp*0.07;',
  '  float bandF=smoothstep(0.36,0.65,f)*(1.0-smoothstep(0.52,0.79,f));',
  '  float bandF2=smoothstep(0.42,0.70,f2)*(1.0-smoothstep(0.56,0.84,f2));',
  '  float veinBreak=smoothstep(0.30,0.68,vn(p*4.6+r*2.2));',
  '  float rimScale=0.26+0.86*rimEnergy;',
  '  vec3 ov=texture(uOverlay,uv).rgb;',
  '  float ruleAmt=clamp(ov.r*(0.78+fib*0.48),0.0,1.0);',
  '  float ghostAmt=clamp(ov.g*(0.76+fib*0.45),0.0,1.0);',
  '  float sealAmt=clamp(ov.b*(0.86+fib*0.45),0.0,1.0);',
  '  vec3 col;',
  '  if(uDark>0.5){',
  '    vec3 agedPaper=vec3(0.022,0.0175,0.0135);',
  '    vec3 parchmentHi=vec3(0.064,0.049,0.033);',
  '    vec3 teaInkWash=vec3(0.042,0.030,0.020);',
  '    vec3 denseInk=vec3(0.010,0.0088,0.0086);',
  '    vec3 charredInk=vec3(0.0028,0.0025,0.0026);',
  '    vec3 antiqueVerm=vec3(0.155,0.025,0.015);',
  '    col=mix(agedPaper,parchmentHi*0.62,smoothstep(0.24,0.78,q.x)*(0.55+0.45*zoneRich));',
  '    col=mix(col,vec3(0.032,0.021,0.012),clamp((fox-0.5)*1.45,0.0,0.58));',
  '    col=mix(col,mix(teaInkWash,denseInk,smoothstep(0.35,0.76,r.x))*(0.85+0.35*zoneRich),wash1*0.84);',
  '    col+=parchmentHi*waterEdge1*0.42*zoneRich;',
  '    col=mix(col,charredInk,darkCurl*0.76);',
  '    col*=(1.0-capRing*0.36);',
  '    col=mix(col,antiqueVerm*(0.72+0.48*near),clamp(vermPocket*0.74,0.0,0.68));',
  '    col*=(1.0+gran*0.72);',
  '    float pA=exp(-sq((r.x-0.51)/(0.011*1.12)))*bandF*veinBreak*rimScale;',
  '    float pB=exp(-sq((q.y-0.49)/(0.0085*1.12)))*bandF2*veinBreak*rimScale;',
  '    vec3 Ng1=normalize(vec3((h22(floor(P*1.45))-0.5)*1.18,1.0));',
  '    vec3 Ng2=normalize(vec3((h22(floor(P*2.15+19.7))-0.5)*1.08,1.0));',
  '    vec3 Hkey=normalize(normalize(vec3(-0.34,0.28,0.90))+vec3(0.0,0.0,1.0));',
  '    vec3 Hfill=normalize(normalize(vec3(0.38,-0.24,0.89))+vec3(0.0,0.0,1.0));',
  '    float facSteady=pow(max(dot(Ng1,Hkey),0.0),7.5)*0.62+pow(max(dot(Ng2,Hfill),0.0),9.0)*0.38;',
  '    float facSoft=pow(max(dot(Ng1,H),0.0),10.0)*(0.16+0.52*near);',
  '    float powderTex=clamp(facSteady*1.22+facSoft*0.55,0.0,1.45);',
  '    float microGrain=smoothstep(0.18,0.88,facSteady);',
  '    vec2 wv=(uv-vec2(0.28,0.42))*vec2(asp*0.70,0.95);',
  '    float scrollShade=0.66+0.38*exp(-dot(wv,wv)*1.15)+0.28*near;',
  '    vec3 backBronze=vec3(0.38,0.225,0.042)*1.08;',
  '    vec3 bodyGold=vec3(0.76,0.510,0.095)*1.08;',
  '    vec3 brightDust=vec3(1.18,0.890,0.300)*1.08;',
  '    float backMask=clamp(pB*(0.62+0.38*microGrain)*0.72,0.0,0.76);',
  '    col=mix(col,mix(backBronze,bodyGold*0.88,microGrain)*(0.76*scrollShade),backMask);',
  '    float frontDensity=clamp(pA*0.92+pB*0.36,0.0,1.0);',
  '    float edgePowder=0.54+0.58*microGrain;',
  '    float frontMask=clamp(frontDensity*mix(edgePowder,1.0,smoothstep(0.35,0.85,frontDensity))*0.84,0.0,0.88);',
  '    vec3 frontCol=mix(backBronze*0.95,bodyGold,smoothstep(0.10,0.72,frontDensity))*(0.78*scrollShade)+brightDust*smoothstep(0.36,1.02,powderTex)*(0.38+0.34*frontDensity)*scrollShade;',
  '    col=mix(col,frontCol,frontMask);',
  '    col=softRoll(col);',
  '    col=mix(col,col*0.38+vec3(0.003,0.0025,0.0025),ghostAmt*0.74);',
  '    vec3 ruleCol=vec3(0.34,0.055,0.030)*(0.76+0.45*near);',
  '    col=mix(col,ruleCol,ruleAmt*0.68);',
  '    col=mix(col,vec3(0.48,0.058,0.028)*(0.78+0.44*near),sealAmt*0.90);',
  '    float papDiff=1.0+(dot(Npap,L)-L.z)*0.48;',
  '    float papSheen=pow(max(dot(Npap,H),0.0),18.0)*0.012*(0.35+0.90*near);',
  '    col=col*papDiff*(0.92+0.36*near)+vec3(1.0,0.84,0.60)*papSheen;',
  '    col*=(1.0-0.22*exp(-centerR*centerR*3.8));',
  '  }else{',
  '    float veinA=exp(-sq((r.x-0.51)/0.011))*bandF;',
  '    float veinB=exp(-sq((q.y-0.49)/0.0085))*bandF2;',
  '    float goldVein=clamp((veinA*0.88+veinB*0.64)*veinBreak*rimScale,0.0,1.0);',
  '    vec3 Ng=normalize(vec3((h22(floor(P*1.25))-0.5)*1.15,1.0));',
  '    float gSpec=pow(max(dot(Ng,H),0.0),34.0);',
  '    vec3 xuanBright=vec3(0.945,0.916,0.855);',
  '    vec3 xuanWarm=vec3(0.865,0.818,0.732);',
  '    vec3 teaStain=vec3(0.765,0.692,0.578);',
  '    vec3 paleInk=vec3(0.680,0.635,0.562);',
  '    vec3 midInk=vec3(0.360,0.328,0.292);',
  '    vec3 deepInk=vec3(0.115,0.102,0.092);',
  '    vec3 charInkL=vec3(0.038,0.034,0.031);',
  '    vec3 lightVerm=vec3(0.66,0.16,0.095);',
  '    float lightInkZone=clamp(0.10+0.78*rimEnergy+0.58*leftFlow+0.42*rightFlow,0.0,1.25);',
  '    float centerCalm=1.0-0.82*exp(-centerR*centerR*4.2);',
  '    col=mix(xuanBright,xuanWarm,smoothstep(0.22,0.80,q.x)*(0.40+0.55*zoneRich));',
  '    col=mix(col,teaStain,clamp((fox-0.48)*1.15,0.0,0.36)*(0.45+0.55*rimEnergy));',
  '    vec3 washTone=mix(paleInk,midInk,smoothstep(0.32,0.78,r.x));',
  '    col=mix(col,washTone,clamp(wash1*0.58*lightInkZone*centerCalm,0.0,0.64));',
  '    col=mix(col,deepInk,clamp(capRing*0.24*lightInkZone*centerCalm,0.0,0.30));',
  '    col=mix(col,xuanBright,clamp(waterEdge1*0.22*(1.0-wash1*0.5),0.0,0.22));',
  '    float curlAmt=clamp(darkCurl*(0.44*rimEnergy+0.34*leftFlow+0.24*rightFlow)*centerCalm,0.0,0.56);',
  '    col=mix(col,mix(deepInk,charInkL,smoothstep(0.62,0.88,darkCurl)),curlAmt);',
  '    col=mix(col,lightVerm,clamp(vermPocket*0.30*centerCalm,0.0,0.26));',
  '    col*=(1.0+gran*0.16);',
  '    vec3 lightGold=vec3(0.62,0.41,0.11)*(0.78+0.30*near)+vec3(1.0,0.90,0.62)*gSpec*(0.28+0.85*near);',
  '    col=mix(col,lightGold,clamp(goldVein*0.56*centerCalm,0.0,0.60));',
  '    col=mix(col,lightGold*0.94,clamp(goldDust*(0.36+0.54*near)*0.42*centerCalm,0.0,0.48));',
  '    col=mix(col,vec3(0.24,0.21,0.18),ghostAmt*0.30);',
  '    col=mix(col,vec3(0.58,0.10,0.055),ruleAmt*0.56);',
  '    col=mix(col,vec3(0.56,0.052,0.024)*(0.92+fib*0.45),sealAmt*0.92);',
  '    float papDiffL=1.0+(dot(Npap,L)-L.z)*0.24;',
  '    float papSheenL=pow(max(dot(Npap,H),0.0),20.0)*0.028*(0.30+0.70*near);',
  '    col=col*papDiffL+vec3(1.0,0.96,0.86)*papSheenL;',
  '    col*=mix(0.92,1.0,1.0-smoothstep(0.35,1.38,length((uv-0.5)*vec2(asp,1.0))));',
  '  }',
  '  o=vec4(outLin(col),1.0);',
  '}'
].join('\n');

if (typeof agLiveScene !== 'function') {
  return { mount: function () {}, update: function () {}, unmount: function () {} };
}

return agLiveScene(ctx, {
  id: 'washi',
  artTime: 524,
  fragment: function () { return SCROLL_FRAGMENT; },
  build: buildScroll,
  onSync: function (info, api) {
    sceneApi = api;
    if (info.plugin) return;
    ensureCrest();
    const composer = composerEl && composerEl.isConnected && isElementVisible(composerEl) ? composerEl : findComposerElement();
    bindComposer(composer);
    syncComposerCrest(info.hole, info.studio, composer);
    syncHeroSeal();
  },
  onMode: function (mode, api) {
    sceneApi = api;
    currentMode = mode;
    if (crestEl) {
      crestEl.setAttribute('data-mode', mode);
      applyCrestPalette(mode);
    }
  },
  onUnmount: function () {
    clearExtras();
  }
});
