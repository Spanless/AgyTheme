import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createSandbox, goBundle, ROOT_DIR, THEMES_DIR } from './helpers';

function makeTestPalette(lightBg: string, darkBg: string): string {
  return JSON.stringify({
    version: 1,
    light: {
      surfaces: {
        shell: '#ECECEF',
        background: lightBg,
        card: '#F3F2EE',
        popover: '#FFFFFF',
        secondary: '#E4E2DC',
        muted: '#EFECE6',
        sidebarSecondary: '#E4E2DC',
        sidebarMuted: '#E6E4DE'
      },
      ink: { foreground: '#141416', secondary: '#3A3A40', muted: '#5E6068', placeholder: '#6A6C74' },
      brand: {
        primary: '#1A56DB',
        primaryForeground: '#FFFFFF',
        accent: '#1A56DB',
        accentForeground: '#FFFFFF'
      }
    },
    dark: {
      surfaces: {
        shell: '#0C0C0E',
        background: darkBg,
        card: '#1D1C21',
        popover: '#222127',
        secondary: '#28262D',
        muted: '#1A191E',
        sidebarSecondary: '#292220',
        sidebarMuted: '#17161B'
      },
      ink: { foreground: '#F5F5F7', secondary: '#D2D3DA', muted: '#9496A0', placeholder: '#80828C' },
      brand: {
        primary: '#6EA4FF',
        primaryForeground: '#090C12',
        accent: '#6EA4FF',
        accentForeground: '#090C12'
      }
    }
  });
}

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
  write('themes/washi/palette.json', makeTestPalette('#FAF7F1', '#161513'));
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
  write('themes/eclipse/palette.json', makeTestPalette('#F9F9FA', '#070709'));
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

  test('production theme switch (__ag_apply_theme) switches CSS and hook atomically, broadcasts to AUX_PANE iframe, and subsequent CDP prefs sync is an idempotent no-op', () => {
    const coreDir = makeHookTestCoreDir('v1');
    try {
      const rep = goBundle({
        coreDir,
        config: { theme: 'washi', modules: { theme: true, i18n: false, metrics: false } }
      });

      const hookLog: string[] = [];
      const posted: Array<{ type: string; theme?: string; css?: string }> = [];
      const auxPaneWin = { postMessage: (msg: { type: string; theme?: string; css?: string }) => posted.push(msg) };
      const auxPaneIframe = { src: 'plugin://agytheme--agytheme-55555/?conversationId=abc', contentWindow: auxPaneWin };

      const sandbox = createSandbox({ __hookLog: hookLog });
      sandbox.document.querySelectorAll = (sel: string) =>
        sel.includes('plugin://agytheme--agytheme-') ? [auxPaneIframe] : [];

      vm.runInContext(rep.script, sandbox);
      expect(hookLog).toEqual(['mount:washi:v1:light']);
      posted.length = 0;

      sandbox.__ag_apply_theme('eclipse');
      expect(sandbox.docAttrs.get('data-ag-theme')).toBe('eclipse');
      expect(sandbox.__ag_active_theme_state?.id).toBe('eclipse');
      expect(sandbox.__ag_active_theme_state?.status).toBe('mounted');
      expect(sandbox.__ag_active_theme_state?.error).toBeNull();
      expect(sandbox.__ag_active_theme_state?.hook).not.toBeNull();
      expect(hookLog).toEqual(['mount:washi:v1:light', 'unmount:washi:v1', 'mount:eclipse:light']);
      expect(posted).toHaveLength(1);
      expect(posted[0]?.theme).toBe('eclipse');
      expect(posted[0]?.css).toContain('--background: #F9F9FA');
      expect(posted[0]?.css).not.toContain('--eclipse-marker');
      expect(sandbox.headChildren.find((el) => el.id === 'ag-theme-pack')?.textContent).toContain('--eclipse-marker');
      posted.length = 0;

      // Subsequent CDP prefs sync for the same theme must not remount or rebroadcast.
      sandbox.__ag_apply_scene_prefs({ theme: 'eclipse', dynamicBackground: true });
      expect(hookLog).toEqual(['mount:washi:v1:light', 'unmount:washi:v1', 'mount:eclipse:light']);
      expect(posted).toHaveLength(0);
    } finally {
      fs.rmSync(coreDir, { recursive: true, force: true });
    }
  });

  test('post-bundle NewDocument prefs override switches theme before DOMContentLoaded without mounting the stale boot theme', () => {
    const coreDir = makeHookTestCoreDir('v1');
    try {
      const rep = goBundle({
        coreDir,
        config: { theme: 'washi', dynamicBackground: true, modules: { theme: true, i18n: false, metrics: false } }
      });
      const hookLog: string[] = [];
      const sandbox = createSandbox({ __hookLog: hookLog });
      const realBody = sandbox.document.body;
      sandbox.document.body = null;

      vm.runInContext(rep.script, sandbox);
      expect(hookLog).toEqual([]);

      sandbox.__ag_apply_scene_prefs({ theme: 'eclipse', dynamicBackground: false });
      expect(sandbox.docAttrs.get('data-ag-theme')).toBe('eclipse');
      expect(sandbox.docAttrs.get('data-ag-dynamic-bg')).toBe('off');
      expect(hookLog).toEqual([]);

      sandbox.document.body = realBody;
      sandbox.dispatchEvent({ type: 'DOMContentLoaded' });
      expect(hookLog).toEqual(['mount:eclipse:light']);
      expect(sandbox.__ag_active_theme_state?.id).toBe('eclipse');
      expect(sandbox.__ag_active_theme_state?.status).toBe('mounted');
    } finally {
      fs.rmSync(coreDir, { recursive: true, force: true });
    }
  });

  test('missing live scene engine fails loudly and records error on active theme state instead of silent noop', () => {
    const coreDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agytheme-missing-sdk-'));
    try {
      const cp = (rel: string) => {
        const full = path.join(coreDir, rel);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.copyFileSync(path.join(ROOT_DIR, 'core', rel), full);
      };
      cp('styles/00-base.css');
      cp('runtime/00-head.js');
      cp('runtime/20-theme-sync.js');
      cp('runtime/90-tail.js');
      cp('themes/eclipse/theme.json');
      cp('themes/eclipse/palette.json');
      cp('themes/eclipse/base.css');
      cp('themes/eclipse/hook.js');
      fs.writeFileSync(path.join(coreDir, 'i18n.json'), '{}', 'utf8');

      const rep = goBundle({
        coreDir,
        config: { theme: 'eclipse', modules: { theme: true, i18n: false, metrics: false } }
      });
      const errors: string[] = [];
      const sandbox = createSandbox({
        console: {
          log() {},
          warn() {},
          error(...args: unknown[]) {
            errors.push(args.map(String).join(' '));
          }
        }
      });

      vm.runInContext(rep.script, sandbox);
      expect(sandbox.__ag_active_theme_state?.id).toBe('eclipse');
      expect(sandbox.__ag_active_theme_state?.status).toBe('failed');
      expect(sandbox.__ag_active_theme_state?.hook).toBeNull();
      expect(sandbox.__ag_active_theme_state?.error).toContain('live scene engine missing');
      expect(errors.length).toBeGreaterThan(0);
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

function createMockCanvas2d() {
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
}

function createMockWebGL2(
  stats: { draws: number; lost: number; boundUniforms: Set<string> },
  opts: { fbo?: boolean; compileGate?: { done: boolean } }
) {
  const noop = () => {};
  const obj = () => ({});
  return {
    createShader: obj, shaderSource: noop, compileShader: noop, getShaderParameter: () => true, getShaderInfoLog: () => '',
    deleteShader: noop, createProgram: obj, attachShader: noop, bindAttribLocation: noop, linkProgram: noop,
    // 0x91B1 is COMPLETION_STATUS_KHR: with a compile gate the driver reports "still compiling" until it opens.
    getProgramParameter: (_p: unknown, pname: number) => (pname === 0x91b1 && opts.compileGate ? opts.compileGate.done : true),
    getProgramInfoLog: () => '', deleteProgram: noop, createVertexArray: obj,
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
}

function createFakeDomNode(
  tag: string,
  canvasCtx: (kind: string) => unknown,
  attrs: Record<string, string> = {},
  rect = { left: 0, top: 0, width: 1200, height: 800 }
): FakeNode {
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
    node.getContext = canvasCtx;
    node.toDataURL = (mime = 'image/png') => `data:${mime};base64,iVBORw0KGgo=`;
  }
  return node;
}

class MockPath2D {
  moveTo() {}
  lineTo() {}
  closePath() {}
}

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

  const canvasCtx = (kind: string) => (kind === 'webgl2' ? (opts.webgl ? createMockWebGL2(stats, opts) : null) : createMockCanvas2d());
  const makeNode = (tag: string, attrs: Record<string, string> = {}, rect = { left: 0, top: 0, width: 1200, height: 800 }) =>
    createFakeDomNode(tag, canvasCtx, attrs, rect);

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
  const runFactory = vm.runInContext(
    `(function(ctx){\n${engineSrc}\nctx.createLiveScene = agLiveScene;\nctx.blobUrl = agBlobUrl;\n${hookSrc}\n})`,
    ctxVm
  ) as (c: Record<string, unknown>) => SceneEnv['hook'];
  const hook = runFactory({ id: themeId, mode: 'dark', root: rootEl, body: bodyEl, isPluginFrame: false });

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

function createFullBundleSceneSandbox() {
  const stats = { draws: 0, lost: 0, boundUniforms: new Set<string>() };
  const queuedRafs: Array<{ id: number; cb: (ts: number) => void }> = [];
  let nextRafId = 1;
  const rootProps = new Map<string, string>();
  const auxPaneWin = { postMessage() {} };
  const auxPaneIframe = {
    src: 'plugin://agytheme--agytheme-55555/?conversationId=abc',
    contentWindow: auxPaneWin,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 })
  };
  const errors: string[] = [];

  const canvasCtx = (kind: string) => (kind === 'webgl2' ? createMockWebGL2(stats, {}) : createMockCanvas2d());
  const makeNode = (tag: string, attrs: Record<string, string> = {}, rect = { left: 0, top: 0, width: 1200, height: 800 }) =>
    createFakeDomNode(tag, canvasCtx, attrs, rect);

  const mainEl = makeNode('div', { 'data-main-content-body': 'true' }, { left: 260, top: 40, width: 1200, height: 800 });
  const homeGreeting = makeNode('div', { 'data-testid': 'home-greeting' }, { left: 660, top: 260, width: 380, height: 160 });
  mainEl.appendChild(homeGreeting);
  const bodyEl = makeNode('body');
  (bodyEl as unknown as { classList: { contains: () => boolean } }).classList = { contains: () => false };
  bodyEl.appendChild(mainEl);

  const sandbox = createSandbox({
    innerWidth: 1460,
    innerHeight: 840,
    devicePixelRatio: 2,
    Path2D: MockPath2D,
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1', getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: (cb: (ts: number) => void) => {
      const id = nextRafId++;
      queuedRafs.push({ id, cb });
      return id;
    },
    cancelAnimationFrame: (id: number) => {
      const idx = queuedRafs.findIndex((q) => q.id === id);
      if (idx !== -1) queuedRafs.splice(idx, 1);
    },
    console: {
      log() {},
      warn() {},
      error(...args: unknown[]) {
        errors.push(args.map(String).join(' '));
      }
    }
  });
  sandbox.document.defaultView = sandbox;
  sandbox.document.body = bodyEl;
  sandbox.document.documentElement.ownerDocument = sandbox.document;
  sandbox.document.documentElement.style = {
    colorScheme: 'light',
    setProperty: (k: string, v: string) => rootProps.set(k, v),
    removeProperty: (k: string) => rootProps.delete(k),
    getPropertyValue: (k: string) => rootProps.get(k) || ''
  };
  const origCreate = sandbox.document.createElement.bind(sandbox.document);
  sandbox.document.createElement = (tag: string) => (tag.toLowerCase() === 'style' ? origCreate(tag) : makeNode(tag));
  sandbox.document.createElementNS = (_ns: string, tag: string) => makeNode(tag);
  sandbox.document.querySelectorAll = (sel: string) =>
    sel.includes('plugin://agytheme--agytheme-') ? [auxPaneIframe] : [];
  sandbox.document.querySelector = (sel: string) => {
    if (sel.includes('home-greeting')) return homeGreeting;
    if (sel.includes('data-main-content-body')) return mainEl;
    return null;
  };

  return {
    sandbox,
    auxPaneWin,
    stats,
    rootProps,
    errors,
    stepFrames: (ts: number) => {
      queuedRafs.splice(0, queuedRafs.length).forEach((item) => item.cb(ts));
    },
    sceneCanvas: () => mainEl.children.find((c) => c.getAttribute('data-ag-scene-bg') === '1')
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

  test('full Go bundle switches synchronously across all built-in themes with live WebGL scenes and zero hook errors', () => {
    const rep = goBundle({ config: { theme: 'washi', modules: { theme: true, i18n: false, metrics: false } } });
    const env = createFullBundleSceneSandbox();

    // Boot directly into washi.
    vm.runInContext(rep.script, env.sandbox);
    env.stepFrames(1000);
    expect(env.sandbox.docAttrs.get('data-ag-theme')).toBe('washi');
    expect(env.sandbox.__ag_active_theme_state?.status).toBe('mounted');
    expect(env.sandbox.__ag_active_theme_state?.error).toBeNull();
    expect(env.sceneCanvas()?.id).toBe('ag-washi-live-bg');
    expect(env.sandbox.__ag_active_theme_state?.hook?.getStatus?.()?.state).toBe('active');
    expect(env.stats.draws).toBeGreaterThan(0);

    // Switch to eclipse via __ag_apply_theme (verifying agLiveScene stays wired on hot-switch).
    const drawsBeforeEclipse = env.stats.draws;
    env.sandbox.__ag_apply_theme('eclipse');
    env.stepFrames(1100);
    const eclipseCanvas = env.sceneCanvas();
    expect(env.sandbox.docAttrs.get('data-ag-theme')).toBe('eclipse');
    expect(env.sandbox.__ag_active_theme_state?.status).toBe('mounted');
    expect(eclipseCanvas?.id).toBe('ag-eclipse-live-bg');
    expect(env.sandbox.__ag_active_theme_state?.hook?.getStatus?.()?.state).toBe('active');
    expect(env.stats.draws).toBeGreaterThan(drawsBeforeEclipse);

    // Follow-up CDP prefs sync keeps the mounted eclipse canvas intact.
    env.sandbox.__ag_apply_scene_prefs({ theme: 'eclipse', dynamicBackground: true });
    expect(env.sceneCanvas()).toBe(eclipseCanvas);

    // Switch to monolith via lightweight prefs update and verify both WebGL scene and impasto rim strip.
    const drawsBeforeMonolith = env.stats.draws;
    env.sandbox.__ag_apply_scene_prefs({ theme: 'monolith' });
    env.stepFrames(1200);
    expect(env.sandbox.docAttrs.get('data-ag-theme')).toBe('monolith');
    expect(env.sandbox.__ag_active_theme_state?.status).toBe('mounted');
    expect(env.sceneCanvas()?.id).toBe('ag-monolith-live-bg');
    expect(env.sandbox.__ag_active_theme_state?.hook?.getStatus?.()?.state).toBe('active');
    expect(env.rootProps.get('--ag-monolith-impasto-strip')).toContain('data:image/png');
    expect(env.stats.draws).toBeGreaterThan(drawsBeforeMonolith);

    // Switch to classic and verify scene canvas and monolith strip clean up completely.
    env.sandbox.__ag_apply_theme('classic');
    expect(env.sandbox.docAttrs.get('data-ag-theme')).toBe('classic');
    expect(env.sandbox.__ag_active_theme_state?.status).toBe('mounted');
    expect(env.sceneCanvas()).toBeUndefined();
    expect(env.rootProps.has('--ag-monolith-impasto-strip')).toBe(false);

    // Switch back to washi and confirm full round-trip recovery.
    const drawsBeforeWashiReturn = env.stats.draws;
    env.sandbox.__ag_apply_theme('washi');
    env.stepFrames(1300);
    expect(env.sandbox.docAttrs.get('data-ag-theme')).toBe('washi');
    expect(env.sceneCanvas()?.id).toBe('ag-washi-live-bg');
    expect(env.stats.draws).toBeGreaterThan(drawsBeforeWashiReturn);
    expect(env.errors).toEqual([]);
  });

  test('Worker OffscreenCanvas WebGL2 boots, dispatches messages, handles dialog pause/resume, and falls back to fresh main-thread canvas on CSP error', async () => {
    type MockWorkerInstance = {
      url: string;
      posted: Array<{ data: Record<string, unknown>; transfer?: unknown[] }>;
      terminated: boolean;
      onmessage: ((ev: { data: Record<string, unknown> }) => void) | null;
      onerror: ((ev: unknown) => void) | null;
      postMessage: (data: Record<string, unknown>, transfer?: unknown[]) => void;
      terminate: () => void;
    };

    const runWorkerScenario = (opts: { throwOnWorker?: boolean }) => {
      const engineSrc = fs.readFileSync(path.join(ROOT_DIR, 'core', 'runtime', '24-live-scene.js'), 'utf8');
      const hookSrc = fs.readFileSync(path.join(THEMES_DIR, 'monolith', 'hook.js'), 'utf8');
      const stats = { draws: 0, lost: 0, boundUniforms: new Set<string>() };
      const workers: MockWorkerInstance[] = [];
      const createdBlobUrls: string[] = [];
      const revokedBlobUrls: string[] = [];
      const sceneCanvases: FakeNode[] = [];
      const queuedRafs: Array<{ id: number; cb: (ts: number) => void }> = [];
      const winListeners = new Map<string, Set<(ev: unknown) => void>>();
      let nextRafId = 1;
      let blobCounter = 0;
      let workerAttempts = 0;
      let transferCalls = 0;
      let bitmapCalls = 0;
      let dialogOpen = false;
      let gcsCalls = 0;
      let checkVisCalls = 0;

      const canvasCtx = (kind: string) => (kind === 'webgl2' ? createMockWebGL2(stats, {}) : createMockCanvas2d());
      const makeNode = (tag: string, attrs: Record<string, string> = {}, rect = { left: 0, top: 0, width: 1200, height: 800 }) => {
        const node = createFakeDomNode(tag, canvasCtx, attrs, rect) as FakeNode & {
          transferControlToOffscreen?: () => { __offscreen: true };
          checkVisibility?: (o?: unknown) => boolean;
        };
        const origSetAttr = node.setAttribute;
        node.setAttribute = (k: string, v: string) => {
          origSetAttr(k, v);
          if (k === 'data-ag-scene-bg' && v === '1' && !sceneCanvases.includes(node)) {
            sceneCanvases.push(node);
          }
        };
        if (tag.toLowerCase() === 'canvas') {
          node.transferControlToOffscreen = () => {
            transferCalls++;
            return { __offscreen: true };
          };
        }
        return node;
      };

      const mainEl = makeNode('div', { 'data-main-content-body': 'true' }, { left: 260, top: 40, width: 1200, height: 800 });
      const homeGreeting = makeNode('div', { 'data-testid': 'home-greeting' }, { left: 660, top: 260, width: 380, height: 160 });
      homeGreeting.checkVisibility = () => {
        checkVisCalls++;
        return true;
      };
      const dialogEl = makeNode('div', { role: 'dialog' }, { left: 300, top: 100, width: 500, height: 400 });
      dialogEl.checkVisibility = () => {
        checkVisCalls++;
        return dialogOpen;
      };
      mainEl.appendChild(homeGreeting);
      const bodyEl = makeNode('body');
      bodyEl.appendChild(mainEl);

      const rootProps = new Map<string, string>();
      const rootAttrs = new Map<string, string>([['data-ag-theme-mode', 'dark']]);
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

      class FakeCanvasCtor {
        transferControlToOffscreen() {
          return { __offscreen: true };
        }
      }
      class FakeBlob {
        parts: unknown[];
        type: string;
        size: number;
        constructor(parts: unknown[], init?: { type?: string }) {
          this.parts = parts;
          this.type = init?.type || '';
          this.size = 16;
        }
      }
      class MockWorker implements MockWorkerInstance {
        url: string;
        posted: Array<{ data: Record<string, unknown>; transfer?: unknown[] }> = [];
        terminated = false;
        onmessage: ((ev: { data: Record<string, unknown> }) => void) | null = null;
        onerror: ((ev: unknown) => void) | null = null;
        constructor(url: string) {
          workerAttempts++;
          if (opts.throwOnWorker) {
            throw new Error('Refused to create a worker from blob: (CSP)');
          }
          this.url = url;
          workers.push(this);
        }
        postMessage(data: Record<string, unknown>, transfer?: unknown[]) {
          this.posted.push({ data, transfer });
        }
        terminate() {
          this.terminated = true;
        }
      }

      const fakeWindow: Record<string, unknown> = {
        innerWidth: 1460,
        innerHeight: 840,
        devicePixelRatio: 2,
        HTMLCanvasElement: FakeCanvasCtor,
        Blob: FakeBlob,
        Worker: MockWorker,
        URL: {
          createObjectURL: () => {
            const u = `blob:mock-worker-${++blobCounter}`;
            createdBlobUrls.push(u);
            return u;
          },
          revokeObjectURL: (u: string) => {
            revokedBlobUrls.push(u);
          }
        },
        createImageBitmap: async () => {
          bitmapCalls++;
          return { close() {} };
        },
        addEventListener(type: string, fn: (ev: unknown) => void) {
          let set = winListeners.get(type);
          if (!set) {
            set = new Set();
            winListeners.set(type, set);
          }
          set.add(fn);
        },
        removeEventListener(type: string, fn: (ev: unknown) => void) {
          winListeners.get(type)?.delete(fn);
        },
        dispatchEvent(ev: { type: string; [k: string]: unknown }) {
          for (const fn of [...(winListeners.get(ev.type) || [])]) fn(ev);
        },
        requestAnimationFrame: (cb: (ts: number) => void) => {
          const id = nextRafId++;
          queuedRafs.push({ id, cb });
          return id;
        },
        cancelAnimationFrame: (id: number) => {
          const idx = queuedRafs.findIndex((q) => q.id === id);
          if (idx !== -1) queuedRafs.splice(idx, 1);
        },
        matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
        getComputedStyle: () => {
          gcsCalls++;
          return { display: 'block', visibility: 'visible', opacity: '1' };
        }
      };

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
          if (sel.includes('home-greeting')) return homeGreeting;
          if (sel.includes('data-main-content-body')) return mainEl;
          return null;
        },
        querySelectorAll: (sel: string) => {
          if (sel.includes('[role="dialog"]')) return dialogOpen ? [dialogEl] : [];
          if (sel.includes('home-greeting')) return [homeGreeting];
          return [];
        }
      };
      rootEl.ownerDocument = fakeDoc;

      const ctxVm = vm.createContext({
        window: fakeWindow,
        document: fakeDoc,
        getComputedStyle: fakeWindow.getComputedStyle,
        Path2D: MockPath2D,
        console: { warn() {}, log() {} }
      });
      const runFactory = vm.runInContext(
        `(function(ctx){\n${engineSrc}\nctx.createLiveScene = agLiveScene;\nctx.blobUrl = agBlobUrl;\n${hookSrc}\n})`,
        ctxVm
      ) as (c: Record<string, unknown>) => SceneEnv['hook'] & { getStatus: () => Record<string, unknown> };
      const hook = runFactory({ id: 'monolith', mode: 'dark', root: rootEl, body: bodyEl, isPluginFrame: false });

      return {
        hook,
        fakeWindow,
        mainEl,
        stats,
        workers,
        sceneCanvases,
        createdBlobUrls,
        revokedBlobUrls,
        queuedRafs,
        getWorkerAttempts: () => workerAttempts,
        getTransferCalls: () => transferCalls,
        getBitmapCalls: () => bitmapCalls,
        getGcsCalls: () => gcsCalls,
        getCheckVisCalls: () => checkVisCalls,
        setDialogOpen: (open: boolean) => {
          dialogOpen = open;
        },
        stepFrames: (ts: number) => {
          queuedRafs.splice(0, queuedRafs.length).forEach((item) => item.cb(ts));
        },
        sceneCanvas: () => mainEl.children.find((c) => c.getAttribute('data-ag-scene-bg') === '1')
      };
    };

    // 1. Happy path: OffscreenCanvas Worker boots, transfers canvas + ImageBitmaps, dispatches pointer/pause/resume.
    const okEnv = runWorkerScenario({ throwOnWorker: false });
    okEnv.hook.mount();
    await new Promise((r) => setTimeout(r, 0));

    expect(okEnv.getWorkerAttempts()).toBe(1);
    expect(okEnv.getTransferCalls()).toBe(1);
    expect(okEnv.getBitmapCalls()).toBeGreaterThanOrEqual(2);
    expect(okEnv.workers).toHaveLength(1);
    const w = okEnv.workers[0]!;
    expect(w.posted[0]?.data.type).toBe('init');
    expect(w.posted[0]?.transfer?.[0]).toEqual({ __offscreen: true });
    expect(okEnv.getCheckVisCalls()).toBeGreaterThan(0);
    expect(okEnv.getGcsCalls()).toBe(0);

    w.onmessage?.({ data: { type: 'ready' } });
    w.onmessage?.({ data: { type: 'firstFrame', mode: 'dark', draws: 1 } });
    expect(okEnv.hook.getStatus().worker).toBe(true);
    expect(okEnv.hook.getStatus().state).toBe('active');
    expect(okEnv.sceneCanvas()?.style.opacity).toBe('1');

    (okEnv.fakeWindow.dispatchEvent as (ev: Record<string, unknown>) => void)({
      type: 'pointermove',
      clientX: 400,
      clientY: 200
    });
    expect(w.posted.some((m) => m.data.type === 'pointer')).toBe(true);

    // Opening [role="dialog"] pauses the Worker; closing resumes it.
    okEnv.setDialogOpen(true);
    okEnv.hook.update('dark');
    expect(w.posted.some((m) => m.data.type === 'pause')).toBe(true);

    okEnv.setDialogOpen(false);
    okEnv.hook.update('dark');
    expect(w.posted.some((m) => m.data.type === 'resume')).toBe(true);

    okEnv.hook.unmount();
    expect(w.posted.some((m) => m.data.type === 'dispose')).toBe(true);
    expect(w.terminated).toBe(true);
    expect(okEnv.revokedBlobUrls).toContain(w.url);

    // 2. CSP-blocked path: new Worker(...) throws -> revokes blob URL, swaps in a fresh <canvas>, renders on main-thread WebGL2.
    const cspEnv = runWorkerScenario({ throwOnWorker: true });
    cspEnv.hook.mount();
    cspEnv.stepFrames(1000);

    expect(cspEnv.getWorkerAttempts()).toBe(1);
    expect(cspEnv.fakeWindow.__agSceneWorkerBlocked).toBe(true);
    expect(cspEnv.revokedBlobUrls).toContain(cspEnv.createdBlobUrls[0]);
    expect(cspEnv.sceneCanvases).toHaveLength(2);
    expect(cspEnv.sceneCanvas()).toBe(cspEnv.sceneCanvases[1]);
    expect(cspEnv.sceneCanvas()).not.toBe(cspEnv.sceneCanvases[0]);
    expect(cspEnv.stats.draws).toBeGreaterThan(0);
    expect(cspEnv.sceneCanvas()?.style.opacity).toBe('1');
    expect(cspEnv.hook.getStatus().worker).toBe(false);
    expect(cspEnv.hook.getStatus().state).toBe('active');
    expect(cspEnv.getGcsCalls()).toBe(0);

    // Main-thread scene also pauses cleanly when [role="dialog"] opens and resumes on close.
    cspEnv.setDialogOpen(true);
    cspEnv.hook.update('dark');
    const drawsWhenDialogOpened = cspEnv.stats.draws;
    expect(cspEnv.queuedRafs).toHaveLength(0);
    expect(cspEnv.sceneCanvas()).toBe(cspEnv.sceneCanvases[1]);
    cspEnv.stepFrames(1200);
    expect(cspEnv.stats.draws).toBe(drawsWhenDialogOpened);

    cspEnv.setDialogOpen(false);
    cspEnv.hook.update('dark');
    expect(cspEnv.queuedRafs.length).toBeGreaterThan(0);
    cspEnv.stepFrames(1300);
    expect(cspEnv.stats.draws).toBeGreaterThan(drawsWhenDialogOpened);
    expect(cspEnv.getGcsCalls()).toBe(0);
    cspEnv.hook.unmount();
  });

  test('24-live-scene Worker regressions: unfocused/dialog mode-switch race, post-init handshake timer, and teardown abort skipping main-thread renderStill', async () => {
    type Deferred = { promise: Promise<{ close: () => void }>; resolve: () => void };
    type TimerRec = { id: number; ms: number; cb: () => void; cleared: boolean };
    type MockWorkerRec = {
      url: string;
      posted: Array<{ data: Record<string, unknown>; transfer?: unknown[] }>;
      terminated: boolean;
      onmessage: ((ev: { data: Record<string, unknown> }) => void) | null;
      onerror: ((ev: unknown) => void) | null;
      postMessage: (data: Record<string, unknown>, transfer?: unknown[]) => void;
      terminate: () => void;
    };

    const createControlledWorkerEnv = (opts: { deferBitmaps?: boolean; initialDialogOpen?: boolean } = {}) => {
      const engineSrc = fs.readFileSync(path.join(ROOT_DIR, 'core', 'runtime', '24-live-scene.js'), 'utf8');
      const hookSrc = fs.readFileSync(path.join(THEMES_DIR, 'monolith', 'hook.js'), 'utf8');
      const stats = { draws: 0, lost: 0, boundUniforms: new Set<string>() };
      let mainThreadGlCalls = 0;
      const workers: MockWorkerRec[] = [];
      const timers: TimerRec[] = [];
      const deferredBitmaps: Deferred[] = [];
      const queuedRafs: Array<{ id: number; cb: (ts: number) => void }> = [];
      const winListeners = new Map<string, Set<(ev: unknown) => void>>();
      let nextTimerId = 1;
      let nextRafId = 1;
      let blobCounter = 0;
      let dialogOpen = Boolean(opts.initialDialogOpen);
      let conversationActive = false;

      const canvasCtx = (kind: string) => {
        if (kind === 'webgl2') {
          mainThreadGlCalls++;
          return createMockWebGL2(stats, {});
        }
        return createMockCanvas2d();
      };
      const makeNode = (tag: string, attrs: Record<string, string> = {}, rect = { left: 0, top: 0, width: 1200, height: 800 }) => {
        const node = createFakeDomNode(tag, canvasCtx, attrs, rect) as FakeNode & {
          transferControlToOffscreen?: () => { __offscreen: true };
          checkVisibility?: () => boolean;
        };
        if (tag.toLowerCase() === 'canvas') {
          node.transferControlToOffscreen = () => ({ __offscreen: true });
        }
        return node;
      };

      const mainEl = makeNode('div', { 'data-main-content-body': 'true' }, { left: 260, top: 40, width: 1200, height: 800 });
      const homeGreeting = makeNode('div', { 'data-testid': 'home-greeting' }, { left: 660, top: 260, width: 380, height: 160 });
      homeGreeting.checkVisibility = () => !conversationActive;
      const conversation = makeNode('div', { 'data-testid': 'conversation-view' });
      const dialogEl = makeNode('div', { role: 'dialog' }, { left: 300, top: 100, width: 500, height: 400 });
      dialogEl.checkVisibility = () => dialogOpen;
      mainEl.appendChild(homeGreeting);
      const bodyEl = makeNode('body');
      bodyEl.appendChild(mainEl);

      const rootProps = new Map<string, string>();
      const rootAttrs = new Map<string, string>([['data-ag-theme-mode', 'dark']]);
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

      class FakeCanvasCtor {
        transferControlToOffscreen() { return { __offscreen: true }; }
      }
      class FakeBlob {
        parts: unknown[];
        type: string;
        size: number;
        constructor(parts: unknown[], init?: { type?: string }) {
          this.parts = parts;
          this.type = init?.type || '';
          this.size = 16;
        }
      }
      class MockWorker implements MockWorkerRec {
        url: string;
        posted: Array<{ data: Record<string, unknown>; transfer?: unknown[] }> = [];
        terminated = false;
        onmessage: ((ev: { data: Record<string, unknown> }) => void) | null = null;
        onerror: ((ev: unknown) => void) | null = null;
        constructor(url: string) {
          this.url = url;
          workers.push(this);
        }
        postMessage(data: Record<string, unknown>, transfer?: unknown[]) {
          this.posted.push({ data, transfer });
        }
        terminate() {
          this.terminated = true;
        }
      }

      const fakeWindow: Record<string, unknown> = {
        innerWidth: 1460,
        innerHeight: 840,
        devicePixelRatio: 2,
        HTMLCanvasElement: FakeCanvasCtor,
        Blob: FakeBlob,
        Worker: MockWorker,
        URL: {
          createObjectURL: () => `blob:ctrl-${++blobCounter}`,
          revokeObjectURL: () => {}
        },
        createImageBitmap: () => {
          if (opts.deferBitmaps) {
            let resolveFn!: () => void;
            const promise = new Promise<{ close: () => void }>((res) => {
              resolveFn = () => res({ close() {} });
            });
            deferredBitmaps.push({ promise, resolve: resolveFn });
            return promise;
          }
          return Promise.resolve({ close() {} });
        },
        setTimeout: (cb: () => void, ms = 0) => {
          const rec: TimerRec = { id: nextTimerId++, ms, cb, cleared: false };
          timers.push(rec);
          return rec.id;
        },
        clearTimeout: (id: number) => {
          const rec = timers.find((t) => t.id === id);
          if (rec) rec.cleared = true;
        },
        addEventListener(type: string, fn: (ev: unknown) => void) {
          let set = winListeners.get(type);
          if (!set) { set = new Set(); winListeners.set(type, set); }
          set.add(fn);
        },
        removeEventListener(type: string, fn: (ev: unknown) => void) {
          winListeners.get(type)?.delete(fn);
        },
        dispatchEvent(ev: { type: string; [k: string]: unknown }) {
          for (const fn of [...(winListeners.get(ev.type) || [])]) fn(ev);
        },
        requestAnimationFrame: (cb: (ts: number) => void) => {
          const id = nextRafId++;
          queuedRafs.push({ id, cb });
          return id;
        },
        cancelAnimationFrame: (id: number) => {
          const idx = queuedRafs.findIndex((q) => q.id === id);
          if (idx !== -1) queuedRafs.splice(idx, 1);
        },
        matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
        getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' })
      };

      const fakeDoc = {
        body: bodyEl,
        documentElement: rootEl,
        defaultView: fakeWindow,
        hidden: false,
        hasFocus: () => true,
        addEventListener() {},
        removeEventListener() {},
        createElement: (tag: string) => makeNode(tag),
        createElementNS: (_ns: string, tag: string) => makeNode(tag),
        getElementById: () => null,
        querySelector: (sel: string) => {
          if (sel.includes('conversation-view')) return conversationActive ? conversation : null;
          if (sel.includes('home-greeting')) return conversationActive ? null : homeGreeting;
          if (sel.includes('data-main-content-body')) return mainEl;
          return null;
        },
        querySelectorAll: (sel: string) => {
          if (sel.includes('[role="dialog"]')) return dialogOpen ? [dialogEl] : [];
          if (sel.includes('home-greeting')) return conversationActive ? [] : [homeGreeting];
          return [];
        }
      };
      rootEl.ownerDocument = fakeDoc;

      const ctxVm = vm.createContext({
        window: fakeWindow,
        document: fakeDoc,
        getComputedStyle: fakeWindow.getComputedStyle,
        Path2D: MockPath2D,
        console: { warn() {}, log() {} }
      });
      const runFactory = vm.runInContext(
        `(function(ctx){\n${engineSrc}\nctx.createLiveScene = agLiveScene;\nctx.blobUrl = agBlobUrl;\n${hookSrc}\n})`,
        ctxVm
      ) as (c: Record<string, unknown>) => SceneEnv['hook'] & { getStatus: () => Record<string, unknown> };
      const hook = runFactory({ id: 'monolith', mode: 'dark', root: rootEl, body: bodyEl, isPluginFrame: false });

      return {
        hook,
        fakeWindow,
        workers,
        timers,
        deferredBitmaps,
        rootProps,
        stats,
        getMainThreadGlCalls: () => mainThreadGlCalls,
        setDialogOpen: (open: boolean) => { dialogOpen = open; },
        setConversationActive: (on: boolean) => { conversationActive = on; },
        resolveBitmaps: async () => {
          while (deferredBitmaps.length > 0) deferredBitmaps.shift()!.resolve();
          await new Promise((r) => setTimeout(r, 0));
        },
        fireTimers: (ms: number) => {
          for (const t of timers.filter((r) => !r.cleared && r.ms === ms)) {
            t.cleared = true;
            t.cb();
          }
        },
        stepFrames: (ts: number) => {
          queuedRafs.splice(0, queuedRafs.length).forEach((item) => item.cb(ts));
        },
        sceneCanvas: () => mainEl.children.find((c) => c.getAttribute('data-ag-scene-bg') === '1')
      };
    };

    // 1. Handshake timer (1800ms) arms ONLY AFTER postMessage({ type: 'init' }), and fires fallback if ready never arrives.
    const hsEnv = createControlledWorkerEnv({ deferBitmaps: true });
    hsEnv.hook.mount();
    expect(hsEnv.workers).toHaveLength(1);
    const hsWorker = hsEnv.workers[0]!;
    expect(hsWorker.posted).toHaveLength(0);
    expect(hsEnv.timers.filter((t) => t.ms === 1800 && !t.cleared)).toHaveLength(0);

    await hsEnv.resolveBitmaps();
    expect(hsWorker.posted[0]?.data.type).toBe('init');
    const armedHandshake = hsEnv.timers.filter((t) => t.ms === 1800 && !t.cleared);
    expect(armedHandshake).toHaveLength(1);

    // Handshake timeout without 'ready' falls back to fresh main-thread WebGL2 canvas.
    hsEnv.fireTimers(1800);
    hsEnv.stepFrames(1000);
    expect(hsEnv.hook.getStatus().worker).toBe(false);
    expect(hsEnv.stats.draws).toBeGreaterThan(0);
    hsEnv.hook.unmount();

    // 2. Worker mode-switch race while unfocused (!focused) and behind dialog (dialogPaused).
    const raceEnv = createControlledWorkerEnv({ deferBitmaps: true });
    raceEnv.hook.mount();
    await raceEnv.resolveBitmaps();
    const rw = raceEnv.workers[0]!;
    rw.onmessage?.({ data: { type: 'ready' } });
    // Receiving 'ready' clears the 1800ms handshake timer.
    expect(raceEnv.timers.filter((t) => t.ms === 1800 && !t.cleared)).toHaveLength(0);
    rw.onmessage?.({ data: { type: 'firstFrame', mode: 'dark', draws: 1 } });
    expect(raceEnv.sceneCanvas()?.style.opacity).toBe('1');

    // Blur window -> pauses Worker. Then switch mode to 'light' while unfocused.
    rw.posted.length = 0;
    (raceEnv.fakeWindow.dispatchEvent as (e: Record<string, unknown>) => void)({ type: 'blur' });
    expect(rw.posted.map((m) => m.data.type)).toEqual(['pause']);

    rw.posted.length = 0;
    raceEnv.hook.update('light');
    // While async texture serialization is pending, no premature resume is posted.
    expect(rw.posted.some((m) => m.data.type === 'resume')).toBe(false);
    await raceEnv.resolveBitmaps();
    const lightModeMsg = rw.posted.find((m) => m.data.type === 'mode');
    expect(lightModeMsg?.data).toMatchObject({ type: 'mode', mode: 'light', forceFirstFrame: true });

    // Stale 'dark' firstFrame must NOT prematurely pause before 'light' draws.
    rw.posted.length = 0;
    rw.onmessage?.({ data: { type: 'firstFrame', mode: 'dark', draws: 2 } });
    expect(rw.posted.some((m) => m.data.type === 'pause')).toBe(false);

    // Matching 'light' firstFrame reveals canvas and then pauses because window is unfocused.
    rw.onmessage?.({ data: { type: 'firstFrame', mode: 'light', draws: 3 } });
    expect(rw.posted.some((m) => m.data.type === 'pause')).toBe(true);
    expect(raceEnv.sceneCanvas()?.style.opacity).toBe('1');

    // Refocus, open [role="dialog"], and switch back to 'dark' behind the dialog.
    (raceEnv.fakeWindow.dispatchEvent as (e: Record<string, unknown>) => void)({ type: 'focus' });
    raceEnv.setDialogOpen(true);
    raceEnv.hook.update('light');
    rw.posted.length = 0;
    raceEnv.hook.update('dark');
    expect(rw.posted.some((m) => m.data.type === 'resume')).toBe(false);
    await raceEnv.resolveBitmaps();
    expect(rw.posted.find((m) => m.data.type === 'mode')?.data).toMatchObject({
      type: 'mode',
      mode: 'dark',
      forceFirstFrame: true
    });
    rw.posted.length = 0;
    rw.onmessage?.({ data: { type: 'firstFrame', mode: 'dark', draws: 4 } });
    expect(rw.posted.some((m) => m.data.type === 'pause')).toBe(true);
    raceEnv.hook.unmount();

    // 3. teardown() aborting an in-flight Worker bakeArt must NOT invoke main-thread renderStill().
    const abortEnv = createControlledWorkerEnv({ deferBitmaps: false });
    abortEnv.hook.mount();
    await new Promise((r) => setTimeout(r, 0));
    const aw = abortEnv.workers[0]!;
    aw.onmessage?.({ data: { type: 'ready' } });
    aw.onmessage?.({ data: { type: 'firstFrame', mode: 'dark', draws: 1 } });

    // Trigger 900ms ART_DELAY_MS timer -> dispatches bakeArt to Worker.
    abortEnv.fireTimers(900);
    await new Promise((r) => setTimeout(r, 0));
    expect(aw.posted.some((m) => m.data.type === 'bakeArt')).toBe(true);
    expect(abortEnv.getMainThreadGlCalls()).toBe(0);

    // Opening a conversation calls teardown() while mounted === true, aborting pending bakeArt.
    abortEnv.setConversationActive(true);
    abortEnv.hook.update('dark');
    expect(abortEnv.getMainThreadGlCalls()).toBe(0);
    expect(abortEnv.stats.draws).toBe(0);
    expect(abortEnv.rootProps.has('--ag-scene-art')).toBe(false);
    abortEnv.hook.unmount();

    // Contrast: a non-aborted empty Worker artResult still falls back to main-thread renderStill().
    const fbEnv = createControlledWorkerEnv({ deferBitmaps: false });
    fbEnv.hook.mount();
    await new Promise((r) => setTimeout(r, 0));
    const fw = fbEnv.workers[0]!;
    fw.onmessage?.({ data: { type: 'ready' } });
    fw.onmessage?.({ data: { type: 'firstFrame', mode: 'dark', draws: 1 } });
    fbEnv.fireTimers(900);
    await new Promise((r) => setTimeout(r, 0));
    const bakeMsg = fw.posted.find((m) => m.data.type === 'bakeArt');
    expect(bakeMsg).toBeDefined();
    fw.onmessage?.({ data: { type: 'artResult', id: bakeMsg!.data.id, blob: null } });
    expect(fbEnv.getMainThreadGlCalls()).toBe(1);
    expect(fbEnv.stats.draws).toBeGreaterThan(0);
    expect(fbEnv.rootProps.get('--ag-scene-art')).toContain('data:image/');
    fbEnv.hook.unmount();
  });

  test('24-live-scene recovers automatically when Home anchor or main host reveals without childList mutations', () => {
    const liveSceneJs = fs.readFileSync(path.join(ROOT_DIR, 'core', 'runtime', '24-live-scene.js'), 'utf8');

    let anchorVisible = false;
    let mainWidth = 1280;
    let mainHeight = 800;
    let holeOnChild = false;
    let nowMs = 1000;
    let nextTimerId = 1;
    let nextRafId = 1;
    const timers: Array<{ id: number; ms: number; cb: () => void; cleared: boolean }> = [];
    const rafQueue: Array<{ id: number; cb: (ts: number) => void; cancelled: boolean }> = [];
    const winListeners = new Map<string, Set<(e: unknown) => void>>();
    const resizeObserved = new Set<unknown>();
    const resizeCbs: Array<() => void> = [];
    const ioInstances: Array<{ cb: (entries: Array<{ isIntersecting: boolean }>) => void; targets: unknown[]; disconnected: boolean }> = [];
    const moInstances: Array<{ cb: () => void; target: unknown; opts: Record<string, unknown>; disconnected: boolean }> = [];

    const mainEl: Record<string, unknown> = {
      nodeType: 1,
      isConnected: true,
      children: [] as Record<string, unknown>[],
      appendChild(child: Record<string, unknown>) {
        child.parentNode = mainEl;
        (this.children as Record<string, unknown>[]).push(child);
        return child;
      },
      removeChild(child: Record<string, unknown>) {
        const list = this.children as Record<string, unknown>[];
        const idx = list.indexOf(child);
        if (idx !== -1) list.splice(idx, 1);
        child.parentNode = null;
        return child;
      },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: mainWidth, height: mainHeight })
    };

    const homeAnchorEl: Record<string, unknown> = {
      nodeType: 1,
      isConnected: true,
      checkVisibility: () => anchorVisible,
      closest: (sel: string) => (sel === '[data-main-content-body]' ? mainEl : null)
    };

    const holeChildEl: Record<string, unknown> = {
      nodeType: 1,
      isConnected: true,
      getAttribute: (k: string) => (k === 'data-has-browser-hole' && holeOnChild ? 'true' : null)
    };

    const rootAttrs = new Map<string, string>([['data-ag-dynamic-bg', 'on']]);
    const rootEl: Record<string, unknown> = {
      nodeType: 1,
      style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' },
      getAttribute: (k: string) => rootAttrs.get(k) ?? null,
      setAttribute: (k: string, v: string) => rootAttrs.set(k, v),
      removeAttribute: (k: string) => rootAttrs.delete(k)
    };
    const bodyEl: Record<string, unknown> = {
      nodeType: 1,
      getAttribute: () => null
    };

    const glStats = { draws: 0, lost: 0, cancels: 0, boundUniforms: new Set<string>() };
    const fakeGl = createMockWebGL2(glStats, {});

    class MockResizeObserver {
      constructor(cb: () => void) { resizeCbs.push(cb); }
      observe(el: unknown) { resizeObserved.add(el); }
      unobserve(el: unknown) { resizeObserved.delete(el); }
      disconnect() { resizeObserved.clear(); }
    }
    class MockIntersectionObserver {
      rec: { cb: (entries: Array<{ isIntersecting: boolean }>) => void; targets: unknown[]; disconnected: boolean };
      constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
        this.rec = { cb, targets: [], disconnected: false };
        ioInstances.push(this.rec);
      }
      observe(el: unknown) { this.rec.targets.push(el); }
      disconnect() { this.rec.disconnected = true; }
    }
    class MockMutationObserver {
      rec: { cb: () => void; target: unknown; opts: Record<string, unknown>; disconnected: boolean };
      constructor(cb: () => void) {
        this.rec = { cb, target: null, opts: {}, disconnected: false };
        moInstances.push(this.rec);
      }
      observe(target: unknown, opts: Record<string, unknown>) {
        this.rec.target = target;
        this.rec.opts = opts;
      }
      disconnect() { this.rec.disconnected = true; }
    }

    const fakeDoc: Record<string, unknown> = {
      hidden: false,
      documentElement: rootEl,
      body: bodyEl,
      defaultView: null as unknown,
      hasFocus: () => true,
      addEventListener() {},
      removeEventListener() {},
      createElement: (tag: string) => ({
        tagName: tag.toUpperCase(),
        style: {} as Record<string, string>,
        attrs: new Map<string, string>(),
        width: 0,
        height: 0,
        setAttribute(k: string, v: string) { (this.attrs as Map<string, string>).set(k, v); },
        getAttribute(k: string) { return (this.attrs as Map<string, string>).get(k) ?? null; },
        getContext: (kind: string) => (kind === 'webgl2' ? fakeGl : null),
        addEventListener() {},
        removeEventListener() {}
      }),
      querySelector(sel: string) {
        if (sel.includes('home-greeting')) return homeAnchorEl;
        if (sel === '[data-main-content-body]') return mainEl;
        if (sel === '[data-has-browser-hole="true"]') return holeOnChild ? holeChildEl : null;
        return null;
      },
      querySelectorAll(sel: string) {
        if (sel.includes('home-greeting')) return [homeAnchorEl];
        return [];
      }
    };

    const fakeWin: Record<string, unknown> = {
      devicePixelRatio: 1,
      performance: { now: () => nowMs },
      ResizeObserver: MockResizeObserver,
      IntersectionObserver: MockIntersectionObserver,
      MutationObserver: MockMutationObserver,
      setTimeout: (cb: () => void, ms = 0) => {
        const rec = { id: nextTimerId++, ms, cb, cleared: false };
        timers.push(rec);
        return rec.id;
      },
      clearTimeout: (id: number) => {
        const rec = timers.find((t) => t.id === id);
        if (rec) rec.cleared = true;
      },
      requestAnimationFrame: (cb: (ts: number) => void) => {
        const rec = { id: nextRafId++, cb, cancelled: false };
        rafQueue.push(rec);
        return rec.id;
      },
      cancelAnimationFrame: (id: number) => {
        const rec = rafQueue.find((r) => r.id === id);
        if (rec) rec.cancelled = true;
      },
      addEventListener: (ev: string, fn: (e: unknown) => void) => {
        if (!winListeners.has(ev)) winListeners.set(ev, new Set());
        winListeners.get(ev)!.add(fn);
      },
      removeEventListener: (ev: string, fn: (e: unknown) => void) => {
        winListeners.get(ev)?.delete(fn);
      },
      dispatchEvent: (e: { type: string }) => {
        for (const fn of winListeners.get(e.type) || []) fn(e);
      }
    };
    fakeDoc.defaultView = fakeWin;
    rootEl.ownerDocument = fakeDoc;

    const sandbox: Record<string, unknown> = {
      window: fakeWin,
      document: fakeDoc,
      AG_THEME_SDK: {},
      ResizeObserver: MockResizeObserver,
      IntersectionObserver: MockIntersectionObserver,
      MutationObserver: MockMutationObserver,
      console
    };
    vm.runInNewContext(liveSceneJs, sandbox);

    const createLiveScene = (sandbox.AG_THEME_SDK as { createLiveScene: (ctx: unknown, spec: unknown) => { mount(): void; unmount(): void; getStatus(): Record<string, unknown> } }).createLiveScene;
    const hook = createLiveScene(
      { id: 'test-reveal', mode: 'light', root: rootEl, body: bodyEl, isPluginFrame: false },
      { id: 'test-reveal', fragment: () => 'void main(){ o = vec4(1.0); }' }
    );

    const flushRaf = () => {
      const pending = rafQueue.splice(0, rafQueue.length);
      for (const r of pending) {
        if (!r.cancelled) {
          nowMs += 16;
          r.cb(nowMs);
        }
      }
    };
    const fireTimersByMs = (ms: number) => {
      for (const t of timers.slice()) {
        if (!t.cleared && t.ms === ms) {
          t.cleared = true;
          t.cb();
        }
      }
    };

    // 1. Home anchor starts hidden (opacity: 0 / display: none): blocked initially,
    //    yet mainEl IS observed via ResizeObserver and homeAnchorEl via IntersectionObserver + 50ms settle timer.
    hook.mount();
    expect(hook.getStatus().blockReason).toBe('not-home');
    expect(resizeObserved.has(mainEl)).toBe(true);
    expect(ioInstances).toHaveLength(1);
    expect(ioInstances[0]!.targets).toContain(homeAnchorEl);
    expect(timers.some((t) => t.ms === 50 && !t.cleared)).toBe(true);

    // Home anchor becomes visible with ZERO childList mutations; 50ms settle recheck mounts scene & disconnects IO.
    anchorVisible = true;
    fireTimersByMs(50);
    flushRaf();
    flushRaf();
    expect(hook.getStatus().blockReason).toBeNull();
    expect(hook.getStatus().error).toBeNull();
    expect(hook.getStatus().state).toBe('active');
    expect(hook.getStatus().shown).toBe(true);
    expect(glStats.draws).toBeGreaterThan(0);
    expect(ioInstances[0]!.disconnected).toBe(true);

    // 2. Main container starts 0x0 (hidden tab), then expands -> ResizeObserver wakes sync() without childList mutation.
    mainWidth = 0;
    mainHeight = 0;
    resizeCbs[0]?.();
    flushRaf();
    expect(hook.getStatus().blockReason).toBe('too-small');
    mainWidth = 1280;
    mainHeight = 800;
    resizeCbs[0]?.();
    flushRaf();
    flushRaf();
    expect(hook.getStatus().shown).toBe(true);

    // 3. Descendant data-has-browser-hole="true" blocks scene, and attribute-only removal wakes sync() via single-node observer.
    holeOnChild = true;
    (fakeWin.dispatchEvent as (e: { type: string }) => void)({ type: 'agytheme:route-change' });
    flushRaf();
    expect(hook.getStatus().blockReason).toBe('browser-hole');
    const holeObs = moInstances.find((m) => m.target === holeChildEl);
    expect(holeObs).toBeDefined();
    expect(holeObs!.opts).toMatchObject({ attributes: true, subtree: false, attributeFilter: ['data-has-browser-hole'] });

    holeOnChild = false;
    holeObs!.cb();
    flushRaf();
    flushRaf();
    expect(hook.getStatus().shown).toBe(true);
    expect(holeObs!.disconnected).toBe(true);

    hook.unmount();
  });
});

describe('unified scene viewport, Worker ImageBitmap uploads, and cache versioning', () => {
  type RecordedGlCall = {
    viewports: Array<[number, number, number, number]>;
    uView: Array<[number, number, number, number]>;
    uRes: Array<[number, number]>;
    uDpr: number[];
    shaderSources: string[];
    texImageUploads: Array<{ flipY: boolean; premul: boolean; internalFormat: number; src: unknown }>;
    draws: number;
  };

  function createRecordingGl(out: RecordedGlCall) {
    let curFlipY = false;
    let curPremul = false;
    const noop = () => {};
    const obj = () => ({});
    return {
      TEXTURE_2D: 0x0de1,
      TEXTURE0: 0x84c0,
      RGBA: 0x1908,
      RED: 0x1903,
      R8: 0x8229,
      R16F: 0x822d,
      RGBA16F: 0x881a,
      UNSIGNED_BYTE: 0x1401,
      FLOAT: 0x1406,
      HALF_FLOAT: 0x140b,
      LINEAR: 0x2601,
      CLAMP_TO_EDGE: 0x812f,
      REPEAT: 0x2901,
      TEXTURE_MIN_FILTER: 0x2801,
      TEXTURE_MAG_FILTER: 0x2800,
      TEXTURE_WRAP_S: 0x2802,
      TEXTURE_WRAP_T: 0x2803,
      UNPACK_FLIP_Y_WEBGL: 0x9240,
      UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
      UNPACK_ALIGNMENT: 0x0cf5,
      VERTEX_SHADER: 0x8b31,
      FRAGMENT_SHADER: 0x8b30,
      COMPILE_STATUS: 0x8b81,
      LINK_STATUS: 0x8b82,
      ARRAY_BUFFER: 0x8892,
      STATIC_DRAW: 0x88e4,
      TRIANGLES: 0x0004,
      FRAMEBUFFER: 0x8d40,
      COLOR_ATTACHMENT0: 0x8ce0,
      FRAMEBUFFER_COMPLETE: 0x8cd5,
      createShader: obj,
      shaderSource: (_s: unknown, src: string) => { out.shaderSources.push(src); },
      compileShader: noop,
      getShaderParameter: () => true,
      getShaderInfoLog: () => '',
      deleteShader: noop,
      createProgram: obj,
      attachShader: noop,
      bindAttribLocation: noop,
      linkProgram: noop,
      getProgramParameter: () => true,
      getProgramInfoLog: () => '',
      deleteProgram: noop,
      createVertexArray: obj,
      bindVertexArray: noop,
      deleteVertexArray: noop,
      createBuffer: obj,
      bindBuffer: noop,
      bufferData: noop,
      bufferSubData: noop,
      deleteBuffer: noop,
      enableVertexAttribArray: noop,
      vertexAttribPointer: noop,
      createTexture: obj,
      bindTexture: noop,
      deleteTexture: noop,
      createFramebuffer: obj,
      bindFramebuffer: noop,
      framebufferTexture2D: noop,
      deleteFramebuffer: noop,
      checkFramebufferStatus: () => 0x8cd5,
      pixelStorei: (pname: number, param: boolean | number) => {
        if (pname === 0x9240) curFlipY = Boolean(param);
        if (pname === 0x9241) curPremul = Boolean(param);
      },
      texImage2D: (...args: unknown[]) => {
        const internalFormat = Number(args[2]);
        const src = args[args.length - 1];
        if (src && typeof src === 'object') {
          out.texImageUploads.push({ flipY: curFlipY, premul: curPremul, internalFormat, src });
        }
      },
      texParameteri: noop,
      viewport: (x: number, y: number, w: number, h: number) => { out.viewports.push([x, y, w, h]); },
      useProgram: noop,
      getUniformLocation: (_p: unknown, name: string) => ({ name }),
      uniform1f: (loc: { name?: string } | null, v: number) => {
        if (loc?.name === 'uDpr') out.uDpr.push(v);
      },
      uniform2f: (loc: { name?: string } | null, x: number, y: number) => {
        if (loc?.name === 'uRes') out.uRes.push([x, y]);
      },
      uniform4f: (loc: { name?: string } | null, x: number, y: number, z: number, w: number) => {
        if (loc?.name === 'uView') out.uView.push([x, y, z, w]);
      },
      uniform1i: noop,
      activeTexture: noop,
      clearColor: noop,
      clear: noop,
      enable: noop,
      disable: noop,
      blendFunc: noop,
      drawArrays: () => { out.draws++; },
      getExtension: (name: string) =>
        name === 'EXT_color_buffer_float' ? {} : name === 'WEBGL_lose_context' ? { loseContext: noop } : null
    };
  }

  function createUnifiedTestHost(opts: {
    themeId: 'washi' | 'eclipse' | 'monolith';
    mode: 'dark' | 'light';
    enableWorker: boolean;
    customHookSrc?: string;
    preSeedBuildCache?: Array<[string, unknown]>;
    preSeedArtStore?: Record<string, string>;
  }) {
    const engineSrc = fs.readFileSync(path.join(ROOT_DIR, 'core', 'runtime', '24-live-scene.js'), 'utf8');
    const hookSrc = opts.customHookSrc ?? fs.readFileSync(path.join(THEMES_DIR, opts.themeId, 'hook.js'), 'utf8');
    const mainGlLog: RecordedGlCall = { viewports: [], uView: [], uRes: [], uDpr: [], shaderSources: [], texImageUploads: [], draws: 0 };
    const stillGlLog: RecordedGlCall = { viewports: [], uView: [], uRes: [], uDpr: [], shaderSources: [], texImageUploads: [], draws: 0 };
    const workerGlLog: RecordedGlCall = { viewports: [], uView: [], uRes: [], uDpr: [], shaderSources: [], texImageUploads: [], draws: 0 };
    const workerArtGlLog: RecordedGlCall = { viewports: [], uView: [], uRes: [], uDpr: [], shaderSources: [], texImageUploads: [], draws: 0 };
    const ctx2dOpts: Array<Record<string, unknown> | undefined> = [];
    const bitmapCalls: Array<{ src: unknown; opts: unknown }> = [];
    const revokedBlobUrls: string[] = [];
    const workerPosted: Array<{ data: Record<string, unknown>; transfer?: unknown[] }> = [];
    const workerSrcs: string[] = [];
    const blobTextMap = new Map<string, string>();
    const rootProps = new Map<string, string>();
    const rootAttrs = new Map<string, string>([
      ['data-ag-theme-mode', opts.mode],
      ['data-ag-dynamic-bg', 'on']
    ]);
    const queuedRafs: Array<{ id: number; cb: (ts: number) => void }> = [];
    const queuedTimers: Array<{ id: number; cb: () => void; ms: number; cleared: boolean }> = [];
    const winListeners = new Map<string, Set<(ev: Record<string, unknown>) => void>>();
    let nextRafId = 1;
    let nextTimerId = 1;
    let blobSeq = 0;
    let liveCanvasCount = 0;
    let mainRect = { left: 260, top: 40, width: 1200, height: 800 };
    const sidebarRect = { left: 0, top: 40, width: 260, height: 800 };
    let workerInstance: {
      onmessage: ((ev: { data: Record<string, unknown> }) => void) | null;
      selfOnMessage: ((ev: { data: Record<string, unknown> }) => void) | null;
      terminated: boolean;
    } | null = null;

    class MockImageBitmap {
      closed = false;
      close() { this.closed = true; }
      get [Symbol.toStringTag]() { return 'ImageBitmap'; }
    }

    class MockOffscreenCanvas {
      width: number;
      height: number;
      constructor(w: number, h: number) { this.width = w; this.height = h; }
      getContext(kind: string) {
        return kind === 'webgl2' ? createRecordingGl(workerArtGlLog) : createMockCanvas2d();
      }
      convertToBlob() { return Promise.resolve({ size: 128, type: 'image/webp' }); }
    }

    const canvasCtx = (kind: string, contextOpts?: Record<string, unknown>) => {
      if (kind === '2d') {
        ctx2dOpts.push(contextOpts);
        return createMockCanvas2d();
      }
      if (kind === 'webgl2') {
        liveCanvasCount++;
        return createRecordingGl(liveCanvasCount === 1 && !opts.enableWorker ? mainGlLog : stillGlLog);
      }
      return null;
    };

    const makeNode = (tag: string, attrs: Record<string, string> = {}, rectRef?: () => { left: number; top: number; width: number; height: number }) => {
      const node = createFakeDomNode(tag, canvasCtx as (kind: string) => unknown, attrs, { left: 0, top: 0, width: 1200, height: 800 });
      if (rectRef) {
        node.getBoundingClientRect = () => {
          const r = rectRef();
          return { left: r.left, top: r.top, right: r.left + r.width, bottom: r.top + r.height, width: r.width, height: r.height };
        };
      }
      if (tag.toLowerCase() === 'canvas' && opts.enableWorker) {
        (node as unknown as { transferControlToOffscreen: () => unknown }).transferControlToOffscreen = () => ({
          width: 0,
          height: 0,
          addEventListener() {},
          getContext: (kind: string) => (kind === 'webgl2' ? createRecordingGl(workerGlLog) : null)
        });
      }
      return node;
    };

    const mainEl = makeNode('div', { 'data-main-content-body': 'true' }, () => mainRect);
    const homeGreeting = makeNode('div', { 'data-testid': 'home-greeting' }, () => ({ left: 660, top: 260, width: 380, height: 160 }));
    const sidebarEl = makeNode('div', { class: 'bg-sidebar' }, () => sidebarRect);
    mainEl.appendChild(homeGreeting);
    const bodyEl = makeNode('body');
    bodyEl.appendChild(sidebarEl);
    bodyEl.appendChild(mainEl);

    class ExecutingMockWorker {
      onmessage: ((ev: { data: Record<string, unknown> }) => void) | null = null;
      onerror: ((ev: unknown) => void) | null = null;
      terminated = false;
      selfOnMessage: ((ev: { data: Record<string, unknown> }) => void) | null = null;
      constructor(url: string) {
        const src = blobTextMap.get(url) || '';
        workerSrcs.push(src);
        const selfObj: Record<string, unknown> = {
          performance: { now: () => 1000 },
          OffscreenCanvas: MockOffscreenCanvas,
          setTimeout: (cb: () => void) => { cb(); return 1; },
          clearTimeout: () => {},
          requestAnimationFrame: (cb: (ts: number) => void) => {
            queuedRafs.push({ id: nextRafId++, cb });
            return nextRafId - 1;
          },
          cancelAnimationFrame: () => {},
          postMessage: (data: Record<string, unknown>) => {
            this.onmessage?.({ data });
          },
          close: () => { this.terminated = true; }
        };
        new Function('self', 'OffscreenCanvas', src)(selfObj, MockOffscreenCanvas);
        this.selfOnMessage = selfObj.onmessage as ((ev: { data: Record<string, unknown> }) => void) | null;
        workerInstance = this;
      }
      postMessage(data: Record<string, unknown>, transfer?: unknown[]) {
        workerPosted.push({ data, transfer });
        this.selfOnMessage?.({ data });
      }
      terminate() { this.terminated = true; }
    }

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
      devicePixelRatio: 1,
      ImageBitmap: MockImageBitmap,
      Blob: class MockBlob {
        parts: unknown[];
        constructor(parts: unknown[]) { this.parts = parts; }
      },
      URL: {
        createObjectURL: (b: { parts?: unknown[] }) => {
          const u = `blob:test-${++blobSeq}`;
          blobTextMap.set(u, Array.isArray(b?.parts) ? String(b.parts.join('')) : '');
          return u;
        },
        revokeObjectURL: (u: string) => { revokedBlobUrls.push(u); }
      },
      addEventListener: (ev: string, fn: (e: Record<string, unknown>) => void) => {
        if (!winListeners.has(ev)) winListeners.set(ev, new Set());
        winListeners.get(ev)!.add(fn);
      },
      removeEventListener: (ev: string, fn: (e: Record<string, unknown>) => void) => {
        winListeners.get(ev)?.delete(fn);
      },
      dispatchEvent: (ev: Record<string, unknown>) => {
        for (const fn of Array.from(winListeners.get(String(ev.type)) || [])) fn(ev);
      },
      requestAnimationFrame: (cb: (ts: number) => void) => {
        const id = nextRafId++;
        queuedRafs.push({ id, cb });
        return id;
      },
      cancelAnimationFrame: (id: number) => {
        const idx = queuedRafs.findIndex((q) => q.id === id);
        if (idx !== -1) queuedRafs.splice(idx, 1);
      },
      setTimeout: (cb: () => void, ms = 0) => {
        const id = nextTimerId++;
        queuedTimers.push({ id, cb, ms, cleared: false });
        return id;
      },
      clearTimeout: (id: number) => {
        const t = queuedTimers.find((x) => x.id === id);
        if (t) t.cleared = true;
      },
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
      HTMLCanvasElement: opts.enableWorker ? { prototype: { transferControlToOffscreen() {} } } : undefined,
      Worker: opts.enableWorker ? ExecutingMockWorker : undefined,
      createImageBitmap: opts.enableWorker
        ? (src: unknown, bmOpts?: unknown) => {
            bitmapCalls.push({ src, opts: bmOpts });
            return Promise.resolve(new MockImageBitmap());
          }
        : undefined
    };

    if (opts.preSeedBuildCache) {
      fakeWindow.__agSceneBuildCache = new Map(opts.preSeedBuildCache);
    }
    if (opts.preSeedArtStore) {
      fakeWindow.__agSceneArtStore = Object.assign(Object.create(null), opts.preSeedArtStore);
    }

    const fakeDoc = {
      body: bodyEl,
      documentElement: rootEl,
      defaultView: fakeWindow,
      hidden: false,
      hasFocus: () => true,
      createElement: (tag: string) => makeNode(tag),
      querySelector: (sel: string) => {
        if (sel.includes('home-greeting')) return homeGreeting;
        if (sel.includes('data-main-content-body')) return mainEl;
        if (sel.includes('.bg-sidebar')) return sidebarEl;
        return null;
      },
      querySelectorAll: () => []
    };
    rootEl.ownerDocument = fakeDoc;

    const agSdk: Record<string, unknown> = { createLiveScene: null, blobUrl: null };
    const ctxObj = {
      root: rootEl,
      mode: opts.mode,
      isPluginFrame: false,
      createLiveScene: null as unknown,
      blobUrl: null as unknown
    };
    const hook = vm.runInNewContext(
      `${engineSrc}\nctx.createLiveScene = AG_THEME_SDK.createLiveScene;\nctx.blobUrl = AG_THEME_SDK.blobUrl;\n(function(ctx){\n${hookSrc}\n})(ctx);`,
      {
        window: fakeWindow,
        document: fakeDoc,
        AG_THEME_SDK: agSdk,
        ctx: ctxObj,
        Path2D: MockPath2D,
        Float32Array,
        Uint8Array,
        Uint8ClampedArray,
        Int32Array,
        Math,
        Date,
        Map,
        Set,
        Object,
        Array,
        String,
        Number,
        Boolean,
        Promise,
        Error,
        console: { log() {}, warn() {}, error() {} }
      }
    ) as { mount: () => void; update: (m: string) => void; unmount: () => void; getStatus: () => Record<string, unknown> };

    return {
      hook,
      fakeWindow,
      rootProps,
      mainGlLog,
      stillGlLog,
      workerGlLog,
      workerArtGlLog,
      ctx2dOpts,
      bitmapCalls,
      revokedBlobUrls,
      workerPosted,
      workerSrcs,
      getWorker: () => workerInstance,
      setMainRect: (next: { left: number; top: number; width: number; height: number }) => { mainRect = next; },
      stepFrames: (ts: number) => { queuedRafs.splice(0, queuedRafs.length).forEach((item) => item.cb(ts)); },
      flushTimers: () => {
        const pending = queuedTimers.splice(0, queuedTimers.length);
        pending.forEach((t) => { if (!t.cleared) t.cb(); });
      }
    };
  }

  test('Worker OffscreenCanvas requests flipY/premultiplyAlpha in createImageBitmap, sets willReadFrequently on 2D canvases, and disables UNPACK_FLIP_Y_WEBGL on ImageBitmap uploads', async () => {
    // 1. Washi dark: real Worker RGBA uploads + CPU-backed 2D canvases
    const washi = createUnifiedTestHost({ themeId: 'washi', mode: 'dark', enableWorker: true });
    washi.hook.mount();
    await new Promise((r) => setTimeout(r, 0));
    washi.stepFrames(1000);

    expect(washi.ctx2dOpts.length).toBeGreaterThan(0);
    expect(washi.ctx2dOpts.every((o) => o?.willReadFrequently === true)).toBe(true);
    expect(washi.bitmapCalls.length).toBeGreaterThanOrEqual(2);
    expect(washi.bitmapCalls.every((c) => {
      const o = c.opts as { imageOrientation?: string; premultiplyAlpha?: string } | undefined;
      return o?.imageOrientation === 'flipY' && o?.premultiplyAlpha === 'none';
    })).toBe(true);
    expect(washi.workerGlLog.texImageUploads.length).toBeGreaterThanOrEqual(2);
    expect(washi.workerGlLog.texImageUploads.every((u) => u.flipY === false && u.premul === false)).toBe(true);
    washi.hook.unmount();

    // 2. Worker 4-channel pack (R8) + premultiplyAlpha RGBA texture:
    //    pack channels bake flipY + premultiplyAlpha:'none' and compile PACK_VS (without uView),
    //    RGBA texture bakes flipY + premultiplyAlpha:'premultiply', and WebGL disables UNPACK_* for all ImageBitmaps.
    const packAndPremul = createUnifiedTestHost({
      themeId: 'eclipse',
      mode: 'light',
      enableWorker: true,
      customHookSrc: `
        return ctx.createLiveScene(ctx, {
          id: 'pack-premul-worker',
          premultiplyAlpha: true,
          fragment: function () { return 'void main(){ o = vec4(1.0); }'; },
          build: function (w, h, _dpr, _mode, kit) {
            var ch = [kit.canvas(32, 32), kit.canvas(32, 32), kit.canvas(32, 32), kit.canvas(32, 32)];
            ch[0].getContext('2d').fillRect(0, 0, 32, 32);
            var fig = kit.canvas(64, 64);
            fig.getContext('2d').fillRect(0, 0, 64, 64);
            return { tex: { uPack: { pack: ch, w: 32, h: 32 }, uFig: fig }, uni: {} };
          }
        });
      `
    });
    packAndPremul.hook.mount();
    await new Promise((r) => setTimeout(r, 0));
    packAndPremul.stepFrames(1000);

    expect(packAndPremul.bitmapCalls).toHaveLength(5);
    expect(packAndPremul.bitmapCalls.slice(0, 4).every((c) => {
      const o = c.opts as { imageOrientation?: string; premultiplyAlpha?: string } | undefined;
      return o?.imageOrientation === 'flipY' && o?.premultiplyAlpha === 'none';
    })).toBe(true);
    expect(packAndPremul.bitmapCalls[4]?.opts).toEqual({ imageOrientation: 'flipY', premultiplyAlpha: 'premultiply' });
    expect(packAndPremul.workerGlLog.texImageUploads).toHaveLength(5);
    expect(packAndPremul.workerGlLog.texImageUploads.every((u) => u.flipY === false && u.premul === false)).toBe(true);
    expect(packAndPremul.workerGlLog.shaderSources.some((s) => s.includes('vUv=p*.5+.5') && !s.includes('uView'))).toBe(true);
    packAndPremul.hook.unmount();

    // 3. Main-thread fallback (eclipse light with HTMLCanvasElement): WebGL keeps UNPACK_FLIP_Y and UNPACK_PREMULTIPLY_ALPHA enabled
    const eclipseMain = createUnifiedTestHost({ themeId: 'eclipse', mode: 'light', enableWorker: false });
    eclipseMain.hook.mount();
    eclipseMain.stepFrames(1000);

    expect(eclipseMain.mainGlLog.texImageUploads.length).toBeGreaterThan(0);
    expect(eclipseMain.mainGlLog.texImageUploads.some((u) => u.flipY === true && u.premul === true)).toBe(true);
    eclipseMain.hook.unmount();
  });

  test('hot re-injection evicts stale unversioned build and art cache entries and releases bitmaps and blob URLs', () => {
    let legacyClosed = 0;
    const legacyBitmap = { close: () => { legacyClosed++; } };
    const env = createUnifiedTestHost({
      themeId: 'monolith',
      mode: 'dark',
      enableWorker: false,
      preSeedBuildCache: [['monolith:dark', { w: 1200, h: 800, mode: 'dark', tex: { uPaint: legacyBitmap }, uni: {} }]],
      preSeedArtStore: { 'monolith:dark:10:0': 'blob:legacy-stale-art' }
    });

    const buildStore = env.fakeWindow.__agSceneBuildCache as Map<string, unknown>;
    const artStore = env.fakeWindow.__agSceneArtStore as Record<string, string>;

    expect(buildStore.has('monolith:dark')).toBe(false);
    expect(legacyClosed).toBe(1);
    expect(artStore['monolith:dark:10:0']).toBeUndefined();
    expect(env.revokedBlobUrls).toContain('blob:legacy-stale-art');

    env.hook.mount();
    env.stepFrames(1000);
    expect(Array.from(buildStore.keys())).toEqual(['v2:monolith:dark']);
    env.hook.unmount();
  });

  test('unified viewport aligns live canvas (uView + full-window uRes) and aspect-matched full-window chrome still, updating uView without rebuild on sidebar collapse', async () => {
    // 1. Main-thread WebGL2 path (monolith dark): 1460x840 window, main at (260, 40, 1200, 800)
    const mainEnv = createUnifiedTestHost({ themeId: 'monolith', mode: 'dark', enableWorker: false });
    mainEnv.hook.mount();
    mainEnv.stepFrames(1000);

    expect(mainEnv.rootProps.get('--ag-sidebar-art-pos')).toBe('0px -40px');
    expect(mainEnv.mainGlLog.viewports[0]).toEqual([0, 0, 1200, 800]);
    expect(mainEnv.mainGlLog.uRes[0]).toEqual([1460, 840]);
    expect(mainEnv.mainGlLog.uView[0]?.[0]).toBeCloseTo(260 / 1460, 4);
    expect(mainEnv.mainGlLog.uView[0]?.[1]).toBeCloseTo(0, 4);
    expect(mainEnv.mainGlLog.uView[0]?.[2]).toBeCloseTo(1200 / 1460, 4);
    expect(mainEnv.mainGlLog.uView[0]?.[3]).toBeCloseTo(800 / 840, 4);

    // Chrome still renders full-window aspect-matched (1460/840) with uView = (0,0,1,1) and matching uDpr = aw / 1460
    mainEnv.flushTimers();
    expect(mainEnv.stillGlLog.uView[0]).toEqual([0, 0, 1, 1]);
    expect(mainEnv.stillGlLog.uRes[0]?.[0]).toBeGreaterThan(960);
    expect(mainEnv.stillGlLog.uRes[0]![0] / mainEnv.stillGlLog.uRes[0]![1]).toBeCloseTo(1460 / 840, 1);
    expect(mainEnv.stillGlLog.uDpr[0]).toBeCloseTo(mainEnv.stillGlLog.uRes[0]![0] / 1460, 4);

    // Collapsing sidebar updates uView immediately without rebuilding CPU textures
    const buildsBeforeCollapse = mainEnv.ctx2dOpts.length;
    mainEnv.setMainRect({ left: 0, top: 40, width: 1460, height: 800 });
    (mainEnv.fakeWindow.dispatchEvent as (ev: Record<string, unknown>) => void)({ type: 'resize' });
    mainEnv.stepFrames(1050);
    mainEnv.stepFrames(1100);
    expect(mainEnv.ctx2dOpts.length).toBe(buildsBeforeCollapse);
    const lastView = mainEnv.mainGlLog.uView[mainEnv.mainGlLog.uView.length - 1]!;
    expect(lastView[0]).toBeCloseTo(0, 4);
    expect(lastView[2]).toBeCloseTo(1, 4);
    mainEnv.hook.unmount();

    // 2. Worker OffscreenCanvas path: uView + fullW/fullH + full-window pointer + Worker bakeArt uView/uDpr
    const workerEnv = createUnifiedTestHost({ themeId: 'monolith', mode: 'dark', enableWorker: true });
    workerEnv.hook.mount();
    await new Promise((r) => setTimeout(r, 0));
    workerEnv.stepFrames(1000);

    expect(workerEnv.workerGlLog.viewports[0]).toEqual([0, 0, 1200, 800]);
    expect(workerEnv.workerGlLog.uRes[0]).toEqual([1460, 840]);
    expect(workerEnv.workerGlLog.uView[0]?.[0]).toBeCloseTo(260 / 1460, 4);
    expect(workerEnv.workerGlLog.uView[0]?.[2]).toBeCloseTo(1200 / 1460, 4);

    // Pointer inside mainEl normalizes against full 1460x840 window
    (workerEnv.fakeWindow.dispatchEvent as (ev: Record<string, unknown>) => void)({
      type: 'pointermove',
      clientX: 730,
      clientY: 420
    });
    const ptrMsg = workerEnv.workerPosted.find((m) => m.data.type === 'pointer')?.data;
    expect(ptrMsg?.tx).toBeCloseTo(0.5, 4);
    expect(ptrMsg?.ty).toBeCloseTo(0.5, 4);

    // Worker bakeArt uses uView = (0,0,1,1) and aspect-matched resolution + uDpr
    workerEnv.flushTimers();
    await new Promise((r) => setTimeout(r, 0));
    expect(workerEnv.workerArtGlLog.uView[0]).toEqual([0, 0, 1, 1]);
    expect(workerEnv.workerArtGlLog.uRes[0]![0] / workerEnv.workerArtGlLog.uRes[0]![1]).toBeCloseTo(1460 / 840, 1);
    expect(workerEnv.workerArtGlLog.uDpr[0]).toBeCloseTo(workerEnv.workerArtGlLog.uRes[0]![0] / 1460, 4);

    // Collapsing sidebar on Worker updates uView immediately without re-sending textures
    const bitmapsBeforeCollapse = workerEnv.bitmapCalls.length;
    workerEnv.setMainRect({ left: 0, top: 40, width: 1460, height: 800 });
    (workerEnv.fakeWindow.dispatchEvent as (ev: Record<string, unknown>) => void)({ type: 'resize' });
    workerEnv.stepFrames(1050);
    workerEnv.stepFrames(1100);
    expect(workerEnv.bitmapCalls.length).toBe(bitmapsBeforeCollapse);
    const lastWorkerView = workerEnv.workerGlLog.uView[workerEnv.workerGlLog.uView.length - 1]!;
    expect(lastWorkerView[0]).toBeCloseTo(0, 4);
    expect(lastWorkerView[2]).toBeCloseTo(1, 4);
    workerEnv.hook.unmount();
  });

  test('washi, eclipse, and monolith shaders use agFragCoord() for unified viewport coordinates', () => {
    const washiHook = fs.readFileSync(path.join(THEMES_DIR, 'washi', 'hook.js'), 'utf8');
    const eclipseHook = fs.readFileSync(path.join(THEMES_DIR, 'eclipse', 'hook.js'), 'utf8');
    const monolithHook = fs.readFileSync(path.join(THEMES_DIR, 'monolith', 'hook.js'), 'utf8');

    expect(washiHook).toContain('P=agFragCoord()/uDpr');
    expect(washiHook).toContain('h22(floor(agFragCoord()))');
    expect(eclipseHook).toContain('P = agFragCoord() / uDpr');
    expect(eclipseHook).toContain('P = agFragCoord() / max(uDpr, 1.0)');
    expect(eclipseHook).toContain('var Fx = 0.255 * asp;');
    expect(monolithHook).toContain('vec2 scr=agFragCoord()/max(uDpr,1.0);');
  });
});
