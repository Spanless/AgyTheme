/* 日蚀暗房 (Eclipse Optics) — Runtime Hook
   Plain function body compiled as THEME_HOOKS["eclipse"] = function(ctx) { ... }
   Mounts lightweight film grain layer and slow-breathing optical eclipse corona behind home splash. */

const safeCtx = ctx && typeof ctx === 'object' ? ctx : {};
const doc = (safeCtx.root && safeCtx.root.ownerDocument) || (typeof document !== 'undefined' ? document : null);
const rootEl = safeCtx.root || (doc ? doc.documentElement : null);
const GRAIN_ID = 'ag-eclipse-grain';
const STAGE_ID = 'ag-eclipse-stage';
const CORONA_ID = 'ag-eclipse-corona';

let currentMode = safeCtx.mode === 'dark' ? 'dark' : 'light';
let mounted = false;
let grainEl = null;
let stageEl = null;
let coronaEl = null;
let domObserver = null;
let bodyAttrObserver = null;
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
  if (!stageEl) return;
  stageEl.setAttribute('data-reduced-motion', isReducedMotion() ? 'true' : 'false');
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
      return { cx, cy };
    }
  } catch (e) {}
  return { cx: stageRect.width * 0.5, cy: stageRect.height * 0.34 };
}

function syncCoronaState() {
  if (!mounted || !doc || !stageEl || !coronaEl) return;

  const hasBrowserHole = Boolean(doc.querySelector('[data-has-browser-hole="true"]'));
  if (hasBrowserHole) {
    stageEl.setAttribute('data-visible', 'false');
    return;
  }

  const studioIframe = doc.getElementById('ag-studio-iframe');
  if (studioIframe && isElementVisible(studioIframe)) {
    stageEl.setAttribute('data-visible', 'false');
    return;
  }

  const activeConv = doc.querySelector('[data-testid="conversation-view"][data-cascade-id]');
  if (activeConv && isElementVisible(activeConv)) {
    stageEl.setAttribute('data-visible', 'false');
    return;
  }

  const homeAnchor = findHomeAnchor();
  if (!homeAnchor) {
    stageEl.setAttribute('data-visible', 'false');
    return;
  }

  const mainPanel =
    (homeAnchor.closest && homeAnchor.closest('[data-main-content-body]')) ||
    doc.querySelector('[data-main-content-body]') ||
    (homeAnchor.closest && homeAnchor.closest('main'));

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

  stageEl.style.setProperty('--ag-eclipse-stage-top', Math.round(stageRect.top) + 'px');
  stageEl.style.setProperty('--ag-eclipse-stage-left', Math.round(stageRect.left) + 'px');
  stageEl.style.setProperty('--ag-eclipse-stage-w', Math.round(stageRect.width) + 'px');
  stageEl.style.setProperty('--ag-eclipse-stage-h', Math.round(stageRect.height) + 'px');

  const pos = findSplashVisualCenter(homeAnchor, stageRect);
  coronaEl.style.setProperty('--ag-eclipse-cx', Math.round(pos.cx) + 'px');
  coronaEl.style.setProperty('--ag-eclipse-cy', Math.round(pos.cy) + 'px');
  stageEl.setAttribute('data-visible', 'true');
}

function scheduleSync() {
  if (!mounted) return;
  if (rafId !== null || timerId !== null) return;
  if (typeof requestAnimationFrame === 'function') {
    rafId = requestAnimationFrame(function () {
      rafId = null;
      syncCoronaState();
    });
  } else {
    timerId = setTimeout(function () {
      timerId = null;
      syncCoronaState();
    }, 16);
  }
}

function isIgnoredMutationTarget(node) {
  if (!node || node.nodeType !== 1) return false;
  if (node === grainEl || node === stageEl) return true;
  if (node.closest) {
    return Boolean(
      node.closest(
        '#' + STAGE_ID + ', #' + GRAIN_ID + ', [data-markdown-root], [data-lexical-editor="true"], #ag-live-metrics-pill, .ag-live-metrics-pill, #ag-telemetry-dock'
      )
    );
  }
  return false;
}

function removeInjectedNodes() {
  if (grainEl && grainEl.parentNode) {
    try { grainEl.parentNode.removeChild(grainEl); } catch (e) {}
  }
  if (stageEl && stageEl.parentNode) {
    try { stageEl.parentNode.removeChild(stageEl); } catch (e) {}
  }
  if (doc) {
    const staleGrain = doc.getElementById(GRAIN_ID);
    if (staleGrain && staleGrain.parentNode) {
      try { staleGrain.parentNode.removeChild(staleGrain); } catch (e) {}
    }
    const staleStage = doc.getElementById(STAGE_ID);
    if (staleStage && staleStage.parentNode) {
      try { staleStage.parentNode.removeChild(staleStage); } catch (e) {}
    }
  }
  grainEl = null;
  stageEl = null;
  coronaEl = null;
}

function mountLayers() {
  if (!mounted || !doc) return;
  const bodyEl = getBody();
  if (!bodyEl) return;

  removeInjectedNodes();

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

  const ringEl = doc.createElement('div');
  ringEl.className = 'ag-eclipse-corona-ring';

  const arcEl = doc.createElement('div');
  arcEl.className = 'ag-eclipse-corona-arc';

  ringEl.appendChild(arcEl);
  coronaEl.appendChild(auraEl);
  coronaEl.appendChild(ringEl);
  stageEl.appendChild(coronaEl);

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

  syncCoronaState();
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
  if (stageEl) stageEl.setAttribute('data-mode', currentMode);
  if (mounted && !isPluginContext()) {
    applyReducedMotionState();
    scheduleSync();
  }
}

return { mount: mount, update: update, unmount: unmount };
