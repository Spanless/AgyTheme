/* 日蚀暗房 (Eclipse Optics v6.0.0) — Runtime Hook
   Plain function body compiled as THEME_HOOKS["eclipse"] = function(ctx) { ... }
   Renders ONE museum-grade 3-band apochromatic curved HDR solar-eclipse horizon SVG
   (#ag-eclipse-horizon, data-ag-scene-bg="true", pointer-events: none, z-index: 1)
   with silky feGaussianBlur corona and top-seam astronomical azimuth vernier ticks.
   Zero starbursts, zero star-dot confetti, zero procedural noise filters, zero rAF loops.
   Full presence on Empty Home (with subtle occultation dome), ultra-restrained at top
   edge during Active Chat (zero dome), strictly hidden on browser-hole & Studio open. */

const safeCtx = ctx && typeof ctx === 'object' ? ctx : {};
const doc = (safeCtx.root && safeCtx.root.ownerDocument) || (typeof document !== 'undefined' ? document : null);
const rootEl = safeCtx.root || (doc ? doc.documentElement : null);

const SVG_NS = 'http://www.w3.org/2000/svg';
const HORIZON_ID = 'ag-eclipse-horizon';
const LEGACY_IDS = [
  'ag-eclipse-scene',
  'ag-eclipse-grain',
  'ag-eclipse-stage',
  'ag-eclipse-corona',
  HORIZON_ID
];

let currentMode = safeCtx.mode === 'dark' ? 'dark' : 'light';
let mounted = false;
let horizonEl = null;
let domObserver = null;
let bodyAttrObserver = null;
let rootAttrObserver = null;
let resizeObserver = null;
let observedMainEl = null;
let reducedMotionMql = null;
let reducedMotionHandler = null;
let resizeHandler = null;
let dclHandler = null;
let syncRafId = null;
let syncTimerId = null;

function isPluginContext() {
  if (safeCtx.isPluginFrame) return true;
  if (rootEl && rootEl.getAttribute && rootEl.getAttribute('data-ag-page-type') === 'plugin') return true;
  return false;
}

function getBody() {
  return safeCtx.body || (doc ? doc.body : null);
}

function createSvgEl(tag, attrs) {
  if (!doc) return null;
  const el =
    typeof doc.createElementNS === 'function'
      ? doc.createElementNS(SVG_NS, tag)
      : typeof doc.createElement === 'function'
      ? doc.createElement(tag)
      : null;
  if (!el) return null;
  if (attrs) {
    const keys = Object.keys(attrs);
    for (let i = 0; i < keys.length; i++) {
      el.setAttribute(keys[i], String(attrs[keys[i]]));
    }
  }
  return el;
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
  if (horizonEl) {
    horizonEl.setAttribute('data-reduced-motion', isReducedMotion() ? 'true' : 'false');
  }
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

function applyHorizonBounds(targetEl, rect) {
  if (!targetEl || !targetEl.style) return;
  const top = Math.round(rect.top);
  const left = Math.round(rect.left);
  const width = Math.round(rect.width);
  const maxH = Math.max(0, Math.min(240, Math.round(rect.height)));
  targetEl.style.setProperty('--ag-eclipse-stage-top', top + 'px');
  targetEl.style.setProperty('--ag-eclipse-stage-left', left + 'px');
  targetEl.style.setProperty('--ag-eclipse-stage-w', width + 'px');
  targetEl.style.setProperty('--ag-eclipse-horizon-h', maxH + 'px');
}

function syncStopPalette() {
  if (!horizonEl || typeof horizonEl.querySelectorAll !== 'function') return;
  const isDark = currentMode === 'dark';
  const coreColor = '#FFFDF8';
  const amberColor = isDark ? '#E8B872' : '#A87932';
  const sapphireColor = isDark ? '#9BB6E4' : '#3B67B0';
  const vernierColor = isDark ? '#CFD3DC' : '#1E222B';
  const domeColor = isDark ? '#040508' : '#0F1116';
  const domeTopOpacity = isDark ? '0.74' : '0.048';
  const domeMidOpacity = isDark ? '0.24' : '0.014';

  const setColor = function (sel, color, opacity) {
    const nodes = horizonEl.querySelectorAll(sel);
    for (let i = 0; i < nodes.length; i++) {
      nodes[i].setAttribute('stop-color', color);
      if (opacity !== undefined) nodes[i].setAttribute('stop-opacity', opacity);
    }
  };

  setColor('.ag-eh-stop-core', coreColor);
  setColor('.ag-eh-stop-amber', amberColor);
  setColor('.ag-eh-stop-sapphire', sapphireColor);
  setColor('.ag-eh-stop-vernier', vernierColor);
  setColor('.ag-eh-stop-dome-top', domeColor, domeTopOpacity);
  setColor('.ag-eh-stop-dome-mid', domeColor, domeMidOpacity);
  setColor('.ag-eh-stop-dome-end', domeColor, '0');
}

function buildHorizonSvg() {
  const svg = createSvgEl('svg', {
    class: 'ag-eclipse-horizon-svg',
    viewBox: '0 0 1440 240',
    preserveAspectRatio: 'xMidYMin slice',
    focusable: 'false',
    'aria-hidden': 'true'
  });
  if (!svg) return null;

  const defs = createSvgEl('defs');

  // Helper to construct smooth horizontal edge-fading gradients
  function addLinearGrad(id, coords, stops) {
    const g = createSvgEl('linearGradient', coords);
    if (!g) return;
    g.setAttribute('id', id);
    for (let i = 0; i < stops.length; i++) {
      const s = createSvgEl('stop', stops[i]);
      if (s) g.appendChild(s);
    }
    defs.appendChild(g);
  }

  addLinearGrad(
    'ag-eh-grad-sapphire',
    { x1: '0%', y1: '0%', x2: '100%', y2: '0%' },
    [
      { offset: '0%', class: 'ag-eh-stop-sapphire', 'stop-color': '#9BB6E4', 'stop-opacity': '0' },
      { offset: '16%', class: 'ag-eh-stop-sapphire', 'stop-color': '#9BB6E4', 'stop-opacity': '0.36' },
      { offset: '50%', class: 'ag-eh-stop-sapphire', 'stop-color': '#9BB6E4', 'stop-opacity': '0.94' },
      { offset: '84%', class: 'ag-eh-stop-sapphire', 'stop-color': '#9BB6E4', 'stop-opacity': '0.36' },
      { offset: '100%', class: 'ag-eh-stop-sapphire', 'stop-color': '#9BB6E4', 'stop-opacity': '0' }
    ]
  );

  addLinearGrad(
    'ag-eh-grad-amber',
    { x1: '0%', y1: '0%', x2: '100%', y2: '0%' },
    [
      { offset: '0%', class: 'ag-eh-stop-amber', 'stop-color': '#E8B872', 'stop-opacity': '0' },
      { offset: '22%', class: 'ag-eh-stop-amber', 'stop-color': '#E8B872', 'stop-opacity': '0.42' },
      { offset: '50%', class: 'ag-eh-stop-amber', 'stop-color': '#E8B872', 'stop-opacity': '1' },
      { offset: '78%', class: 'ag-eh-stop-amber', 'stop-color': '#E8B872', 'stop-opacity': '0.42' },
      { offset: '100%', class: 'ag-eh-stop-amber', 'stop-color': '#E8B872', 'stop-opacity': '0' }
    ]
  );

  addLinearGrad(
    'ag-eh-grad-core',
    { x1: '0%', y1: '0%', x2: '100%', y2: '0%' },
    [
      { offset: '0%', class: 'ag-eh-stop-core', 'stop-color': '#FFFDF8', 'stop-opacity': '0' },
      { offset: '26%', class: 'ag-eh-stop-core', 'stop-color': '#FFFDF8', 'stop-opacity': '0.28' },
      { offset: '44%', class: 'ag-eh-stop-core', 'stop-color': '#FFFDF8', 'stop-opacity': '0.92' },
      { offset: '50%', class: 'ag-eh-stop-core', 'stop-color': '#FFFDF8', 'stop-opacity': '1' },
      { offset: '56%', class: 'ag-eh-stop-core', 'stop-color': '#FFFDF8', 'stop-opacity': '0.92' },
      { offset: '74%', class: 'ag-eh-stop-core', 'stop-color': '#FFFDF8', 'stop-opacity': '0.28' },
      { offset: '100%', class: 'ag-eh-stop-core', 'stop-color': '#FFFDF8', 'stop-opacity': '0' }
    ]
  );

  addLinearGrad(
    'ag-eh-grad-vernier',
    { x1: '0%', y1: '0%', x2: '100%', y2: '0%' },
    [
      { offset: '0%', class: 'ag-eh-stop-vernier', 'stop-color': '#CFD3DC', 'stop-opacity': '0' },
      { offset: '18%', class: 'ag-eh-stop-vernier', 'stop-color': '#CFD3DC', 'stop-opacity': '0.68' },
      { offset: '50%', class: 'ag-eh-stop-vernier', 'stop-color': '#CFD3DC', 'stop-opacity': '1' },
      { offset: '82%', class: 'ag-eh-stop-vernier', 'stop-color': '#CFD3DC', 'stop-opacity': '0.68' },
      { offset: '100%', class: 'ag-eh-stop-vernier', 'stop-color': '#CFD3DC', 'stop-opacity': '0' }
    ]
  );

  addLinearGrad(
    'ag-eh-grad-dome',
    { x1: '0%', y1: '0%', x2: '0%', y2: '100%' },
    [
      { offset: '0%', class: 'ag-eh-stop-dome-top', 'stop-color': '#040508', 'stop-opacity': '0.74' },
      { offset: '44%', class: 'ag-eh-stop-dome-mid', 'stop-color': '#040508', 'stop-opacity': '0.24' },
      { offset: '100%', class: 'ag-eh-stop-dome-end', 'stop-color': '#040508', 'stop-opacity': '0' }
    ]
  );

  // Silky feGaussianBlur optical corona filters (zero procedural noise filters)
  const wideFilter = createSvgEl('filter', {
    id: 'ag-eh-blur-wide',
    x: '-12%',
    y: '-80%',
    width: '124%',
    height: '260%'
  });
  const wideBlur = createSvgEl('feGaussianBlur', { stdDeviation: '14' });
  if (wideFilter && wideBlur) {
    wideFilter.appendChild(wideBlur);
    defs.appendChild(wideFilter);
  }

  const tightFilter = createSvgEl('filter', {
    id: 'ag-eh-blur-tight',
    x: '-10%',
    y: '-60%',
    width: '120%',
    height: '220%'
  });
  const tightBlur = createSvgEl('feGaussianBlur', { stdDeviation: '4.5' });
  if (tightFilter && tightBlur) {
    tightFilter.appendChild(tightBlur);
    defs.appendChild(tightFilter);
  }

  svg.appendChild(defs);

  // Layer 1: Whisper-quiet (opacity: 0.14) astronomical azimuth vernier ticks tucked along top header seam
  const vernierGroup = createSvgEl('g', {
    class: 'ag-eh-vernier',
    opacity: '0.14',
    fill: 'none',
    stroke: 'url(#ag-eh-grad-vernier)',
    'stroke-linecap': 'butt'
  });
  if (vernierGroup) {
    const seam = createSvgEl('path', {
      d: 'M 96 0.5 L 1344 0.5',
      'stroke-width': '0.6'
    });
    if (seam) vernierGroup.appendChild(seam);

    let ticksPath = '';
    for (let deg = -50; deg <= 50; deg++) {
      const x = 720 + deg * 12;
      const absDeg = Math.abs(deg);
      const len = absDeg % 10 === 0 ? 8.5 : absDeg % 5 === 0 ? 5.5 : 3.2;
      ticksPath += 'M' + x + ' 0.5V' + len + ' ';
    }
    const ticks = createSvgEl('path', {
      d: ticksPath.trim(),
      'stroke-width': '0.8'
    });
    if (ticks) vernierGroup.appendChild(ticks);
    svg.appendChild(vernierGroup);
  }

  // Layer 2: Silky feGaussianBlur HDR outer sapphire & inner champagne corona along the curved limb
  const coronaGroup = createSvgEl('g', {
    class: 'ag-eh-corona',
    fill: 'none',
    'stroke-linecap': 'round'
  });
  if (coronaGroup) {
    const sapphireHalo = createSvgEl('path', {
      d: 'M -40 125.5 Q 720 -20.5 1480 125.5',
      stroke: 'url(#ag-eh-grad-sapphire)',
      'stroke-width': '9.5',
      opacity: '0.56',
      filter: 'url(#ag-eh-blur-wide)'
    });
    const amberHalo = createSvgEl('path', {
      d: 'M -40 127.5 Q 720 -18.5 1480 127.5',
      stroke: 'url(#ag-eh-grad-amber)',
      'stroke-width': '4.4',
      opacity: '0.68',
      filter: 'url(#ag-eh-blur-tight)'
    });
    const zenithHalo = createSvgEl('path', {
      d: 'M 320 75 Q 720 33 1120 75',
      stroke: 'url(#ag-eh-grad-core)',
      'stroke-width': '3.0',
      opacity: '0.52',
      filter: 'url(#ag-eh-blur-tight)'
    });
    if (sapphireHalo) coronaGroup.appendChild(sapphireHalo);
    if (amberHalo) coronaGroup.appendChild(amberHalo);
    if (zenithHalo) coronaGroup.appendChild(zenithHalo);
    svg.appendChild(coronaGroup);
  }

  // Layer 3: Subtle dark occultation dome beneath the arc (Empty Home ONLY; hidden in Active Chat)
  const domePath = createSvgEl('path', {
    class: 'ag-eh-dome',
    d: 'M -40 128 Q 720 -18 1480 128 L 1480 240 L -40 240 Z',
    fill: 'url(#ag-eh-grad-dome)'
  });
  if (domePath) svg.appendChild(domePath);

  // Layer 4: Razor-sharp 3-band apochromatic HDR arc
  // 1.6px sapphire-silver outer corona | 1.35px tungsten-white core | 1.0px warm champagne-amber inner chromosphere
  const bandsGroup = createSvgEl('g', {
    class: 'ag-eh-bands',
    fill: 'none',
    'stroke-linecap': 'round'
  });
  if (bandsGroup) {
    const outerSapphire = createSvgEl('path', {
      d: 'M -40 125.8 Q 720 -20.2 1480 125.8',
      stroke: 'url(#ag-eh-grad-sapphire)',
      'stroke-width': '1.6'
    });
    const innerAmber = createSvgEl('path', {
      d: 'M -40 128.2 Q 720 -17.8 1480 128.2',
      stroke: 'url(#ag-eh-grad-amber)',
      'stroke-width': '1.0'
    });
    const tungstenCore = createSvgEl('path', {
      d: 'M -40 127 Q 720 -19 1480 127',
      stroke: 'url(#ag-eh-grad-core)',
      'stroke-width': '1.35'
    });
    if (outerSapphire) bandsGroup.appendChild(outerSapphire);
    if (innerAmber) bandsGroup.appendChild(innerAmber);
    if (tungstenCore) bandsGroup.appendChild(tungstenCore);
    svg.appendChild(bandsGroup);
  }

  return svg;
}

function syncVisualLayers() {
  if (!mounted || !doc || !horizonEl) return;

  const hasBrowserHole =
    Boolean(typeof doc.querySelector === 'function' && doc.querySelector('[data-has-browser-hole="true"]')) ||
    Boolean(rootEl && rootEl.getAttribute && rootEl.getAttribute('data-has-browser-hole') === 'true');
  if (hasBrowserHole || isStudioVisible()) {
    horizonEl.setAttribute('data-state', 'hidden');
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
  let stageRect = { top: 0, left: 0, width: vw, height: vh };
  if (mainPanel && typeof mainPanel.getBoundingClientRect === 'function') {
    const mr = mainPanel.getBoundingClientRect();
    if (mr.width > 0 && mr.height > 0) {
      stageRect = { top: mr.top, left: mr.left, width: mr.width, height: mr.height };
    }
  }

  applyHorizonBounds(horizonEl, stageRect);
  horizonEl.setAttribute('data-state', isHome ? 'home' : 'chat');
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
  if (node === horizonEl) return true;
  if (node.closest) {
    return Boolean(
      node.closest(
        '#' + HORIZON_ID +
        ', [data-markdown-root], [data-lexical-editor="true"]' +
        ', [role="listbox"], [role="menu"], [data-radix-popper-content-wrapper], [class*="bottom-full"]' +
        ', #ag-live-metrics-pill, .ag-live-metrics-pill, #ag-telemetry-dock'
      )
    );
  }
  return false;
}

function removeInjectedNodes() {
  if (horizonEl && horizonEl.parentNode) {
    try { horizonEl.parentNode.removeChild(horizonEl); } catch (e) {}
  }
  if (doc) {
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
  horizonEl = null;
}

function mountLayers() {
  if (!mounted || !doc) return;
  const bodyEl = getBody();
  if (!bodyEl) return;

  removeInjectedNodes();

  horizonEl = doc.createElement('div');
  horizonEl.id = HORIZON_ID;
  horizonEl.setAttribute('aria-hidden', 'true');
  horizonEl.setAttribute('data-ag-theme-node', 'eclipse');
  horizonEl.setAttribute('data-ag-scene-bg', 'true');
  horizonEl.setAttribute('data-mode', currentMode);
  horizonEl.setAttribute('data-state', 'hidden');

  const svg = buildHorizonSvg();
  if (svg) horizonEl.appendChild(svg);

  bodyEl.appendChild(horizonEl);
  syncStopPalette();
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
  if (horizonEl) {
    horizonEl.setAttribute('data-mode', currentMode);
    syncStopPalette();
  }
  if (mounted && !isPluginContext()) {
    applyReducedMotionState();
    scheduleSync();
  }
}

return { mount: mount, update: update, unmount: unmount };
