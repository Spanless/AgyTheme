// 清水美术馆 (Monolith Editorial v2) runtime hook
// Plain function body compiled into THEME_HOOKS["monolith"] = function(ctx) { ... }
// Mounts non-intrusive pointer-events:none architectural backdrop layers:
// 1. #ag-monolith-overlay: fair-faced concrete formwork seams + P-con tie-rod cones,
//    tactile mineral micro-grain, and 4-corner 11px registration crosshairs (+).
// 2. #ag-monolith-beam-layer: top-level sibling Tadao Ando diagonal skylight shaft so
//    mix-blend-mode composites directly against the document without stacking-context isolation.

var SVG_NS = 'http://www.w3.org/2000/svg';
var OVERLAY_ID = 'ag-monolith-overlay';
var BEAM_LAYER_ID = 'ag-monolith-beam-layer';
var OVERLAY_ATTR = 'data-ag-monolith-overlay';
var COMPACT_MIN_W = 420;
var COMPACT_MIN_H = 280;

var rootEl = (ctx && ctx.root) || (typeof document !== 'undefined' ? document.documentElement : null);
var doc = (rootEl && rootEl.ownerDocument) || (typeof document !== 'undefined' ? document : null);
var win = (doc && doc.defaultView) || (typeof window !== 'undefined' ? window : null);
var isPluginFrame = Boolean(
  (ctx && ctx.isPluginFrame) ||
  (rootEl && typeof rootEl.getAttribute === 'function' && rootEl.getAttribute('data-ag-page-type') === 'plugin')
);

var overlayEl = null;
var beamLayerEl = null;
var targetEl = null;
var resizeObs = null;
var mutationObs = null;
var rafId = 0;
var rafPending = false;
var resizeHandler = null;
var mounted = false;

function getBody() {
  return (ctx && ctx.body) || (doc && doc.body) || null;
}

function hasBrowserHole(el) {
  if (!el || typeof el.getAttribute !== 'function') return false;
  if (el.getAttribute('data-has-browser-hole') === 'true') return true;
  if (typeof el.closest === 'function' && el.closest('[data-has-browser-hole="true"]')) return true;
  return false;
}

function containsBrowserHole(el) {
  if (!el) return false;
  if (hasBrowserHole(el)) return true;
  if (typeof el.querySelector === 'function') {
    try {
      return Boolean(el.querySelector('[data-has-browser-hole="true"]'));
    } catch (e) {}
  }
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

function svgEl(tag, attrs) {
  var node = doc.createElementNS(SVG_NS, tag);
  if (attrs) {
    var keys = Object.keys(attrs);
    for (var i = 0; i < keys.length; i++) {
      node.setAttribute(keys[i], attrs[keys[i]]);
    }
  }
  return node;
}

function buildBeamLayer(mode) {
  var wrap = doc.createElement('div');
  wrap.id = BEAM_LAYER_ID;
  wrap.setAttribute(OVERLAY_ATTR, 'true');
  wrap.setAttribute('data-ag-scene-bg', 'true');
  wrap.setAttribute('aria-hidden', 'true');
  wrap.setAttribute('data-mode', mode === 'dark' ? 'dark' : 'light');
  wrap.style.position = 'fixed';
  wrap.style.pointerEvents = 'none';
  wrap.style.userSelect = 'none';
  wrap.style.zIndex = '2';

  if (typeof doc.createElementNS !== 'function') {
    return wrap;
  }

  var svg = svgEl('svg', {
    'class': 'ag-monolith-beam-svg',
    viewBox: '0 0 1200 900',
    preserveAspectRatio: 'none',
    'aria-hidden': 'true',
    focusable: 'false'
  });

  var defs = svgEl('defs');

  var beamGrad = svgEl('linearGradient', {
    id: 'ag-monolith-beam-grad',
    x1: '86%',
    y1: '0%',
    x2: '28%',
    y2: '88%'
  });
  beamGrad.appendChild(svgEl('stop', { offset: '0%', 'class': 'ag-monolith-beam-stop-start' }));
  beamGrad.appendChild(svgEl('stop', { offset: '54%', 'class': 'ag-monolith-beam-stop-mid' }));
  beamGrad.appendChild(svgEl('stop', { offset: '100%', 'class': 'ag-monolith-beam-stop-end' }));

  var edgeGrad = svgEl('linearGradient', {
    id: 'ag-monolith-beam-edge-grad',
    x1: '100%',
    y1: '0%',
    x2: '42%',
    y2: '82%'
  });
  edgeGrad.appendChild(svgEl('stop', { offset: '0%', 'class': 'ag-monolith-beam-edge-start' }));
  edgeGrad.appendChild(svgEl('stop', { offset: '72%', 'class': 'ag-monolith-beam-stop-end' }));

  defs.appendChild(beamGrad);
  defs.appendChild(edgeGrad);
  svg.appendChild(defs);

  // Sweeping diagonal architectural skylight shaft cutting across the exhibition concrete wall
  svg.appendChild(svgEl('polygon', {
    points: '720,0 1200,0 1200,195 500,900 130,900',
    fill: 'url(#ag-monolith-beam-grad)'
  }));

  // Secondary parallel louver light slit (Chichu Art Museum geometry)
  svg.appendChild(svgEl('polygon', {
    'class': 'ag-monolith-beam-louver',
    points: '945,0 1018,0 415,900 350,900',
    fill: 'url(#ag-monolith-beam-grad)'
  }));

  // Crisp architectural bevel edge along the leading light plane
  svg.appendChild(svgEl('line', {
    x1: '720',
    y1: '0',
    x2: '130',
    y2: '900',
    stroke: 'url(#ag-monolith-beam-edge-grad)',
    'stroke-width': '1'
  }));

  // Subtle Swiss Signal Red skylight aperture datum tick at ceiling edge
  svg.appendChild(svgEl('rect', {
    'class': 'ag-monolith-beam-datum',
    x: '720',
    y: '0',
    width: '52',
    height: '2'
  }));

  wrap.appendChild(svg);
  return wrap;
}

function buildOverlayNode(mode) {
  var el = doc.createElement('div');
  el.id = OVERLAY_ID;
  el.setAttribute(OVERLAY_ATTR, 'true');
  el.setAttribute('data-ag-scene-bg', 'true');
  el.setAttribute('aria-hidden', 'true');
  el.setAttribute('data-mode', mode === 'dark' ? 'dark' : 'light');
  el.style.position = 'fixed';
  el.style.pointerEvents = 'none';
  el.style.userSelect = 'none';
  el.style.zIndex = '2';

  if (!isPluginFrame) {
    var formwork = doc.createElement('div');
    formwork.className = 'ag-monolith-formwork';
    formwork.style.pointerEvents = 'none';
    el.appendChild(formwork);
  }

  var grain = doc.createElement('div');
  grain.className = 'ag-monolith-grain';
  grain.style.pointerEvents = 'none';
  el.appendChild(grain);

  if (!isPluginFrame) {
    var crosshairs = doc.createElement('div');
    crosshairs.className = 'ag-monolith-crosshairs';
    crosshairs.style.pointerEvents = 'none';

    var corners = ['tl', 'tr', 'bl', 'br'];
    for (var i = 0; i < corners.length; i++) {
      var mark = doc.createElement('span');
      mark.className = 'ag-monolith-mark ag-monolith-mark-' + corners[i];
      mark.style.pointerEvents = 'none';
      crosshairs.appendChild(mark);
    }
    el.appendChild(crosshairs);
  }

  return el;
}

function rebindResizeObserver(nextTarget) {
  if (targetEl === nextTarget) return;
  if (resizeObs && targetEl) {
    try { resizeObs.unobserve(targetEl); } catch (e) {}
  }
  targetEl = nextTarget;
  if (resizeObs && targetEl) {
    try { resizeObs.observe(targetEl); } catch (e) {}
  }
}

function applyLayerBox(layer, displayVal, rect, isCompact) {
  if (!layer) return;
  layer.style.display = displayVal;
  if (displayVal === 'none') return;

  if (rect && rect.width > 0 && rect.height > 0) {
    layer.style.top = Math.round(rect.top) + 'px';
    layer.style.left = Math.round(rect.left) + 'px';
    layer.style.width = Math.round(rect.width) + 'px';
    layer.style.height = Math.round(rect.height) + 'px';
    layer.style.right = 'auto';
    layer.style.bottom = 'auto';
  } else {
    layer.style.top = '0';
    layer.style.left = '0';
    layer.style.right = '0';
    layer.style.bottom = '0';
    layer.style.width = 'auto';
    layer.style.height = 'auto';
  }
  layer.setAttribute('data-compact', isCompact ? 'true' : 'false');
}

function syncLayout() {
  if (!mounted || !overlayEl) return;
  var body = getBody();
  if (!body || hasBrowserHole(body)) {
    applyLayerBox(overlayEl, 'none', null, false);
    applyLayerBox(beamLayerEl, 'none', null, false);
    return;
  }

  var nextTarget = null;
  if (!isPluginFrame) {
    nextTarget = targetEl && targetEl.isConnected && !hasBrowserHole(targetEl)
      ? targetEl
      : findMainContentTarget();
    rebindResizeObserver(nextTarget);
  }

  if (nextTarget && containsBrowserHole(nextTarget)) {
    applyLayerBox(overlayEl, 'none', null, false);
    applyLayerBox(beamLayerEl, 'none', null, false);
    return;
  }

  var rect = null;
  if (nextTarget && typeof nextTarget.getBoundingClientRect === 'function') {
    try {
      rect = nextTarget.getBoundingClientRect();
    } catch (e) {
      rect = null;
    }
  }

  var isCompact;
  if (rect && rect.width > 0 && rect.height > 0) {
    isCompact = rect.width < COMPACT_MIN_W || rect.height < COMPACT_MIN_H;
  } else {
    var vw = (win && win.innerWidth) || 0;
    var vh = (win && win.innerHeight) || 0;
    isCompact = (vw > 0 && vw < COMPACT_MIN_W) || (vh > 0 && vh < COMPACT_MIN_H);
  }

  applyLayerBox(overlayEl, '', rect, isCompact);
  applyLayerBox(beamLayerEl, '', rect, isCompact);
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

function removeStaleOverlays() {
  if (!doc) return;
  var ids = [OVERLAY_ID, BEAM_LAYER_ID];
  for (var j = 0; j < ids.length; j++) {
    try {
      var existing = doc.getElementById ? doc.getElementById(ids[j]) : null;
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
    } catch (e) {}
  }
  try {
    if (typeof doc.querySelectorAll === 'function') {
      var nodes = doc.querySelectorAll('[' + OVERLAY_ATTR + '="true"]');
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
  if (resizeHandler && win && typeof win.removeEventListener === 'function') {
    try { win.removeEventListener('resize', resizeHandler); } catch (e) {}
  }
  resizeHandler = null;
  targetEl = null;

  if (overlayEl && overlayEl.parentNode) {
    try { overlayEl.parentNode.removeChild(overlayEl); } catch (e) {}
  }
  overlayEl = null;

  if (beamLayerEl && beamLayerEl.parentNode) {
    try { beamLayerEl.parentNode.removeChild(beamLayerEl); } catch (e) {}
  }
  beamLayerEl = null;

  removeStaleOverlays();
}

function mount() {
  unmount();
  if (!doc) return;
  var body = getBody();
  if (!body) return;

  mounted = true;
  var initialMode = (ctx && ctx.mode) || (rootEl && rootEl.getAttribute && rootEl.getAttribute('data-ag-theme-mode')) || 'light';
  overlayEl = buildOverlayNode(initialMode);
  body.appendChild(overlayEl);

  if (!isPluginFrame) {
    beamLayerEl = buildBeamLayer(initialMode);
    body.appendChild(beamLayerEl);
  }

  if (!isPluginFrame && typeof ResizeObserver !== 'undefined') {
    try {
      resizeObs = new ResizeObserver(function () {
        scheduleSync();
      });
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

  if (!isPluginFrame && typeof MutationObserver !== 'undefined') {
    try {
      mutationObs = new MutationObserver(function (records) {
        if (!mounted) return;
        for (var i = 0; i < records.length; i++) {
          var rec = records[i];
          if (rec.type === 'attributes') {
            scheduleSync();
            return;
          }
          if (rec.type === 'childList') {
            if ((targetEl && !targetEl.isConnected) || (!targetEl && rec.addedNodes && rec.addedNodes.length > 0)) {
              scheduleSync();
              return;
            }
          }
        }
      });
      mutationObs.observe(body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['data-has-browser-hole']
      });
    } catch (e) {
      mutationObs = null;
    }
  }

  syncLayout();
}

function update(mode) {
  if (!mounted || !overlayEl) return;
  var nextMode = mode === 'dark' ? 'dark' : 'light';
  overlayEl.setAttribute('data-mode', nextMode);
  if (beamLayerEl) {
    beamLayerEl.setAttribute('data-mode', nextMode);
  }
  scheduleSync();
}

return {
  mount: mount,
  update: update,
  unmount: unmount
};
