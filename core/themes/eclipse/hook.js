/* 日蚀暗房 (Eclipse Darkroom) — Runtime Hook
   Plain function body compiled as THEME_HOOKS["eclipse"] = function(ctx) { ... }
   Mounts ONLY the empty-home-screen Solar Eclipse Gold Corona Ring (zero grain,
   zero starfield/meridian layers) and fades to opacity: 0 on active conversation. */

const safeCtx = ctx && typeof ctx === 'object' ? ctx : {};
const doc = (safeCtx.root && safeCtx.root.ownerDocument) || (typeof document !== 'undefined' ? document : null);
const rootEl = safeCtx.root || (doc ? doc.documentElement : null);
const STAGE_ID = 'ag-eclipse-stage';
const CORONA_ID = 'ag-eclipse-corona';

let currentMode = safeCtx.mode === 'dark' ? 'dark' : 'light';
let mounted = false;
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
    return;
  }

  const homeAnchor = findHomeAnchor();
  const activeConv = doc.querySelector(
    '[data-testid="conversation-view"][data-cascade-id], [data-testid="user-message-content"]'
  );
  const isConvActive = Boolean(activeConv && isElementVisible(activeConv));
  const isHome = Boolean(homeAnchor && !isConvActive);

  if (!isHome) {
    stageEl.setAttribute('data-visible', 'false');
    return;
  }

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

  applyStageBounds(stageEl, stageRect);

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
  if (node === stageEl) return true;
  if (node.closest) {
    return Boolean(
      node.closest(
        '#' + STAGE_ID +
        ', [data-markdown-root], [data-lexical-editor="true"]' +
        ', [role="listbox"], [role="menu"], [data-radix-popper-content-wrapper], [class*="bottom-full"]' +
        ', #ag-live-metrics-pill, .ag-live-metrics-pill, #ag-telemetry-dock'
      )
    );
  }
  return false;
}

function removeInjectedNodes() {
  if (stageEl && stageEl.parentNode) {
    try { stageEl.parentNode.removeChild(stageEl); } catch (e) {}
  }
  if (doc) {
    const staleStage = doc.getElementById(STAGE_ID);
    if (staleStage && staleStage.parentNode) {
      try { staleStage.parentNode.removeChild(staleStage); } catch (e) {}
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
  stageEl = null;
  coronaEl = null;
}

function mountLayers() {
  if (!mounted || !doc) return;
  const bodyEl = getBody();
  if (!bodyEl) return;

  removeInjectedNodes();

  stageEl = doc.createElement('div');
  stageEl.id = STAGE_ID;
  stageEl.setAttribute('aria-hidden', 'true');
  stageEl.setAttribute('data-ag-theme-node', 'eclipse');
  stageEl.setAttribute('data-ag-scene-bg', 'true');
  stageEl.setAttribute('data-mode', currentMode);
  stageEl.setAttribute('data-visible', 'false');

  coronaEl = doc.createElement('div');
  coronaEl.id = CORONA_ID;

  const haloEl = doc.createElement('div');
  haloEl.className = 'ag-eclipse-corona-halo';

  const bloomEl = doc.createElement('div');
  bloomEl.className = 'ag-eclipse-corona-bloom';

  const discEl = doc.createElement('div');
  discEl.className = 'ag-eclipse-corona-disc';

  const crescentGlowEl = doc.createElement('div');
  crescentGlowEl.className = 'ag-eclipse-corona-crescent-glow';

  const crescentEl = doc.createElement('div');
  crescentEl.className = 'ag-eclipse-corona-crescent';

  discEl.appendChild(crescentGlowEl);
  discEl.appendChild(crescentEl);

  coronaEl.appendChild(haloEl);
  coronaEl.appendChild(bloomEl);
  coronaEl.appendChild(discEl);
  stageEl.appendChild(coronaEl);

  bodyEl.appendChild(stageEl);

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
        rootAttrObserver.observe(rootEl, { attributes: true, attributeFilter: ['data-ag-studio-open', 'data-has-browser-hole'] });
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
  if (stageEl) stageEl.setAttribute('data-mode', currentMode);
  if (mounted && !isPluginContext()) {
    applyReducedMotionState();
    scheduleSync();
  }
}

return { mount: mount, update: update, unmount: unmount };
