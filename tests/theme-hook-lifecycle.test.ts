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

describe('theme hook hot-reinject recovery & live dynamic canvas backgrounds', () => {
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

  for (const themeId of ['eclipse', 'monolith', 'washi'] as const) {
    test(`${themeId} hook mounts behind-UI dynamic canvas, renders frames, respects reduced-motion, and cleans up on unmount`, () => {
      const hookSrc = fs.readFileSync(path.join(THEMES_DIR, themeId, 'hook.js'), 'utf8');
      const rootProps = new Map<string, string>();
      const mainChildren: FakeNode[] = [];
      const bodyChildren: FakeNode[] = [];
      let drawCalls = 0;
      let drawImageCalls = 0;
      const toDataUrlFormats: string[] = [];
      let cancelCount = 0;
      let reducedMotion = false;
      let nextRafId = 1;
      const queuedRafs: Array<{ id: number; cb: (ts: number) => void }> = [];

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
        getBoundingClientRect: () => { left: number; top: number; right: number; bottom: number; width: number; height: number };
        closest: (sel: string) => FakeNode | null;
        querySelector: (sel: string) => FakeNode | null;
        querySelectorAll: (sel: string) => FakeNode[];
        getContext?: (kind: string) => unknown;
        toDataURL?: (mime?: string, quality?: number) => string;
      };

      const makeCanvasCtx = () => {
        const grad = { addColorStop() {} };
        return {
          save() {},
          restore() {},
          scale() {},
          translate() {},
          rotate() {},
          setTransform() {},
          clearRect() { drawCalls++; },
          fillRect() { drawCalls++; },
          drawImage() { drawImageCalls++; drawCalls++; },
          beginPath() {},
          closePath() {},
          moveTo() {},
          lineTo() {},
          quadraticCurveTo() {},
          bezierCurveTo() {},
          arc() { drawCalls++; },
          ellipse() { drawCalls++; },
          fill() { drawCalls++; },
          stroke() { drawCalls++; },
          clip() {},
          createLinearGradient: () => grad,
          createRadialGradient: () => grad,
          setLineDash() {},
          fillStyle: '',
          strokeStyle: '',
          lineWidth: 1,
          lineCap: 'butt',
          lineJoin: 'miter',
          globalAlpha: 1,
          globalCompositeOperation: 'source-over',
          shadowColor: '',
          shadowBlur: 0,
          shadowOffsetX: 0,
          shadowOffsetY: 0
        };
      };

      const makeNode = (tag: string, attrs: Record<string, string> = {}, rect = { left: 0, top: 0, width: 1200, height: 800 }): FakeNode => {
        const attrMap = new Map(Object.entries(attrs));
        const styleProps = new Map<string, string>();
        const styleObj = {
          setProperty: (k: string, v: string) => styleProps.set(k, v),
          removeProperty: (k: string) => styleProps.delete(k),
          getPropertyValue: (k: string) => styleProps.get(k) || ''
        } as FakeNode['style'];
        const node: FakeNode = {
          nodeType: 1,
          tagName: tag.toUpperCase(),
          id: attrs.id || '',
          attrs: attrMap,
          style: styleObj,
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
          getBoundingClientRect: () => ({
            left: rect.left,
            top: rect.top,
            right: rect.left + rect.width,
            bottom: rect.top + rect.height,
            width: rect.width,
            height: rect.height
          }),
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
          node.getContext = () => makeCanvasCtx();
          node.toDataURL = (mime = 'image/png') => {
            toDataUrlFormats.push(mime);
            return `data:${mime};base64,iVBORw0KGgo=`;
          };
        }
        return node;
      };

      const mainEl = makeNode('div', { 'data-main-content-body': 'true' }, { left: 260, top: 40, width: 1200, height: 800 });
      mainEl.children = mainChildren;
      const homeGreeting = makeNode('div', { 'data-testid': 'home-greeting' }, { left: 660, top: 260, width: 380, height: 160 });
      mainEl.appendChild(homeGreeting);
      const bodyEl = makeNode('body');
      bodyEl.children = bodyChildren;
      bodyEl.appendChild(mainEl);

      const rootEl = {
        style: {
          setProperty: (k: string, v: string) => rootProps.set(k, v),
          removeProperty: (k: string) => rootProps.delete(k),
          getPropertyValue: (k: string) => rootProps.get(k) || ''
        },
        getAttribute: (k: string) => (k === 'data-ag-theme-mode' ? 'dark' : null),
        setAttribute() {},
        removeAttribute() {},
        ownerDocument: null as unknown
      };

      const mqlListeners: Array<() => void> = [];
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
          cancelCount++;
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

      const fakeDoc = {
        body: bodyEl,
        documentElement: rootEl,
        defaultView: fakeWindow,
        hidden: false,
        addEventListener() {},
        removeEventListener() {},
        createElement: (tag: string) => makeNode(tag),
        createElementNS: (_ns: string, tag: string) => makeNode(tag),
        getElementById: (id: string) =>
          mainEl.children.find((c) => c.id === id) || bodyEl.children.find((c) => c.id === id) || null,
        querySelector: (sel: string) => {
          if (sel.includes('home-greeting')) return homeGreeting;
          if (sel.includes('data-main-content-body')) return mainEl;
          return null;
        },
        querySelectorAll: (sel: string) => {
          if (sel.includes('home')) return [homeGreeting];
          if (sel.includes('data-ag-theme-node') || sel.includes('data-ag-monolith-layer')) {
            return mainEl.children.filter((c) => c.getAttribute('data-ag-scene-bg') === '1');
          }
          return [];
        }
      };
      rootEl.ownerDocument = fakeDoc;

      const ctxVm = vm.createContext({
        window: fakeWindow,
        document: fakeDoc,
        getComputedStyle: fakeWindow.getComputedStyle,
        requestAnimationFrame: fakeWindow.requestAnimationFrame,
        cancelAnimationFrame: fakeWindow.cancelAnimationFrame,
        setTimeout,
        clearTimeout,
        Date,
        Math,
        Object,
        Array,
        Number,
        String,
        Boolean,
        encodeURIComponent
      });
      const factory = vm.runInContext(`(function(ctx){\n${hookSrc}\n})`, ctxVm) as (c: unknown) => {
        mount: () => void;
        update: (m: string) => void;
        unmount: () => void;
      };
      const hook = factory({ id: themeId, mode: 'dark', root: rootEl, body: bodyEl, isPluginFrame: false });
      hook.mount();

      // Static baked home art (compact WebP) AND live behind-UI canvas direct drawImage blit must both be active on Home.
      expect(rootProps.get('--ag-home-art-bg') || '').toContain('url("data:image/webp');
      expect(toDataUrlFormats).toContain('image/webp');
      const liveCanvas = mainEl.children.find((c) => c.getAttribute('data-ag-scene-bg') === '1');
      expect(liveCanvas).toBeDefined();
      expect(liveCanvas?.tagName).toBe('CANVAS');
      expect(drawImageCalls).toBeGreaterThan(0);
      expect(drawCalls).toBeGreaterThan(0);

      // Stepping one queued animation frame paints cleanly and keeps animation alive.
      const beforeStep = drawCalls;
      const pending = queuedRafs.splice(0, queuedRafs.length);
      expect(pending.length).toBeGreaterThan(0);
      for (const item of pending) item.cb(1200);
      expect(drawCalls).toBeGreaterThan(beforeStep);

      // Enabling prefers-reduced-motion tears down the live canvas loop cleanly.
      reducedMotion = true;
      for (const fn of mqlListeners) fn();
      for (const item of queuedRafs.splice(0, queuedRafs.length)) item.cb(2400);
      expect(mainEl.children.find((c) => c.getAttribute('data-ag-scene-bg') === '1')).toBeUndefined();

      // Unmount clears art vars, cancels rAF, and leaves zero live canvas residue.
      reducedMotion = false;
      hook.update('light');
      for (const item of queuedRafs.splice(0, queuedRafs.length)) item.cb(3600);
      expect(mainEl.children.find((c) => c.getAttribute('data-ag-scene-bg') === '1')).toBeDefined();

      hook.unmount();
      expect(mainEl.children.find((c) => c.getAttribute('data-ag-scene-bg') === '1')).toBeUndefined();
      expect(rootProps.has('--ag-home-art-bg')).toBe(false);
      expect(cancelCount).toBeGreaterThan(0);
    });
  }
});
