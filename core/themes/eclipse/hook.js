/* 日蚀暗房 (Eclipse Optics) — Runtime Hook
   Plain function body compiled as THEME_HOOKS["eclipse"] = function(ctx) { ... }
   Mounts the Observatory Celestial Dome & Starfield SVG backdrop, ultra-fine film grain,
   and slow-breathing optical eclipse corona behind home splash. */

const safeCtx = ctx && typeof ctx === 'object' ? ctx : {};
const doc = (safeCtx.root && safeCtx.root.ownerDocument) || (typeof document !== 'undefined' ? document : null);
const rootEl = safeCtx.root || (doc ? doc.documentElement : null);
const SVG_NS = 'http://www.w3.org/2000/svg';
const GRAIN_ID = 'ag-eclipse-grain';
const SCENE_ID = 'ag-eclipse-scene';
const STAGE_ID = 'ag-eclipse-stage';
const CORONA_ID = 'ag-eclipse-corona';

let currentMode = safeCtx.mode === 'dark' ? 'dark' : 'light';
let mounted = false;
let grainEl = null;
let sceneEl = null;
let stageEl = null;
let coronaEl = null;
let domObserver = null;
let bodyAttrObserver = null;
let rootAttrObserver = null;
let resizeObserver = null;
let observedMainEl = null;
let reducedMotionMql = null;
let reducedMotionHandler = null;
let resizeHandler = null;
let dclHandler = null;
let rafId = null;
let timerId = null;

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

function applyReducedMotionState() {
  const reduced = isReducedMotion() ? 'true' : 'false';
  if (stageEl) stageEl.setAttribute('data-reduced-motion', reduced);
  if (sceneEl) sceneEl.setAttribute('data-reduced-motion', reduced);
}

function isElementVisible(el) {
  if (!el || !el.isConnected) return false;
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

function svgNode(tag, attrs) {
  const el = typeof doc.createElementNS === 'function'
    ? doc.createElementNS(SVG_NS, tag)
    : doc.createElement(tag);
  if (attrs) {
    const keys = Object.keys(attrs);
    for (let i = 0; i < keys.length; i++) {
      el.setAttribute(keys[i], String(attrs[keys[i]]));
    }
  }
  return el;
}

function buildObservatorySceneSvg() {
  const svg = svgNode('svg', {
    'class': 'ag-eclipse-dome-svg',
    viewBox: '0 0 1440 900',
    preserveAspectRatio: 'xMidYMid slice',
    'aria-hidden': 'true'
  });

  // Concentric upper celestial dome meridian arcs centered above zenith
  const zenithArcs = [
    { r: 390, cls: 'ag-ec-arc-secondary', sw: 0.7, op: 0.72, dash: '' },
    { r: 580, cls: 'ag-ec-arc-primary', sw: 0.8, op: 0.85, dash: '' },
    { r: 790, cls: 'ag-ec-arc-primary', sw: 0.65, op: 0.62, dash: '3 9' },
    { r: 1020, cls: 'ag-ec-arc-accent', sw: 0.6, op: 0.55, dash: '2 12' }
  ];
  for (let i = 0; i < zenithArcs.length; i++) {
    const a = zenithArcs[i];
    const attrs = {
      cx: 720,
      cy: -140,
      r: a.r,
      'class': a.cls,
      'stroke-width': a.sw,
      opacity: a.op
    };
    if (a.dash) attrs['stroke-dasharray'] = a.dash;
    svg.appendChild(svgNode('circle', attrs));
  }

  // Fine observatory degree graduation ticks along the primary upper dome arc (r = 580)
  for (let deg = 30; deg <= 150; deg += 10) {
    const rad = (deg * Math.PI) / 180;
    const isMajor = deg % 30 === 0;
    const r0 = 580 - (isMajor ? 7 : 3.5);
    const r1 = 580 + (isMajor ? 7 : 3.5);
    const x1 = (720 + Math.cos(rad) * r0).toFixed(1);
    const y1 = (-140 + Math.sin(rad) * r0).toFixed(1);
    const x2 = (720 + Math.cos(rad) * r1).toFixed(1);
    const y2 = (-140 + Math.sin(rad) * r1).toFixed(1);
    svg.appendChild(svgNode('line', {
      x1: x1,
      y1: y1,
      x2: x2,
      y2: y2,
      'class': isMajor ? 'ag-ec-arc-secondary' : 'ag-ec-arc-primary',
      'stroke-width': isMajor ? 0.85 : 0.6,
      opacity: isMajor ? 0.78 : 0.48
    }));
  }

  // Warm solar-horizon lower astrolabe arcs
  svg.appendChild(svgNode('circle', {
    cx: 720,
    cy: 1180,
    r: 440,
    'class': 'ag-ec-arc-secondary',
    'stroke-width': 0.75,
    opacity: 0.68
  }));
  svg.appendChild(svgNode('circle', {
    cx: 720,
    cy: 1180,
    r: 620,
    'class': 'ag-ec-arc-primary',
    'stroke-width': 0.65,
    'stroke-dasharray': '4 10',
    opacity: 0.45
  }));

  // Sweeping ecliptic coordinate curves across upper & lower flanks
  svg.appendChild(svgNode('path', {
    d: 'M-60 220 Q720 430 1500 180',
    'class': 'ag-ec-arc-accent',
    'stroke-width': 0.7,
    'stroke-dasharray': '5 11',
    opacity: 0.56
  }));
  svg.appendChild(svgNode('path', {
    d: 'M-40 710 Q720 510 1480 745',
    'class': 'ag-ec-arc-primary',
    'stroke-width': 0.65,
    opacity: 0.42
  }));

  // Zeiss optical viewfinder zenith/nadir & lateral horizon calibration ticks
  const reticlePaths = [
    'M720 0V78',
    'M720 834V900',
    'M0 450H26',
    'M1414 450H1440'
  ];
  for (let i = 0; i < reticlePaths.length; i++) {
    svg.appendChild(svgNode('path', {
      d: reticlePaths[i],
      'class': 'ag-ec-arc-primary',
      'stroke-width': 0.75,
      opacity: 0.62
    }));
  }

  // Pinpoint starlight dust weighted toward the sky dome and flanks (center lane stays calm)
  const stars = [
    [94, 72, 1.15, 0.72, 0],
    [164, 198, 0.85, 0.46, 0],
    [248, 92, 1.0, 0.58, 1],
    [336, 152, 0.75, 0.42, 0],
    [438, 64, 1.1, 0.64, 0],
    [556, 98, 0.7, 0.38, 1],
    [886, 86, 0.9, 0.52, 0],
    [998, 56, 1.2, 0.68, 1],
    [1108, 134, 0.8, 0.46, 0],
    [1184, 78, 1.05, 0.62, 0],
    [1318, 118, 1.25, 0.74, 1],
    [1376, 232, 0.85, 0.48, 0],
    [76, 336, 0.9, 0.44, 0],
    [142, 474, 1.1, 0.52, 1],
    [98, 642, 0.85, 0.48, 0],
    [192, 764, 1.15, 0.64, 0],
    [318, 824, 0.8, 0.46, 1],
    [1352, 396, 0.95, 0.48, 0],
    [1294, 558, 0.8, 0.42, 1],
    [1366, 686, 1.15, 0.62, 0],
    [1246, 818, 0.95, 0.54, 0],
    [1086, 842, 0.8, 0.44, 1],
    [292, 312, 0.7, 0.34, 0],
    [1146, 294, 0.75, 0.36, 0]
  ];
  for (let i = 0; i < stars.length; i++) {
    const s = stars[i];
    svg.appendChild(svgNode('circle', {
      cx: s[0],
      cy: s[1],
      r: s[2],
      'class': s[4] ? 'ag-ec-star-warm' : 'ag-ec-star',
      opacity: s[3]
    }));
  }

  // Three subtle 4-point diffraction star-crosses in outer observatory quadrants
  const flares = [
    [186, 128, 6.2, 0.56, 1],
    [1252, 166, 5.4, 0.52, 0],
    [1188, 748, 4.8, 0.46, 1]
  ];
  for (let i = 0; i < flares.length; i++) {
    const f = flares[i];
    const x = f[0];
    const y = f[1];
    const arm = f[2];
    const d =
      'M' + x + ' ' + (y - arm) +
      'L' + (x + arm * 0.2) + ' ' + (y - arm * 0.2) +
      'L' + (x + arm) + ' ' + y +
      'L' + (x + arm * 0.2) + ' ' + (y + arm * 0.2) +
      'L' + x + ' ' + (y + arm) +
      'L' + (x - arm * 0.2) + ' ' + (y + arm * 0.2) +
      'L' + (x - arm) + ' ' + y +
      'L' + (x - arm * 0.2) + ' ' + (y - arm * 0.2) + 'Z';
    svg.appendChild(svgNode('path', {
      d: d,
      'class': f[4] ? 'ag-ec-star-warm' : 'ag-ec-star',
      opacity: f[3]
    }));
  }

  return svg;
}

function findHomeAnchor() {
  if (!doc) return null;
  const primary = doc.querySelector('[data-testid="home-greeting"], [data-testid="home-splash-content"]');
  if (primary && isElementVisible(primary)) return primary;

  const candidates = doc.querySelectorAll('[data-testid*="home"]');
  for (let i = 0; i < candidates.length; i++) {
    const el = candidates[i];
    if (!el || !isElementVisible(el)) continue;
    if (el.closest && el.closest('.bg-sidebar, aside, nav, header, [role="menu"], [role="dialog"]')) continue;
    return el;
  }
  return null;
}

function findSplashVisualCenter(anchorEl, stageRect) {
  let targetEl = anchorEl;
  try {
    const splashRoot =
      (anchorEl && anchorEl.closest && anchorEl.closest('[data-testid="home-splash-content"]')) ||
      (doc ? doc.querySelector('[data-testid="home-splash-content"]') : null) ||
      anchorEl;
    if (splashRoot && splashRoot.querySelectorAll) {
      const svgs = splashRoot.querySelectorAll('svg');
      for (let i = 0; i < svgs.length; i++) {
        const s = svgs[i];
        if (!isElementVisible(s)) continue;
        if (s.closest && s.closest('button, a, [id="antigravity.agentSidePanelInputBox"]')) continue;
        const r = s.getBoundingClientRect();
        if (r.width >= 24 && r.width <= 260 && r.height >= 24 && r.height <= 260) {
          targetEl = s;
          break;
        }
      }
    }
  } catch (e) {}

  try {
    const r = targetEl.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      const cx = r.left + r.width / 2 - stageRect.left;
      const isHeading = targetEl === anchorEl;
      const cy = isHeading
        ? r.top - stageRect.top + Math.min(r.height * 0.25, 22)
        : r.top + r.height / 2 - stageRect.top;
      return { cx: cx, cy: cy };
    }
  } catch (e) {}
  return { cx: stageRect.width * 0.5, cy: stageRect.height * 0.34 };
}

function isStudioVisible() {
  if (rootEl && rootEl.getAttribute && rootEl.getAttribute('data-ag-studio-open') === 'true') {
    return true;
  }
  const studioOverlay = doc.getElementById('ag-studio-overlay');
  if (studioOverlay && isElementVisible(studioOverlay)) return true;
  const studioIframe = doc.getElementById('ag-studio-iframe');
  if (studioIframe && isElementVisible(studioIframe)) return true;
  return false;
}

function applyStageBounds(targetEl, rect) {
  if (!targetEl) return;
  targetEl.style.setProperty('--ag-eclipse-stage-top', Math.round(rect.top) + 'px');
  targetEl.style.setProperty('--ag-eclipse-stage-left', Math.round(rect.left) + 'px');
  targetEl.style.setProperty('--ag-eclipse-stage-w', Math.round(rect.width) + 'px');
  targetEl.style.setProperty('--ag-eclipse-stage-h', Math.round(rect.height) + 'px');
}

function syncVisualLayers() {
  if (!mounted || !doc || !stageEl || !coronaEl) return;

  const hasBrowserHole = Boolean(doc.querySelector('[data-has-browser-hole="true"]'));
  if (hasBrowserHole || isStudioVisible()) {
    stageEl.setAttribute('data-visible', 'false');
    if (sceneEl) sceneEl.setAttribute('data-scene-state', 'hidden');
    return;
  }

  const homeAnchor = findHomeAnchor();
  const activeConv = doc.querySelector('[data-testid="conversation-view"][data-cascade-id]');
  const isConvActive = Boolean(activeConv && isElementVisible(activeConv));
  const isHome = Boolean(homeAnchor && !isConvActive);

  const mainPanel =
    (homeAnchor && homeAnchor.closest && homeAnchor.closest('[data-main-content-body]')) ||
    doc.querySelector('[data-main-content-body]') ||
    (homeAnchor && homeAnchor.closest && homeAnchor.closest('main')) ||
    doc.querySelector('main');

  if (resizeObserver && mainPanel && mainPanel !== observedMainEl) {
    try {
      if (observedMainEl) resizeObserver.unobserve(observedMainEl);
      resizeObserver.observe(mainPanel);
      observedMainEl = mainPanel;
    } catch (e) {}
  }

  const vw = typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 800;
  let stageRect = { top: 0, left: 0, width: vw, height: vh };
  if (mainPanel && typeof mainPanel.getBoundingClientRect === 'function') {
    const mr = mainPanel.getBoundingClientRect();
    if (mr.width > 0 && mr.height > 0) {
      stageRect = { top: mr.top, left: mr.left, width: mr.width, height: mr.height };
    }
  }

  applyStageBounds(sceneEl, stageRect);
  applyStageBounds(stageEl, stageRect);

  if (sceneEl) {
    sceneEl.setAttribute('data-scene-state', isHome ? 'home' : 'chat');
  }

  if (!isHome) {
    stageEl.setAttribute('data-visible', 'false');
    return;
  }

  const pos = findSplashVisualCenter(homeAnchor, stageRect);
  coronaEl.style.setProperty('--ag-eclipse-cx', Math.round(pos.cx) + 'px');
  coronaEl.style.setProperty('--ag-eclipse-cy', Math.round(pos.cy) + 'px');
  stageEl.setAttribute('data-visible', 'true');
}

function scheduleSync() {
  if (!mounted) return;
  if (rafId !== null || timerId !== null) return;
  if (typeof requestAnimationFrame === 'function') {
    let executed = false;
    const id = requestAnimationFrame(function () {
      executed = true;
      rafId = null;
      syncVisualLayers();
    });
    if (!executed) rafId = id;
  } else {
    let executed = false;
    const id = setTimeout(function () {
      executed = true;
      timerId = null;
      syncVisualLayers();
    }, 16);
    if (!executed) timerId = id;
  }
}

function isIgnoredMutationTarget(node) {
  if (!node || node.nodeType !== 1) return false;
  if (node === grainEl || node === sceneEl || node === stageEl) return true;
  if (node.closest) {
    return Boolean(
      node.closest(
        '#' + STAGE_ID + ', #' + SCENE_ID + ', #' + GRAIN_ID + ', [data-markdown-root], [data-lexical-editor="true"], #ag-live-metrics-pill, .ag-live-metrics-pill, #ag-telemetry-dock'
      )
    );
  }
  return false;
}

function removeInjectedNodes() {
  const ids = [GRAIN_ID, SCENE_ID, STAGE_ID];
  const refs = [grainEl, sceneEl, stageEl];
  for (let i = 0; i < refs.length; i++) {
    if (refs[i] && refs[i].parentNode) {
      try { refs[i].parentNode.removeChild(refs[i]); } catch (e) {}
    }
  }
  if (doc) {
    for (let i = 0; i < ids.length; i++) {
      const stale = doc.getElementById(ids[i]);
      if (stale && stale.parentNode) {
        try { stale.parentNode.removeChild(stale); } catch (e) {}
      }
    }
  }
  grainEl = null;
  sceneEl = null;
  stageEl = null;
  coronaEl = null;
}

function mountLayers() {
  if (!mounted || !doc) return;
  const bodyEl = getBody();
  if (!bodyEl) return;

  removeInjectedNodes();

  sceneEl = doc.createElement('div');
  sceneEl.id = SCENE_ID;
  sceneEl.setAttribute('aria-hidden', 'true');
  sceneEl.setAttribute('data-ag-theme-node', 'eclipse');
  sceneEl.setAttribute('data-mode', currentMode);
  sceneEl.setAttribute('data-scene-state', 'hidden');
  sceneEl.appendChild(buildObservatorySceneSvg());

  grainEl = doc.createElement('div');
  grainEl.id = GRAIN_ID;
  grainEl.setAttribute('aria-hidden', 'true');
  grainEl.setAttribute('data-ag-theme-node', 'eclipse');
  grainEl.setAttribute('data-mode', currentMode);

  stageEl = doc.createElement('div');
  stageEl.id = STAGE_ID;
  stageEl.setAttribute('aria-hidden', 'true');
  stageEl.setAttribute('data-ag-theme-node', 'eclipse');
  stageEl.setAttribute('data-mode', currentMode);
  stageEl.setAttribute('data-visible', 'false');

  coronaEl = doc.createElement('div');
  coronaEl.id = CORONA_ID;

  const auraEl = doc.createElement('div');
  auraEl.className = 'ag-eclipse-corona-aura';

  const orbitEl = doc.createElement('div');
  orbitEl.className = 'ag-eclipse-corona-orbit';

  const ringEl = doc.createElement('div');
  ringEl.className = 'ag-eclipse-corona-ring';

  const arcEl = doc.createElement('div');
  arcEl.className = 'ag-eclipse-corona-arc';

  ringEl.appendChild(arcEl);
  coronaEl.appendChild(auraEl);
  coronaEl.appendChild(orbitEl);
  coronaEl.appendChild(ringEl);
  stageEl.appendChild(coronaEl);

  bodyEl.appendChild(sceneEl);
  bodyEl.appendChild(stageEl);
  bodyEl.appendChild(grainEl);

  applyReducedMotionState();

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
        rootAttrObserver.observe(rootEl, { attributes: true, attributeFilter: ['data-ag-studio-open'] });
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

  if (typeof window !== 'undefined') {
    resizeHandler = function () {
      scheduleSync();
    };
    window.addEventListener('resize', resizeHandler, { passive: true });

    if (typeof window.matchMedia === 'function') {
      try {
        reducedMotionMql = window.matchMedia('(prefers-reduced-motion: reduce)');
        reducedMotionHandler = function () {
          applyReducedMotionState();
        };
        if (typeof reducedMotionMql.addEventListener === 'function') {
          reducedMotionMql.addEventListener('change', reducedMotionHandler);
        } else if (typeof reducedMotionMql.addListener === 'function') {
          reducedMotionMql.addListener(reducedMotionHandler);
        }
      } catch (e) {}
    }
  }

  syncVisualLayers();
}

function unmount() {
  mounted = false;

  if (rafId !== null) {
    try {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
    } catch (e) {}
    rafId = null;
  }
  if (timerId !== null) {
    try { clearTimeout(timerId); } catch (e) {}
    timerId = null;
  }

  if (dclHandler && typeof window !== 'undefined') {
    try { window.removeEventListener('DOMContentLoaded', dclHandler); } catch (e) {}
    dclHandler = null;
  }
  if (resizeHandler && typeof window !== 'undefined') {
    try { window.removeEventListener('resize', resizeHandler); } catch (e) {}
    resizeHandler = null;
  }
  if (reducedMotionMql && reducedMotionHandler) {
    try {
      if (typeof reducedMotionMql.removeEventListener === 'function') {
        reducedMotionMql.removeEventListener('change', reducedMotionHandler);
      } else if (typeof reducedMotionMql.removeListener === 'function') {
        reducedMotionMql.removeListener(reducedMotionHandler);
      }
    } catch (e) {}
    reducedMotionMql = null;
    reducedMotionHandler = null;
  }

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

  removeInjectedNodes();
}

function mount() {
  if (mounted) unmount();
  mounted = true;

  if (!doc || isPluginContext()) {
    removeInjectedNodes();
    return;
  }

  if (getBody()) {
    mountLayers();
  } else if (typeof window !== 'undefined') {
    dclHandler = function () {
      dclHandler = null;
      mountLayers();
    };
    window.addEventListener('DOMContentLoaded', dclHandler, { once: true });
  }
}

function update(mode) {
  if (mode === 'dark' || mode === 'light') {
    currentMode = mode;
  }
  if (grainEl) grainEl.setAttribute('data-mode', currentMode);
  if (sceneEl) sceneEl.setAttribute('data-mode', currentMode);
  if (stageEl) stageEl.setAttribute('data-mode', currentMode);
  if (mounted && !isPluginContext()) {
    applyReducedMotionState();
    scheduleSync();
  }
}

return { mount: mount, update: update, unmount: unmount };
