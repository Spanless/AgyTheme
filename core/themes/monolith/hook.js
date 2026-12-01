// 瑞士画册 (Monolith Swiss Editorial v4) runtime hook
// Plain function body compiled into THEME_HOOKS["monolith"] = function(ctx) { ... }
// Mounts two non-intrusive pointer-events:none layers with data-ag-scene-bg="true" at z-index: 1:
// 1. #ag-monolith-skylight: whisper-quiet single-tone top-edge ambient skylight falloff (纯色天光),
//    fading cleanly to 0% before reaching the text column over a 100% spotless canvas.
// 2. #ag-monolith-home-stage: empty home screen ONLY Swiss Graphic Proportion Circle +
//    Hairline Horizon + Solitary Red Focal Dot behind the greeting, smoothly fading to
//    opacity: 0 the instant any conversation begins.
// Strictly hidden whenever [data-has-browser-hole="true"] or [data-ag-studio-open="true"] is active.

var SVG_NS = 'http://www.w3.org/2000/svg';
var SKYLIGHT_ID = 'ag-monolith-skylight';
var HOME_STAGE_ID = 'ag-monolith-home-stage';
var LEGACY_OVERLAY_ID = 'ag-monolith-overlay';
var LEGACY_BEAM_ID = 'ag-monolith-beam-layer';
var LAYER_ATTR = 'data-ag-monolith-layer';
var COMPACT_MIN_W = 420;
var COMPACT_MIN_H = 300;

var rootEl = (ctx && ctx.root) || (typeof document !== 'undefined' ? document.documentElement : null);
var doc = (rootEl && rootEl.ownerDocument) || (typeof document !== 'undefined' ? document : null);
var win = (doc && doc.defaultView) || (typeof window !== 'undefined' ? window : null);
var isPluginFrame = Boolean(
  (ctx && ctx.isPluginFrame) ||
  (rootEl && typeof rootEl.getAttribute === 'function' && rootEl.getAttribute('data-ag-page-type') === 'plugin')
);

var skylightEl = null;
var homeStageEl = null;
var targetEl = null;
var resizeObs = null;
var mutationObs = null;
var rootAttrObs = null;
var reducedMotionMql = null;
var reducedMotionHandler = null;
var resizeHandler = null;
var rafId = 0;
var rafPending = false;
var mounted = false;
var lastIsHome = false;

function getBody() {
  return (ctx && ctx.body) || (doc && doc.body) || null;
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
  if (skylightEl) skylightEl.setAttribute('data-reduced-motion', reduced);
  if (homeStageEl) homeStageEl.setAttribute('data-reduced-motion', reduced);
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
  var cy = stageRect.height * 0.37;
  var visualTarget = anchorEl;

  try {
    var splashRoot =
      (anchorEl && typeof anchorEl.closest === 'function' && anchorEl.closest('[data-testid="home-splash-content"]')) ||
      (doc && typeof doc.querySelector === 'function' ? doc.querySelector('[data-testid="home-splash-content"]') : null) ||
      anchorEl;
    if (splashRoot && typeof splashRoot.querySelectorAll === 'function') {
      var svgs = splashRoot.querySelectorAll('svg');
      for (var i = 0; i < svgs.length; i++) {
        var s = svgs[i];
        if (!isElementVisible(s)) continue;
        if (typeof s.closest === 'function' && s.closest('button, a, [id="antigravity.agentSidePanelInputBox"]')) {
          continue;
        }
        var sr = s.getBoundingClientRect();
        if (sr && sr.width >= 24 && sr.width <= 260 && sr.height >= 24 && sr.height <= 260) {
          visualTarget = s;
          break;
        }
      }
    }
  } catch (e) {}

  try {
    if (visualTarget && typeof visualTarget.getBoundingClientRect === 'function') {
      var r = visualTarget.getBoundingClientRect();
      if (r && r.width > 0 && r.height > 0) {
        var rawCy = visualTarget === anchorEl
          ? r.top - stageRect.top + Math.min(r.height * 0.38, 24)
          : r.top + r.height * 0.5 - stageRect.top;
        var minCy = stageRect.height * 0.22;
        var maxCy = stageRect.height * 0.48;
        cy = Math.max(minCy, Math.min(maxCy, rawCy));
      }
    }
  } catch (e) {}

  return { cx: Math.round(cx), cy: Math.round(cy) };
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

function buildSkylightLayer(mode) {
  var el = doc.createElement('div');
  el.id = SKYLIGHT_ID;
  el.setAttribute(LAYER_ATTR, 'true');
  el.setAttribute('data-ag-scene-bg', 'true');
  el.setAttribute('aria-hidden', 'true');
  el.setAttribute('data-mode', mode === 'dark' ? 'dark' : 'light');
  el.setAttribute('data-hidden', 'false');
  return el;
}

function buildHomeStageLayer(mode) {
  var el = doc.createElement('div');
  el.id = HOME_STAGE_ID;
  el.setAttribute(LAYER_ATTR, 'true');
  el.setAttribute('data-ag-scene-bg', 'true');
  el.setAttribute('aria-hidden', 'true');
  el.setAttribute('data-mode', mode === 'dark' ? 'dark' : 'light');
  el.setAttribute('data-visible', 'false');
  el.setAttribute('data-compact', 'false');

  var horizon = doc.createElement('div');
  horizon.className = 'ag-monolith-horizon';
  el.appendChild(horizon);

  // Minimalist Swiss Graphic Proportion Circle (144:89 Fibonacci ratio) + Solitary Red Focal Dot on eastern horizon intersection
  var svg = svgEl('svg', {
    'class': 'ag-monolith-emblem',
    viewBox: '0 0 360 360',
    'aria-hidden': 'true',
    focusable: 'false'
  });

  svg.appendChild(svgEl('circle', {
    'class': 'ag-monolith-ring-outer',
    cx: '180',
    cy: '180',
    r: '144'
  }));

  svg.appendChild(svgEl('circle', {
    'class': 'ag-monolith-ring-inner',
    cx: '180',
    cy: '180',
    r: '89'
  }));

  svg.appendChild(svgEl('circle', {
    'class': 'ag-monolith-dot-ring',
    cx: '324',
    cy: '180',
    r: '9.5'
  }));

  svg.appendChild(svgEl('circle', {
    'class': 'ag-monolith-dot',
    cx: '324',
    cy: '180',
    r: '4.2'
  }));

  el.appendChild(svg);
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

function applyLayerRect(layer, rect) {
  if (!layer) return;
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
}

function syncLayout() {
  if (!mounted || !skylightEl) return;

  if (hasAnyBrowserHole() || isStudioVisible()) {
    skylightEl.style.display = 'none';
    skylightEl.setAttribute('data-hidden', 'true');
    if (homeStageEl) {
      homeStageEl.style.display = 'none';
      homeStageEl.setAttribute('data-visible', 'false');
    }
    lastIsHome = false;
    return;
  }

  var nextTarget = targetEl && targetEl.isConnected && !hasBrowserHole(targetEl)
    ? targetEl
    : findMainContentTarget();
  rebindResizeObserver(nextTarget);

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

  skylightEl.style.display = '';
  skylightEl.setAttribute('data-hidden', 'false');
  applyLayerRect(skylightEl, rect);

  if (!homeStageEl) return;

  homeStageEl.style.display = '';
  applyLayerRect(homeStageEl, rect);
  homeStageEl.setAttribute('data-compact', isCompact ? 'true' : 'false');

  var homeAnchor = findHomeAnchor();
  var convActive = isConversationActive(nextTarget);
  var isHome = Boolean(homeAnchor && !convActive);
  lastIsHome = isHome;

  if (!isHome || isCompact) {
    homeStageEl.setAttribute('data-visible', 'false');
    return;
  }

  var pos = findHomeDatumPosition(homeAnchor, stageRect);
  homeStageEl.style.setProperty('--ag-monolith-cx', pos.cx + 'px');
  homeStageEl.style.setProperty('--ag-monolith-cy', pos.cy + 'px');
  homeStageEl.setAttribute('data-visible', 'true');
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
  if (node === skylightEl || node === homeStageEl) return true;
  if (typeof node.closest === 'function') {
    var selector =
      '#' + SKYLIGHT_ID + ', #' + HOME_STAGE_ID +
      ', [data-lexical-editor="true"], [role="listbox"], [role="menu"]' +
      ', [data-radix-popper-content-wrapper], [class*="bottom-full"]' +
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
  var ids = [SKYLIGHT_ID, HOME_STAGE_ID, LEGACY_OVERLAY_ID, LEGACY_BEAM_ID];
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

  if (skylightEl && skylightEl.parentNode) {
    try { skylightEl.parentNode.removeChild(skylightEl); } catch (e) {}
  }
  skylightEl = null;

  if (homeStageEl && homeStageEl.parentNode) {
    try { homeStageEl.parentNode.removeChild(homeStageEl); } catch (e) {}
  }
  homeStageEl = null;

  removeStaleLayers();
}

function mount() {
  unmount();
  if (!doc || isPluginFrame) return;
  var body = getBody();
  if (!body) return;

  mounted = true;
  var initialMode = (ctx && ctx.mode) || (rootEl && rootEl.getAttribute && rootEl.getAttribute('data-ag-theme-mode')) || 'light';

  skylightEl = buildSkylightLayer(initialMode);
  homeStageEl = buildHomeStageLayer(initialMode);
  applyReducedMotionState();
  body.appendChild(skylightEl);
  body.appendChild(homeStageEl);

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
          scheduleSync();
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
  if (!mounted || !skylightEl) return;
  var nextMode = mode === 'dark' ? 'dark' : 'light';
  skylightEl.setAttribute('data-mode', nextMode);
  if (homeStageEl) {
    homeStageEl.setAttribute('data-mode', nextMode);
  }
  scheduleSync();
}

return {
  mount: mount,
  update: update,
  unmount: unmount
};
