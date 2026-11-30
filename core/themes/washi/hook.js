const SVG_NS = 'http://www.w3.org/2000/svg';
const GRAIN_ID = 'ag-washi-grain';
const FILTER_ID = 'ag-washi-fiber';
const SCENE_ID = 'ag-washi-scene';
const SEAL_ATTR = 'data-ag-washi-seal-host';
const COMPACT_W = 520;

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
let grainEl = null;
let sceneEl = null;
let sceneRefs = null;
let sealHost = null;
let targetEl = null;
let domObserver = null;
let bodyAttrObserver = null;
let resizeObserver = null;
let dclHandler = null;
let resizeHandler = null;
let scanTimer = null;
let rafId = 0;
let rafPending = false;
let lastRectKey = '';
let mounted = false;

const SCENE_PALETTES = {
  dark: {
    glow0: '#D6A04E',
    glow0Op: '0.13',
    glow1: '#D94B38',
    glow1Op: '0.045',
    far0: '#5E9E82',
    far0Op: '0.15',
    far1: '#5C8BB0',
    far1Op: '0.075',
    mid0: '#D6A04E',
    mid0Op: '0.11',
    mid1: '#5E9E82',
    mid1Op: '0.06',
    mist0: '#F6EFE2',
    mist0Op: '0.055',
    mist1: '#D6A04E',
    mist1Op: '0.04',
    ripple: '#D6A04E',
    seal: '#D94B38',
    colophon: '#D6A04E'
  },
  light: {
    glow0: '#E6C994',
    glow0Op: '0.10',
    glow1: '#B87C2A',
    glow1Op: '0.045',
    far0: '#2E7D5E',
    far0Op: '0.13',
    far1: '#366384',
    far1Op: '0.075',
    mid0: '#3D342A',
    mid0Op: '0.105',
    mid1: '#7C7163',
    mid1Op: '0.05',
    mist0: '#D6E2DB',
    mist0Op: '0.11',
    mist1: '#E5DAC6',
    mist1Op: '0.07',
    ripple: '#7C7163',
    seal: '#B83828',
    colophon: '#7C7163'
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

function hasBrowserHoleActive() {
  const hostBody = getBody();
  if (hostBody && hostBody.getAttribute && hostBody.getAttribute('data-has-browser-hole') === 'true') {
    return true;
  }
  try {
    if (doc && typeof doc.querySelector === 'function' && doc.querySelector('[data-has-browser-hole="true"]')) {
      return true;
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

function buildGrainOverlay() {
  const wrap = doc.createElement('div');
  wrap.id = GRAIN_ID;
  wrap.setAttribute('aria-hidden', 'true');
  wrap.setAttribute('data-ag-scene-bg', 'true');
  wrap.setAttribute('data-mode', currentMode);

  const svg = svgEl('svg', {
    'aria-hidden': 'true',
    focusable: 'false',
    width: '100%',
    height: '100%'
  });

  const defs = svgEl('defs');
  const filter = svgEl('filter', {
    id: FILTER_ID,
    x: '0%',
    y: '0%',
    width: '100%',
    height: '100%',
    filterUnits: 'objectBoundingBox',
    'color-interpolation-filters': 'sRGB'
  });

  const turb = svgEl('feTurbulence', {
    type: 'fractalNoise',
    baseFrequency: '0.72 0.34',
    numOctaves: '3',
    seed: '17',
    stitchTiles: 'stitch',
    x: '0',
    y: '0',
    width: '256',
    height: '256',
    result: 'tile'
  });

  const matrix = svgEl('feColorMatrix', {
    type: 'matrix',
    values: '0.33 0.33 0.33 0 0  0.33 0.33 0.33 0 0  0.33 0.33 0.33 0 0  0 0 0 0 1',
    x: '0',
    y: '0',
    width: '256',
    height: '256',
    in: 'tile',
    result: 'mono'
  });

  const tile = svgEl('feTile', { in: 'mono' });
  filter.appendChild(turb);
  filter.appendChild(matrix);
  filter.appendChild(tile);
  defs.appendChild(filter);

  const rect = svgEl('rect', {
    width: '100%',
    height: '100%',
    filter: 'url(#' + FILTER_ID + ')'
  });

  svg.appendChild(defs);
  svg.appendChild(rect);
  wrap.appendChild(svg);
  return wrap;
}

function buildSceneOverlay() {
  const wrap = doc.createElement('div');
  wrap.id = SCENE_ID;
  wrap.setAttribute('aria-hidden', 'true');
  wrap.setAttribute('data-ag-scene-bg', 'true');
  wrap.setAttribute('data-mode', currentMode);

  const svg = svgEl('svg', {
    class: 'ag-washi-landscape',
    viewBox: '0 0 1440 900',
    preserveAspectRatio: 'xMidYMax slice',
    'aria-hidden': 'true',
    focusable: 'false'
  });

  const defs = svgEl('defs');

  const glowGrad = svgEl('radialGradient', {
    id: 'ag-ws-glow-grad',
    cx: '76%',
    cy: '72%',
    r: '42%'
  });
  const glowS0 = svgEl('stop', { offset: '0%' });
  const glowS1 = svgEl('stop', { offset: '46%' });
  const glowS2 = svgEl('stop', { offset: '100%', 'stop-color': '#000000', 'stop-opacity': '0' });
  glowGrad.appendChild(glowS0);
  glowGrad.appendChild(glowS1);
  glowGrad.appendChild(glowS2);

  const farGrad = svgEl('linearGradient', { id: 'ag-ws-far-grad', x1: '0', y1: '0', x2: '0', y2: '1' });
  const farS0 = svgEl('stop', { offset: '0%' });
  const farS1 = svgEl('stop', { offset: '58%' });
  const farS2 = svgEl('stop', { offset: '100%', 'stop-color': '#000000', 'stop-opacity': '0' });
  farGrad.appendChild(farS0);
  farGrad.appendChild(farS1);
  farGrad.appendChild(farS2);

  const midGrad = svgEl('linearGradient', { id: 'ag-ws-mid-grad', x1: '0', y1: '0', x2: '0', y2: '1' });
  const midS0 = svgEl('stop', { offset: '0%' });
  const midS1 = svgEl('stop', { offset: '55%' });
  const midS2 = svgEl('stop', { offset: '100%', 'stop-color': '#000000', 'stop-opacity': '0' });
  midGrad.appendChild(midS0);
  midGrad.appendChild(midS1);
  midGrad.appendChild(midS2);

  const mistGrad = svgEl('linearGradient', { id: 'ag-ws-mist-grad', x1: '0', y1: '0', x2: '1', y2: '0' });
  const mistS0 = svgEl('stop', { offset: '0%', 'stop-opacity': '0' });
  const mistS1 = svgEl('stop', { offset: '34%' });
  const mistS2 = svgEl('stop', { offset: '68%' });
  const mistS3 = svgEl('stop', { offset: '100%', 'stop-opacity': '0' });
  mistGrad.appendChild(mistS0);
  mistGrad.appendChild(mistS1);
  mistGrad.appendChild(mistS2);
  mistGrad.appendChild(mistS3);

  defs.appendChild(glowGrad);
  defs.appendChild(farGrad);
  defs.appendChild(midGrad);
  defs.appendChild(mistGrad);
  svg.appendChild(defs);

  // Horizon lantern / morning mist glow
  const glowEl = svgEl('rect', {
    class: 'ag-ws-glow',
    x: '0',
    y: '240',
    width: '1440',
    height: '660',
    fill: 'url(#ag-ws-glow-grad)'
  });

  // Far Song ink-wash ridge (远黛 — elevated on flanks, airy negative space in center)
  const farPath = svgEl('path', {
    class: 'ag-ws-far',
    fill: 'url(#ag-ws-far-grad)',
    d: 'M-40 900 L-40 706 C86 672 174 612 276 634 C382 658 468 742 608 758 C744 774 848 726 958 656 C1068 586 1166 534 1272 562 C1352 584 1408 624 1480 612 L1480 900 Z'
  });

  // Upper floating mist veil between far & mid ridges (云锁峰腰)
  const mistBack = svgEl('path', {
    class: 'ag-ws-mist',
    fill: 'url(#ag-ws-mist-grad)',
    d: 'M-20 778 C210 744 420 794 690 772 C950 752 1170 702 1460 732 L1460 806 C1180 784 940 822 680 818 C420 814 210 834 -20 826 Z'
  });

  // Mid ink-wash mountain flanks (烟峦)
  const midPath = svgEl('path', {
    class: 'ag-ws-mid',
    fill: 'url(#ag-ws-mid-grad)',
    d: 'M-40 900 L-40 774 C64 746 156 716 254 742 C356 770 434 834 590 848 C772 864 904 812 1038 748 C1154 692 1264 662 1368 696 C1418 712 1454 726 1480 718 L1480 900 Z'
  });

  // Foreground whisper mist ribbon
  const mistFront = svgEl('path', {
    class: 'ag-ws-mist',
    fill: 'url(#ag-ws-mist-grad)',
    d: 'M80 842 C340 818 590 864 880 844 C1120 828 1280 806 1440 824 L1440 874 C1240 860 1050 880 820 882 C540 884 310 872 80 866 Z'
  });

  // Calm distant lake ripples (水波微澜)
  const rippleGroup = svgEl('g', {
    class: 'ag-ws-ripple',
    fill: 'none',
    'stroke-linecap': 'round'
  });
  const r1 = svgEl('path', { d: 'M160 846 Q256 842 352 846', 'stroke-width': '0.85' });
  const r2 = svgEl('path', { d: 'M218 860 Q288 857 358 860', 'stroke-width': '0.65' });
  const r3 = svgEl('path', { d: 'M986 854 Q1090 850 1194 854', 'stroke-width': '0.75' });
  rippleGroup.appendChild(r1);
  rippleGroup.appendChild(r2);
  rippleGroup.appendChild(r3);

  svg.appendChild(glowEl);
  svg.appendChild(farPath);
  svg.appendChild(mistBack);
  svg.appendChild(midPath);
  svg.appendChild(mistFront);
  svg.appendChild(rippleGroup);

  // Subtle corner carved vermilion seal watermark (落款朱印)
  const sealSvg = svgEl('svg', {
    class: 'ag-washi-seal-mark ag-ws-seal',
    viewBox: '0 0 24 58',
    'aria-hidden': 'true',
    focusable: 'false'
  });
  const sealDefs = svgEl('defs');
  const colGrad = svgEl('linearGradient', { id: 'ag-ws-colophon-grad', x1: '0', y1: '0', x2: '0', y2: '1' });
  const colS0 = svgEl('stop', { offset: '0%', 'stop-opacity': '0.55' });
  const colS1 = svgEl('stop', { offset: '100%', 'stop-opacity': '0' });
  colGrad.appendChild(colS0);
  colGrad.appendChild(colS1);
  sealDefs.appendChild(colGrad);
  sealSvg.appendChild(sealDefs);

  const sealFrame = svgEl('path', {
    fill: 'none',
    'stroke-width': '1.25',
    'stroke-linejoin': 'round',
    d: 'M4.5 2h15L22 4.5v15L19.5 22h-15L2 19.5v-15z'
  });
  // Minimalist geometric seal-script glyph (篆印纹)
  const sealGlyph = svgEl('path', {
    fill: 'none',
    'stroke-width': '1.15',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    d: 'M6.8 6.8h10.4M12 6.8v10.4M7.2 11.4h9.6M7.2 17.2h9.6M7.2 11.4v3.2M16.8 11.4v3.2'
  });
  const colLine = svgEl('line', {
    x1: '12',
    y1: '27',
    x2: '12',
    y2: '52',
    stroke: 'url(#ag-ws-colophon-grad)',
    'stroke-width': '0.9'
  });
  const colDot = svgEl('path', {
    d: 'M12 53.5L13.4 55 12 56.5 10.6 55z'
  });

  sealSvg.appendChild(sealFrame);
  sealSvg.appendChild(sealGlyph);
  sealSvg.appendChild(colLine);
  sealSvg.appendChild(colDot);

  wrap.appendChild(svg);
  wrap.appendChild(sealSvg);

  sceneRefs = {
    glowS0, glowS1,
    farS0, farS1,
    midS0, midS1,
    mistS0, mistS1, mistS2, mistS3,
    rippleGroup,
    sealFrame, sealGlyph, colS0, colS1, colDot
  };
  applyScenePalette(currentMode);
  return wrap;
}

function applyScenePalette(mode) {
  if (!sceneRefs) return;
  const p = mode === 'dark' ? SCENE_PALETTES.dark : SCENE_PALETTES.light;
  sceneRefs.glowS0.setAttribute('stop-color', p.glow0);
  sceneRefs.glowS0.setAttribute('stop-opacity', p.glow0Op);
  sceneRefs.glowS1.setAttribute('stop-color', p.glow1);
  sceneRefs.glowS1.setAttribute('stop-opacity', p.glow1Op);

  sceneRefs.farS0.setAttribute('stop-color', p.far0);
  sceneRefs.farS0.setAttribute('stop-opacity', p.far0Op);
  sceneRefs.farS1.setAttribute('stop-color', p.far1);
  sceneRefs.farS1.setAttribute('stop-opacity', p.far1Op);

  sceneRefs.midS0.setAttribute('stop-color', p.mid0);
  sceneRefs.midS0.setAttribute('stop-opacity', p.mid0Op);
  sceneRefs.midS1.setAttribute('stop-color', p.mid1);
  sceneRefs.midS1.setAttribute('stop-opacity', p.mid1Op);

  sceneRefs.mistS0.setAttribute('stop-color', p.mist0);
  sceneRefs.mistS1.setAttribute('stop-color', p.mist0);
  sceneRefs.mistS1.setAttribute('stop-opacity', p.mist0Op);
  sceneRefs.mistS2.setAttribute('stop-color', p.mist1);
  sceneRefs.mistS2.setAttribute('stop-opacity', p.mist1Op);
  sceneRefs.mistS3.setAttribute('stop-color', p.mist1);

  sceneRefs.rippleGroup.setAttribute('stroke', p.ripple);
  sceneRefs.sealFrame.setAttribute('stroke', p.seal);
  sceneRefs.sealGlyph.setAttribute('stroke', p.seal);
  sceneRefs.colS0.setAttribute('stop-color', p.colophon);
  sceneRefs.colS1.setAttribute('stop-color', p.colophon);
  sceneRefs.colDot.setAttribute('fill', p.seal);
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
  if (!mounted || isPlugin) return;
  const hole = hasBrowserHoleActive();

  if (grainEl) {
    grainEl.style.display = hole ? 'none' : '';
  }
  if (!sceneEl) return;
  if (hole) {
    sceneEl.style.display = 'none';
    return;
  }

  const nextTarget = targetEl && targetEl.isConnected
    ? targetEl
    : findMainContentTarget();
  rebindResizeObserver(nextTarget);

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

  if (width < 200 || height < 180) {
    sceneEl.style.display = 'none';
    return;
  }

  sceneEl.style.display = '';
  const rectKey = top + ',' + left + ',' + width + ',' + height;
  if (rectKey !== lastRectKey) {
    lastRectKey = rectKey;
    sceneEl.style.setProperty('--ag-washi-scene-top', top + 'px');
    sceneEl.style.setProperty('--ag-washi-scene-left', left + 'px');
    sceneEl.style.setProperty('--ag-washi-scene-w', width + 'px');
    sceneEl.style.setProperty('--ag-washi-scene-h', height + 'px');
    sceneEl.setAttribute('data-compact', width < COMPACT_W ? 'true' : 'false');
  }
}

function scheduleLayoutSync() {
  if (!mounted || isPlugin || rafPending) return;
  rafPending = true;
  const run = () => {
    rafPending = false;
    rafId = 0;
    syncSceneLayout();
  };
  if (win && typeof win.requestAnimationFrame === 'function') {
    rafId = win.requestAnimationFrame(run);
  } else {
    run();
  }
}

function scheduleDomSync() {
  if (!mounted || isPlugin || scanTimer !== null) return;
  scanTimer = setTimeout(() => {
    scanTimer = null;
    syncHeroSeal();
    syncSceneLayout();
  }, 140);
}

function attachToBody() {
  if (!mounted || !doc) return;
  const hostBody = getBody();
  if (!hostBody) return;

  const isTelemetryDock = Boolean(doc.getElementById && doc.getElementById('ag-telemetry-dock'));

  if (!isTelemetryDock) {
    const existingGrain = doc.getElementById(GRAIN_ID);
    if (existingGrain && existingGrain !== grainEl) {
      try { existingGrain.remove(); } catch (e) {}
    }
    if (!grainEl) {
      grainEl = buildGrainOverlay();
    }
    grainEl.setAttribute('data-mode', currentMode);
    if (grainEl.parentNode !== hostBody) {
      hostBody.appendChild(grainEl);
    }
  }

  if (!isPlugin) {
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
          scheduleLayoutSync();
        });
        if (targetEl) resizeObserver.observe(targetEl);
      } catch (e) {}
    }

    if (!resizeHandler && win && typeof win.addEventListener === 'function') {
      resizeHandler = () => scheduleLayoutSync();
      win.addEventListener('resize', resizeHandler, { passive: true });
    }

    if (!domObserver && typeof MutationObserver !== 'undefined') {
      try {
        domObserver = new MutationObserver(() => {
          scheduleDomSync();
        });
        domObserver.observe(hostBody, { childList: true, subtree: true });
      } catch (e) {}
    }

    if (!bodyAttrObserver && typeof MutationObserver !== 'undefined') {
      try {
        bodyAttrObserver = new MutationObserver(() => {
          scheduleLayoutSync();
        });
        bodyAttrObserver.observe(hostBody, {
          attributes: true,
          attributeFilter: ['data-has-browser-hole', 'class']
        });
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
    if (grainEl) {
      grainEl.setAttribute('data-mode', currentMode);
    }
    if (sceneEl) {
      sceneEl.setAttribute('data-mode', currentMode);
      applyScenePalette(currentMode);
    }
    if (mounted && (!grainEl || !grainEl.isConnected || (!isPlugin && (!sceneEl || !sceneEl.isConnected)))) {
      attachToBody();
    } else if (mounted && !isPlugin) {
      scheduleLayoutSync();
    }
  },

  unmount() {
    mounted = false;
    rafPending = false;
    if (rafId && win && typeof win.cancelAnimationFrame === 'function') {
      try { win.cancelAnimationFrame(rafId); } catch (e) {}
      rafId = 0;
    }
    if (scanTimer !== null) {
      try { clearTimeout(scanTimer); } catch (e) {}
      scanTimer = null;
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
    clearSealHost();
    if (sceneEl) {
      try { sceneEl.remove(); } catch (e) {}
      sceneEl = null;
    }
    sceneRefs = null;
    if (grainEl) {
      try { grainEl.remove(); } catch (e) {}
      grainEl = null;
    }
    try {
      if (doc && typeof doc.getElementById === 'function') {
        const leftoverGrain = doc.getElementById(GRAIN_ID);
        if (leftoverGrain) leftoverGrain.remove();
        const leftoverScene = doc.getElementById(SCENE_ID);
        if (leftoverScene) leftoverScene.remove();
      }
    } catch (e) {}
  }
};
