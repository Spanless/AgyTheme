// 清水美术馆 (Monolith Editorial) runtime hook
// Plain function body compiled into THEME_HOOKS["monolith"] = function(ctx) { ... }
// Mounts a non-intrusive pointer-events:none mineral grain + 4-corner architectural crosshair (+) overlay.

var OVERLAY_ID = 'ag-monolith-overlay';
var OVERLAY_ATTR = 'data-ag-monolith-overlay';
var COMPACT_MIN_W = 380;
var COMPACT_MIN_H = 240;

var rootEl = (ctx && ctx.root) || (typeof document !== 'undefined' ? document.documentElement : null);
var doc = (rootEl && rootEl.ownerDocument) || (typeof document !== 'undefined' ? document : null);
var win = (doc && doc.defaultView) || (typeof window !== 'undefined' ? window : null);
var isPluginFrame = Boolean(ctx && ctx.isPluginFrame);

var overlayEl = null;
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

function buildOverlayNode(mode) {
  var el = doc.createElement('div');
  el.id = OVERLAY_ID;
  el.setAttribute(OVERLAY_ATTR, 'true');
  el.setAttribute('aria-hidden', 'true');
  el.setAttribute('data-mode', mode === 'dark' ? 'dark' : 'light');
  el.style.position = 'fixed';
  el.style.pointerEvents = 'none';
  el.style.userSelect = 'none';
  el.style.zIndex = '2';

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

function syncLayout() {
  if (!mounted || !overlayEl) return;
  var body = getBody();
  if (!body || hasBrowserHole(body)) {
    overlayEl.style.display = 'none';
    return;
  }

  var nextTarget = null;
  if (!isPluginFrame) {
    nextTarget = targetEl && targetEl.isConnected && !hasBrowserHole(targetEl)
      ? targetEl
      : findMainContentTarget();
    rebindResizeObserver(nextTarget);
  }

  if (nextTarget && hasBrowserHole(nextTarget)) {
    overlayEl.style.display = 'none';
    return;
  }

  overlayEl.style.display = '';

  var rect = null;
  if (nextTarget && typeof nextTarget.getBoundingClientRect === 'function') {
    try {
      rect = nextTarget.getBoundingClientRect();
    } catch (e) {
      rect = null;
    }
  }

  if (rect && rect.width > 0 && rect.height > 0) {
    overlayEl.style.top = Math.round(rect.top) + 'px';
    overlayEl.style.left = Math.round(rect.left) + 'px';
    overlayEl.style.width = Math.round(rect.width) + 'px';
    overlayEl.style.height = Math.round(rect.height) + 'px';
    overlayEl.style.right = 'auto';
    overlayEl.style.bottom = 'auto';

    var isCompact = rect.width < COMPACT_MIN_W || rect.height < COMPACT_MIN_H;
    overlayEl.setAttribute('data-compact', isCompact ? 'true' : 'false');
  } else {
    overlayEl.style.top = '0';
    overlayEl.style.left = '0';
    overlayEl.style.right = '0';
    overlayEl.style.bottom = '0';
    overlayEl.style.width = 'auto';
    overlayEl.style.height = 'auto';

    var vw = (win && win.innerWidth) || 0;
    var vh = (win && win.innerHeight) || 0;
    var compactFallback = (vw > 0 && vw < COMPACT_MIN_W) || (vh > 0 && vh < COMPACT_MIN_H);
    overlayEl.setAttribute('data-compact', compactFallback ? 'true' : 'false');
  }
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
  try {
    var existing = doc.getElementById ? doc.getElementById(OVERLAY_ID) : null;
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
  } catch (e) {}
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
  overlayEl.setAttribute('data-mode', mode === 'dark' ? 'dark' : 'light');
  scheduleSync();
}

return {
  mount: mount,
  update: update,
  unmount: unmount
};
