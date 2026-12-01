/* 日蚀暗房 (Eclipse Optics v8.0.0) — Behind-UI HDR Eclipse Horizon Hook
   Plain function body compiled as THEME_HOOKS["eclipse"] = function(ctx) { ... }
   Bakes museum-grade 3-band apochromatic HDR solar-eclipse curved horizons into
   inline SVG data-URIs applied via --ag-home-art-bg / --ag-home-art-size /
   --ag-home-art-pos on document.documentElement, so [data-main-content-body]
   paints the horizon as its native CSS background-image — physically behind EVERY
   UI element with ZERO fixed DOM overlays and ZERO text overlap.
   - Empty Home: full 240px 3-band HDR arc + silky feGaussianBlur corona +
     0.14 azimuth vernier ticks + subtle occultation dome.
   - Active Chat: ultra-restrained 56px top-edge hairline (opacity 0.24, zero dome).
   - Browser-hole / Studio / compact / plugin / unmount: clears CSS vars & removes
     any legacy fixed DOM nodes cleanly. Zero procedural noise, zero rAF loops. */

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

let currentMode = safeCtx.mode === 'dark' ? 'dark' : 'light';
let mounted = false;
let lastAppliedKey = '';
let domObserver = null;
let bodyAttrObserver = null;
let rootAttrObserver = null;
let resizeObserver = null;
let observedMainEl = null;
let resizeHandler = null;
let dclHandler = null;
let syncRafId = null;
let syncTimerId = null;

const svgUriCache = Object.create(null);

function isPluginContext() {
  if (safeCtx.isPluginFrame) return true;
  if (rootEl && rootEl.getAttribute && rootEl.getAttribute('data-ag-page-type') === 'plugin') return true;
  return false;
}

function getBody() {
  return safeCtx.body || (doc ? doc.body : null);
}

function buildVernierTicksPath() {
  let d = '';
  for (let deg = -50; deg <= 50; deg++) {
    const x = 720 + deg * 12;
    const absDeg = Math.abs(deg);
    const len = absDeg % 10 === 0 ? 8.5 : absDeg % 5 === 0 ? 5.5 : 3.2;
    d += 'M' + x + ' 0.5V' + len + ' ';
  }
  return d.trim();
}

const VERNIER_TICKS_D = buildVernierTicksPath();

function getPalette(mode) {
  if (mode === 'dark') {
    return {
      core: '#FFFDF8',
      amber: '#F2C97D',
      sapphire: '#5B9CF6',
      vernier: '#DCE2EE',
      dome: '#06080C',
      domeTop: '0.72',
      domeMid: '0.22',
      coronaOpacity: '0.78'
    };
  }
  return {
    core: '#FFFDF8',
    amber: '#B8862D',
    sapphire: '#2563EB',
    vernier: '#1E222B',
    dome: '#0F1218',
    domeTop: '0.045',
    domeMid: '0.012',
    coronaOpacity: '0.44'
  };
}

function buildHomeHorizonSvg(mode) {
  const p = getPalette(mode);
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1440 240" preserveAspectRatio="xMidYMin slice">' +
      '<defs>' +
        '<linearGradient id="eh-sapphire" x1="0%" y1="0%" x2="100%" y2="0%">' +
          '<stop offset="0%" stop-color="' + p.sapphire + '" stop-opacity="0"/>' +
          '<stop offset="16%" stop-color="' + p.sapphire + '" stop-opacity="0.38"/>' +
          '<stop offset="50%" stop-color="' + p.sapphire + '" stop-opacity="0.96"/>' +
          '<stop offset="84%" stop-color="' + p.sapphire + '" stop-opacity="0.38"/>' +
          '<stop offset="100%" stop-color="' + p.sapphire + '" stop-opacity="0"/>' +
        '</linearGradient>' +
        '<linearGradient id="eh-amber" x1="0%" y1="0%" x2="100%" y2="0%">' +
          '<stop offset="0%" stop-color="' + p.amber + '" stop-opacity="0"/>' +
          '<stop offset="22%" stop-color="' + p.amber + '" stop-opacity="0.44"/>' +
          '<stop offset="50%" stop-color="' + p.amber + '" stop-opacity="1"/>' +
          '<stop offset="78%" stop-color="' + p.amber + '" stop-opacity="0.44"/>' +
          '<stop offset="100%" stop-color="' + p.amber + '" stop-opacity="0"/>' +
        '</linearGradient>' +
        '<linearGradient id="eh-core" x1="0%" y1="0%" x2="100%" y2="0%">' +
          '<stop offset="0%" stop-color="' + p.core + '" stop-opacity="0"/>' +
          '<stop offset="26%" stop-color="' + p.core + '" stop-opacity="0.30"/>' +
          '<stop offset="44%" stop-color="' + p.core + '" stop-opacity="0.94"/>' +
          '<stop offset="50%" stop-color="' + p.core + '" stop-opacity="1"/>' +
          '<stop offset="56%" stop-color="' + p.core + '" stop-opacity="0.94"/>' +
          '<stop offset="74%" stop-color="' + p.core + '" stop-opacity="0.30"/>' +
          '<stop offset="100%" stop-color="' + p.core + '" stop-opacity="0"/>' +
        '</linearGradient>' +
        '<linearGradient id="eh-vernier" x1="0%" y1="0%" x2="100%" y2="0%">' +
          '<stop offset="0%" stop-color="' + p.vernier + '" stop-opacity="0"/>' +
          '<stop offset="18%" stop-color="' + p.vernier + '" stop-opacity="0.68"/>' +
          '<stop offset="50%" stop-color="' + p.vernier + '" stop-opacity="1"/>' +
          '<stop offset="82%" stop-color="' + p.vernier + '" stop-opacity="0.68"/>' +
          '<stop offset="100%" stop-color="' + p.vernier + '" stop-opacity="0"/>' +
        '</linearGradient>' +
        '<linearGradient id="eh-dome" x1="0%" y1="0%" x2="0%" y2="100%">' +
          '<stop offset="0%" stop-color="' + p.dome + '" stop-opacity="' + p.domeTop + '"/>' +
          '<stop offset="44%" stop-color="' + p.dome + '" stop-opacity="' + p.domeMid + '"/>' +
          '<stop offset="88%" stop-color="' + p.dome + '" stop-opacity="0"/>' +
          '<stop offset="100%" stop-color="' + p.dome + '" stop-opacity="0"/>' +
        '</linearGradient>' +
        '<filter id="eh-blur-wide" x="-10%" y="-60%" width="120%" height="220%">' +
          '<feGaussianBlur stdDeviation="13"/>' +
        '</filter>' +
        '<filter id="eh-blur-tight" x="-8%" y="-50%" width="116%" height="200%">' +
          '<feGaussianBlur stdDeviation="4.2"/>' +
        '</filter>' +
      '</defs>' +
      '<g opacity="0.14" fill="none" stroke="url(#eh-vernier)" stroke-linecap="butt">' +
        '<path d="M 96 0.5 L 1344 0.5" stroke-width="0.6"/>' +
        '<path d="' + VERNIER_TICKS_D + '" stroke-width="0.8"/>' +
      '</g>' +
      '<g opacity="' + p.coronaOpacity + '" fill="none" stroke-linecap="round">' +
        '<path d="M -40 125.5 Q 720 -20.5 1480 125.5" stroke="url(#eh-sapphire)" stroke-width="10" opacity="0.58" filter="url(#eh-blur-wide)"/>' +
        '<path d="M -40 127.5 Q 720 -18.5 1480 127.5" stroke="url(#eh-amber)" stroke-width="4.6" opacity="0.72" filter="url(#eh-blur-tight)"/>' +
        '<path d="M 320 75 Q 720 33 1120 75" stroke="url(#eh-core)" stroke-width="3" opacity="0.55" filter="url(#eh-blur-tight)"/>' +
      '</g>' +
      '<path d="M -40 128 Q 720 -18 1480 128 L 1480 240 L -40 240 Z" fill="url(#eh-dome)"/>' +
      '<g fill="none" stroke-linecap="round">' +
        '<path d="M -40 125.8 Q 720 -20.2 1480 125.8" stroke="url(#eh-sapphire)" stroke-width="1.65"/>' +
        '<path d="M -40 128.2 Q 720 -17.8 1480 128.2" stroke="url(#eh-amber)" stroke-width="1.05"/>' +
        '<path d="M -40 127 Q 720 -19 1480 127" stroke="url(#eh-core)" stroke-width="1.35"/>' +
      '</g>' +
    '</svg>'
  );
}

function buildChatHorizonSvg(mode) {
  const p = getPalette(mode);
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1440 56" preserveAspectRatio="xMidYMin slice">' +
      '<defs>' +
        '<linearGradient id="ehc-sapphire" x1="0%" y1="0%" x2="100%" y2="0%">' +
          '<stop offset="0%" stop-color="' + p.sapphire + '" stop-opacity="0"/>' +
          '<stop offset="20%" stop-color="' + p.sapphire + '" stop-opacity="0.38"/>' +
          '<stop offset="50%" stop-color="' + p.sapphire + '" stop-opacity="0.92"/>' +
          '<stop offset="80%" stop-color="' + p.sapphire + '" stop-opacity="0.38"/>' +
          '<stop offset="100%" stop-color="' + p.sapphire + '" stop-opacity="0"/>' +
        '</linearGradient>' +
        '<linearGradient id="ehc-amber" x1="0%" y1="0%" x2="100%" y2="0%">' +
          '<stop offset="0%" stop-color="' + p.amber + '" stop-opacity="0"/>' +
          '<stop offset="24%" stop-color="' + p.amber + '" stop-opacity="0.44"/>' +
          '<stop offset="50%" stop-color="' + p.amber + '" stop-opacity="1"/>' +
          '<stop offset="76%" stop-color="' + p.amber + '" stop-opacity="0.44"/>' +
          '<stop offset="100%" stop-color="' + p.amber + '" stop-opacity="0"/>' +
        '</linearGradient>' +
        '<linearGradient id="ehc-core" x1="0%" y1="0%" x2="100%" y2="0%">' +
          '<stop offset="0%" stop-color="' + p.core + '" stop-opacity="0"/>' +
          '<stop offset="28%" stop-color="' + p.core + '" stop-opacity="0.30"/>' +
          '<stop offset="50%" stop-color="' + p.core + '" stop-opacity="1"/>' +
          '<stop offset="72%" stop-color="' + p.core + '" stop-opacity="0.30"/>' +
          '<stop offset="100%" stop-color="' + p.core + '" stop-opacity="0"/>' +
        '</linearGradient>' +
        '<filter id="ehc-blur" x="-8%" y="-80%" width="116%" height="260%">' +
          '<feGaussianBlur stdDeviation="4.5"/>' +
        '</filter>' +
      '</defs>' +
      '<g opacity="0.24" fill="none" stroke-linecap="round">' +
        '<path d="M -40 27 Q 720 -19 1480 27" stroke="url(#ehc-sapphire)" stroke-width="5.5" opacity="0.56" filter="url(#ehc-blur)"/>' +
        '<path d="M -40 28.5 Q 720 -17.5 1480 28.5" stroke="url(#ehc-amber)" stroke-width="3" opacity="0.68" filter="url(#ehc-blur)"/>' +
        '<path d="M -40 27 Q 720 -19 1480 27" stroke="url(#ehc-sapphire)" stroke-width="1.15"/>' +
        '<path d="M -40 28.8 Q 720 -17.2 1480 28.8" stroke="url(#ehc-amber)" stroke-width="0.85"/>' +
        '<path d="M -40 27.9 Q 720 -18.1 1480 27.9" stroke="url(#ehc-core)" stroke-width="1"/>' +
      '</g>' +
    '</svg>'
  );
}

function getHorizonDataUri(mode, state) {
  const key = mode + ':' + state;
  if (!svgUriCache[key]) {
    const svg = state === 'home' ? buildHomeHorizonSvg(mode) : buildChatHorizonSvg(mode);
    svgUriCache[key] = 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")';
  }
  return svgUriCache[key];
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

function applyHomeArt(state) {
  if (!rootEl || !rootEl.style) return;
  const key = currentMode + ':' + state;
  if (key === lastAppliedKey) return;
  try {
    rootEl.style.setProperty(ART_BG_PROP, getHorizonDataUri(currentMode, state));
    rootEl.style.setProperty(ART_SIZE_PROP, state === 'home' ? '100% 240px' : '100% 56px');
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

  applyHomeArt(isHome ? 'home' : 'chat');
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
