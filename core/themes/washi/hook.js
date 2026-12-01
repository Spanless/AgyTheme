const SVG_NS = 'http://www.w3.org/2000/svg';
const SCENE_ID = 'ag-washi-scene';
const SEAL_ATTR = 'data-ag-washi-seal-host';
const COMPACT_W = 640;
const MIN_SCENE_W = 260;
const MIN_SCENE_H = 380;

const HOME_ANCHOR_SELECTOR = '[data-testid="home-greeting"], [data-testid="home-splash-content"]';
const CHAT_MSG_SELECTOR = [
  '[data-testid="user-message-content"]',
  '.agy-user-bubble',
  '[data-markdown-root]',
  '[data-testid="conversation-navigator-turn"]',
  '[class*="chat-message"]',
  '[data-testid*="tool-call"]',
  '[data-testid*="thinking"]',
  '[data-testid*="thought"]'
].join(', ');

const safeCtx = ctx && typeof ctx === 'object' ? ctx : {};
const rootEl = safeCtx.root || (typeof document !== 'undefined' ? document.documentElement : null);
const doc = (rootEl && rootEl.ownerDocument) || (typeof document !== 'undefined' ? document : null);
const win = (doc && doc.defaultView) || (typeof window !== 'undefined' ? window : null);

function isPluginContext() {
  if (safeCtx.isPluginFrame) return true;
  if (rootEl && typeof rootEl.getAttribute === 'function' && rootEl.getAttribute('data-ag-page-type') === 'plugin') {
    return true;
  }
  return false;
}

const isPlugin = isPluginContext();

let currentMode = safeCtx.mode === 'dark' ? 'dark' : 'light';
let sceneEl = null;
let sceneRefs = null;
let sealHost = null;
let targetEl = null;
let domObserver = null;
let bodyAttrObserver = null;
let rootAttrObserver = null;
let resizeObserver = null;
let dclHandler = null;
let resizeHandler = null;
let rafId = 0;
let rafPending = false;
let lastRectKey = '';
let mounted = false;

const SCENE_PALETTES = {
  dark: {
    ridge: '#D9A05B',
    ridgeOp: '0.34',
    echo: '#A8947A',
    echoOp: '0.22',
    base: '#E4DBCE',
    baseOp: '0.13',
    seal: '#D66443',
    sealOp: '0.62',
    stem: '#D9A05B',
    stemOp: '0.34'
  },
  light: {
    ridge: '#8B7B68',
    ridgeOp: '0.36',
    echo: '#A86F2A',
    echoOp: '0.22',
    base: '#2C261F',
    baseOp: '0.13',
    seal: '#C44D31',
    sealOp: '0.58',
    stem: '#A86F2A',
    stemOp: '0.34'
  }
};

function getBody() {
  return (doc && doc.body) || safeCtx.body || null;
}

function svgEl(tag, attrs) {
  const node = doc.createElementNS(SVG_NS, tag);
  if (attrs) {
    const keys = Object.keys(attrs);
    for (let i = 0; i < keys.length; i++) {
      node.setAttribute(keys[i], String(attrs[keys[i]]));
    }
  }
  return node;
}

function isElementVisible(el) {
  if (!el || !el.isConnected) return false;
  try {
    if (win && typeof win.getComputedStyle === 'function') {
      const cs = win.getComputedStyle(el);
      if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0')) {
        return false;
      }
    }
    if (typeof el.getBoundingClientRect === 'function') {
      const r = el.getBoundingClientRect();
      if (r && r.width === 0 && r.height === 0) return false;
    }
  } catch (e) {}
  return true;
}

function hasBrowserHoleActive() {
  const hostBody = getBody();
  if (hostBody && typeof hostBody.getAttribute === 'function' && hostBody.getAttribute('data-has-browser-hole') === 'true') {
    return true;
  }
  try {
    if (doc && typeof doc.querySelector === 'function' && doc.querySelector('[data-has-browser-hole="true"]')) {
      return true;
    }
  } catch (e) {}
  return false;
}

function isStudioVisible() {
  if (rootEl && typeof rootEl.getAttribute === 'function' && rootEl.getAttribute('data-ag-studio-open') === 'true') {
    return true;
  }
  try {
    if (doc && typeof doc.getElementById === 'function') {
      const overlay = doc.getElementById('ag-studio-overlay');
      if (overlay && isElementVisible(overlay)) return true;
      const iframe = doc.getElementById('ag-studio-iframe');
      if (iframe && isElementVisible(iframe)) return true;
    }
  } catch (e) {}
  return false;
}

function findMainContentTarget() {
  if (!doc || typeof doc.querySelector !== 'function') return null;
  const selectors = [
    '[data-main-content-body]:not([data-has-browser-hole="true"])',
    '[data-testid="conversation-view"]:not([data-has-browser-hole="true"])',
    'main:not([data-has-browser-hole="true"])'
  ];
  for (let i = 0; i < selectors.length; i++) {
    try {
      const found = doc.querySelector(selectors[i]);
      if (found) return found;
    } catch (e) {}
  }
  return null;
}

function hasConversationMessages(scopeEl) {
  const scope = scopeEl || doc;
  if (!scope || typeof scope.querySelectorAll !== 'function') return false;
  try {
    const nodes = scope.querySelectorAll(CHAT_MSG_SELECTOR);
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (!node || !isElementVisible(node)) continue;
      if (node.closest && node.closest('[data-testid="side-question-tab-content"], .bg-sidebar, aside, [role="dialog"], [role="menu"]')) {
        continue;
      }
      return true;
    }
  } catch (e) {}
  return false;
}

function hasVisibleHomeAnchor() {
  if (!doc || typeof doc.querySelector !== 'function') return false;
  try {
    const anchor = doc.querySelector(HOME_ANCHOR_SELECTOR);
    if (anchor && isElementVisible(anchor)) return true;
  } catch (e) {}
  return false;
}

function isEmptyHomeScreen(mainTarget) {
  if (isStudioVisible() || hasBrowserHoleActive()) return false;
  if (hasConversationMessages(mainTarget)) return false;
  return hasVisibleHomeAnchor();
}

function buildSceneOverlay() {
  const wrap = doc.createElement('div');
  wrap.id = SCENE_ID;
  wrap.setAttribute('aria-hidden', 'true');
  wrap.setAttribute('data-ag-scene-bg', 'true');
  wrap.setAttribute('data-mode', currentMode);
  wrap.setAttribute('data-empty-home', 'false');

  const svg = svgEl('svg', {
    class: 'ag-washi-horizon',
    viewBox: '0 0 920 120',
    preserveAspectRatio: 'xMidYMid meet',
    'aria-hidden': 'true',
    focusable: 'false'
  });

  const defs = svgEl('defs');

  // Horizontal ink-fade gradients for hairline horizon strokes (zero filled blobs)
  const ridgeGrad = svgEl('linearGradient', { id: 'ag-ws-ridge-grad', x1: '0', y1: '0', x2: '1', y2: '0' });
  const ridgeS0 = svgEl('stop', { offset: '0%', 'stop-opacity': '0' });
  const ridgeS1 = svgEl('stop', { offset: '18%' });
  const ridgeS2 = svgEl('stop', { offset: '78%' });
  const ridgeS3 = svgEl('stop', { offset: '100%', 'stop-opacity': '0' });
  ridgeGrad.appendChild(ridgeS0);
  ridgeGrad.appendChild(ridgeS1);
  ridgeGrad.appendChild(ridgeS2);
  ridgeGrad.appendChild(ridgeS3);

  const echoGrad = svgEl('linearGradient', { id: 'ag-ws-echo-grad', x1: '0', y1: '0', x2: '1', y2: '0' });
  const echoS0 = svgEl('stop', { offset: '0%', 'stop-opacity': '0' });
  const echoS1 = svgEl('stop', { offset: '22%' });
  const echoS2 = svgEl('stop', { offset: '78%' });
  const echoS3 = svgEl('stop', { offset: '100%', 'stop-opacity': '0' });
  echoGrad.appendChild(echoS0);
  echoGrad.appendChild(echoS1);
  echoGrad.appendChild(echoS2);
  echoGrad.appendChild(echoS3);

  const baseGrad = svgEl('linearGradient', { id: 'ag-ws-base-grad', x1: '0', y1: '0', x2: '1', y2: '0' });
  const baseS0 = svgEl('stop', { offset: '0%', 'stop-opacity': '0' });
  const baseS1 = svgEl('stop', { offset: '20%' });
  const baseS2 = svgEl('stop', { offset: '80%' });
  const baseS3 = svgEl('stop', { offset: '100%', 'stop-opacity': '0' });
  baseGrad.appendChild(baseS0);
  baseGrad.appendChild(baseS1);
  baseGrad.appendChild(baseS2);
  baseGrad.appendChild(baseS3);

  const stemGrad = svgEl('linearGradient', { id: 'ag-ws-stem-grad', x1: '0', y1: '0', x2: '0', y2: '1' });
  const stemS0 = svgEl('stop', { offset: '0%' });
  const stemS1 = svgEl('stop', { offset: '100%', 'stop-opacity': '0' });
  stemGrad.appendChild(stemS0);
  stemGrad.appendChild(stemS1);

  defs.appendChild(ridgeGrad);
  defs.appendChild(echoGrad);
  defs.appendChild(baseGrad);
  defs.appendChild(stemGrad);
  svg.appendChild(defs);

  // Single minimalist hairline distant ink horizon (一笔远山天际线)
  const ridgeLine = svgEl('path', {
    class: 'ag-ws-ridge',
    fill: 'none',
    stroke: 'url(#ag-ws-ridge-grad)',
    'stroke-width': '1.05',
    'stroke-linecap': 'round',
    d: 'M28 84 C196 84 316 83 422 79 C506 75 562 56 622 44 C664 36 702 52 752 69 C798 82 844 84 892 84'
  });

  // Whisper-thin secondary ridge echo
  const echoLine = svgEl('path', {
    class: 'ag-ws-echo',
    fill: 'none',
    stroke: 'url(#ag-ws-echo-grad)',
    'stroke-width': '0.65',
    'stroke-linecap': 'round',
    d: 'M472 76 C532 69 586 58 640 60 C688 62 732 73 796 81'
  });

  // Quiet hairline horizon datum beneath
  const baseLine = svgEl('path', {
    class: 'ag-ws-base',
    fill: 'none',
    stroke: 'url(#ag-ws-base-grad)',
    'stroke-width': '0.6',
    'stroke-linecap': 'round',
    d: 'M148 94 L772 94'
  });

  // Tiny carved vermilion seal tucked delicately on the right shoulder (落款小印)
  const sealGroup = svgEl('g', {
    class: 'ag-ws-seal',
    transform: 'translate(804 48)',
    fill: 'none'
  });
  const sealFrame = svgEl('path', {
    'stroke-width': '1.05',
    'stroke-linejoin': 'round',
    d: 'M3.2 1.2h9.6l2 2v9.6l-2 2H3.2l-2-2V3.2z'
  });
  const sealGlyph = svgEl('path', {
    'stroke-width': '0.95',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    d: 'M5 4.8h6M8 4.8v6.4M5.2 7.8h5.6M5.2 11.2h5.6'
  });
  const sealStem = svgEl('line', {
    x1: '8',
    y1: '18.2',
    x2: '8',
    y2: '33',
    stroke: 'url(#ag-ws-stem-grad)',
    'stroke-width': '0.75',
    'stroke-linecap': 'round'
  });

  sealGroup.appendChild(sealFrame);
  sealGroup.appendChild(sealGlyph);
  sealGroup.appendChild(sealStem);

  svg.appendChild(ridgeLine);
  svg.appendChild(echoLine);
  svg.appendChild(baseLine);
  svg.appendChild(sealGroup);
  wrap.appendChild(svg);

  sceneRefs = {
    ridgeS0, ridgeS1, ridgeS2, ridgeS3,
    echoS0, echoS1, echoS2, echoS3,
    baseS0, baseS1, baseS2, baseS3,
    stemS0, stemS1,
    sealGroup, sealFrame, sealGlyph
  };
  applyScenePalette(currentMode);
  return wrap;
}

function applyScenePalette(mode) {
  if (!sceneRefs) return;
  const p = mode === 'dark' ? SCENE_PALETTES.dark : SCENE_PALETTES.light;

  sceneRefs.ridgeS0.setAttribute('stop-color', p.ridge);
  sceneRefs.ridgeS1.setAttribute('stop-color', p.ridge);
  sceneRefs.ridgeS1.setAttribute('stop-opacity', p.ridgeOp);
  sceneRefs.ridgeS2.setAttribute('stop-color', p.ridge);
  sceneRefs.ridgeS2.setAttribute('stop-opacity', p.ridgeOp);
  sceneRefs.ridgeS3.setAttribute('stop-color', p.ridge);

  sceneRefs.echoS0.setAttribute('stop-color', p.echo);
  sceneRefs.echoS1.setAttribute('stop-color', p.echo);
  sceneRefs.echoS1.setAttribute('stop-opacity', p.echoOp);
  sceneRefs.echoS2.setAttribute('stop-color', p.echo);
  sceneRefs.echoS2.setAttribute('stop-opacity', p.echoOp);
  sceneRefs.echoS3.setAttribute('stop-color', p.echo);

  sceneRefs.baseS0.setAttribute('stop-color', p.base);
  sceneRefs.baseS1.setAttribute('stop-color', p.base);
  sceneRefs.baseS1.setAttribute('stop-opacity', p.baseOp);
  sceneRefs.baseS2.setAttribute('stop-color', p.base);
  sceneRefs.baseS2.setAttribute('stop-opacity', p.baseOp);
  sceneRefs.baseS3.setAttribute('stop-color', p.base);

  sceneRefs.stemS0.setAttribute('stop-color', p.stem);
  sceneRefs.stemS0.setAttribute('stop-opacity', p.stemOp);
  sceneRefs.stemS1.setAttribute('stop-color', p.stem);

  sceneRefs.sealGroup.setAttribute('opacity', p.sealOp);
  sceneRefs.sealFrame.setAttribute('stroke', p.seal);
  sceneRefs.sealGlyph.setAttribute('stroke', p.seal);
}

function clearSealHost() {
  if (sealHost) {
    try { sealHost.removeAttribute(SEAL_ATTR); } catch (e) {}
    sealHost = null;
  }
  try {
    if (doc && typeof doc.querySelectorAll === 'function') {
      const stale = doc.querySelectorAll('[' + SEAL_ATTR + ']');
      for (let i = 0; i < stale.length; i++) {
        stale[i].removeAttribute(SEAL_ATTR);
      }
    }
  } catch (e) {}
}

function syncHeroSeal() {
  if (!mounted || isPlugin || !doc || doc.hidden) return;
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

function rebindResizeObserver(nextTarget) {
  if (targetEl === nextTarget) return;
  if (resizeObserver && targetEl) {
    try { resizeObserver.unobserve(targetEl); } catch (e) {}
  }
  targetEl = nextTarget;
  if (resizeObserver && targetEl) {
    try { resizeObserver.observe(targetEl); } catch (e) {}
  }
}

function syncSceneLayout() {
  if (!mounted || isPlugin || !sceneEl) return;

  const hole = hasBrowserHoleActive();
  if (hole) {
    sceneEl.setAttribute('data-empty-home', 'false');
    sceneEl.style.display = 'none';
    return;
  }

  sceneEl.style.display = '';

  const nextTarget = targetEl && targetEl.isConnected
    ? targetEl
    : findMainContentTarget();
  rebindResizeObserver(nextTarget);

  if (!isEmptyHomeScreen(nextTarget)) {
    sceneEl.setAttribute('data-empty-home', 'false');
    return;
  }

  let top = 0;
  let left = 0;
  let width = win ? win.innerWidth : 0;
  let height = win ? win.innerHeight : 0;

  if (nextTarget && typeof nextTarget.getBoundingClientRect === 'function') {
    try {
      const rect = nextTarget.getBoundingClientRect();
      if (rect && rect.width > 0 && rect.height > 0) {
        top = Math.round(rect.top);
        left = Math.round(rect.left);
        width = Math.round(rect.width);
        height = Math.round(rect.height);
      }
    } catch (e) {}
  }

  if (width < MIN_SCENE_W || height < MIN_SCENE_H) {
    sceneEl.setAttribute('data-empty-home', 'false');
    return;
  }

  const rectKey = top + ',' + left + ',' + width + ',' + height;
  if (rectKey !== lastRectKey) {
    lastRectKey = rectKey;
    sceneEl.style.setProperty('--ag-washi-scene-top', top + 'px');
    sceneEl.style.setProperty('--ag-washi-scene-left', left + 'px');
    sceneEl.style.setProperty('--ag-washi-scene-w', width + 'px');
    sceneEl.style.setProperty('--ag-washi-scene-h', height + 'px');
    sceneEl.setAttribute('data-compact', width < COMPACT_W ? 'true' : 'false');
  }
  sceneEl.setAttribute('data-empty-home', 'true');
}

function scheduleSceneSync() {
  if (!mounted || isPlugin || rafPending) return;
  rafPending = true;
  const run = () => {
    rafPending = false;
    rafId = 0;
    syncHeroSeal();
    syncSceneLayout();
  };
  if (win && typeof win.requestAnimationFrame === 'function') {
    rafId = win.requestAnimationFrame(run);
  } else {
    run();
  }
}

function attachToBody() {
  if (!mounted || !doc || isPlugin) return;
  const hostBody = getBody();
  if (!hostBody) return;

  const existingScene = doc.getElementById(SCENE_ID);
  if (existingScene && existingScene !== sceneEl) {
    try { existingScene.remove(); } catch (e) {}
  }
  if (!sceneEl) {
    sceneEl = buildSceneOverlay();
  }
  sceneEl.setAttribute('data-mode', currentMode);
  applyScenePalette(currentMode);
  if (sceneEl.parentNode !== hostBody) {
    hostBody.appendChild(sceneEl);
  }

  syncHeroSeal();
  syncSceneLayout();

  if (!resizeObserver && typeof ResizeObserver !== 'undefined') {
    try {
      resizeObserver = new ResizeObserver(() => {
        scheduleSceneSync();
      });
      if (targetEl) resizeObserver.observe(targetEl);
    } catch (e) {}
  }

  if (!resizeHandler && win && typeof win.addEventListener === 'function') {
    resizeHandler = () => scheduleSceneSync();
    win.addEventListener('resize', resizeHandler, { passive: true });
  }

  if (!domObserver && typeof MutationObserver !== 'undefined') {
    try {
      domObserver = new MutationObserver(() => {
        scheduleSceneSync();
      });
      domObserver.observe(hostBody, { childList: true, subtree: true });
    } catch (e) {}
  }

  if (!bodyAttrObserver && typeof MutationObserver !== 'undefined') {
    try {
      bodyAttrObserver = new MutationObserver(() => {
        scheduleSceneSync();
      });
      bodyAttrObserver.observe(hostBody, {
        attributes: true,
        attributeFilter: ['data-has-browser-hole', 'class']
      });
    } catch (e) {}
  }

  if (!rootAttrObserver && rootEl && typeof MutationObserver !== 'undefined') {
    try {
      rootAttrObserver = new MutationObserver(() => {
        scheduleSceneSync();
      });
      rootAttrObserver.observe(rootEl, {
        attributes: true,
        attributeFilter: ['data-ag-studio-open']
      });
    } catch (e) {}
  }
}

return {
  mount() {
    if (mounted) {
      attachToBody();
      return;
    }
    mounted = true;
    const hostBody = getBody();
    if (hostBody) {
      attachToBody();
    } else if (doc && !dclHandler && typeof doc.addEventListener === 'function') {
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
    if (sceneEl) {
      sceneEl.setAttribute('data-mode', currentMode);
      applyScenePalette(currentMode);
    }
    if (mounted && !isPlugin && (!sceneEl || !sceneEl.isConnected)) {
      attachToBody();
    } else if (mounted && !isPlugin) {
      scheduleSceneSync();
    }
  },

  unmount() {
    mounted = false;
    rafPending = false;
    if (rafId && win && typeof win.cancelAnimationFrame === 'function') {
      try { win.cancelAnimationFrame(rafId); } catch (e) {}
      rafId = 0;
    }
    if (dclHandler && doc) {
      try { doc.removeEventListener('DOMContentLoaded', dclHandler); } catch (e) {}
      dclHandler = null;
    }
    if (resizeHandler && win) {
      try { win.removeEventListener('resize', resizeHandler); } catch (e) {}
      resizeHandler = null;
    }
    if (resizeObserver) {
      try { resizeObserver.disconnect(); } catch (e) {}
      resizeObserver = null;
    }
    targetEl = null;
    lastRectKey = '';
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
    clearSealHost();
    if (sceneEl) {
      try { sceneEl.remove(); } catch (e) {}
      sceneEl = null;
    }
    sceneRefs = null;
    try {
      if (doc && typeof doc.getElementById === 'function') {
        const leftoverScene = doc.getElementById(SCENE_ID);
        if (leftoverScene) leftoverScene.remove();
      }
    } catch (e) {}
  }
};
