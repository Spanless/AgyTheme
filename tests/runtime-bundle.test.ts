import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createSandbox, goBundle, readRuntimePart, sortedFiles, ROOT_DIR, RUNTIME_DIR, type Modules } from './helpers.ts';

const PLACEHOLDER = '})(__AG_BOOT_PAYLOAD__);';

describe('hand-assembled partial runtime bundles', () => {
  const scenarios: { name: string; parts: string[]; modules: Modules }[] = [
    {
      name: 'i18n-only',
      parts: ['00-head.js', '60-i18n-engine.js', '90-tail.js'],
      modules: { theme: false, i18n: true, metrics: false, deadlockHealer: false, zoomShortcuts: false }
    },
    {
      name: 'theme-only',
      parts: ['00-head.js', '20-theme-sync.js', '90-tail.js'],
      modules: { theme: true, i18n: false, metrics: false, deadlockHealer: false, zoomShortcuts: false }
    },
    {
      name: 'metrics-only',
      parts: ['00-head.js', '30-antigravity-probe.js', '40-status-machine.js', '45-telemetry-render.js', '50-telemetry-ui.js', '90-tail.js'],
      modules: { theme: false, i18n: false, metrics: true, deadlockHealer: false, zoomShortcuts: false }
    }
  ];

  for (const sc of scenarios) {
    test(`${sc.name} boots and mounts #agytheme-style`, () => {
      const boot = {
        version: '1.0.0-test',
        platform: 'darwin',
        enabled: true,
        preset: 'light',
        cssText: sc.modules.theme ? 'body { color: #000; }' : '',
        customCss: '',
        themeVars: {},
        i18nDict: sc.modules.i18n ? { Settings: '设置' } : {},
        modules: sc.modules,
        selectors: {},
        userConfig: { modules: sc.modules },
        customJs: ''
      };
      const sandbox = createSandbox({ __AG_BOOT_PAYLOAD__: boot });
      const code = sc.parts.map(readRuntimePart).join('\n');
      vm.runInContext(`const __AG_BOOT_PAYLOAD__ = globalThis.__AG_BOOT_PAYLOAD__;\n${code}`, sandbox);
      expect(sandbox.__ag_patch_version).toBe('1.0.0-test');
      const mounted = sandbox.headChildren.find((el) => el.id === 'agytheme-style');
      expect(mounted?.textContent.length ?? 0).toBeGreaterThan(0);
      expect(sandbox.docAttrs.get('data-ag-preset')).toBe(sc.modules.theme ? 'light' : undefined);
    });
  }
});

describe('Go agytheme bundle output', () => {
  const runScript = (script: string) => {
    const sandbox = createSandbox();
    vm.runInContext(script, sandbox);
    return sandbox;
  };

  test('full bundle replaces the placeholder, parses and boots', () => {
    const rep = goBundle({ config: { preset: 'dark' } });
    expect(rep.script).not.toContain(PLACEHOLDER);
    expect(rep.preset).toBe('dark');
    expect(rep.patchVersion).toMatch(/^\d+\.\d+\.\d+.*-stable-[0-9a-f]{8}$/);
    const sandbox = runScript(rep.script);
    expect(sandbox.__ag_patch_version).toBe(rep.patchVersion);
    expect(rep.script).toContain('"preset":"dark"');
    expect(sandbox.docAttrs.get('data-ag-preset')).toMatch(/^(light|dark)$/);
    const css = sandbox.headChildren.find((el) => el.id === 'agytheme-style')?.textContent ?? '';
    expect(css).toContain('.ag-lm-ring-arc');
  });

  const gated: { name: string; features: Record<string, boolean>; on: string[]; off: string[] }[] = [
    { name: 'i18n only', features: { theme: false, i18n: true, metrics: false, fixes: false }, on: ['i18n'], off: ['theme', 'metrics', 'deadlockHealer', 'zoomShortcuts'] },
    { name: 'theme only', features: { theme: true, i18n: false, metrics: false, fixes: false }, on: ['theme'], off: ['i18n', 'metrics', 'deadlockHealer'] },
    { name: 'metrics only', features: { theme: false, i18n: false, metrics: true, fixes: false }, on: ['metrics'], off: ['theme', 'i18n', 'zoomShortcuts'] },
    { name: 'without fixes', features: { theme: true, i18n: true, metrics: true, fixes: false }, on: ['theme', 'i18n', 'metrics'], off: ['deadlockHealer', 'zoomShortcuts'] }
  ];

  for (const g of gated) {
    test(`feature-gated bundle (${g.name}) drops uninstalled modules and still boots`, () => {
      const rep = goBundle({ state: { version: '0.1.0', features: g.features }, config: { modules: { theme: true, i18n: true, metrics: true } } });
      for (const m of g.on) expect(rep.modules[m]).toBe(true);
      for (const m of g.off) expect(rep.modules[m]).toBe(false);
      const sandbox = runScript(rep.script);
      expect(sandbox.__ag_patch_version).toBe(rep.patchVersion);
      expect(sandbox.docAttrs.get('data-ag-preset')).toBe(g.features.theme ? 'light' : undefined);
    });
  }

  test('safe mode ignores user config', () => {
    const rep = goBundle({ config: { enabled: false, preset: 'dark' }, safeMode: true });
    expect(rep.enabled).toBe(true);
    expect(rep.preset).toBe('light');
    expect(runScript(rep.script).__ag_patch_version).toBe(rep.patchVersion);
  });
});

test('all runtime parts concatenate into syntactically valid JS', () => {
  const js = sortedFiles(RUNTIME_DIR, '.js').map(readRuntimePart).join('\n');
  expect(() => new vm.Script('const __AG_BOOT_PAYLOAD__ = {};\n' + js, { filename: 'runtime-bundle.js' })).not.toThrow();
  expect(js.split(PLACEHOLDER).length - 1).toBe(1);
});

test('idle unstarted conversation hides the pill instead of showing 就绪', () => {
  const parts = ['00-head.js', '30-antigravity-probe.js', '40-status-machine.js', '45-telemetry-render.js', '50-telemetry-ui.js', '90-tail.js'];
  const boot = {
    version: '1.0.0-test',
    platform: 'darwin',
    enabled: true,
    preset: 'light',
    cssText: '',
    customCss: '',
    themeVars: {},
    i18nDict: {},
    modules: { theme: false, i18n: false, metrics: true, deadlockHealer: false, zoomShortcuts: false },
    selectors: {},
    userConfig: {},
    customJs: ''
  };
  const createdIds: string[] = [];
  const rowAttrs = new Map<string, string>();
  const leftGroup = {
    children: [] as unknown[],
    contains: () => true,
    appendChild(el: unknown) {
      this.children.push(el);
    },
    getBoundingClientRect: () => ({ width: 120, height: 24, top: 0, left: 0 })
  };
  const rightGroup = {
    getBoundingClientRect: () => ({ width: 80, height: 24, top: 0, left: 0 })
  };
  const row = {
    children: [leftGroup, rightGroup],
    firstElementChild: leftGroup,
    lastElementChild: rightGroup,
    parentElement: null,
    setAttribute: (k: string, v: string) => rowAttrs.set(k, v),
    hasAttribute: (k: string) => rowAttrs.has(k),
    removeAttribute: (k: string) => rowAttrs.delete(k)
  };
  const modelTrigger = { parentElement: row };
  const inputBox = {
    id: 'antigravity.agentSidePanelInputBox',
    closest: () => null,
    contains: () => false,
    querySelector: (sel: string) => (sel.includes('model-selector-trigger') ? modelTrigger : null),
    getBoundingClientRect: () => ({ width: 600, height: 80, top: 500, left: 0 })
  };
  const sandbox = createSandbox({ __AG_BOOT_PAYLOAD__: boot });
  const origCreate = sandbox.document.createElement.bind(sandbox.document);
  sandbox.document.createElement = (tag: string) => {
    const el = origCreate(tag);
    Object.defineProperty(el, 'id', {
      get: () => el._id || '',
      set: (v: string) => {
        el._id = v;
        if (v) createdIds.push(v);
      }
    });
    return el;
  };
  sandbox.document.querySelectorAll = (sel: string) =>
    sel.includes('antigravity.agentSidePanelInputBox') ? [inputBox] : [];
  sandbox.document.getElementById = (id: string) =>
    id === 'antigravity.agentSidePanelInputBox' ? inputBox : sandbox.headChildren.find((el: { id: string }) => el.id === id) || null;

  const code = parts.map(readRuntimePart).join('\n');
  vm.runInContext(`const __AG_BOOT_PAYLOAD__ = globalThis.__AG_BOOT_PAYLOAD__;\n${code}`, sandbox);
  const snap = sandbox.__ag_refresh_wait_ui();
  expect(snap.visualState).toBe('idle');
  expect(createdIds).not.toContain('ag-live-metrics-pill');
  expect(rowAttrs.has('data-ag-row-mode')).toBe(false);
  expect(readRuntimePart('50-telemetry-ui.js')).not.toContain("'就绪'");
});

test('telemetry pill recovers from bottom mode when composer widens after metrics update', () => {
  const parts = ['00-head.js', '30-antigravity-probe.js', '40-status-machine.js', '45-telemetry-render.js', '50-telemetry-ui.js', '90-tail.js'];
  const boot = {
    version: '1.0.0-test',
    platform: 'darwin',
    enabled: true,
    preset: 'dark',
    cssText: '',
    customCss: '',
    themeVars: {},
    i18nDict: {},
    modules: { theme: false, i18n: false, metrics: true, deadlockHealer: false, zoomShortcuts: false },
    selectors: {},
    userConfig: {},
    customJs: ''
  };

  type NodeLike = {
    tagName: string;
    id: string;
    className: string;
    textContent: string;
    innerHTML: string;
    parentElement: NodeLike | null;
    parentNode: NodeLike | null;
    children: NodeLike[];
    attrs: Map<string, string>;
    style: Record<string, string>;
    isConnected: boolean;
    classList: { contains: (cls: string) => boolean };
    setAttribute: (k: string, v: string) => void;
    getAttribute: (k: string) => string | null;
    removeAttribute: (k: string) => void;
    hasAttribute: (k: string) => boolean;
    addEventListener: () => void;
    closest: (sel: string) => NodeLike | null;
    contains: (el: NodeLike) => boolean;
    querySelector: (sel: string) => NodeLike | null;
    querySelectorAll: (sel: string) => NodeLike[];
    insertBefore: (child: NodeLike, ref: NodeLike | null) => NodeLike;
    appendChild: (child: NodeLike) => NodeLike;
    remove: () => void;
    cloneNode: () => NodeLike;
    getBoundingClientRect: () => { width: number; height: number; top: number; left: number };
    nextElementSibling: NodeLike | null;
    nextSibling: NodeLike | null;
    __agRaw?: string;
    _innerSpanBody?: NodeLike;
    _innerSpanState?: NodeLike;
    _innerSpanRing?: NodeLike;
    _innerSpanText?: NodeLike;
  };

  const elementsById = new Map<string, NodeLike>();
  const fitIntrinsicWidths: Record<string, number> = { full: 240, short: 190, units: 140, min: 84 };
  let rowWidth = 360;
  const roState: { cb: (() => void) | null } = { cb: null };

  const makeEl = (tag: string, fixedWidth?: number): NodeLike => {
    const attrs = new Map<string, string>();
    const el: NodeLike = {
      tagName: tag.toUpperCase(),
      id: '',
      className: '',
      textContent: '',
      innerHTML: '',
      parentElement: null,
      parentNode: null,
      children: [],
      attrs,
      style: {},
      isConnected: true,
      classList: {
        contains: (cls: string) => el.className.split(/\s+/).includes(cls)
      },
      setAttribute(k: string, v: string) {
        attrs.set(k, v);
      },
      getAttribute(k: string) {
        return attrs.get(k) ?? null;
      },
      removeAttribute(k: string) {
        attrs.delete(k);
      },
      hasAttribute(k: string) {
        return attrs.has(k);
      },
      addEventListener() {},
      closest: () => null,
      contains(target: NodeLike) {
        return target === el || el.children.some((c) => c.contains(target));
      },
      querySelector(sel: string) {
        if (sel === '.ag-lm-body') return el._innerSpanBody ?? null;
        if (sel === '.ag-lm-state') return el._innerSpanState ?? null;
        if (sel === '.ag-lm-ring-btn') return el._innerSpanRing ?? null;
        if (sel === '.ag-live-metrics-text') return el._innerSpanText ?? null;
        return null;
      },
      querySelectorAll(sel: string) {
        const out: NodeLike[] = [];
        const walk = (node: NodeLike) => {
          if (sel === '[data-ag-row-mode]' && node.hasAttribute('data-ag-row-mode')) out.push(node);
          node.children.forEach(walk);
        };
        walk(el);
        return out;
      },
      insertBefore(child: NodeLike, ref: NodeLike | null) {
        if (child.parentElement) child.remove();
        const idx = ref ? el.children.indexOf(ref) : -1;
        if (idx >= 0) el.children.splice(idx, 0, child);
        else el.children.push(child);
        child.parentElement = el;
        child.parentNode = el;
        child.isConnected = true;
        return child;
      },
      appendChild(child: NodeLike) {
        return el.insertBefore(child, null);
      },
      remove() {
        if (el.parentElement) {
          const idx = el.parentElement.children.indexOf(el);
          if (idx >= 0) el.parentElement.children.splice(idx, 1);
        }
        el.parentElement = null;
        el.parentNode = null;
        el.isConnected = false;
      },
      cloneNode() {
        const copy = makeEl(el.tagName);
        copy.className = el.className;
        el.attrs.forEach((v, k) => copy.attrs.set(k, v));
        copy.getBoundingClientRect = () => {
          // Simulates CSS rule: [data-ag-row-mode="bottom"] { width: calc(100% - 8px) !important; }
          const hasBottomCssWidth =
            copy.getAttribute('data-ag-row-mode') === 'bottom' &&
            !String(copy.style.cssText || '').includes('width:auto');
          const fit = copy.getAttribute('data-ag-fit') || 'full';
          return { width: hasBottomCssWidth ? 1432 : (fitIntrinsicWidths[fit] ?? 240), height: 22, top: 0, left: 0 };
        };
        return copy;
      },
      getBoundingClientRect: () => ({ width: fixedWidth ?? 0, height: 24, top: 0, left: 0 }),
      get nextElementSibling() {
        if (!el.parentElement) return null;
        const idx = el.parentElement.children.indexOf(el);
        return idx >= 0 ? el.parentElement.children[idx + 1] ?? null : null;
      },
      get nextSibling() {
        return el.nextElementSibling;
      }
    };
    Object.defineProperty(el, 'id', {
      get: () => el.attrs.get('id') || '',
      set: (v: string) => {
        const prev = el.attrs.get('id');
        if (prev) elementsById.delete(prev);
        if (v) {
          el.attrs.set('id', v);
          elementsById.set(v, el);
        } else {
          el.attrs.delete('id');
        }
      }
    });
    return el;
  };

  const leftChild = makeEl('button', 170);
  const rightChild = makeEl('button', 140);
  const leftGroup = makeEl('div');
  leftGroup.appendChild(leftChild);
  const rightGroup = makeEl('div');
  rightGroup.appendChild(rightChild);

  const row = makeEl('div');
  row.className = 'agy-composer-footer';
  row.appendChild(leftGroup);
  row.appendChild(rightGroup);
  row.getBoundingClientRect = () => ({ width: rowWidth, height: 28, top: 500, left: 0 });

  const inputBox = makeEl('div');
  inputBox.id = 'antigravity.agentSidePanelInputBox';
  inputBox.appendChild(row);
  inputBox.getBoundingClientRect = () => ({ width: rowWidth, height: 80, top: 460, left: 0 });
  const modelTrigger = leftChild;
  modelTrigger.closest = (sel: string) => (sel === '.agy-composer-footer' ? row : null);
  inputBox.querySelector = (sel: string) => (sel.includes('model-selector-trigger') ? modelTrigger : null);

  const cid = '11111111-2222-3333-4444-555555555555';
  const sandbox = createSandbox({
    __AG_BOOT_PAYLOAD__: boot,
    location: { pathname: `/c/${cid}`, href: `http://127.0.0.1/c/${cid}`, search: '' },
    getComputedStyle: () => ({ display: 'flex', flexDirection: 'row', columnGap: '0px', paddingLeft: '0px', paddingRight: '0px', flexGrow: '0' }),
    requestAnimationFrame: (cb: () => void) => {
      cb();
      return 1;
    },
    cancelAnimationFrame: () => {},
    ResizeObserver: class {
      constructor(cb: () => void) {
        roState.cb = cb;
      }
      observe() {}
      disconnect() {}
    }
  });

  const bodyEl = makeEl('body');
  sandbox.document.body = bodyEl;
  const origCreate = sandbox.document.createElement.bind(sandbox.document);
  sandbox.document.createElement = (tag: string) => {
    if (tag.toLowerCase() === 'div') {
      const el = makeEl('div');
      el._innerSpanBody = makeEl('span');
      el._innerSpanState = makeEl('span');
      el._innerSpanRing = makeEl('span');
      el._innerSpanText = makeEl('span');
      return el;
    }
    return origCreate(tag);
  };
  sandbox.document.querySelectorAll = (sel: string) =>
    sel.includes('antigravity.agentSidePanelInputBox') ? [inputBox] : [];
  sandbox.document.getElementById = (id: string) =>
    elementsById.get(id) || sandbox.headChildren.find((el: { id: string }) => el.id === id) || null;

  const code = parts.map(readRuntimePart).join('\n');
  vm.runInContext(`const __AG_BOOT_PAYLOAD__ = globalThis.__AG_BOOT_PAYLOAD__;\n${code}`, sandbox);

  const makePayload = (hit: number) => ({
    cid,
    hasData: true,
    view: {
      cacheMode: 'session',
      last: { ttft: 1.2, tps: 97, hit, out: 1500 },
      session: { hit, ttftMed: 1.1 },
      ctx: { used: 76000, limit: 512000, pct: 15, level: 'ok', cached: 60000, fresh: 16000 }
    }
  });

  // 1. Narrow row forces pill into bottom mode.
  sandbox.__ag_render_metrics(makePayload(86));
  const pill = elementsById.get('ag-live-metrics-pill');
  expect(pill?.getAttribute('data-ag-row-mode')).toBe('bottom');

  // 2. Metrics update while in bottom mode triggers probe re-measurement.
  sandbox.__ag_render_metrics(makePayload(87));

  // 3. Widening the composer should restore pill back to middle/full instead of staying latched at bottom/min.
  rowWidth = 760;
  expect(roState.cb).not.toBeNull();
  roState.cb!();
  expect(pill?.getAttribute('data-ag-row-mode')).toBe('middle');
  expect(pill?.getAttribute('data-ag-fit')).toBe('full');
  expect(pill?.parentElement).toBe(row);
});

describe('runtime theme pack hot-switching, hook lifecycle, and postMessage bridge', () => {
  function makeMultiThemeCoreDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-core-themes-'));
    const cp = (srcRel: string, dstRel = srcRel) => {
      const dst = path.join(dir, dstRel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(path.join(ROOT_DIR, 'core', srcRel), dst);
    };
    cp('styles/00-base.css');
    cp('runtime/00-head.js');
    cp('runtime/20-theme-sync.js');
    cp('runtime/90-tail.js');
    const write = (rel: string, content: string) => {
      const dst = path.join(dir, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.writeFileSync(dst, content, 'utf8');
    };
    write(
      'themes/washi/theme.json',
      JSON.stringify({
        id: 'washi',
        name: '宣纸朱砂',
        subtitle: '宋瓷宣纸',
        description: 'test washi',
        order: 1,
        version: '1.0.0',
        accent: { dark: '#C64635', light: '#B83B2A' },
        swatches: { dark: ['#141311'], light: ['#F6F1E7'] }
      })
    );
    write('themes/washi/base.css', 'html[data-ag-theme="washi"] { --washi-only: 1; }');
    write(
      'themes/washi/hook.js',
      `return {
        mount() { window.__hookLog.push('mount:washi:' + ctx.mode); },
        update(m) { window.__hookLog.push('update:washi:' + m); },
        unmount() { window.__hookLog.push('unmount:washi'); }
      };`
    );
    write(
      'themes/classic/theme.json',
      JSON.stringify({
        id: 'classic',
        name: '原生纯净',
        subtitle: '克制中性',
        description: 'test classic',
        order: 4,
        version: '1.0.0',
        accent: { dark: '#4C8DFF', light: '#2B7FFF' },
        swatches: { dark: ['#141416'], light: ['#F3F4F6'] }
      })
    );
    write('themes/classic/base.css', 'html[data-ag-theme="classic"] { --classic-only: 1; }');
    write(
      'themes/classic/hook.js',
      `return {
        mount() { window.__hookLog.push('mount:classic:' + ctx.mode); },
        update(m) { window.__hookLog.push('update:classic:' + m); },
        unmount() { window.__hookLog.push('unmount:classic'); }
      };`
    );
    return dir;
  }

  test('injects only active theme CSS in exact head order, runs hook lifecycle cleanly, and stays idempotent on re-injection', () => {
    const coreDir = makeMultiThemeCoreDir();
    try {
      const rep = goBundle({
        coreDir,
        config: {
          theme: 'washi',
          themeVars: { '--ag-accent': '#123456' },
          modules: { theme: true, i18n: false, metrics: false, customCss: true }
        }
      });
      const hookLog: string[] = [];
      let isDark = false;
      const sandbox = createSandbox({ __hookLog: hookLog });
      sandbox.document.body.classList.contains = (cls: string) => isDark && cls === 'dark';

      vm.runInContext(rep.script, sandbox);

      expect(sandbox.docAttrs.get('data-ag-theme')).toBe('washi');
      expect(sandbox.docAttrs.get('data-ag-theme-mode')).toBe('light');
      const ids = sandbox.headChildren.map((el) => el.id);
      expect(ids).toEqual(['agytheme-style', 'ag-theme-pack', 'ag-user-theme-vars']);
      const packStyle = sandbox.headChildren.find((el) => el.id === 'ag-theme-pack');
      expect(packStyle?.textContent).toContain('--washi-only');
      expect(packStyle?.textContent).not.toContain('--classic-only');
      expect(hookLog).toEqual(['mount:washi:light']);

      // Re-injecting the same theme+mode must not unmount/remount or flicker.
      vm.runInContext(rep.script, sandbox);
      expect(hookLog).toEqual(['mount:washi:light']);

      // Flipping host light -> dark calls update('dark') without remounting.
      isDark = true;
      sandbox.__ag_sync_preset_fn();
      expect(sandbox.docAttrs.get('data-ag-theme-mode')).toBe('dark');
      expect(hookLog).toEqual(['mount:washi:light', 'update:washi:dark']);

      // Hot-switching to classic cleanly unmounts washi, swaps CSS with zero bleed, and mounts classic.
      expect(sandbox.__ag_apply_theme('classic')).toBe('classic');
      expect(sandbox.docAttrs.get('data-ag-theme')).toBe('classic');
      expect(packStyle?.textContent).toContain('--classic-only');
      expect(packStyle?.textContent).not.toContain('--washi-only');
      expect(hookLog).toEqual(['mount:washi:light', 'update:washi:dark', 'unmount:washi', 'mount:classic:dark']);
      expect(sandbox.__ag_get_themes().map((t: { id: string }) => t.id)).toEqual(['washi', 'classic']);

      // Disabling cleanly unmounts active hook and strips #ag-theme-pack + data-ag-theme.
      const disabledRep = goBundle({ coreDir, config: { enabled: false } });
      vm.runInContext(disabledRep.script, sandbox);
      expect(hookLog).toEqual(['mount:washi:light', 'update:washi:dark', 'unmount:washi', 'mount:classic:dark', 'unmount:classic']);
      expect(sandbox.docAttrs.has('data-ag-theme')).toBe(false);
      expect(sandbox.headChildren.find((el) => el.id === 'ag-theme-pack')).toBeUndefined();
    } finally {
      fs.rmSync(coreDir, { recursive: true, force: true });
    }
  });

  test('postMessage bridge serves agytheme:ready, applies agytheme:select-theme, forwards agytheme:open-studio, and ignores unknown sources', () => {
    const coreDir = makeMultiThemeCoreDir();
    try {
      const rep = goBundle({ coreDir, config: { theme: 'washi', modules: { theme: true, i18n: false, metrics: false } } });
      const posted: unknown[] = [];
      const studioWin = { postMessage: (msg: unknown) => posted.push(msg) };
      const studioIframe = { id: 'ag-studio-iframe', contentWindow: studioWin };
      const openEvents: unknown[] = [];

      const sandbox = createSandbox({ __hookLog: [] });
      const origGetById = sandbox.document.getElementById.bind(sandbox.document);
      sandbox.document.getElementById = (id: string) => (id === 'ag-studio-iframe' ? studioIframe : origGetById(id));
      sandbox.addEventListener('agytheme:open-studio', (ev: unknown) => openEvents.push(ev));

      vm.runInContext(rep.script, sandbox);

      // Initial boot immediately syncs any already-mounted Studio iframe.
      expect(posted).toHaveLength(1);
      expect(posted[0]).toMatchObject({ type: 'agytheme:theme', theme: 'washi', mode: 'light' });
      posted.length = 0;

      // Untrusted source is ignored.
      sandbox.dispatchEvent({ type: 'message', source: { postMessage() {} }, data: { type: 'agytheme:select-theme', theme: 'classic' } });
      expect(sandbox.docAttrs.get('data-ag-theme')).toBe('washi');

      // Studio iframe agytheme:ready gets current active theme CSS.
      sandbox.dispatchEvent({ type: 'message', source: studioWin, data: { type: 'agytheme:ready' } });
      expect(posted).toHaveLength(1);
      expect(posted[0]).toMatchObject({ type: 'agytheme:theme', theme: 'washi', mode: 'light' });
      expect((posted[0] as { css: string }).css).toContain('--washi-only');

      // Studio iframe agytheme:select-theme switches instantly and broadcasts updated CSS.
      sandbox.dispatchEvent({ type: 'message', source: studioWin, data: { type: 'agytheme:select-theme', theme: 'classic' } });
      expect(sandbox.docAttrs.get('data-ag-theme')).toBe('classic');
      expect(posted[posted.length - 1]).toMatchObject({ type: 'agytheme:theme', theme: 'classic', mode: 'light' });
      expect((posted[posted.length - 1] as { css: string }).css).toContain('--classic-only');

      // Aux pane / studio agytheme:open-studio dispatches host window custom event.
      sandbox.dispatchEvent({ type: 'message', source: studioWin, data: { type: 'agytheme:open-studio' } });
      expect(openEvents).toHaveLength(1);
    } finally {
      fs.rmSync(coreDir, { recursive: true, force: true });
    }
  });

  test('22-icon-tagger tags semantic SVGs without mutating children, skips chevrons/markdown, and cleans up on disable', () => {
    type MiniEl = {
      tagName: string;
      attrs: Map<string, string>;
      textContent: string;
      parentNode: MiniEl | null;
      children: MiniEl[];
      getAttribute: (k: string) => string | null;
      setAttribute: (k: string, v: string) => void;
      removeAttribute: (k: string) => void;
      hasAttribute: (k: string) => boolean;
      matches: (sel: string) => boolean;
      closest: (sel: string) => MiniEl | null;
      querySelectorAll: (sel: string) => MiniEl[];
    };

    const matchSingle = (el: MiniEl, sel: string): boolean => {
      const s = sel.trim();
      if (!s) return false;
      if (s === 'svg') return el.tagName === 'SVG';
      if (s === 'svg[data-ag-icon]') return el.tagName === 'SVG' && el.attrs.has('data-ag-icon');
      if (s.startsWith('#')) {
        const id = s.slice(1).replace(/\\\./g, '.');
        return el.attrs.get('id') === id;
      }
      if (s.startsWith('.')) {
        const cls = (el.attrs.get('class') || '').split(/\s+/);
        return cls.includes(s.slice(1));
      }
      const attrEq = s.match(/^([a-z0-9_-]*)\[([a-z0-9_-]+)="([^"]*)"\]$/i);
      if (attrEq) {
        if (attrEq[1] && el.tagName !== attrEq[1].toUpperCase()) return false;
        return el.attrs.get(attrEq[2]!) === attrEq[3];
      }
      const attrHas = s.match(/^\[([a-z0-9_-]+)\]$/i);
      if (attrHas) return el.attrs.has(attrHas[1]!);
      return el.tagName === s.toUpperCase();
    };

    const mk = (tag: string, attrs: Record<string, string> = {}, text = '', children: MiniEl[] = []): MiniEl => {
      const map = new Map(Object.entries(attrs));
      const node: MiniEl = {
        tagName: tag.toUpperCase(),
        attrs: map,
        textContent: text,
        parentNode: null,
        children,
        getAttribute: (k) => map.get(k) ?? null,
        setAttribute: (k, v) => {
          map.set(k, String(v));
        },
        removeAttribute: (k) => {
          map.delete(k);
        },
        hasAttribute: (k) => map.has(k),
        matches: (sel) => sel.split(',').some((part) => matchSingle(node, part)),
        closest: (sel) => {
          let cur: MiniEl | null = node;
          while (cur) {
            if (cur.matches(sel)) return cur;
            cur = cur.parentNode;
          }
          return null;
        },
        querySelectorAll: (sel) => {
          const out: MiniEl[] = [];
          const walk = (n: MiniEl) => {
            for (const c of n.children) {
              if (c.matches(sel)) out.push(c);
              walk(c);
            }
          };
          walk(node);
          return out;
        }
      };
      for (const c of children) c.parentNode = node;
      return node;
    };

    const studioSvg = mk('svg');
    const studioBtn = mk('button', { id: 'ag-sidebar-studio-btn' }, 'AgyTheme', [studioSvg]);
    const autoSvg = mk('svg');
    const autoLink = mk('a', { href: '/automations' }, '自动化任务', [autoSvg]);
    const settingsSvg = mk('svg');
    const settingsBtn = mk('button', { 'data-testid': 'settings-button' }, '系统设置', [settingsSvg]);
    const sidebar = mk('aside', { class: 'bg-sidebar' }, '', [studioBtn, autoLink, settingsBtn]);

    const localSvg = mk('svg');
    const chevronSvg = mk('svg', { class: 'lucide lucide-chevron-down' });
    const locBtn = mk('button', { 'data-testid': 'location-selector-trigger' }, '本机', [localSvg, chevronSvg]);
    const shieldSvg = mk('svg');
    const permBtn = mk('button', { 'data-testid': 'permissions-selector-trigger' }, '自动判断', [shieldSvg]);
    const composer = mk('div', { id: 'antigravity.agentSidePanelInputBox' }, '', [locBtn, permBtn]);

    const dockSvg = mk('svg');
    const dockBtn = mk('button', { id: 'ag-telemetry-dock-btn' }, '', [dockSvg]);
    const heroSvg = mk('svg');
    const hero = mk('div', { 'data-testid': 'home-greeting' }, '', [heroSvg]);
    const mdSvg = mk('svg');
    const md = mk('div', { 'data-markdown-root': 'true' }, '', [mdSvg]);

    const rootTree = mk('div', {}, '', [sidebar, composer, dockBtn, hero, md]);
    const partCode = [
      readRuntimePart('00-head.js'),
      readRuntimePart('22-icon-tagger.js'),
      readRuntimePart('90-tail.js')
    ].join('\n');

    const sandbox = createSandbox();
    sandbox.document.querySelectorAll = (sel: string) => rootTree.querySelectorAll(sel);

    vm.runInContext(
      `${partCode.replace('__AG_BOOT_PAYLOAD__', JSON.stringify({ enabled: true, modules: { theme: true } }))}`,
      sandbox
    );

    expect(studioSvg.getAttribute('data-ag-icon')).toBe('studio');
    expect(autoSvg.getAttribute('data-ag-icon')).toBe('automation');
    expect(settingsSvg.getAttribute('data-ag-icon')).toBe('settings');
    expect(localSvg.getAttribute('data-ag-icon')).toBe('local');
    expect(chevronSvg.getAttribute('data-ag-icon')).toBeNull();
    expect(shieldSvg.getAttribute('data-ag-icon')).toBe('shield');
    expect(dockSvg.getAttribute('data-ag-icon')).toBe('telemetry');
    expect(heroSvg.getAttribute('data-ag-icon')).toBe('hero-logo');
    expect(mdSvg.getAttribute('data-ag-icon')).toBeNull();
    // Strict React safety: zero children mutated on any tagged SVG.
    expect(studioSvg.children).toHaveLength(0);
    expect(localSvg.children).toHaveLength(0);

    // Disabling theme cleans up all data-ag-icon attributes cleanly.
    vm.runInContext(
      `${partCode.replace('__AG_BOOT_PAYLOAD__', JSON.stringify({ enabled: true, modules: { theme: false } }))}`,
      sandbox
    );
    expect(studioSvg.getAttribute('data-ag-icon')).toBeNull();
    expect(localSvg.getAttribute('data-ag-icon')).toBeNull();
    expect(heroSvg.getAttribute('data-ag-icon')).toBeNull();
  });
});
