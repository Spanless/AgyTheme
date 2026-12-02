/* 日蚀星穹 (Eclipse Cosmos v10.0.0) — Behind-UI Pure-Black Cosmic Eclipse Hook
   Plain function body compiled as THEME_HOOKS["eclipse"] = function(ctx) { ... }
   Bakes a pure #000000 cosmic starfield + dramatic Total Solar Eclipse occulting disc
   with a localized multi-spectral diamond-ring chromatic corona halo into an offscreen
   canvas PNG (with crisp SVG fallback), applied via --ag-home-art-bg / --ag-home-art-size /
   --ag-home-art-pos on document.documentElement so [data-main-content-body] renders it
   physically behind EVERY UI layer with ZERO fixed DOM overlays and ZERO text washout.
   - Empty Home (Dark): Pure #000000 void + crisp pinpoint stars (white + amber/rose/ice) +
     #000000 total eclipse disc + diamond-ring chromatic corona (#FFFDF5 -> #F7B955 ->
     #D968A8 -> #58C4DC fading cleanly into #000000).
   - Empty Home (Light): Pure #F9F9FA alabaster sky + delicate chromatic prism ring.
   - Active Chat: Whisper-subtle 60px top-edge cosmic corona halo (max 12% dark / 8% light).
   - Browser-hole / Studio / compact / plugin / unmount: clears CSS vars & removes any
     legacy fixed DOM nodes cleanly. CSP-safe static bake, zero rAF loops. */

const safeCtx = ctx && typeof ctx === 'object' ? ctx : {};
const doc = (safeCtx.root && safeCtx.root.ownerDocument) || (typeof document !== 'undefined' ? document : null);
const rootEl = safeCtx.root || (doc ? doc.documentElement : null);

const LEGACY_IDS = [
  'ag-eclipse-horizon',
  'ag-eclipse-scene',
  'ag-eclipse-stage',
  'ag-eclipse-grain',
  'ag-eclipse-corona'
];

const ART_BG_PROP = '--ag-home-art-bg';
const ART_SIZE_PROP = '--ag-home-art-size';
const ART_POS_PROP = '--ag-home-art-pos';

const MIN_SCENE_W = 480;
const MIN_SCENE_H = 320;
const MAX_SCENE_W = 1440;
const MAX_SCENE_H = 960;

let currentMode = safeCtx.mode === 'dark' ? 'dark' : 'light';
let mounted = false;
let lastAppliedKey = '';
let lastBakeKey = '';
let lastBakedUrl = '';
let domObserver = null;
let bodyAttrObserver = null;
let rootAttrObserver = null;
let resizeObserver = null;
let observedMainEl = null;
let resizeHandler = null;
let dclHandler = null;
let motionMql = null;
let motionHandler = null;
let syncRafId = null;
let syncTimerId = null;

const svgFallbackCache = Object.create(null);

function isPluginContext() {
  if (safeCtx.isPluginFrame) return true;
  if (rootEl && rootEl.getAttribute && rootEl.getAttribute('data-ag-page-type') === 'plugin') return true;
  return false;
}

function getBody() {
  return safeCtx.body || (doc ? doc.body : null);
}

function isReducedMotion() {
  try {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return Boolean(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }
  } catch (e) {}
  return false;
}

function createPrng(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function getEclipseGeometry(W, H) {
  const cx = W * 0.5;
  const cy = Math.max(82, Math.min(H * 0.21, 174));
  const r = Math.max(44, Math.min(W * 0.066, H * 0.112, 80));
  const angle = (-34 * Math.PI) / 180;
  const dx = cx + Math.cos(angle) * r;
  const dy = cy + Math.sin(angle) * r;
  return { cx: cx, cy: cy, r: r, angle: angle, dx: dx, dy: dy };
}

function paintDarkCosmos(ctx2d, W, H, reduced) {
  const g = getEclipseGeometry(W, H);
  const rand = createPrng(0xEC115E10);

  // 1. Pure #000000 cosmic void fading seamlessly into L1 #070709 at the bottom edge (0% blue cast)
  const skyGrad = ctx2d.createLinearGradient(0, 0, 0, H);
  skyGrad.addColorStop(0, '#000000');
  skyGrad.addColorStop(0.74, '#000000');
  skyGrad.addColorStop(1, '#070709');
  ctx2d.fillStyle = skyGrad;
  ctx2d.fillRect(0, 0, W, H);

  // 2. Crisp pinpoint starfield (white + faint amber / rose / ice tints, ZERO blurry blue fog)
  const starCount = reduced ? 135 : 225;
  const starColors = [
    [255, 255, 255],
    [245, 245, 247],
    [232, 233, 240],
    [247, 201, 110], // faint solar amber
    [234, 154, 200], // faint nebula rose
    [154, 221, 240]  // faint astral ice
  ];

  for (let i = 0; i < starCount; i++) {
    const sx = rand() * W;
    const sy = rand() * H;
    const distFromEclipse = Math.hypot(sx - g.cx, sy - g.cy);
    if (distFromEclipse < g.r * 1.06) continue;

    // Gentle attenuation behind centered empty-home greeting & composer text zone
    const inCenterTextBand =
      Math.abs(sx - W * 0.5) < W * 0.27 &&
      sy > H * 0.34 &&
      sy < H * 0.78;

    const tier = rand();
    let radius;
    let alpha;
    if (tier < 0.74) {
      radius = 0.42 + rand() * 0.42;
      alpha = 0.18 + rand() * 0.38;
    } else if (tier < 0.94) {
      radius = 0.85 + rand() * 0.42;
      alpha = 0.44 + rand() * 0.36;
    } else {
      radius = 1.25 + rand() * 0.32;
      alpha = 0.68 + rand() * 0.26;
    }

    if (inCenterTextBand) alpha *= 0.36;
    if (sy > H * 0.86) alpha *= Math.max(0.18, 1 - (sy - H * 0.86) / (H * 0.16));

    const tintRoll = rand();
    const rgb =
      tintRoll < 0.74
        ? starColors[Math.floor(rand() * 3)]
        : tintRoll < 0.85
          ? starColors[3]
          : tintRoll < 0.93
            ? starColors[4]
            : starColors[5];

    ctx2d.fillStyle = 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + alpha.toFixed(3) + ')';
    ctx2d.beginPath();
    ctx2d.arc(sx, sy, radius, 0, Math.PI * 2);
    ctx2d.fill();

    // Rare 1st-magnitude guide stars outside the center text zone get razor-thin diffraction needles
    if (tier >= 0.94 && !inCenterTextBand && distFromEclipse > g.r * 2.1) {
      const arm = 4.5 + rand() * 4.5;
      const spikeAlpha = (alpha * 0.34).toFixed(3);
      ctx2d.save();
      ctx2d.strokeStyle = 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + spikeAlpha + ')';
      ctx2d.lineWidth = 0.55;
      ctx2d.beginPath();
      ctx2d.moveTo(sx - arm, sy);
      ctx2d.lineTo(sx + arm, sy);
      ctx2d.moveTo(sx, sy - arm);
      ctx2d.lineTo(sx, sy + arm);
      ctx2d.stroke();
      ctx2d.restore();
    }
  }

  // 3. Localized Multi-Spectral Chromatic Corona Halo (fades cleanly into #000000)
  // 3a. Outer equatorial astral-cyan dispersion halo (#58C4DC)
  ctx2d.save();
  ctx2d.translate(g.cx, g.cy);
  ctx2d.rotate((-16 * Math.PI) / 180);
  ctx2d.scale(1.28, 0.94);
  const cyanHalo = ctx2d.createRadialGradient(0, 0, g.r * 0.92, 0, 0, g.r * 2.55);
  cyanHalo.addColorStop(0, 'rgba(88, 196, 220, 0.16)');
  cyanHalo.addColorStop(0.32, 'rgba(88, 196, 220, 0.085)');
  cyanHalo.addColorStop(0.64, 'rgba(88, 196, 220, 0.025)');
  cyanHalo.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx2d.fillStyle = cyanHalo;
  ctx2d.beginPath();
  ctx2d.arc(0, 0, g.r * 2.55, 0, Math.PI * 2);
  ctx2d.fill();
  ctx2d.restore();

  // 3b. Mid-corona nebula-rose & violet chromospheric dispersion (#D968A8 / #C87AE8)
  ctx2d.save();
  ctx2d.globalCompositeOperation = 'lighter';
  const roseOx = g.cx - g.r * 0.14;
  const roseOy = g.cy + g.r * 0.08;
  const roseHalo = ctx2d.createRadialGradient(roseOx, roseOy, g.r * 0.88, roseOx, roseOy, g.r * 2.15);
  roseHalo.addColorStop(0, 'rgba(217, 104, 168, 0.24)');
  roseHalo.addColorStop(0.35, 'rgba(200, 122, 232, 0.11)');
  roseHalo.addColorStop(0.70, 'rgba(154, 114, 242, 0.028)');
  roseHalo.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx2d.fillStyle = roseHalo;
  ctx2d.beginPath();
  ctx2d.arc(roseOx, roseOy, g.r * 2.15, 0, Math.PI * 2);
  ctx2d.fill();

  // 3c. Silky solar-corona equatorial streamers (restrained long-exposure photography plumes)
  const streamerCount = reduced ? 8 : 14;
  for (let i = 0; i < streamerCount; i++) {
    const baseAngle = (-16 * Math.PI) / 180 + (i / streamerCount) * Math.PI * 2 + (rand() - 0.5) * 0.18;
    const eqBias = Math.abs(Math.cos(baseAngle + (16 * Math.PI) / 180));
    const len = g.r * (1.38 + eqBias * 0.92 + rand() * 0.28);
    const spread = 0.075 + rand() * 0.085;
    const xEnd = g.cx + Math.cos(baseAngle) * len;
    const yEnd = g.cy + Math.sin(baseAngle) * len;
    const plumeGrad = ctx2d.createLinearGradient(
      g.cx + Math.cos(baseAngle) * g.r * 0.96,
      g.cy + Math.sin(baseAngle) * g.r * 0.96,
      xEnd,
      yEnd
    );
    const plumeAlpha = 0.04 + eqBias * 0.055;
    plumeGrad.addColorStop(0, 'rgba(247, 185, 85, ' + plumeAlpha.toFixed(3) + ')');
    plumeGrad.addColorStop(0.42, 'rgba(217, 104, 168, ' + (plumeAlpha * 0.52).toFixed(3) + ')');
    plumeGrad.addColorStop(0.76, 'rgba(88, 196, 220, ' + (plumeAlpha * 0.24).toFixed(3) + ')');
    plumeGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx2d.fillStyle = plumeGrad;
    ctx2d.beginPath();
    ctx2d.moveTo(g.cx + Math.cos(baseAngle - spread) * g.r * 0.95, g.cy + Math.sin(baseAngle - spread) * g.r * 0.95);
    ctx2d.quadraticCurveTo(
      g.cx + Math.cos(baseAngle - spread * 0.3) * len * 0.65,
      g.cy + Math.sin(baseAngle - spread * 0.3) * len * 0.65,
      xEnd,
      yEnd
    );
    ctx2d.quadraticCurveTo(
      g.cx + Math.cos(baseAngle + spread * 0.3) * len * 0.65,
      g.cy + Math.sin(baseAngle + spread * 0.3) * len * 0.65,
      g.cx + Math.cos(baseAngle + spread) * g.r * 0.95,
      g.cy + Math.sin(baseAngle + spread) * g.r * 0.95
    );
    ctx2d.closePath();
    ctx2d.fill();
  }

  // 3d. Inner solar-amber corona envelope (#F7B955 -> #D968A8 -> #000000)
  const amberOx = g.cx + Math.cos(g.angle) * g.r * 0.08;
  const amberOy = g.cy + Math.sin(g.angle) * g.r * 0.08;
  const amberHalo = ctx2d.createRadialGradient(amberOx, amberOy, g.r * 0.90, amberOx, amberOy, g.r * 1.92);
  amberHalo.addColorStop(0, 'rgba(255, 253, 245, 0.72)');
  amberHalo.addColorStop(0.14, 'rgba(247, 185, 85, 0.54)');
  amberHalo.addColorStop(0.40, 'rgba(247, 185, 85, 0.20)');
  amberHalo.addColorStop(0.68, 'rgba(217, 104, 168, 0.07)');
  amberHalo.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx2d.fillStyle = amberHalo;
  ctx2d.beginPath();
  ctx2d.arc(amberOx, amberOy, g.r * 1.92, 0, Math.PI * 2);
  ctx2d.fill();

  // 3e. Tight incandescent inner chromosphere rim
  const rimGrad = ctx2d.createRadialGradient(g.cx, g.cy, g.r * 0.97, g.cx, g.cy, g.r * 1.14);
  rimGrad.addColorStop(0, 'rgba(255, 253, 245, 0.86)');
  rimGrad.addColorStop(0.45, 'rgba(247, 185, 85, 0.42)');
  rimGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx2d.fillStyle = rimGrad;
  ctx2d.beginPath();
  ctx2d.arc(g.cx, g.cy, g.r * 1.14, 0, Math.PI * 2);
  ctx2d.fill();
  ctx2d.restore();

  // 4. Dramatic Pure #000000 Total Solar Eclipse Occulting Core
  ctx2d.save();
  ctx2d.fillStyle = '#000000';
  ctx2d.beginPath();
  ctx2d.arc(g.cx, g.cy, g.r, 0, Math.PI * 2);
  ctx2d.fill();

  // Razor-thin luminous limb arc hugging the diamond-ring hemisphere
  const arcGrad = ctx2d.createLinearGradient(
    g.cx + Math.cos(g.angle - 1.2) * g.r,
    g.cy + Math.sin(g.angle - 1.2) * g.r,
    g.cx + Math.cos(g.angle + 1.2) * g.r,
    g.cy + Math.sin(g.angle + 1.2) * g.r
  );
  arcGrad.addColorStop(0, 'rgba(88, 196, 220, 0.0)');
  arcGrad.addColorStop(0.24, 'rgba(217, 104, 168, 0.42)');
  arcGrad.addColorStop(0.50, 'rgba(255, 253, 245, 0.95)');
  arcGrad.addColorStop(0.76, 'rgba(247, 185, 85, 0.56)');
  arcGrad.addColorStop(1, 'rgba(88, 196, 220, 0.0)');
  ctx2d.strokeStyle = arcGrad;
  ctx2d.lineWidth = 1.25;
  ctx2d.beginPath();
  ctx2d.arc(g.cx, g.cy, g.r + 0.35, g.angle - 1.28, g.angle + 1.28);
  ctx2d.stroke();
  ctx2d.restore();

  // 5. Localized Multi-Spectral Diamond-Ring Flare at upper-right contact limb
  ctx2d.save();
  ctx2d.globalCompositeOperation = 'lighter';

  // Chromatic dispersion ring around the diamond bead (astral cyan -> nebula rose -> solar amber)
  const flareOuter = ctx2d.createRadialGradient(g.dx, g.dy, 0, g.dx, g.dy, g.r * 0.95);
  flareOuter.addColorStop(0, 'rgba(255, 253, 245, 0.92)');
  flareOuter.addColorStop(0.14, 'rgba(247, 185, 85, 0.62)');
  flareOuter.addColorStop(0.36, 'rgba(217, 104, 168, 0.24)');
  flareOuter.addColorStop(0.64, 'rgba(88, 196, 220, 0.11)');
  flareOuter.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx2d.fillStyle = flareOuter;
  ctx2d.beginPath();
  ctx2d.arc(g.dx, g.dy, g.r * 0.95, 0, Math.PI * 2);
  ctx2d.fill();

  // Tight incandescent solar-gold & white core
  const flareCore = ctx2d.createRadialGradient(g.dx, g.dy, 0, g.dx, g.dy, g.r * 0.26);
  flareCore.addColorStop(0, 'rgba(255, 255, 255, 1)');
  flareCore.addColorStop(0.30, 'rgba(255, 253, 245, 0.88)');
  flareCore.addColorStop(0.65, 'rgba(247, 185, 85, 0.32)');
  flareCore.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx2d.fillStyle = flareCore;
  ctx2d.beginPath();
  ctx2d.arc(g.dx, g.dy, g.r * 0.26, 0, Math.PI * 2);
  ctx2d.fill();

  // Restrained optical diffraction cross on the diamond contact bead
  const mainLen = g.r * 0.96;
  const subLen = g.r * 0.42;
  ctx2d.translate(g.dx, g.dy);
  ctx2d.rotate((-16 * Math.PI) / 180);

  const horizStreak = ctx2d.createLinearGradient(-mainLen, 0, mainLen, 0);
  horizStreak.addColorStop(0, 'rgba(88, 196, 220, 0)');
  horizStreak.addColorStop(0.24, 'rgba(217, 104, 168, 0.24)');
  horizStreak.addColorStop(0.46, 'rgba(247, 185, 85, 0.72)');
  horizStreak.addColorStop(0.50, 'rgba(255, 253, 245, 0.98)');
  horizStreak.addColorStop(0.54, 'rgba(247, 185, 85, 0.72)');
  horizStreak.addColorStop(0.76, 'rgba(88, 196, 220, 0.22)');
  horizStreak.addColorStop(1, 'rgba(88, 196, 220, 0)');
  ctx2d.strokeStyle = horizStreak;
  ctx2d.lineWidth = 1.05;
  ctx2d.beginPath();
  ctx2d.moveTo(-mainLen, 0);
  ctx2d.lineTo(mainLen, 0);
  ctx2d.stroke();

  const vertStreak = ctx2d.createLinearGradient(0, -subLen, 0, subLen);
  vertStreak.addColorStop(0, 'rgba(217, 104, 168, 0)');
  vertStreak.addColorStop(0.35, 'rgba(247, 185, 85, 0.36)');
  vertStreak.addColorStop(0.50, 'rgba(255, 253, 245, 0.88)');
  vertStreak.addColorStop(0.65, 'rgba(247, 185, 85, 0.36)');
  vertStreak.addColorStop(1, 'rgba(88, 196, 220, 0)');
  ctx2d.strokeStyle = vertStreak;
  ctx2d.lineWidth = 0.8;
  ctx2d.beginPath();
  ctx2d.moveTo(0, -subLen);
  ctx2d.lineTo(0, subLen);
  ctx2d.stroke();

  ctx2d.fillStyle = '#FFFFFF';
  ctx2d.beginPath();
  ctx2d.arc(0, 0, 2.3, 0, Math.PI * 2);
  ctx2d.fill();
  ctx2d.restore();
}

function paintLightAlabasterPrism(ctx2d, W, H, reduced) {
  const g = getEclipseGeometry(W, H);
  const rand = createPrng(0xA1ABA57E);

  // 1. Pure #F9F9FA optical alabaster sky (0% blue cast)
  ctx2d.fillStyle = '#F9F9FA';
  ctx2d.fillRect(0, 0, W, H);

  // 2. Delicate astronomical chart micro-points
  const dotCount = reduced ? 32 : 54;
  for (let i = 0; i < dotCount; i++) {
    const sx = rand() * W;
    const sy = rand() * H;
    if (Math.hypot(sx - g.cx, sy - g.cy) < g.r * 1.15) continue;
    const inCenterTextBand =
      Math.abs(sx - W * 0.5) < W * 0.28 &&
      sy > H * 0.34 &&
      sy < H * 0.78;
    const rDot = 0.48 + rand() * 0.55;
    const baseAlpha = (0.06 + rand() * 0.10) * (inCenterTextBand ? 0.42 : 1);
    const roll = rand();
    const color =
      roll < 0.72
        ? 'rgba(13, 13, 16, ' + baseAlpha.toFixed(3) + ')'
        : roll < 0.86
          ? 'rgba(154, 72, 184, ' + (baseAlpha * 1.15).toFixed(3) + ')'
          : 'rgba(201, 138, 24, ' + (baseAlpha * 1.15).toFixed(3) + ')';
    ctx2d.fillStyle = color;
    ctx2d.beginPath();
    ctx2d.arc(sx, sy, rDot, 0, Math.PI * 2);
    ctx2d.fill();
  }

  // 3. Soft localized spectral prism halo around the eclipse ring
  const prismOuter = ctx2d.createRadialGradient(g.cx, g.cy, g.r * 0.90, g.cx, g.cy, g.r * 2.15);
  prismOuter.addColorStop(0, 'rgba(201, 138, 24, 0.13)');
  prismOuter.addColorStop(0.32, 'rgba(154, 72, 184, 0.085)');
  prismOuter.addColorStop(0.62, 'rgba(30, 136, 168, 0.045)');
  prismOuter.addColorStop(1, 'rgba(249, 249, 250, 0)');
  ctx2d.fillStyle = prismOuter;
  ctx2d.beginPath();
  ctx2d.arc(g.cx, g.cy, g.r * 2.15, 0, Math.PI * 2);
  ctx2d.fill();

  // Whisper-subtle cardinal observatory crosshairs
  ctx2d.save();
  ctx2d.strokeStyle = 'rgba(13, 13, 16, 0.08)';
  ctx2d.lineWidth = 0.75;
  const tickIn = g.r + 7;
  const tickOut = g.r + 18;
  ctx2d.beginPath();
  ctx2d.moveTo(g.cx, g.cy - tickIn);
  ctx2d.lineTo(g.cx, g.cy - tickOut);
  ctx2d.moveTo(g.cx, g.cy + tickIn);
  ctx2d.lineTo(g.cx, g.cy + tickOut);
  ctx2d.moveTo(g.cx - tickIn, g.cy);
  ctx2d.lineTo(g.cx - tickOut, g.cy);
  ctx2d.moveTo(g.cx + tickIn, g.cy);
  ctx2d.lineTo(g.cx + tickOut, g.cy);
  ctx2d.stroke();
  ctx2d.restore();

  // 4. Clean alabaster inner disc + delicate prismatic corona ring
  ctx2d.save();
  ctx2d.fillStyle = '#F9F9FA';
  ctx2d.beginPath();
  ctx2d.arc(g.cx, g.cy, g.r, 0, Math.PI * 2);
  ctx2d.fill();

  const ringGrad = ctx2d.createLinearGradient(g.cx - g.r, g.cy + g.r * 0.6, g.cx + g.r, g.cy - g.r * 0.6);
  ringGrad.addColorStop(0, 'rgba(30, 136, 168, 0.36)');
  ringGrad.addColorStop(0.32, 'rgba(154, 72, 184, 0.50)');
  ringGrad.addColorStop(0.68, 'rgba(201, 138, 24, 0.74)');
  ringGrad.addColorStop(0.86, 'rgba(245, 196, 81, 0.88)');
  ringGrad.addColorStop(1, 'rgba(208, 92, 62, 0.44)');
  ctx2d.strokeStyle = ringGrad;
  ctx2d.lineWidth = 1.35;
  ctx2d.beginPath();
  ctx2d.arc(g.cx, g.cy, g.r, 0, Math.PI * 2);
  ctx2d.stroke();

  // Whisper outer secondary refraction ring
  ctx2d.strokeStyle = 'rgba(154, 72, 184, 0.14)';
  ctx2d.lineWidth = 0.75;
  ctx2d.beginPath();
  ctx2d.arc(g.cx, g.cy, g.r + 3.2, 0, Math.PI * 2);
  ctx2d.stroke();
  ctx2d.restore();

  // 5. Delicate prism diamond-ring contact bead at upper-right limb
  ctx2d.save();
  const beadHalo = ctx2d.createRadialGradient(g.dx, g.dy, 0, g.dx, g.dy, g.r * 0.42);
  beadHalo.addColorStop(0, 'rgba(255, 255, 255, 0.96)');
  beadHalo.addColorStop(0.24, 'rgba(201, 138, 24, 0.42)');
  beadHalo.addColorStop(0.58, 'rgba(154, 72, 184, 0.16)');
  beadHalo.addColorStop(1, 'rgba(249, 249, 250, 0)');
  ctx2d.fillStyle = beadHalo;
  ctx2d.beginPath();
  ctx2d.arc(g.dx, g.dy, g.r * 0.42, 0, Math.PI * 2);
  ctx2d.fill();

  const lensLen = g.r * 0.46;
  ctx2d.translate(g.dx, g.dy);
  ctx2d.rotate((-16 * Math.PI) / 180);
  const streak = ctx2d.createLinearGradient(-lensLen, 0, lensLen, 0);
  streak.addColorStop(0, 'rgba(30, 136, 168, 0)');
  streak.addColorStop(0.32, 'rgba(154, 72, 184, 0.26)');
  streak.addColorStop(0.50, 'rgba(201, 138, 24, 0.74)');
  streak.addColorStop(0.68, 'rgba(30, 136, 168, 0.24)');
  streak.addColorStop(1, 'rgba(30, 136, 168, 0)');
  ctx2d.strokeStyle = streak;
  ctx2d.lineWidth = 0.85;
  ctx2d.beginPath();
  ctx2d.moveTo(-lensLen, 0);
  ctx2d.lineTo(lensLen, 0);
  ctx2d.stroke();

  ctx2d.fillStyle = '#C98A18';
  ctx2d.beginPath();
  ctx2d.arc(0, 0, 2.2, 0, Math.PI * 2);
  ctx2d.fill();
  ctx2d.fillStyle = '#FFFFFF';
  ctx2d.beginPath();
  ctx2d.arc(0, 0, 1.15, 0, Math.PI * 2);
  ctx2d.fill();
  ctx2d.restore();
}

function buildHomeFallbackSvg(mode) {
  if (svgFallbackCache[mode]) return svgFallbackCache[mode];
  let svg;
  if (mode === 'dark') {
    svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMin slice">' +
        '<defs>' +
          '<linearGradient id="ec-sky" x1="0" y1="0" x2="0" y2="1">' +
            '<stop offset="0%" stop-color="#000000"/>' +
            '<stop offset="76%" stop-color="#000000"/>' +
            '<stop offset="100%" stop-color="#070709"/>' +
          '</linearGradient>' +
          '<radialGradient id="ec-cyan" cx="50%" cy="50%" r="50%">' +
            '<stop offset="35%" stop-color="#58C4DC" stop-opacity="0.16"/>' +
            '<stop offset="72%" stop-color="#58C4DC" stop-opacity="0.03"/>' +
            '<stop offset="100%" stop-color="#000000" stop-opacity="0"/>' +
          '</radialGradient>' +
          '<radialGradient id="ec-corona" cx="50%" cy="50%" r="50%">' +
            '<stop offset="46%" stop-color="#FFFDF5" stop-opacity="0.86"/>' +
            '<stop offset="56%" stop-color="#F7B955" stop-opacity="0.54"/>' +
            '<stop offset="74%" stop-color="#D968A8" stop-opacity="0.16"/>' +
            '<stop offset="100%" stop-color="#000000" stop-opacity="0"/>' +
          '</radialGradient>' +
          '<radialGradient id="ec-diamond" cx="50%" cy="50%" r="50%">' +
            '<stop offset="0%" stop-color="#FFFFFF" stop-opacity="1"/>' +
            '<stop offset="18%" stop-color="#F7B955" stop-opacity="0.72"/>' +
            '<stop offset="48%" stop-color="#D968A8" stop-opacity="0.22"/>' +
            '<stop offset="76%" stop-color="#58C4DC" stop-opacity="0.08"/>' +
            '<stop offset="100%" stop-color="#000000" stop-opacity="0"/>' +
          '</radialGradient>' +
        '</defs>' +
        '<rect width="1440" height="900" fill="url(#ec-sky)"/>' +
        '<g fill="#F5F5F7" opacity="0.65">' +
          '<circle cx="148" cy="112" r="1.1"/><circle cx="290" cy="76" r="0.8"/><circle cx="430" cy="168" r="0.9"/>' +
          '<circle cx="1040" cy="94" r="1.2" fill="#F7C96E"/><circle cx="1195" cy="158" r="0.9" fill="#E89AC8"/>' +
          '<circle cx="1310" cy="86" r="1.0" fill="#9ADDF0"/><circle cx="212" cy="285" r="0.8"/>' +
          '<circle cx="1248" cy="312" r="0.9"/><circle cx="96" cy="460" r="1.1"/><circle cx="1340" cy="490" r="0.8"/>' +
        '</g>' +
        '<ellipse cx="720" cy="172" rx="220" ry="165" transform="rotate(-16 720 172)" fill="url(#ec-cyan)"/>' +
        '<circle cx="720" cy="172" r="148" fill="url(#ec-corona)"/>' +
        '<circle cx="720" cy="172" r="76" fill="#000000"/>' +
        '<circle cx="783" cy="130" r="68" fill="url(#ec-diamond)"/>' +
        '<circle cx="783" cy="130" r="2.6" fill="#FFFFFF"/>' +
      '</svg>';
  } else {
    svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMin slice">' +
        '<defs>' +
          '<radialGradient id="ecl-halo" cx="50%" cy="50%" r="50%">' +
            '<stop offset="44%" stop-color="#C98A18" stop-opacity="0.13"/>' +
            '<stop offset="68%" stop-color="#9A48B8" stop-opacity="0.07"/>' +
            '<stop offset="100%" stop-color="#F9F9FA" stop-opacity="0"/>' +
          '</radialGradient>' +
          '<linearGradient id="ecl-ring" x1="0%" y1="100%" x2="100%" y2="0%">' +
            '<stop offset="0%" stop-color="#1E88A8" stop-opacity="0.40"/>' +
            '<stop offset="45%" stop-color="#9A48B8" stop-opacity="0.54"/>' +
            '<stop offset="80%" stop-color="#C98A18" stop-opacity="0.78"/>' +
            '<stop offset="100%" stop-color="#F5C451" stop-opacity="0.88"/>' +
          '</linearGradient>' +
        '</defs>' +
        '<rect width="1440" height="900" fill="#F9F9FA"/>' +
        '<circle cx="720" cy="172" r="146" fill="url(#ecl-halo)"/>' +
        '<circle cx="720" cy="172" r="76" fill="#F9F9FA" stroke="url(#ecl-ring)" stroke-width="1.4"/>' +
        '<circle cx="783" cy="130" r="2.4" fill="#C98A18"/>' +
      '</svg>';
  }
  svgFallbackCache[mode] = 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")';
  return svgFallbackCache[mode];
}

function bakeHomeCosmosArt(width, height, mode) {
  const bw = Math.min(MAX_SCENE_W, Math.max(MIN_SCENE_W, Math.round(width / 32) * 32));
  const bh = Math.min(MAX_SCENE_H, Math.max(MIN_SCENE_H, Math.round(height / 32) * 32));
  const dpr = bw * bh > 1100000 ? 1.5 : 2;
  const reduced = isReducedMotion();
  const bakeKey = mode + '|' + bw + 'x' + bh + '@' + dpr + (reduced ? '|rm' : '');
  if (bakeKey === lastBakeKey && lastBakedUrl) return lastBakedUrl;

  if (doc && typeof doc.createElement === 'function') {
    try {
      const bufferCanvas = doc.createElement('canvas');
      bufferCanvas.width = Math.max(1, Math.round(bw * dpr));
      bufferCanvas.height = Math.max(1, Math.round(bh * dpr));
      const offCtx = typeof bufferCanvas.getContext === 'function' ? bufferCanvas.getContext('2d') : null;
      if (offCtx) {
        offCtx.save();
        offCtx.scale(dpr, dpr);
        if (mode === 'dark') {
          paintDarkCosmos(offCtx, bw, bh, reduced);
        } else {
          paintLightAlabasterPrism(offCtx, bw, bh, reduced);
        }
        offCtx.restore();

        if (typeof bufferCanvas.toDataURL === 'function') {
          const dataUrl = bufferCanvas.toDataURL('image/png');
          if (dataUrl && typeof dataUrl === 'string' && dataUrl.indexOf('data:image/') === 0) {
            const cssVal = 'url("' + dataUrl + '")';
            lastBakeKey = bakeKey;
            lastBakedUrl = cssVal;
            return cssVal;
          }
        }
      }
    } catch (e) {}
  }

  return buildHomeFallbackSvg(mode);
}

function getChatCoronaHalo(mode) {
  if (mode === 'dark') {
    return 'radial-gradient(ellipse 46% 58px at 52% 0%, rgba(245, 196, 81, 0.12) 0%, rgba(200, 122, 232, 0.055) 38%, rgba(88, 196, 220, 0.025) 68%, transparent 100%)';
  }
  return 'radial-gradient(ellipse 46% 58px at 52% 0%, rgba(201, 138, 24, 0.08) 0%, rgba(154, 72, 184, 0.045) 38%, rgba(30, 136, 168, 0.025) 68%, transparent 100%)';
}

function clearHomeArt() {
  if (rootEl && rootEl.style) {
    try {
      rootEl.style.removeProperty(ART_BG_PROP);
      rootEl.style.removeProperty(ART_SIZE_PROP);
      rootEl.style.removeProperty(ART_POS_PROP);
    } catch (e) {}
  }
  lastAppliedKey = '';
}

function applyHomeArt(state, stageW, stageH) {
  if (!rootEl || !rootEl.style) return;
  const reduced = isReducedMotion();
  if (state === 'home') {
    const bw = Math.min(MAX_SCENE_W, Math.max(MIN_SCENE_W, Math.round(stageW / 32) * 32));
    const bh = Math.min(MAX_SCENE_H, Math.max(MIN_SCENE_H, Math.round(stageH / 32) * 32));
    const key = currentMode + ':home:' + bw + 'x' + bh + (reduced ? ':rm' : '');
    if (key === lastAppliedKey) return;
    try {
      const bgVal = bakeHomeCosmosArt(stageW, stageH, currentMode);
      rootEl.style.setProperty(ART_BG_PROP, bgVal);
      rootEl.style.setProperty(ART_SIZE_PROP, 'cover');
      rootEl.style.setProperty(ART_POS_PROP, 'center top');
      lastAppliedKey = key;
    } catch (e) {}
    return;
  }

  const key = currentMode + ':chat';
  if (key === lastAppliedKey) return;
  try {
    rootEl.style.setProperty(ART_BG_PROP, getChatCoronaHalo(currentMode));
    rootEl.style.setProperty(ART_SIZE_PROP, '100% 60px');
    rootEl.style.setProperty(ART_POS_PROP, 'top center');
    lastAppliedKey = key;
  } catch (e) {}
}

function removeLegacyNodes() {
  if (!doc) return;
  if (typeof doc.getElementById === 'function') {
    for (let i = 0; i < LEGACY_IDS.length; i++) {
      const stale = doc.getElementById(LEGACY_IDS[i]);
      if (stale && stale.parentNode) {
        try { stale.parentNode.removeChild(stale); } catch (e) {}
      }
    }
  }
  if (typeof doc.querySelectorAll === 'function') {
    const staleNodes = doc.querySelectorAll('[data-ag-theme-node="eclipse"]');
    for (let i = 0; i < staleNodes.length; i++) {
      if (staleNodes[i] && staleNodes[i].parentNode) {
        try { staleNodes[i].parentNode.removeChild(staleNodes[i]); } catch (e) {}
      }
    }
  }
}

function isElementVisible(el) {
  if (!el) return false;
  if (el.isConnected === false) return false;
  try {
    const cs = typeof getComputedStyle === 'function' ? getComputedStyle(el) : null;
    if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') <= 0.01)) {
      return false;
    }
    const rect = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
    if (!rect) return true;
    return rect.width > 0 && rect.height > 0;
  } catch (e) {
    return false;
  }
}

function findHomeAnchor() {
  if (!doc || typeof doc.querySelector !== 'function') return null;
  const primary = doc.querySelector('[data-testid="home-greeting"], [data-testid="home-splash-content"]');
  if (primary && isElementVisible(primary)) return primary;

  if (typeof doc.querySelectorAll !== 'function') return null;
  const candidates = doc.querySelectorAll('[data-testid*="home"]');
  for (let i = 0; i < candidates.length; i++) {
    const el = candidates[i];
    if (!el || !isElementVisible(el)) continue;
    if (el.closest && el.closest('.bg-sidebar, aside, nav, header, [role="menu"], [role="dialog"]')) continue;
    return el;
  }
  return null;
}

function isStudioVisible() {
  if (rootEl && rootEl.getAttribute && rootEl.getAttribute('data-ag-studio-open') === 'true') {
    return true;
  }
  if (!doc || typeof doc.getElementById !== 'function') return false;
  const studioOverlay = doc.getElementById('ag-studio-overlay');
  if (studioOverlay && isElementVisible(studioOverlay)) return true;
  const studioIframe = doc.getElementById('ag-studio-iframe');
  if (studioIframe && isElementVisible(studioIframe)) return true;
  return false;
}

function hasBrowserHoleActive() {
  const bodyEl = getBody();
  if (bodyEl && bodyEl.getAttribute && bodyEl.getAttribute('data-has-browser-hole') === 'true') return true;
  if (rootEl && rootEl.getAttribute && rootEl.getAttribute('data-has-browser-hole') === 'true') return true;
  if (doc && typeof doc.querySelector === 'function' && doc.querySelector('[data-has-browser-hole="true"]')) return true;
  return false;
}

function syncVisualLayers() {
  if (!mounted || !doc || isPluginContext()) {
    clearHomeArt();
    return;
  }

  if (hasBrowserHoleActive() || isStudioVisible()) {
    clearHomeArt();
    return;
  }

  if (rootEl && rootEl.getAttribute && rootEl.getAttribute('data-ag-compact') === 'true') {
    clearHomeArt();
    return;
  }

  const homeAnchor = findHomeAnchor();
  const activeConv =
    typeof doc.querySelector === 'function'
      ? doc.querySelector('[data-testid="conversation-view"][data-cascade-id], [data-testid="user-message-content"]')
      : null;
  const isConvActive = Boolean(activeConv && isElementVisible(activeConv));
  const isHome = Boolean(homeAnchor && !isConvActive);

  const mainPanel =
    (homeAnchor && homeAnchor.closest && homeAnchor.closest('[data-main-content-body]')) ||
    (typeof doc.querySelector === 'function' && doc.querySelector('[data-main-content-body]')) ||
    (homeAnchor && homeAnchor.closest && homeAnchor.closest('main')) ||
    (typeof doc.querySelector === 'function' && doc.querySelector('main')) ||
    null;

  if (resizeObserver && mainPanel && mainPanel !== observedMainEl) {
    try {
      if (observedMainEl) resizeObserver.unobserve(observedMainEl);
      resizeObserver.observe(mainPanel);
      observedMainEl = mainPanel;
    } catch (e) {}
  }

  const vw = typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 800;
  let stageW = vw;
  let stageH = vh;
  if (mainPanel && typeof mainPanel.getBoundingClientRect === 'function') {
    const mr = mainPanel.getBoundingClientRect();
    if (mr && mr.width > 0 && mr.height > 0) {
      stageW = mr.width;
      stageH = mr.height;
    }
  }

  if (stageW < 420 || stageH < 280) {
    clearHomeArt();
    return;
  }

  applyHomeArt(isHome ? 'home' : 'chat', stageW, stageH);
}

function scheduleSync() {
  if (!mounted) return;
  if (syncRafId !== null || syncTimerId !== null) return;
  if (typeof requestAnimationFrame === 'function') {
    let executed = false;
    const id = requestAnimationFrame(function () {
      executed = true;
      syncRafId = null;
      syncVisualLayers();
    });
    if (!executed) syncRafId = id;
  } else {
    let executed = false;
    const id = setTimeout(function () {
      executed = true;
      syncTimerId = null;
      syncVisualLayers();
    }, 16);
    if (!executed) syncTimerId = id;
  }
}

function isIgnoredMutationTarget(node) {
  if (!node || node.nodeType !== 1) return false;
  if (node.closest) {
    return Boolean(
      node.closest(
        '[data-markdown-root], [data-lexical-editor="true"]' +
        ', [role="listbox"], [role="menu"], [data-radix-popper-content-wrapper], [class*="bottom-full"]' +
        ', #ag-live-metrics-pill, .ag-live-metrics-pill, #ag-telemetry-dock'
      )
    );
  }
  return false;
}

function mountLayers() {
  if (!mounted || !doc) return;
  const bodyEl = getBody();
  if (!bodyEl) return;

  removeLegacyNodes();

  if (typeof MutationObserver !== 'undefined') {
    domObserver = new MutationObserver(function (records) {
      for (let i = 0; i < records.length; i++) {
        if (!isIgnoredMutationTarget(records[i].target)) {
          scheduleSync();
          return;
        }
      }
    });
    try {
      domObserver.observe(bodyEl, { childList: true, subtree: true });
    } catch (e) {}

    bodyAttrObserver = new MutationObserver(function () {
      scheduleSync();
    });
    try {
      bodyAttrObserver.observe(bodyEl, { attributes: true, attributeFilter: ['data-has-browser-hole', 'class'] });
    } catch (e) {}

    if (rootEl) {
      rootAttrObserver = new MutationObserver(function () {
        scheduleSync();
      });
      try {
        rootAttrObserver.observe(rootEl, { attributes: true, attributeFilter: ['data-ag-studio-open', 'data-has-browser-hole', 'data-ag-compact'] });
      } catch (e) {}
    }
  }

  if (typeof ResizeObserver !== 'undefined') {
    try {
      resizeObserver = new ResizeObserver(function () {
        scheduleSync();
      });
      resizeObserver.observe(bodyEl);
    } catch (e) {}
  }

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    resizeHandler = function () {
      scheduleSync();
    };
    window.addEventListener('resize', resizeHandler, { passive: true });

    if (typeof window.matchMedia === 'function') {
      try {
        motionMql = window.matchMedia('(prefers-reduced-motion: reduce)');
        motionHandler = function () {
          scheduleSync();
        };
        if (motionMql && typeof motionMql.addEventListener === 'function') {
          motionMql.addEventListener('change', motionHandler);
        }
      } catch (e) {}
    }
  }

  syncVisualLayers();
}

function unmount() {
  mounted = false;

  if (syncRafId !== null) {
    try {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(syncRafId);
    } catch (e) {}
    syncRafId = null;
  }
  if (syncTimerId !== null) {
    try { clearTimeout(syncTimerId); } catch (e) {}
    syncTimerId = null;
  }

  if (dclHandler && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
    try { window.removeEventListener('DOMContentLoaded', dclHandler); } catch (e) {}
    dclHandler = null;
  }
  if (resizeHandler && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
    try { window.removeEventListener('resize', resizeHandler); } catch (e) {}
    resizeHandler = null;
  }
  if (motionMql && motionHandler && typeof motionMql.removeEventListener === 'function') {
    try { motionMql.removeEventListener('change', motionHandler); } catch (e) {}
  }
  motionMql = null;
  motionHandler = null;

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
  if (resizeObserver) {
    try { resizeObserver.disconnect(); } catch (e) {}
    resizeObserver = null;
  }
  observedMainEl = null;

  clearHomeArt();
  removeLegacyNodes();
}

function mount() {
  if (mounted) unmount();
  mounted = true;

  if (!doc || isPluginContext()) {
    clearHomeArt();
    removeLegacyNodes();
    return;
  }

  if (getBody()) {
    mountLayers();
  } else if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    dclHandler = function () {
      dclHandler = null;
      mountLayers();
    };
    window.addEventListener('DOMContentLoaded', dclHandler, { once: true });
  } else {
    syncVisualLayers();
  }
}

function update(mode) {
  if (mode === 'dark' || mode === 'light') {
    currentMode = mode;
  }
  if (mounted && !isPluginContext()) {
    syncVisualLayers();
  }
}

return { mount: mount, update: update, unmount: unmount };
