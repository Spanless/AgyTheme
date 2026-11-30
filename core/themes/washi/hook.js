const SVG_NS = 'http://www.w3.org/2000/svg';
const GRAIN_ID = 'ag-washi-grain';
const FILTER_ID = 'ag-washi-fiber';
const SEAL_ATTR = 'data-ag-washi-seal-host';

const doc = (ctx && ctx.root && ctx.root.ownerDocument) || document;
const isPlugin = Boolean(ctx && ctx.isPluginFrame);

let currentMode = (ctx && ctx.mode) === 'dark' ? 'dark' : 'light';
let grainEl = null;
let sealHost = null;
let observer = null;
let dclHandler = null;
let scanTimer = null;
let mounted = false;

function buildGrainOverlay() {
  const wrap = doc.createElement('div');
  wrap.id = GRAIN_ID;
  wrap.setAttribute('aria-hidden', 'true');
  wrap.setAttribute('data-mode', currentMode);

  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('width', '100%');
  svg.setAttribute('height', '100%');

  const defs = doc.createElementNS(SVG_NS, 'defs');
  const filter = doc.createElementNS(SVG_NS, 'filter');
  filter.setAttribute('id', FILTER_ID);
  filter.setAttribute('x', '0%');
  filter.setAttribute('y', '0%');
  filter.setAttribute('width', '100%');
  filter.setAttribute('height', '100%');
  filter.setAttribute('filterUnits', 'objectBoundingBox');
  filter.setAttribute('color-interpolation-filters', 'sRGB');

  const turb = doc.createElementNS(SVG_NS, 'feTurbulence');
  turb.setAttribute('type', 'fractalNoise');
  turb.setAttribute('baseFrequency', '0.72 0.34');
  turb.setAttribute('numOctaves', '3');
  turb.setAttribute('seed', '17');
  turb.setAttribute('stitchTiles', 'stitch');
  turb.setAttribute('x', '0');
  turb.setAttribute('y', '0');
  turb.setAttribute('width', '256');
  turb.setAttribute('height', '256');
  turb.setAttribute('result', 'tile');

  const matrix = doc.createElementNS(SVG_NS, 'feColorMatrix');
  matrix.setAttribute('type', 'matrix');
  matrix.setAttribute(
    'values',
    '0.33 0.33 0.33 0 0  0.33 0.33 0.33 0 0  0.33 0.33 0.33 0 0  0 0 0 0 1'
  );
  matrix.setAttribute('x', '0');
  matrix.setAttribute('y', '0');
  matrix.setAttribute('width', '256');
  matrix.setAttribute('height', '256');
  matrix.setAttribute('in', 'tile');
  matrix.setAttribute('result', 'mono');

  const tile = doc.createElementNS(SVG_NS, 'feTile');
  tile.setAttribute('in', 'mono');

  filter.appendChild(turb);
  filter.appendChild(matrix);
  filter.appendChild(tile);
  defs.appendChild(filter);

  const rect = doc.createElementNS(SVG_NS, 'rect');
  rect.setAttribute('width', '100%');
  rect.setAttribute('height', '100%');
  rect.setAttribute('filter', 'url(#' + FILTER_ID + ')');

  svg.appendChild(defs);
  svg.appendChild(rect);
  wrap.appendChild(svg);
  return wrap;
}

function clearSealHost() {
  if (sealHost) {
    try {
      sealHost.removeAttribute(SEAL_ATTR);
    } catch (e) {}
    sealHost = null;
  }
  try {
    const stale = doc.querySelectorAll('[' + SEAL_ATTR + ']');
    for (let i = 0; i < stale.length; i++) {
      stale[i].removeAttribute(SEAL_ATTR);
    }
  } catch (e) {}
}

function syncHeroSeal() {
  if (!mounted || isPlugin || doc.hidden) return;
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

function scheduleSealSync() {
  if (!mounted || isPlugin || scanTimer !== null) return;
  if (sealHost && sealHost.isConnected) return;
  scanTimer = setTimeout(() => {
    scanTimer = null;
    syncHeroSeal();
  }, 180);
}

function attachToBody() {
  if (!mounted) return;
  const hostBody = doc.body || (ctx && ctx.body);
  if (!hostBody) return;

  const existing = doc.getElementById(GRAIN_ID);
  if (existing && existing !== grainEl) {
    try { existing.remove(); } catch (e) {}
  }
  if (!grainEl) {
    grainEl = buildGrainOverlay();
  }
  grainEl.setAttribute('data-mode', currentMode);
  if (grainEl.parentNode !== hostBody) {
    hostBody.appendChild(grainEl);
  }

  if (!isPlugin) {
    syncHeroSeal();
    if (!observer && typeof MutationObserver !== 'undefined') {
      try {
        observer = new MutationObserver(() => {
          scheduleSealSync();
        });
        observer.observe(hostBody, { childList: true, subtree: true });
      } catch (e) {}
    }
  }
}

return {
  mount() {
    if (mounted) {
      attachToBody();
      return;
    }
    mounted = true;
    const hostBody = doc.body || (ctx && ctx.body);
    if (hostBody) {
      attachToBody();
    } else if (!dclHandler && typeof doc.addEventListener === 'function') {
      dclHandler = () => {
        if (dclHandler) {
          try { doc.removeEventListener('DOMContentLoaded', dclHandler); } catch (e) {}
          dclHandler = null;
        }
        attachToBody();
      };
      doc.addEventListener('DOMContentLoaded', dclHandler, { once: true });
    }
  },

  update(mode) {
    currentMode = mode === 'dark' ? 'dark' : 'light';
    if (grainEl) {
      grainEl.setAttribute('data-mode', currentMode);
    }
    if (mounted && (!grainEl || !grainEl.isConnected)) {
      attachToBody();
    }
  },

  unmount() {
    mounted = false;
    if (scanTimer !== null) {
      try { clearTimeout(scanTimer); } catch (e) {}
      scanTimer = null;
    }
    if (dclHandler) {
      try { doc.removeEventListener('DOMContentLoaded', dclHandler); } catch (e) {}
      dclHandler = null;
    }
    if (observer) {
      try { observer.disconnect(); } catch (e) {}
      observer = null;
    }
    clearSealHost();
    if (grainEl) {
      try { grainEl.remove(); } catch (e) {}
      grainEl = null;
    }
    try {
      const leftover = doc.getElementById(GRAIN_ID);
      if (leftover) leftover.remove();
    } catch (e) {}
  }
};
