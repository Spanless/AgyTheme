import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createSandbox, goBundle, ROOT_DIR, THEMES_DIR } from './helpers';

function makeHookTestCoreDir(washiHookVersion = 'v1'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agytheme-hook-life-'));
  const cp = (rel: string) => {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.copyFileSync(path.join(ROOT_DIR, 'core', rel), full);
  };
  cp('runtime/00-head.js');
  cp('runtime/20-theme-sync.js');
  cp('runtime/24-live-scene.js');
  cp('runtime/90-tail.js');
  const write = (rel: string, content: string) => {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  };
  write('styles/00-base.css', 'html { --ag-test-base: 1; }');
  write('i18n.json', '{}');
  write(
    'themes/washi/theme.json',
    JSON.stringify({ id: 'washi', name: '宣纸测试', description: 'test washi', author: 'test', version: '1.0.0' })
  );
  write('themes/washi/light.css', 'html[data-ag-theme="washi"] { --background: #FAF7F1; }');
  write('themes/washi/dark.css', 'html[data-ag-theme="washi"][data-ag-theme-mode="dark"] { --background: #161513; }');
  write('themes/washi/base.css', 'html[data-ag-theme="washi"] { --washi-marker: 1; }');
  write(
    'themes/washi/hook.js',
    `return {
      mount() { window.__hookLog.push('mount:washi:${washiHookVersion}:' + ctx.mode); },
      update(m) { window.__hookLog.push('update:washi:${washiHookVersion}:' + m); },
      unmount() { window.__hookLog.push('unmount:washi:${washiHookVersion}'); }
    };`
  );
  write(
    'themes/eclipse/theme.json',
    JSON.stringify({ id: 'eclipse', name: '日蚀测试', description: 'test eclipse', author: 'test', version: '1.0.0' })
  );
  write('themes/eclipse/light.css', 'html[data-ag-theme="eclipse"] { --background: #F9F9FA; }');
  write('themes/eclipse/dark.css', 'html[data-ag-theme="eclipse"][data-ag-theme-mode="dark"] { --background: #070709; }');
  write('themes/eclipse/base.css', 'html[data-ag-theme="eclipse"] { --eclipse-marker: 1; }');
  write(
    'themes/eclipse/hook.js',
    `return {
      mount() { window.__hookLog.push('mount:eclipse:' + ctx.mode); },
      update(m) { window.__hookLog.push('update:eclipse:' + m); },
      unmount() { window.__hookLog.push('unmount:eclipse'); }
    };`
  );
  return dir;
}

describe('theme hook hot-reinject recovery', () => {
  test('hot-reinjecting a newer PATCH_VERSION on the same theme cleanly unmounts old hook and mounts new hook', () => {
    const coreDir1 = makeHookTestCoreDir('v1');
    const coreDir2 = makeHookTestCoreDir('v2');
    try {
      const repV1 = goBundle({
        coreDir: coreDir1,
        config: { theme: 'washi', modules: { theme: true, i18n: false, metrics: false } }
      });
      const repV2 = goBundle({
        coreDir: coreDir2,
        config: { theme: 'washi', modules: { theme: true, i18n: false, metrics: false } }
      });
      expect(repV1.patchVersion).not.toBe(repV2.patchVersion);

      const hookLog: string[] = [];
      const sandbox = createSandbox({ __hookLog: hookLog });

      vm.runInContext(repV1.script, sandbox);
      expect(hookLog).toEqual(['mount:washi:v1:light']);

      // Re-injecting identical version stays idempotent (zero flicker).
      vm.runInContext(repV1.script, sandbox);
      expect(hookLog).toEqual(['mount:washi:v1:light']);

      // Re-injecting a new build (e.g. `agytheme install`) cleanly replaces v1 hook with v2 hook.
      vm.runInContext(repV2.script, sandbox);
      expect(hookLog).toEqual(['mount:washi:v1:light', 'unmount:washi:v1', 'mount:washi:v2:light']);
      expect(sandbox.__ag_active_theme_state?.patchVersion).toBe(repV2.patchVersion);
      expect(sandbox.__ag_active_theme_state?.hook).not.toBeNull();
    } finally {
      fs.rmSync(coreDir1, { recursive: true, force: true });
      fs.rmSync(coreDir2, { recursive: true, force: true });
    }
  });

  test('Studio premature select-theme on single-theme bundle recovers hook & real CSS once CDP reinjects target bundle', () => {
    const coreDir = makeHookTestCoreDir('v1');
    try {
      const washiRep = goBundle({
        coreDir,
        config: { theme: 'washi', modules: { theme: true, i18n: false, metrics: false } }
      });
      const eclipseRep = goBundle({
        coreDir,
        config: { theme: 'eclipse', modules: { theme: true, i18n: false, metrics: false } }
      });

      const hookLog: string[] = [];
      const posted: Array<{ type: string; theme?: string; css?: string }> = [];
      const studioWin = { postMessage: (msg: { type: string; theme?: string; css?: string }) => posted.push(msg) };
      const studioIframe = { id: 'ag-studio-iframe', contentWindow: studioWin };

      const sandbox = createSandbox({ __hookLog: hookLog });
      const origGetById = sandbox.document.getElementById.bind(sandbox.document);
      sandbox.document.getElementById = (id: string) => (id === 'ag-studio-iframe' ? studioIframe : origGetById(id));

      // 1. Initial boot on single-theme washi bundle.
      vm.runInContext(washiRep.script, sandbox);
      expect(hookLog).toEqual(['mount:washi:v1:light']);
      posted.length = 0;

      // 2. Studio immediately posts agytheme:select-theme for eclipse BEFORE CDP reinjects eclipse bundle.
      sandbox.dispatchEvent({
        type: 'message',
        source: studioWin,
        data: { type: 'agytheme:select-theme', theme: 'eclipse' }
      });
      expect(sandbox.docAttrs.get('data-ag-theme')).toBe('eclipse');
      expect(sandbox.__ag_active_theme_state?.id).toBe('eclipse');
      expect(sandbox.__ag_active_theme_state?.hook).toBeNull();
      expect(hookLog).toEqual(['mount:washi:v1:light', 'unmount:washi:v1']);
      posted.length = 0;

      // 3. CDP reinjects eclipse single-theme bundle -> MUST mount eclipse hook AND re-broadcast real eclipse CSS.
      vm.runInContext(eclipseRep.script, sandbox);
      expect(hookLog).toEqual(['mount:washi:v1:light', 'unmount:washi:v1', 'mount:eclipse:light']);
      expect(sandbox.__ag_active_theme_state?.hook).not.toBeNull();
      expect(posted.length).toBeGreaterThanOrEqual(1);
      expect(posted[posted.length - 1]?.theme).toBe('eclipse');
      expect(posted[posted.length - 1]?.css).toContain('--eclipse-marker');
    } finally {
      fs.rmSync(coreDir, { recursive: true, force: true });
    }
  });

  test('dynamic background setting reaches the page before hooks mount and toggles live without re-injection', () => {
    const coreDir = makeHookTestCoreDir('v1');
    try {
      const rep = goBundle({
        coreDir,
        config: { theme: 'washi', dynamicBackground: false, modules: { theme: true, i18n: false, metrics: false } }
      });
      const hookLog: string[] = [];
      const sandbox = createSandbox({ __hookLog: hookLog });
      vm.runInContext(rep.script, sandbox);
      expect(sandbox.docAttrs.get('data-ag-dynamic-bg')).toBe('off');
      expect(hookLog).toEqual(['mount:washi:v1:light']);

      sandbox.__ag_apply_scene_prefs({ dynamicBackground: true });
      expect(sandbox.docAttrs.get('data-ag-dynamic-bg')).toBe('on');
      expect(hookLog).toEqual(['mount:washi:v1:light']);
    } finally {
      fs.rmSync(coreDir, { recursive: true, force: true });
    }
  });
});

type FakeNode = {
  nodeType: number;
  tagName: string;
  id: string;
  attrs: Map<string, string>;
  style: Record<string, unknown> & {
    setProperty: (k: string, v: string) => void;
    removeProperty: (k: string) => void;
    getPropertyValue: (k: string) => string;
  };
  parentNode: FakeNode | null;
  children: FakeNode[];
  isConnected: boolean;
  width: number;
  height: number;
  setAttribute: (k: string, v: string) => void;
  getAttribute: (k: string) => string | null;
  removeAttribute: (k: string) => void;
  hasAttribute: (k: string) => boolean;
  appendChild: (c: FakeNode) => FakeNode;
  removeChild: (c: FakeNode) => FakeNode;
  remove: () => void;
  addEventListener: () => void;
  removeEventListener: () => void;
  getBoundingClientRect: () => { left: number; top: number; right: number; bottom: number; width: number; height: number };
  closest: (sel: string) => FakeNode | null;
  querySelector: (sel: string) => FakeNode | null;
  querySelectorAll: (sel: string) => FakeNode[];
  getContext?: (kind: string) => unknown;
  toDataURL?: (mime?: string) => string;
};

type SceneEnv = {
  hook: { mount: () => void; update: (m: string) => void; unmount: () => void };
  mainEl: FakeNode;
  rootAttrs: Map<string, string>;
  rootProps: Map<string, string>;
  stats: { draws: number; lost: number; cancels: number; boundUniforms: Set<string> };
  queuedRafs: Array<{ id: number; cb: (ts: number) => void }>;
  setReducedMotion: (on: boolean) => void;
  setConversationActive: (on: boolean) => void;
  stepFrames: (ts: number) => void;
  sceneCanvas: () => FakeNode | undefined;
  flushTimers: () => void;
};

// Minimal DOM + WebGL2 stand-ins so the real engine and real theme hooks run end to end in a VM.
function createSceneEnv(themeId: string, opts: { webgl: boolean; fbo?: boolean; timers?: boolean; compileGate?: { done: boolean } }): SceneEnv {
  const engineSrc = fs.readFileSync(path.join(ROOT_DIR, 'core', 'runtime', '24-live-scene.js'), 'utf8');
  const hookSrc = fs.readFileSync(path.join(THEMES_DIR, themeId, 'hook.js'), 'utf8');
  const stats = { draws: 0, lost: 0, cancels: 0, boundUniforms: new Set<string>() };
  const rootProps = new Map<string, string>();
  const rootAttrs = new Map<string, string>([['data-ag-theme-mode', 'dark']]);
  const queuedRafs: Array<{ id: number; cb: (ts: number) => void }> = [];
  const mqlListeners: Array<() => void> = [];
  let nextRafId = 1;
  const queuedTimers: Array<() => void> = [];
  let reducedMotion = false;
  let conversationActive = false;

  const fake2d = () => {
    const grad = { addColorStop() {} };
    const noop = () => {};
    return {
      save: noop, restore: noop, scale: noop, translate: noop, rotate: noop, setTransform: noop,
      clearRect: noop, fillRect: noop, drawImage: noop, beginPath: noop, closePath: noop, moveTo: noop,
      lineTo: noop, quadraticCurveTo: noop, bezierCurveTo: noop, arc: noop, ellipse: noop, fill: noop,
      stroke: noop, clip: noop, setLineDash: noop, fillText: noop,
      isPointInPath: () => true,
      measureText: () => ({ width: 10 }),
      getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      createLinearGradient: () => grad,
      createRadialGradient: () => grad
    };
  };
  const fakeGl = () => {
    const noop = () => {};
    const obj = () => ({});
    return {
      createShader: obj, shaderSource: noop, compileShader: noop, getShaderParameter: () => true, getShaderInfoLog: () => '',
      deleteShader: noop, createProgram: obj, attachShader: noop, bindAttribLocation: noop, linkProgram: noop,
      // 0x91B1 is COMPLETION_STATUS_KHR: with a compile gate the driver reports "still compiling" until it opens.
      getProgramParameter: (_p: unknown, pname: number) => (pname === 0x91b1 && opts.compileGate ? opts.compileGate.done : true), getProgramInfoLog: () => '', deleteProgram: noop, createVertexArray: obj,
      bindVertexArray: noop, deleteVertexArray: noop, createBuffer: obj, bindBuffer: noop, bufferData: noop,
      deleteBuffer: noop, enableVertexAttribArray: noop, vertexAttribPointer: noop, createTexture: obj,
      bindTexture: noop, deleteTexture: noop, pixelStorei: noop, texImage2D: noop, texParameteri: noop,
      viewport: noop, useProgram: noop,
      getUniformLocation: (_p: unknown, name: string) => ({ name }),
      uniform1f: noop, uniform2f: noop,
      uniform1i: (loc: { name?: string } | null) => { if (loc && loc.name) stats.boundUniforms.add(loc.name); },
      activeTexture: noop,
      ...(opts.fbo ? {
        RGBA16F: 0x881a, HALF_FLOAT: 0x140b, FRAMEBUFFER: 0x8d40, COLOR_ATTACHMENT0: 0x8ce0, FRAMEBUFFER_COMPLETE: 0x8cd5,
        createFramebuffer: obj, bindFramebuffer: noop, framebufferTexture2D: noop, deleteFramebuffer: noop,
        checkFramebufferStatus: () => 0x8cd5
      } : {}),
      drawArrays: () => { stats.draws++; },
      getExtension: (name: string) =>
        name === 'WEBGL_lose_context'
          ? { loseContext: () => { stats.lost++; } }
          : name === 'KHR_parallel_shader_compile' && opts.compileGate
          ? { COMPLETION_STATUS_KHR: 0x91b1 }
          : opts.fbo && name === 'EXT_color_buffer_float'
          ? {}
          : null
    };
  };

  const makeNode = (tag: string, attrs: Record<string, string> = {}, rect = { left: 0, top: 0, width: 1200, height: 800 }): FakeNode => {
    const attrMap = new Map(Object.entries(attrs));
    const styleProps = new Map<string, string>();
    const style = {
      setProperty: (k: string, v: string) => styleProps.set(k, v),
      removeProperty: (k: string) => styleProps.delete(k),
      getPropertyValue: (k: string) => styleProps.get(k) || ''
    } as FakeNode['style'];
    const node: FakeNode = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id: attrs.id || '',
      attrs: attrMap,
      style,
      parentNode: null,
      children: [],
      isConnected: true,
      width: rect.width,
      height: rect.height,
      setAttribute: (k, v) => {
        attrMap.set(k, v);
        if (k === 'id') node.id = v;
      },
      getAttribute: (k) => attrMap.get(k) ?? null,
      removeAttribute: (k) => attrMap.delete(k),
      hasAttribute: (k) => attrMap.has(k),
      appendChild(child) {
        if (child.parentNode) child.parentNode.removeChild(child);
        child.parentNode = node;
        child.isConnected = true;
        node.children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = node.children.indexOf(child);
        if (idx !== -1) node.children.splice(idx, 1);
        child.parentNode = null;
        child.isConnected = false;
        return child;
      },
      remove() {
        if (node.parentNode) node.parentNode.removeChild(node);
      },
      addEventListener() {},
      removeEventListener() {},
      getBoundingClientRect: () => ({ left: rect.left, top: rect.top, right: rect.left + rect.width, bottom: rect.top + rect.height, width: rect.width, height: rect.height }),
      closest(sel) {
        let cur: FakeNode | null = node;
        while (cur) {
          if (sel.includes('[data-main-content-body]') && cur.hasAttribute('data-main-content-body')) return cur;
          cur = cur.parentNode;
        }
        return null;
      },
      querySelector: () => null,
      querySelectorAll: () => []
    };
    if (tag.toLowerCase() === 'canvas') {
      node.getContext = (kind: string) => (kind === 'webgl2' ? (opts.webgl ? fakeGl() : null) : fake2d());
      node.toDataURL = (mime = 'image/png') => `data:${mime};base64,iVBORw0KGgo=`;
    }
    return node;
  };

  const mainEl = makeNode('div', { 'data-main-content-body': 'true' }, { left: 260, top: 40, width: 1200, height: 800 });
  const homeGreeting = makeNode('div', { 'data-testid': 'home-greeting' }, { left: 660, top: 260, width: 380, height: 160 });
  const conversation = makeNode('div', { 'data-testid': 'conversation-view', 'data-cascade-id': 'c1' }, { left: 260, top: 40, width: 1200, height: 800 });
  mainEl.appendChild(homeGreeting);
  const bodyEl = makeNode('body');
  bodyEl.appendChild(mainEl);

  const rootEl = {
    style: {
      setProperty: (k: string, v: string) => rootProps.set(k, v),
      removeProperty: (k: string) => rootProps.delete(k),
      getPropertyValue: (k: string) => rootProps.get(k) || ''
    },
    getAttribute: (k: string) => rootAttrs.get(k) ?? null,
    setAttribute: (k: string, v: string) => rootAttrs.set(k, v),
    removeAttribute: (k: string) => rootAttrs.delete(k),
    ownerDocument: null as unknown
  };

  const fakeWindow: Record<string, unknown> = {
    innerWidth: 1460,
    innerHeight: 840,
    devicePixelRatio: 2,
    addEventListener() {},
    removeEventListener() {},
    requestAnimationFrame: (cb: (ts: number) => void) => {
      const id = nextRafId++;
      queuedRafs.push({ id, cb });
      return id;
    },
    cancelAnimationFrame: (id: number) => {
      stats.cancels++;
      const idx = queuedRafs.findIndex((q) => q.id === id);
      if (idx !== -1) queuedRafs.splice(idx, 1);
    },
    matchMedia: (q: string) => ({
      matches: q.includes('prefers-reduced-motion') ? reducedMotion : false,
      addEventListener: (_ev: string, cb: () => void) => { mqlListeners.push(cb); },
      removeEventListener: (_ev: string, cb: () => void) => {
        const idx = mqlListeners.indexOf(cb);
        if (idx !== -1) mqlListeners.splice(idx, 1);
      }
    }),
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' })
  };
  if (opts.timers) {
    fakeWindow.setTimeout = (cb: () => void) => queuedTimers.push(cb);
    fakeWindow.clearTimeout = () => {};
  }

  const fakeDoc = {
    body: bodyEl,
    documentElement: rootEl,
    defaultView: fakeWindow,
    hidden: false,
    addEventListener() {},
    removeEventListener() {},
    createElement: (tag: string) => makeNode(tag),
    createElementNS: (_ns: string, tag: string) => makeNode(tag),
    getElementById: () => null,
    querySelector: (sel: string) => {
      if (sel.includes('conversation-view')) return conversationActive ? conversation : null;
      if (sel.includes('home-greeting')) return homeGreeting;
      if (sel.includes('data-main-content-body')) return mainEl;
      return null;
    },
    querySelectorAll: () => []
  };
  rootEl.ownerDocument = fakeDoc;

  class Path2D {
    moveTo() {}
    lineTo() {}
    closePath() {}
  }
  const ctxVm = vm.createContext({
    window: fakeWindow,
    document: fakeDoc,
    getComputedStyle: fakeWindow.getComputedStyle,
    Path2D,
    console: { warn() {}, log() {} }
  });
  const factory = vm.runInContext(`(function(ctx){\n${engineSrc}\n${hookSrc}\n})`, ctxVm) as (c: unknown) => SceneEnv['hook'];
  const hook = factory({ id: themeId, mode: 'dark', root: rootEl, body: bodyEl, isPluginFrame: false });

  return {
    hook,
    mainEl,
    rootAttrs,
    rootProps,
    stats,
    queuedRafs,
    setReducedMotion: (on) => {
      reducedMotion = on;
      mqlListeners.forEach((fn) => fn());
    },
    setConversationActive: (on) => {
      conversationActive = on;
    },
    stepFrames: (ts) => {
      queuedRafs.splice(0, queuedRafs.length).forEach((item) => item.cb(ts));
    },
    sceneCanvas: () => mainEl.children.find((c) => c.getAttribute('data-ag-scene-bg') === '1'),
    flushTimers: () => {
      queuedTimers.splice(0, queuedTimers.length).forEach((cb) => cb());
    }
  };
}

describe('live WebGL scene backgrounds', () => {
  for (const themeId of ['eclipse', 'monolith', 'washi'] as const) {
    test(`${themeId}: home renders a live behind-UI scene with no baked image`, () => {
      const env = createSceneEnv(themeId, { webgl: true });
      env.hook.mount();
      expect(env.sceneCanvas()?.tagName).toBe('CANVAS');
      expect(env.rootProps.has('--ag-home-art-bg')).toBe(false);

      env.stepFrames(1000);
      const afterFirst = env.stats.draws;
      expect(afterFirst).toBeGreaterThan(0);
      expect(env.sceneCanvas()?.style.opacity).toBe('1');

      env.stepFrames(1100);
      expect(env.stats.draws).toBeGreaterThan(afterFirst);
      expect(env.queuedRafs.length).toBe(1);
      env.hook.unmount();
    });

    test(`${themeId}: turning the setting off removes the scene and releases the GPU context`, () => {
      const env = createSceneEnv(themeId, { webgl: true });
      env.hook.mount();
      env.stepFrames(1000);

      env.rootAttrs.set('data-ag-dynamic-bg', 'off');
      env.hook.update('dark');
      expect(env.sceneCanvas()).toBeUndefined();
      expect(env.stats.lost).toBe(1);
      expect(env.queuedRafs.length).toBe(0);

      env.rootAttrs.set('data-ag-dynamic-bg', 'on');
      env.hook.update('light');
      env.stepFrames(2000);
      expect(env.sceneCanvas()?.tagName).toBe('CANVAS');
      expect(env.stats.draws).toBeGreaterThan(1);
      env.hook.unmount();
    });

    test(`${themeId}: reduced motion keeps one still frame and stops animating`, () => {
      const env = createSceneEnv(themeId, { webgl: true });
      env.hook.mount();
      env.stepFrames(1000);

      env.setReducedMotion(true);
      env.stepFrames(1100);
      env.stepFrames(1200);
      const drawsAfterStill = env.stats.draws;
      env.stepFrames(1300);
      expect(env.sceneCanvas()?.tagName).toBe('CANVAS');
      expect(env.stats.draws).toBe(drawsAfterStill);
      expect(env.queuedRafs.length).toBe(0);
      env.hook.unmount();
    });

    test(`${themeId}: active conversations and unmount leave no scene residue`, () => {
      const env = createSceneEnv(themeId, { webgl: true });
      env.hook.mount();
      env.stepFrames(1000);

      env.setConversationActive(true);
      env.hook.update('dark');
      expect(env.sceneCanvas()).toBeUndefined();

      env.setConversationActive(false);
      env.hook.update('dark');
      expect(env.sceneCanvas()?.tagName).toBe('CANVAS');

      env.hook.unmount();
      expect(env.sceneCanvas()).toBeUndefined();
      expect(env.queuedRafs.length).toBe(0);
      expect(env.stats.lost).toBe(2);
    });

    test(`${themeId}: opening a conversation fades the painting out before releasing it`, () => {
      const env = createSceneEnv(themeId, { webgl: true, timers: true });
      env.hook.mount();
      env.stepFrames(1000);
      const painting = env.sceneCanvas();

      env.setConversationActive(true);
      env.hook.update('dark');
      expect(env.sceneCanvas()).toBe(painting);
      expect(painting?.style.opacity).toBe('0');

      env.flushTimers();
      expect(env.sceneCanvas()).toBeUndefined();
      env.hook.unmount();
    });

    test(`${themeId}: a shader still compiling keeps the scene hidden without blocking`, () => {
      const gate = { done: false };
      const env = createSceneEnv(themeId, { webgl: true, compileGate: gate });
      env.hook.mount();
      env.stepFrames(1000);
      env.stepFrames(1016);
      expect(env.sceneCanvas()?.style.opacity).toBe('0');
      expect(env.stats.draws).toBe(0);
      expect(env.queuedRafs.length).toBe(1);

      gate.done = true;
      env.stepFrames(1033);
      expect(env.stats.draws).toBeGreaterThan(0);
      expect(env.sceneCanvas()?.style.opacity).toBe('1');
      env.hook.unmount();
    });

    test(`${themeId}: the chrome still waits for its shader without blocking`, () => {
      const gate = { done: false };
      const env = createSceneEnv(themeId, { webgl: true, timers: true, compileGate: gate });
      env.setConversationActive(true);
      env.hook.mount();
      env.flushTimers();
      expect(env.rootProps.has('--ag-scene-art')).toBe(false);
      env.flushTimers();
      expect(env.rootProps.has('--ag-scene-art')).toBe(false);

      gate.done = true;
      env.flushTimers();
      expect(env.rootProps.get('--ag-scene-art')).toContain('data:image/');
      env.hook.unmount();
    });

    test(`${themeId}: switching light/dark hides the old painting until the new one draws`, () => {
      const env = createSceneEnv(themeId, { webgl: true });
      env.hook.mount();
      env.stepFrames(1000);
      const painting = env.sceneCanvas();
      expect(painting?.style.opacity).toBe('1');

      env.hook.update('light');
      expect(env.sceneCanvas()).toBe(painting);
      expect(painting?.style.opacity).toBe('0');

      env.stepFrames(1100);
      expect(painting?.style.opacity).toBe('1');
      env.hook.unmount();
    });

    test(`${themeId}: without WebGL2 the theme degrades to its solid background`, () => {
      const env = createSceneEnv(themeId, { webgl: false });
      env.hook.mount();
      env.stepFrames(1000);
      expect(env.sceneCanvas()).toBeUndefined();
      expect(env.queuedRafs.length).toBe(0);
      env.hook.unmount();
    });
  }

  test('eclipse light mode binds uCloud prepass even under prefers-reduced-motion', () => {
    const env = createSceneEnv('eclipse', { webgl: true, fbo: true });
    env.setReducedMotion(true);
    env.hook.mount();
    env.hook.update('light');
    env.stepFrames(1000);
    expect(env.stats.boundUniforms.has('uStatic')).toBe(true);
    expect(env.stats.boundUniforms.has('uCloud')).toBe(true);
    env.hook.unmount();
  });
});
