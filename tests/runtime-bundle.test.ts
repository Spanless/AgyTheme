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
      expect(ids).toEqual(['agytheme-style', 'ag-theme-tokens', 'ag-theme-pack', 'ag-user-theme-vars']);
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

      // Switching to classic via fresh single-theme bundle cleanly unmounts washi, swaps CSS with zero bleed, and mounts classic.
      const classicRep = goBundle({
        coreDir,
        config: {
          theme: 'classic',
          themeVars: { '--ag-accent': '#123456' },
          modules: { theme: true, i18n: false, metrics: false, customCss: true }
        }
      });
      vm.runInContext(classicRep.script, sandbox);
      expect(sandbox.docAttrs.get('data-ag-theme')).toBe('classic');
      expect(packStyle?.textContent).toContain('--classic-only');
      expect(packStyle?.textContent).not.toContain('--washi-only');
      expect(hookLog).toEqual(['mount:washi:light', 'update:washi:dark', 'unmount:washi', 'mount:classic:dark']);
      expect(sandbox.__ag_get_themes().map((t: { id: string }) => t.id)).toEqual(['washi', 'classic']);

      // Disabling cleanly unmounts active hook and strips #ag-theme-tokens, #ag-theme-pack, data-ag-theme & data-ag-native-theme.
      const disabledRep = goBundle({ coreDir, config: { enabled: false } });
      vm.runInContext(disabledRep.script, sandbox);
      expect(hookLog).toEqual(['mount:washi:light', 'update:washi:dark', 'unmount:washi', 'mount:classic:dark', 'unmount:classic']);
      expect(sandbox.docAttrs.has('data-ag-theme')).toBe(false);
      expect(sandbox.docAttrs.has('data-ag-native-theme')).toBe(false);
      expect(sandbox.__ag_native_theme_active).toBe(false);
      expect(sandbox.headChildren.find((el) => el.id === 'ag-theme-tokens')).toBeUndefined();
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
      expect(posted[0]).toMatchObject({ type: 'agytheme:theme', theme: 'washi', mode: 'light', nativeYield: false });
      posted.length = 0;

      // Untrusted source is ignored.
      sandbox.dispatchEvent({ type: 'message', source: { postMessage() {} }, data: { type: 'agytheme:select-theme', theme: 'classic' } });
      expect(sandbox.docAttrs.get('data-ag-theme')).toBe('washi');

      // Studio iframe agytheme:ready gets current active theme CSS.
      sandbox.dispatchEvent({ type: 'message', source: studioWin, data: { type: 'agytheme:ready' } });
      expect(posted).toHaveLength(1);
      expect(posted[0]).toMatchObject({ type: 'agytheme:theme', theme: 'washi', mode: 'light', nativeYield: false });
      expect((posted[0] as { css: string }).css).toContain('--washi-only');

      // Studio iframe agytheme:select-theme updates active theme and broadcasts updated payload.
      sandbox.dispatchEvent({ type: 'message', source: studioWin, data: { type: 'agytheme:select-theme', theme: 'classic' } });
      expect(sandbox.docAttrs.get('data-ag-theme')).toBe('classic');
      expect(posted[posted.length - 1]).toMatchObject({ type: 'agytheme:theme', theme: 'classic', mode: 'light', nativeYield: false });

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

describe('Round 7 low-invasion runtime, native-first theme sync & zero-streaming observers', () => {
  const themeParts = () =>
    [
      readRuntimePart('00-head.js'),
      readRuntimePart('20-theme-sync.js'),
      readRuntimePart('90-tail.js')
    ]
      .join('\n')
      .replace('})(__AG_BOOT_PAYLOAD__);', '})(globalThis.__AG_BOOT_PAYLOAD__);');

  test('dual-layer #ag-theme-tokens + #ag-theme-pack cascade order, hot-switch, zero :has() in user vars, and legacy fallback', () => {
    const boot = {
      version: '7.0.0-test',
      platform: 'darwin',
      enabled: true,
      preset: 'light',
      theme: 'washi',
      themes: [
        { id: 'washi', name: '宣纸朱砂' },
        { id: 'classic', name: '原生纯净' }
      ],
      cssText: '/* base */',
      customCss: '/* user custom */',
      themeVars: {
        '--ag-accent': '#C64635',
        '--surface': '#FAF7F1',
        '--ag-dark-bg': '#0E0C0A'
      },
      themeTokensCss: {
        washi: 'html[data-ag-theme="washi"] { --washi-token: #FAF7F1; }',
        classic: 'html[data-ag-theme="classic"] { --classic-token: #F3F4F6; }'
      },
      themeCraftCss: {
        washi: 'html[data-ag-theme="washi"] .composer { --washi-craft: 1; }',
        classic: 'html[data-ag-theme="classic"] .composer { --classic-craft: 1; }'
      },
      themeCss: {
        washi: '/* combined washi */',
        classic: '/* combined classic */'
      },
      modules: { theme: true, i18n: false, metrics: false, customCss: true }
    };

    const sandbox = createSandbox({ __AG_BOOT_PAYLOAD__: boot });
    vm.runInContext(themeParts(), sandbox);

    const ids = sandbox.headChildren.map((el) => el.id);
    expect(ids).toEqual([
      'agytheme-style',
      'ag-theme-tokens',
      'ag-theme-pack',
      'ag-user-theme-vars',
      'ag-user-custom-style'
    ]);
    const tokensEl = sandbox.headChildren.find((el) => el.id === 'ag-theme-tokens');
    const packEl = sandbox.headChildren.find((el) => el.id === 'ag-theme-pack');
    const varsEl = sandbox.headChildren.find((el) => el.id === 'ag-user-theme-vars');
    expect(tokensEl?.textContent).toContain('--washi-token');
    expect(tokensEl?.textContent).not.toContain('--washi-craft');
    expect(packEl?.textContent).toContain('--washi-craft');
    expect(packEl?.textContent).not.toContain('--washi-token');
    expect(varsEl?.textContent).not.toContain(':has(');
    expect(varsEl?.textContent).toContain('data-ag-theme-mode="dark"');

    // Multi-theme in-memory hot-switch swaps both layers cleanly with zero bleed.
    expect(sandbox.__ag_apply_theme('classic')).toBe('classic');
    expect(tokensEl?.textContent).toContain('--classic-token');
    expect(tokensEl?.textContent).not.toContain('--washi-token');
    expect(packEl?.textContent).toContain('--classic-craft');
    expect(packEl?.textContent).not.toContain('--washi-craft');

    // Legacy fallback: when neither themeTokensCss nor themeCraftCss is present, #ag-theme-pack falls back to themeCss.
    const legacyBoot = {
      version: '7.0.0-legacy',
      platform: 'darwin',
      enabled: true,
      preset: 'light',
      theme: 'classic',
      themes: [{ id: 'classic', name: '原生纯净' }],
      cssText: '/* base */',
      themeCss: { classic: 'html[data-ag-theme="classic"] { --legacy-only: 1; }' },
      modules: { theme: true, i18n: false, metrics: false }
    };
    const legacySandbox = createSandbox({ __AG_BOOT_PAYLOAD__: legacyBoot });
    vm.runInContext(themeParts(), legacySandbox);
    expect(legacySandbox.headChildren.find((el) => el.id === 'ag-theme-tokens')?.textContent).toBe('');
    expect(legacySandbox.headChildren.find((el) => el.id === 'ag-theme-pack')?.textContent).toContain('--legacy-only');
  });

  test('official native Plugin Theme auto-yield suppresses #ag-theme-tokens, sets data-ag-native-theme="active", and restores when removed', () => {
    const obsCallbacks: Array<(records?: unknown[]) => void> = [];
    const obsRecords: Array<{ target: unknown; opts: Record<string, unknown> }> = [];
    let hasOfficialStyle = false;

    const boot = {
      version: '7.0.0-yield',
      platform: 'darwin',
      enabled: true,
      preset: 'dark',
      theme: 'eclipse',
      themes: [{ id: 'eclipse', name: '日蚀黑金' }],
      cssText: '/* base */',
      themeTokensCss: { eclipse: 'html[data-ag-theme="eclipse"] { --background: #0B0C10; }' },
      themeCraftCss: { eclipse: 'html[data-ag-theme="eclipse"] .composer { border-radius: 12px; }' },
      themeCss: { eclipse: '/* full eclipse */' },
      modules: { theme: true, i18n: false, metrics: false }
    };

    const sandbox = createSandbox({
      __AG_BOOT_PAYLOAD__: boot,
      MutationObserver: class {
        cb: (records?: unknown[]) => void;
        constructor(cb: (records?: unknown[]) => void) {
          this.cb = cb;
          obsCallbacks.push(cb);
        }
        observe(target: unknown, opts: Record<string, unknown>) {
          obsRecords.push({ target, opts });
        }
        disconnect() {}
      }
    });
    sandbox.document.querySelector = (sel: string) =>
      hasOfficialStyle && sel.includes('style[data-plugin-theme]') ? { tagName: 'STYLE' } : null;

    vm.runInContext(themeParts(), sandbox);

    const tokensEl = sandbox.headChildren.find((el) => el.id === 'ag-theme-tokens');
    const packEl = sandbox.headChildren.find((el) => el.id === 'ag-theme-pack');

    // Verify observer includes data-plugin-theme / data-custom-theme even after 90-tail.js re-observes body.
    const bodyObsOpts = obsRecords.filter((r) => r.target === sandbox.document.body).pop()?.opts as
      | { attributeFilter?: string[] }
      | undefined;
    expect(bodyObsOpts?.attributeFilter).toContain('data-plugin-theme');
    expect(bodyObsOpts?.attributeFilter).toContain('data-custom-theme');

    // Initially inactive: Layer 1 tokens are active.
    expect(sandbox.__ag_native_theme_active).toBe(false);
    expect(sandbox.docAttrs.has('data-ag-native-theme')).toBe(false);
    expect(tokensEl?.textContent).toContain('--background: #0B0C10');
    expect(packEl?.textContent).toContain('border-radius: 12px');
    expect(sandbox.__ag_get_theme_payload().nativeYield).toBe(false);

    // Official Plugin Theme activates via data-plugin-theme on <html>.
    sandbox.document.documentElement.setAttribute('data-plugin-theme', 'dracula');
    obsCallbacks[0]!([{ type: 'attributes', attributeName: 'data-plugin-theme' }]);
    expect(sandbox.__ag_native_theme_active).toBe(true);
    expect(sandbox.docAttrs.get('data-ag-native-theme')).toBe('active');
    expect(tokensEl?.textContent).toBe('');
    expect(packEl?.textContent).toContain('border-radius: 12px');
    expect(sandbox.__ag_get_theme_payload().nativeYield).toBe(true);

    // Removing data-plugin-theme restores #ag-theme-tokens and clears data-ag-native-theme.
    sandbox.document.documentElement.removeAttribute('data-plugin-theme');
    obsCallbacks[0]!([{ type: 'attributes', attributeName: 'data-plugin-theme' }]);
    expect(sandbox.__ag_native_theme_active).toBe(false);
    expect(sandbox.docAttrs.has('data-ag-native-theme')).toBe(false);
    expect(tokensEl?.textContent).toContain('--background: #0B0C10');
    expect(sandbox.__ag_get_theme_payload().nativeYield).toBe(false);

    // Official <style data-plugin-theme> also triggers auto-yield.
    hasOfficialStyle = true;
    sandbox.__ag_sync_preset_fn();
    expect(sandbox.__ag_native_theme_active).toBe(true);
    expect(sandbox.docAttrs.get('data-ag-native-theme')).toBe('active');
    expect(tokensEl?.textContent).toBe('');

    // Explicit modules.nativeThemeYield: false disables auto-yield.
    sandbox.__AG_BOOT_PAYLOAD__ = { ...boot, modules: { ...boot.modules, nativeThemeYield: false } };
    vm.runInContext(themeParts(), sandbox);
    expect(sandbox.__ag_native_theme_active).toBe(false);
    expect(sandbox.docAttrs.has('data-ag-native-theme')).toBe(false);
    expect(sandbox.headChildren.find((el) => el.id === 'ag-theme-tokens')?.textContent).toContain('--background: #0B0C10');
  });

  test('zero localStorage.setItem monkey-patching and passive storage/themechange listeners sync cleanly', () => {
    const src = readRuntimePart('20-theme-sync.js');
    expect(src).not.toContain('localStorage.setItem =');
    expect(src).not.toContain('__ag_preset_hook_installed');

    let storedMode: string | null = 'light';
    const boot = {
      version: '7.0.0-ls',
      platform: 'darwin',
      enabled: true,
      preset: 'light',
      theme: 'classic',
      themes: [{ id: 'classic', name: '原生纯净' }],
      cssText: '/* base */',
      themeTokensCss: { classic: ':root { --x: 1; }' },
      themeCraftCss: { classic: '.a { color: inherit; }' },
      modules: { theme: true, i18n: false, metrics: false }
    };
    const sandbox = createSandbox({ __AG_BOOT_PAYLOAD__: boot });
    const origSetItem = sandbox.localStorage.setItem;
    sandbox.localStorage.getItem = (k: string) => (k === 'theme-mode' ? storedMode : null);
    sandbox.Storage.prototype.getItem = sandbox.localStorage.getItem;

    vm.runInContext(themeParts(), sandbox);

    // Strict reference identity: localStorage.setItem is untouched.
    expect(sandbox.localStorage.setItem).toBe(origSetItem);
    expect(sandbox.docAttrs.get('data-ag-theme-mode')).toBe('light');

    // Passive 'storage' event triggers mode sync.
    storedMode = 'dark';
    sandbox.dispatchEvent({ type: 'storage', key: 'theme-mode' });
    expect(sandbox.docAttrs.get('data-ag-theme-mode')).toBe('dark');

    // Passive 'themechange' event triggers mode sync.
    storedMode = 'light';
    sandbox.dispatchEvent({ type: 'themechange' });
    expect(sandbox.docAttrs.get('data-ag-theme-mode')).toBe('light');

    // Disabling cleans up storage/themechange listeners via __ag_cleanup_fns.
    sandbox.__AG_BOOT_PAYLOAD__ = { ...boot, enabled: false };
    vm.runInContext(themeParts(), sandbox);
    storedMode = 'dark';
    sandbox.dispatchEvent({ type: 'storage', key: 'theme-mode' });
    sandbox.dispatchEvent({ type: 'themechange' });
    expect(sandbox.docAttrs.has('data-ag-theme-mode')).toBe(false);
  });

  test('22-icon-tagger skips streaming markdown/editor mutations with 0 work and tags newly added sidebar SVGs via dirty subtree', () => {
    type MiniEl = {
      nodeType: number;
      tagName: string;
      attrs: Map<string, string>;
      textContent: string;
      parentNode: MiniEl | null;
      children: MiniEl[];
      isConnected: boolean;
      getAttribute: (k: string) => string | null;
      setAttribute: (k: string, v: string) => void;
      removeAttribute: (k: string) => void;
      hasAttribute: (k: string) => boolean;
      matches: (sel: string) => boolean;
      closest: (sel: string) => MiniEl | null;
      querySelector: (sel: string) => MiniEl | null;
      querySelectorAll: (sel: string) => MiniEl[];
    };

    const matchSingle = (el: MiniEl, sel: string): boolean => {
      const s = sel.trim();
      if (!s) return false;
      if (s === 'svg') return el.tagName === 'SVG';
      if (s === 'svg[data-ag-icon]') return el.tagName === 'SVG' && el.attrs.has('data-ag-icon');
      if (s.startsWith('#')) return el.attrs.get('id') === s.slice(1).replace(/\\\./g, '.');
      if (s.startsWith('.')) return (el.attrs.get('class') || '').split(/\s+/).includes(s.slice(1));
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
        nodeType: 1,
        tagName: tag.toUpperCase(),
        attrs: map,
        textContent: text,
        parentNode: null,
        children,
        isConnected: true,
        getAttribute: (k) => map.get(k) ?? null,
        setAttribute: (k, v) => { map.set(k, String(v)); },
        removeAttribute: (k) => { map.delete(k); },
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
        querySelector: (sel) => node.querySelectorAll(sel)[0] ?? null,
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

    const sidebar = mk('aside', { class: 'bg-sidebar' }, '', []);
    const markdown = mk('div', { 'data-markdown-root': 'true' }, '', []);
    const monaco = mk('div', { class: 'monaco-editor' }, '', []);
    const rootTree = mk('div', {}, '', [sidebar, markdown, monaco]);

    let obsCb: ((records: unknown[]) => void) | null = null;
    let rafCount = 0;
    let timerCount = 0;
    let docQsaCount = 0;
    const pendingTimers: Array<() => void> = [];

    const sandbox = createSandbox({
      MutationObserver: class {
        constructor(cb: (records: unknown[]) => void) { obsCb = cb; }
        observe() {}
        disconnect() {}
      },
      requestAnimationFrame: (cb: () => void) => {
        rafCount++;
        cb();
        return rafCount;
      },
      setTimeout: (cb: () => void) => {
        timerCount++;
        pendingTimers.push(cb);
        return timerCount;
      }
    });
    sandbox.document.querySelectorAll = (sel: string) => {
      docQsaCount++;
      return rootTree.querySelectorAll(sel);
    };

    const partCode = [
      readRuntimePart('00-head.js'),
      readRuntimePart('22-icon-tagger.js'),
      readRuntimePart('90-tail.js')
    ].join('\n');

    vm.runInContext(
      `${partCode.replace('__AG_BOOT_PAYLOAD__', JSON.stringify({ enabled: true, modules: { theme: true } }))}`,
      sandbox
    );

    // Reset counters after initial mount scan.
    rafCount = 0;
    timerCount = 0;
    docQsaCount = 0;
    expect(obsCb).not.toBeNull();

    // Streaming 25 chunks inside [data-markdown-root] & .monaco-editor (even with nested SVGs) triggers ZERO scan work.
    for (let i = 0; i < 25; i++) {
      const streamedSvg = mk('svg');
      const chunk = mk('p', {}, 'streamed token ' + i, [streamedSvg]);
      chunk.parentNode = markdown;
      markdown.children.push(chunk);
      obsCb!([{ type: 'childList', target: markdown, addedNodes: [chunk], removedNodes: [] }]);
      expect(streamedSvg.getAttribute('data-ag-icon')).toBeNull();
    }
    const editorLine = mk('div', {}, 'const x = 1;', [mk('svg')]);
    editorLine.parentNode = monaco;
    obsCb!([{ type: 'childList', target: monaco, addedNodes: [editorLine], removedNodes: [] }]);
    expect(rafCount).toBe(0);
    expect(timerCount).toBe(0);
    expect(docQsaCount).toBe(0);

    // Adding a non-SVG <div> to sidebar also triggers ZERO flush work.
    const plainDiv = mk('div', {}, 'label');
    plainDiv.parentNode = sidebar;
    obsCb!([{ type: 'childList', target: sidebar, addedNodes: [plainDiv], removedNodes: [] }]);
    expect(rafCount).toBe(0);
    expect(timerCount).toBe(0);

    // Adding a new sidebar button with an <svg> enqueues ONLY that dirty subtree (never document.querySelectorAll).
    const newSvg = mk('svg');
    const newBtn = mk('button', { 'data-testid': 'settings-button' }, 'Settings', [newSvg]);
    newBtn.parentNode = sidebar;
    sidebar.children.push(newBtn);
    obsCb!([{ type: 'childList', target: sidebar, addedNodes: [newBtn], removedNodes: [] }]);
    expect(rafCount).toBe(1);
    expect(timerCount).toBe(1);
    while (pendingTimers.length > 0) pendingTimers.shift()!();
    expect(docQsaCount).toBe(0);
    expect(newSvg.getAttribute('data-ag-icon')).toBe('settings');
  });

  test('60-i18n-engine fast-cuts lexical/code-block/shiki mutations and never falls back to full document.body walk on burst', () => {
    type I18nNode = {
      nodeType: number;
      tagName: string;
      attrs: Map<string, string>;
      parentNode: I18nNode | null;
      parentElement: I18nNode | null;
      isConnected: boolean;
      nodeValue: string;
      hasAttribute: (k: string) => boolean;
      getAttribute: (k: string) => string | null;
      matches: (sel: string) => boolean;
      closest: (sel: string) => I18nNode | null;
    };

    const matchSingle = (el: I18nNode, sel: string): boolean => {
      const s = sel.trim();
      if (!s) return false;
      if (s.startsWith('#')) return el.attrs.get('id') === s.slice(1);
      if (s.startsWith('.')) return (el.attrs.get('class') || '').split(/\s+/).includes(s.slice(1));
      const attrEq = s.match(/^\[([a-z0-9_-]+)="([^"]*)"\]$/i);
      if (attrEq) return el.attrs.get(attrEq[1]!) === attrEq[2];
      const attrHas = s.match(/^\[([a-z0-9_-]+)\]$/i);
      if (attrHas) return el.attrs.has(attrHas[1]!);
      return el.tagName === s.toUpperCase();
    };

    const mkEl = (tag: string, attrs: Record<string, string> = {}, parent: I18nNode | null = null): I18nNode => {
      const map = new Map(Object.entries(attrs));
      const el: I18nNode = {
        nodeType: 1,
        tagName: tag.toUpperCase(),
        attrs: map,
        parentNode: parent,
        parentElement: parent,
        isConnected: true,
        nodeValue: '',
        hasAttribute: (k) => map.has(k),
        getAttribute: (k) => map.get(k) ?? null,
        matches: (sel) => sel.split(',').some((p) => matchSingle(el, p)),
        closest: (sel) => {
          let cur: I18nNode | null = el;
          while (cur) {
            if (cur.matches(sel)) return cur;
            cur = cur.parentElement;
          }
          return null;
        }
      };
      return el;
    };

    let obsCb: ((mutations: unknown[]) => void) | null = null;
    let rafCount = 0;
    const rafQueue: Array<() => void> = [];
    const walkedRoots: unknown[] = [];

    const bodyEl = mkEl('body');
    const sandbox = createSandbox({
      __AG_BOOT_PAYLOAD__: {
        version: '7.0.0-i18n',
        platform: 'darwin',
        enabled: true,
        preset: 'light',
        cssText: '',
        i18nDict: { Settings: '设置' },
        modules: { theme: false, i18n: true, metrics: false }
      },
      MutationObserver: class {
        constructor(cb: (mutations: unknown[]) => void) { obsCb = cb; }
        observe() {}
        disconnect() {}
      },
      requestAnimationFrame: (cb: () => void) => {
        rafCount++;
        rafQueue.push(cb);
        return rafCount;
      }
    });
    sandbox.document.body = bodyEl;
    sandbox.document.createTreeWalker = (root: unknown) => {
      walkedRoots.push(root);
      return { nextNode: () => false, currentNode: null };
    };

    const code = [
      readRuntimePart('00-head.js'),
      readRuntimePart('60-i18n-engine.js'),
      readRuntimePart('90-tail.js')
    ].join('\n');
    vm.runInContext(`const __AG_BOOT_PAYLOAD__ = globalThis.__AG_BOOT_PAYLOAD__;\n${code}`, sandbox);

    // Clear initial mount walks.
    walkedRoots.length = 0;
    rafCount = 0;
    expect(obsCb).not.toBeNull();

    // Fast-cut excluded containers added to body or mutated internally.
    const lexical = mkEl('div', { 'data-lexical-editor': 'true' }, bodyEl);
    const codeBlock = mkEl('div', { 'data-testid': 'code-block' }, bodyEl);
    const shiki = mkEl('div', { class: 'shiki' }, bodyEl);
    const viewLines = mkEl('div', { class: 'view-lines' }, bodyEl);
    const studioOverlay = mkEl('div', { id: 'ag-studio-overlay' }, bodyEl);
    const sceneBg = mkEl('canvas', { 'data-ag-scene-bg': '1' }, bodyEl);

    obsCb!([
      { type: 'childList', target: bodyEl, addedNodes: [lexical, codeBlock, shiki, viewLines, studioOverlay, sceneBg] },
      { type: 'characterData', target: { nodeType: 3, parentElement: lexical, parentNode: lexical, isConnected: true } },
      { type: 'childList', target: codeBlock, addedNodes: [mkEl('span', {}, codeBlock)] },
      { type: 'childList', target: shiki, addedNodes: [mkEl('span', {}, shiki)] }
    ]);
    expect(rafCount).toBe(0);
    expect(walkedRoots).toHaveLength(0);

    // Burst of 240 non-excluded nodes coalesces and caps batch instead of falling back to document.body!
    const uiContainer = mkEl('div', {}, bodyEl);
    const burstNodes: I18nNode[] = [];
    for (let i = 0; i < 240; i++) {
      burstNodes.push(mkEl('span', {}, uiContainer));
    }
    obsCb!([{ type: 'childList', target: uiContainer, addedNodes: burstNodes }]);
    expect(rafCount).toBe(1);
    while (rafQueue.length > 0) rafQueue.shift()!();
    expect(walkedRoots.length).toBe(240);
    expect(walkedRoots).not.toContain(bodyEl);
  });

  test('25-sidebar-entry scopes observer to sidebar parent and closes Studio on agytheme:route-change; 50-telemetry-ui skips streaming mutations and idle-pauses probe timer', () => {
    // 1. Verify 25-sidebar-entry observer narrowing + agytheme:route-change immediate close.
    const sidebarObsTargets: unknown[] = [];
    const sidebarWrapper = {
      tagName: 'DIV',
      isConnected: true,
      parentElement: null as unknown,
      querySelector: () => null
    };
    const sidebarEl = {
      tagName: 'ASIDE',
      className: 'bg-sidebar',
      isConnected: true,
      parentElement: sidebarWrapper,
      contains: () => false,
      querySelector: () => null,
      querySelectorAll: () => [],
      getBoundingClientRect: () => ({ width: 240, height: 800, left: 0, right: 240, top: 0, bottom: 800 })
    };
    const sidebarSandbox = createSandbox({
      __AG_BOOT_PAYLOAD__: {
        version: '7.0.0-sidebar',
        platform: 'darwin',
        enabled: true,
        preset: 'light',
        studioUrl: 'http://127.0.0.1:4321/studio',
        modules: { theme: true, i18n: false, metrics: false }
      },
      location: { pathname: '/c/aaa', href: 'http://127.0.0.1/c/aaa', search: '' },
      MutationObserver: class {
        observe(target: unknown) { sidebarObsTargets.push(target); }
        disconnect() {}
      }
    });
    sidebarSandbox.document.querySelectorAll = (sel: string) =>
      sel.includes('bg-sidebar') ? [sidebarEl] : [];

    const sidebarCode = [
      readRuntimePart('00-head.js'),
      readRuntimePart('25-sidebar-entry.js'),
      readRuntimePart('90-tail.js')
    ].join('\n');
    vm.runInContext(`const __AG_BOOT_PAYLOAD__ = globalThis.__AG_BOOT_PAYLOAD__;\n${sidebarCode}`, sidebarSandbox);

    // Narrowed from document.body to sidebarWrapper once sidebar is discovered.
    expect(sidebarObsTargets[0]).toBe(sidebarSandbox.document.body);
    expect(sidebarObsTargets[sidebarObsTargets.length - 1]).toBe(sidebarWrapper);

    // Open Studio, then change pathname and dispatch agytheme:route-change -> closes immediately without waiting for poll.
    sidebarSandbox.document.body.appendChild = () => null;
    const overlayEl = sidebarSandbox.document.createElement('div');
    overlayEl.id = 'ag-studio-overlay';
    overlayEl.appendChild = () => null;
    overlayEl.classList = {
      classes: new Set<string>(),
      add(c: string) { this.classes.add(c); },
      remove(c: string) { this.classes.delete(c); },
      contains(c: string) { return this.classes.has(c); }
    };
    const iframeEl = sidebarSandbox.document.createElement('iframe');
    iframeEl.id = 'ag-studio-iframe';
    const origGetById = sidebarSandbox.document.getElementById.bind(sidebarSandbox.document);
    sidebarSandbox.document.getElementById = (id: string) =>
      id === 'ag-studio-overlay' ? overlayEl : id === 'ag-studio-iframe' ? iframeEl : origGetById(id);

    expect(sidebarSandbox.__ag_open_studio('gallery')).toBe(true);
    expect(sidebarSandbox.__ag_studio_open).toBe(true);
    sidebarSandbox.location.pathname = '/c/bbb';
    sidebarSandbox.dispatchEvent({ type: 'agytheme:route-change' });
    expect(sidebarSandbox.__ag_studio_open).toBe(false);

    // 2. Verify 50-telemetry-ui skips markdown streaming in pane route observer, emits agytheme:route-change, and idle-pauses probe timer.
    const intervals: Array<{ id: number; ms: number; cleared: boolean }> = [];
    let nextIntervalId = 10;
    let paneObsCb: ((mutations: unknown[]) => void) | null = null;
    const routeEvents: unknown[] = [];
    const cid = '11111111-2222-3333-4444-555555555555';
    const fakeInputBox = {
      id: 'antigravity.agentSidePanelInputBox',
      closest: () => null,
      contains: () => false,
      querySelector: () => null,
      getBoundingClientRect: () => ({ width: 600, height: 80, top: 500, left: 0 })
    };

    const telSandbox = createSandbox({
      __AG_BOOT_PAYLOAD__: {
        version: '7.0.0-tel',
        platform: 'darwin',
        enabled: true,
        preset: 'light',
        modules: { theme: false, i18n: false, metrics: true }
      },
      location: { pathname: `/c/${cid}`, href: `http://127.0.0.1/c/${cid}`, search: '' },
      MutationObserver: class {
        constructor(cb: (mutations: unknown[]) => void) { paneObsCb = cb; }
        observe() {}
        disconnect() {}
      },
      setInterval: (_fn: () => void, ms: number) => {
        const rec = { id: nextIntervalId++, ms, cleared: false };
        intervals.push(rec);
        return rec.id;
      },
      clearInterval: (id: number) => {
        const rec = intervals.find((r) => r.id === id);
        if (rec) rec.cleared = true;
      }
    });
    const origTelGetById = telSandbox.document.getElementById.bind(telSandbox.document);
    telSandbox.document.getElementById = (id: string) =>
      id === 'antigravity.agentSidePanelInputBox' ? fakeInputBox : origTelGetById(id);
    telSandbox.document.querySelectorAll = (sel: string) =>
      sel.includes('antigravity.agentSidePanelInputBox') ? [fakeInputBox] : [];
    telSandbox.addEventListener('agytheme:route-change', (ev: unknown) => routeEvents.push(ev));

    const telCode = [
      readRuntimePart('00-head.js'),
      readRuntimePart('30-antigravity-probe.js'),
      readRuntimePart('40-status-machine.js'),
      readRuntimePart('45-telemetry-render.js'),
      readRuntimePart('50-telemetry-ui.js'),
      readRuntimePart('90-tail.js')
    ].join('\n');
    vm.runInContext(`const __AG_BOOT_PAYLOAD__ = globalThis.__AG_BOOT_PAYLOAD__;\n${telCode}`, telSandbox);

    // Route watcher uses 5000ms fallback; live probe timer stays paused (null) while idle.
    expect(intervals.some((r) => r.ms === 5000 && !r.cleared)).toBe(true);
    expect(intervals.some((r) => r.ms === 1000 && !r.cleared)).toBe(false);
    expect(telSandbox.__ag_live_probe_timer).toBeFalsy();

    // Active running payload arms 1000ms live probe timer; returning to idle clears it cleanly.
    telSandbox.__ag_render_metrics({
      cid,
      hasData: true,
      status: { pendingKind: 'llm', totalSteps: 1 }
    });
    expect(intervals.some((r) => r.ms === 1000 && !r.cleared)).toBe(true);
    expect(telSandbox.__ag_live_probe_timer).toBeTruthy();

    telSandbox.__ag_render_metrics({
      cid,
      hasData: true,
      status: { pendingKind: '', fullyIdle: true, totalSteps: 2 }
    });
    expect(intervals.some((r) => r.ms === 1000 && !r.cleared)).toBe(false);
    expect(telSandbox.__ag_live_probe_timer).toBeNull();

    // Streaming markdown mutation inside [data-markdown-root] never calls addedNode.querySelector.
    expect(paneObsCb).not.toBeNull();
    let streamedQueryCount = 0;
    const mdRoot = {
      nodeType: 1,
      closest: (sel: string) => (sel.includes('[data-markdown-root]') ? mdRoot : null)
    };
    const streamedBlock = {
      nodeType: 1,
      id: '',
      matches: () => false,
      getAttribute: () => '',
      querySelector: () => {
        streamedQueryCount++;
        return null;
      }
    };
    paneObsCb!([{ type: 'childList', target: mdRoot, addedNodes: [streamedBlock], removedNodes: [] }]);
    expect(streamedQueryCount).toBe(0);

    // history.pushState dispatches agytheme:route-change when pathname changes.
    telSandbox.location.pathname = '/c/22222222-3333-4444-5555-666666666666';
    telSandbox.history.pushState({}, '', '/c/22222222-3333-4444-5555-666666666666');
    expect(routeEvents).toHaveLength(1);
  });

  test('25-sidebar-entry hot-reloads stale Studio iframe on sidecar restart and handles agytheme:studio-reconnect', () => {
    const studioPosted: unknown[] = [];
    const studioWin = { postMessage: (msg: unknown) => studioPosted.push(msg) };
    const overlayEl = {
      id: 'ag-studio-overlay',
      style: {} as Record<string, string>,
      classList: {
        classes: new Set<string>(),
        add(c: string) { this.classes.add(c); },
        remove(c: string) { this.classes.delete(c); },
        contains(c: string) { return this.classes.has(c); }
      },
      setAttribute() {},
      appendChild() {},
      remove() {}
    };
    const attrs = new Map<string, string>([['data-ag-src', 'http://127.0.0.1:4321/studio?token=old']]);
    const iframeEl = {
      id: 'ag-studio-iframe',
      src: 'http://127.0.0.1:4321/studio?token=old',
      contentWindow: studioWin,
      getAttribute: (k: string) => attrs.get(k) ?? null,
      setAttribute: (k: string, v: string) => { attrs.set(k, v); },
      remove() {}
    };
    const paneFrame = {
      src: 'plugin://agytheme--agytheme-55555/?token=paneTok&conversationId=abc',
      contentWindow: { postMessage() {} }
    };

    const sandbox = createSandbox({
      __AG_BOOT_PAYLOAD__: {
        version: '8.0.0-sidecar-new',
        platform: 'darwin',
        enabled: true,
        theme: 'monolith',
        preset: 'dark',
        studioUrl: 'http://127.0.0.1:49999/studio?token=newTok',
        modules: { theme: true, i18n: false, metrics: false }
      },
      __ag_studio_open: true,
      __ag_studio_tab: 'settings',
      URL,
      location: { pathname: '/c/aaa', href: 'http://127.0.0.1/c/aaa', search: '' }
    });
    const origGetById = sandbox.document.getElementById.bind(sandbox.document);
    sandbox.document.getElementById = (id: string) =>
      id === 'ag-studio-overlay' ? overlayEl : id === 'ag-studio-iframe' ? iframeEl : origGetById(id);
    sandbox.document.querySelector = (sel: string) => (sel.includes('plugin://agytheme--agytheme-') ? paneFrame : null);
    sandbox.document.querySelectorAll = () => [];

    const code = [
      readRuntimePart('00-head.js'),
      readRuntimePart('20-theme-sync.js'),
      readRuntimePart('25-sidebar-entry.js'),
      readRuntimePart('90-tail.js')
    ].join('\n');
    vm.runInContext(`const __AG_BOOT_PAYLOAD__ = globalThis.__AG_BOOT_PAYLOAD__;\n${code}`, sandbox);

    // Hot re-injection immediately swaps stale open Studio iframe to the new live sidecar URL.
    expect(iframeEl.src).toBe('http://127.0.0.1:49999/studio?token=newTok');
    expect(attrs.get('data-ag-src')).toBe('http://127.0.0.1:49999/studio?token=newTok');

    // Once reloaded iframe posts ready, host restores the previously open settings tab.
    sandbox.dispatchEvent({ type: 'message', source: studioWin, data: { type: 'agytheme:ready', page: 'studio' } });
    expect(studioPosted.some((m) => (m as { type?: string; tab?: string }).type === 'agytheme:navigate' && (m as { tab?: string }).tab === 'settings')).toBe(true);

    // Re-inject with empty boot.studioUrl (e.g. one-shot daemon) -> resolves live paneFrame URL instead of stale window.__ag_studio_url, and studio-reconnect switches to it.
    sandbox.__AG_BOOT_PAYLOAD__ = {
      version: '8.0.0-once',
      platform: 'darwin',
      enabled: true,
      theme: 'monolith',
      preset: 'dark',
      studioUrl: '',
      modules: { theme: true, i18n: false, metrics: false }
    };
    attrs.set('data-ag-src', 'http://127.0.0.1:4321/studio?token=dead');
    iframeEl.src = 'http://127.0.0.1:4321/studio?token=dead';
    vm.runInContext(`globalThis.__AG_BOOT_PAYLOAD__ && (() => { const __AG_BOOT_PAYLOAD__ = globalThis.__AG_BOOT_PAYLOAD__;\n${code}\n})()`, sandbox);
    expect(iframeEl.src).toBe('plugin://agytheme--agytheme-55555/studio?token=paneTok');

    // Verify studio-reconnect message triggers reload if paneFrame port rotates again.
    paneFrame.src = 'plugin://agytheme--agytheme-66666/?token=paneTok2&conversationId=xyz';
    sandbox.dispatchEvent({ type: 'message', source: studioWin, data: { type: 'agytheme:studio-reconnect', tab: 'settings' } });
    expect(iframeEl.src).toBe('plugin://agytheme--agytheme-66666/studio?token=paneTok2');
  });

  test('25-sidebar-entry delegates sidebar button clicks across hot re-injections and evicts legacy zombie listeners', () => {
    type MiniNode = {
      tagName: string;
      id: string;
      type: string;
      title: string;
      className: string;
      innerHTML: string;
      textContent: string;
      src: string;
      isConnected: boolean;
      parentNode: MiniNode | null;
      parentElement: MiniNode | null;
      children: MiniNode[];
      style: Record<string, string>;
      attrs: Map<string, string>;
      classes: Set<string>;
      listeners: Map<string, ((e: unknown) => void)[]>;
      onclick: ((e: unknown) => void) | null;
      onload: (() => void) | null;
      contentWindow: { postMessage: (msg: unknown) => void } | null;
      get nextSibling(): MiniNode | null;
      getAttribute(k: string): string | null;
      setAttribute(k: string, v: string): void;
      removeAttribute(k: string): void;
      hasAttribute(k: string): boolean;
      classList: { add(c: string): void; remove(c: string): void; contains(c: string): boolean };
      addEventListener(t: string, fn: (e: unknown) => void): void;
      click(): void;
      appendChild(c: MiniNode): MiniNode;
      insertBefore(c: MiniNode, ref: MiniNode | null): MiniNode;
      replaceChild(next: MiniNode, prev: MiniNode): MiniNode;
      remove(): void;
      contains(target: MiniNode | null): boolean;
      querySelector(sel: string): MiniNode | null;
      querySelectorAll(sel: string): MiniNode[];
      closest(sel: string): MiniNode | null;
      getBoundingClientRect(): { left: number; top: number; right: number; bottom: number; width: number; height: number };
    };

    const byId = new Map<string, MiniNode>();
    const makeNode = (tag: string, initAttrs?: Record<string, string>, text = ''): MiniNode => {
      const attrs = new Map<string, string>(Object.entries(initAttrs || {}));
      const classes = new Set<string>((attrs.get('class') || '').split(/\s+/).filter(Boolean));
      const listeners = new Map<string, ((e: unknown) => void)[]>();
      let _id = attrs.get('id') || '';
      const node: MiniNode = {
        tagName: tag.toUpperCase(),
        get id() { return _id; },
        set id(v: string) {
          if (_id && byId.get(_id) === node) byId.delete(_id);
          _id = v;
          if (v) byId.set(v, node);
        },
        type: '',
        title: '',
        className: attrs.get('class') || '',
        innerHTML: '',
        textContent: text,
        src: '',
        isConnected: true,
        parentNode: null,
        parentElement: null,
        children: [],
        style: {},
        attrs,
        classes,
        listeners,
        onclick: null,
        onload: null,
        contentWindow: tag.toLowerCase() === 'iframe' ? { postMessage() {} } : null,
        get nextSibling() {
          if (!node.parentNode) return null;
          const idx = node.parentNode.children.indexOf(node);
          return idx >= 0 && idx + 1 < node.parentNode.children.length ? node.parentNode.children[idx + 1] : null;
        },
        getAttribute(k: string) { return k === 'id' ? (node.id || null) : (attrs.get(k) ?? null); },
        setAttribute(k: string, v: string) { attrs.set(k, String(v)); if (k === 'id') node.id = String(v); },
        removeAttribute(k: string) { attrs.delete(k); },
        hasAttribute(k: string) { return attrs.has(k); },
        classList: {
          add(c: string) { classes.add(c); },
          remove(c: string) { classes.delete(c); },
          contains(c: string) { return classes.has(c); }
        },
        addEventListener(t: string, fn: (e: unknown) => void) {
          const list = listeners.get(t) || [];
          list.push(fn);
          listeners.set(t, list);
        },
        click() {
          const ev = { preventDefault() {}, stopPropagation() {}, target: node };
          if (typeof node.onclick === 'function') node.onclick(ev);
          for (const fn of listeners.get('click') || []) fn(ev);
        },
        appendChild(c: MiniNode) {
          c.parentNode = node;
          c.parentElement = node;
          node.children.push(c);
          if (c.id) byId.set(c.id, c);
          return c;
        },
        insertBefore(c: MiniNode, ref: MiniNode | null) {
          c.parentNode = node;
          c.parentElement = node;
          const idx = ref ? node.children.indexOf(ref) : -1;
          if (idx >= 0) node.children.splice(idx, 0, c);
          else node.children.push(c);
          if (c.id) byId.set(c.id, c);
          return c;
        },
        replaceChild(next: MiniNode, prev: MiniNode) {
          const idx = node.children.indexOf(prev);
          if (idx >= 0) {
            node.children[idx] = next;
            next.parentNode = node;
            next.parentElement = node;
            prev.parentNode = null;
            prev.parentElement = null;
            if (prev.id && byId.get(prev.id) === prev) byId.delete(prev.id);
            if (next.id) byId.set(next.id, next);
          }
          return prev;
        },
        remove() {
          if (node.parentNode) {
            const idx = node.parentNode.children.indexOf(node);
            if (idx >= 0) node.parentNode.children.splice(idx, 1);
            node.parentNode = null;
            node.parentElement = null;
          }
          if (node.id && byId.get(node.id) === node) byId.delete(node.id);
        },
        contains(target: MiniNode | null) {
          let cur = target;
          while (cur) {
            if (cur === node) return true;
            cur = cur.parentNode;
          }
          return false;
        },
        querySelector(sel: string) { return node.querySelectorAll(sel)[0] || null; },
        querySelectorAll(sel: string) {
          const out: MiniNode[] = [];
          const walk = (n: MiniNode) => {
            for (const c of n.children) {
              if (
                (sel.includes('a') && c.tagName === 'A') ||
                (sel.includes('button') && c.tagName === 'BUTTON') ||
                (sel.includes('aside') && c.tagName === 'ASIDE') ||
                (sel.includes('.bg-sidebar') && c.classes.has('bg-sidebar'))
              ) {
                out.push(c);
              }
              walk(c);
            }
          };
          walk(node);
          return out;
        },
        closest() { return null; },
        getBoundingClientRect() { return { left: 0, top: 0, right: 240, bottom: 720, width: 240, height: 720 }; }
      };
      if (node.id) byId.set(node.id, node);
      return node;
    };

    const body = makeNode('body');
    const sidebar = makeNode('aside', { class: 'bg-sidebar' });
    const navList = makeNode('ul');
    const skillsLi = makeNode('li');
    const skillsAnchor = makeNode('a', { href: '/customizations' }, '技能与自定义');
    skillsLi.appendChild(skillsAnchor);
    navList.appendChild(skillsLi);
    sidebar.appendChild(navList);
    body.appendChild(sidebar);

    const sandbox = createSandbox({
      __AG_BOOT_PAYLOAD__: {
        version: '9.0.0-gen1',
        platform: 'darwin',
        enabled: true,
        theme: 'washi',
        preset: 'dark',
        studioUrl: 'http://127.0.0.1:50658/studio?token=deadGen1',
        modules: { theme: true, i18n: false, metrics: false }
      },
      URL,
      location: { pathname: '/c/aaa', href: 'https://127.0.0.1:50619/c/aaa', search: '' }
    });
    sandbox.document.body = body;
    sandbox.document.createElement = (tag: string) => makeNode(tag);
    sandbox.document.getElementById = (id: string) => byId.get(id) || null;
    sandbox.document.querySelectorAll = (sel: string) => body.querySelectorAll(sel);
    sandbox.document.querySelector = (sel: string) => body.querySelector(sel);

    const code = [
      readRuntimePart('00-head.js'),
      readRuntimePart('20-theme-sync.js'),
      readRuntimePart('25-sidebar-entry.js'),
      readRuntimePart('90-tail.js')
    ].join('\n');

    // Gen 1 mounts #ag-sidebar-studio-btn pointing to port 50658 (without opening Studio yet).
    vm.runInContext(`const __AG_BOOT_PAYLOAD__ = globalThis.__AG_BOOT_PAYLOAD__;\n${code}`, sandbox);
    const btnGen1 = byId.get('ag-sidebar-studio-btn');
    expect(btnGen1).toBeDefined();
    expect(btnGen1?.getAttribute('data-ag-click-delegated')).toBe('1');

    // Gen 2 hot-reinjects with live port 55153 while #ag-sidebar-studio-btn stays mounted.
    sandbox.__AG_BOOT_PAYLOAD__ = {
      version: '9.0.0-gen2',
      platform: 'darwin',
      enabled: true,
      theme: 'washi',
      preset: 'dark',
      studioUrl: 'http://127.0.0.1:55153/studio?token=liveGen2',
      modules: { theme: true, i18n: false, metrics: false }
    };
    vm.runInContext(`(() => { const __AG_BOOT_PAYLOAD__ = globalThis.__AG_BOOT_PAYLOAD__;\n${code}\n})()`, sandbox);

    // Clicking the reused sidebar button MUST open Gen 2's live port (55153), never Gen 1's dead port (50658).
    byId.get('ag-sidebar-studio-btn')?.click();
    const iframe = byId.get('ag-studio-iframe');
    expect(sandbox.__ag_studio_open).toBe(true);
    expect(iframe?.src).toBe('http://127.0.0.1:55153/studio?token=liveGen2');

    // Second click cleanly closes Studio (no double-toggle from stacked listeners).
    byId.get('ag-sidebar-studio-btn')?.click();
    expect(sandbox.__ag_studio_open).toBe(false);

    // Simulate a legacy pre-fix button already in a live window (no data-ag-click-delegated, stale addEventListener).
    let staleListenerFired = false;
    const curBtn = byId.get('ag-sidebar-studio-btn')!;
    const legacyBtn = makeNode('button', { id: 'ag-sidebar-studio-btn' }, 'AgyTheme');
    legacyBtn.addEventListener('click', () => {
      staleListenerFired = true;
    });
    curBtn.parentNode!.replaceChild(legacyBtn, curBtn);
    expect(byId.get('ag-sidebar-studio-btn')).toBe(legacyBtn);

    // Gen 3 hot-reinjects -> must replace the legacy button node in-place, evicting its stale listener.
    sandbox.__AG_BOOT_PAYLOAD__ = {
      version: '9.0.0-gen3',
      platform: 'darwin',
      enabled: true,
      theme: 'washi',
      preset: 'dark',
      studioUrl: 'http://127.0.0.1:57777/studio?token=liveGen3',
      modules: { theme: true, i18n: false, metrics: false }
    };
    vm.runInContext(`(() => { const __AG_BOOT_PAYLOAD__ = globalThis.__AG_BOOT_PAYLOAD__;\n${code}\n})()`, sandbox);
    const upgradedBtn = byId.get('ag-sidebar-studio-btn');
    expect(upgradedBtn).toBeDefined();
    expect(upgradedBtn).not.toBe(legacyBtn);
    expect(upgradedBtn?.getAttribute('data-ag-click-delegated')).toBe('1');
    upgradedBtn?.click();
    expect(staleListenerFired).toBe(false);
    expect(sandbox.__ag_studio_open).toBe(true);
    expect(byId.get('ag-studio-iframe')?.src).toBe('http://127.0.0.1:57777/studio?token=liveGen3');
  });

  test('core/studio/studio.js boots in DOM, renders all 4 theme exhibition cards, and emits agytheme:ready', async () => {
    const studioJs = fs.readFileSync(path.join(ROOT_DIR, 'core', 'studio', 'studio.js'), 'utf8');
    const byId = new Map<string, Record<string, unknown>>();
    const makeEl = (tag: string): Record<string, unknown> => {
      const attrs = new Map<string, string>();
      const classes = new Set<string>();
      const children: Record<string, unknown>[] = [];
      let _id = '';
      const el: Record<string, unknown> = {
        tagName: tag.toUpperCase(),
        get id() { return _id; },
        set id(v: string) { _id = String(v); if (_id) byId.set(_id, el); },
        className: '',
        textContent: '',
        innerHTML: '',
        disabled: false,
        type: '',
        children,
        style: { setProperty() {}, removeProperty() {} },
        classList: {
          add(...c: string[]) { for (const x of c) classes.add(x); },
          remove(...c: string[]) { for (const x of c) classes.delete(x); },
          toggle(c: string, force?: boolean) { if (force === undefined ? !classes.has(c) : force) classes.add(c); else classes.delete(c); },
          contains(c: string) { return classes.has(c); }
        },
        setAttribute(k: string, v: string) { attrs.set(k, String(v)); if (k === 'id') this.id = String(v); },
        getAttribute(k: string) { return attrs.get(k) ?? null; },
        removeAttribute(k: string) { attrs.delete(k); },
        appendChild(c: Record<string, unknown>) { children.push(c); return c; },
        replaceChildren(...c: Record<string, unknown>[]) { children.length = 0; children.push(...c); },
        addEventListener() {},
        querySelectorAll() { return []; },
        querySelector() { return null; },
        focus() {}
      };
      return el;
    };
    const rootEl = makeEl('html');
    const headEl = makeEl('head');
    const bodyEl = makeEl('body');
    const posted: Array<{ type?: string; page?: string }> = [];
    const ctx: Record<string, unknown> = {
      URL, URLSearchParams, Map, Set, Object, Array, String, Number, Boolean, Date, Math, RegExp, Error, Promise, JSON, parseInt, parseFloat, isNaN,
      setTimeout: () => 1, clearTimeout: () => {}, setInterval: () => 1, clearInterval: () => {},
      AbortController,
      fetch: async (url: string) => {
        if (url.includes('/api/settings')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              version: '0.2.0',
              config: { theme: 'washi', preset: 'dark', autoUpdate: true, telemetryLayout: 'compact', cacheScope: 'turn', modules: { theme: true, i18n: true, metrics: true, zoomShortcuts: true, deadlockHealer: true, customCss: true } },
              themes: [
                { id: 'washi', name: '宣纸朱砂', description: 'test', swatches: { dark: ['#0C0C0E', '#141417', '#1C1B20', '#F25C3B'], light: ['#ECE6DA', '#FAF7F0', '#FFFFFF', '#D93E1E'] } },
                { id: 'eclipse', name: '日蚀暗房', description: 'test', swatches: { dark: ['#080A0F', '#10131B', '#181D28', '#F2C97D'], light: ['#E7EBF1', '#F8F9FB', '#FFFFFF', '#C48A18'] } },
                { id: 'monolith', name: '印象油画', description: 'test', swatches: { dark: ['#090C13', '#111622', '#1A2031', '#F25547'], light: ['#EAE4DA', '#FAF8F4', '#FFFFFF', '#D93629'] } },
                { id: 'classic', name: '原生纯净', description: 'test', swatches: { dark: ['#0E0F12', '#15161A', '#1E2026', '#4C8DFF'], light: ['#EBECEF', '#F9FAFB', '#FFFFFF', '#2B7FFF'] } }
              ],
              update: { phase: 'idle' }
            })
          };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true, summary: '运行正常', cdpReachable: true }) };
      },
      document: {
        documentElement: rootEl,
        head: headEl,
        body: bodyEl,
        createElement: makeEl,
        getElementById: (id: string) => byId.get(id) || null,
        querySelectorAll: () => [],
        querySelector: () => null
      },
      sessionStorage: { getItem: () => '', setItem: () => {} },
      console
    };
    ctx.window = {
      location: { search: '?token=testTok', href: 'http://127.0.0.1:55153/studio?token=testTok' },
      history: { replaceState() {} },
      parent: { postMessage(m: { type?: string; page?: string }) { posted.push(m); } },
      addEventListener() {},
      matchMedia: () => ({ matches: true })
    };
    vm.runInNewContext(`(function () {\n${studioJs}\n})();`, ctx);
    await new Promise((r) => setTimeout(r, 25));

    expect((rootEl.getAttribute as (k: string) => string | null)('data-ag-theme-mode')).toBe('dark');
    expect(posted.some((m) => m.type === 'agytheme:ready' && m.page === 'studio')).toBe(true);
    const grid = byId.get('ag-st-grid') as { children?: unknown[] } | undefined;
    expect(grid?.children?.length).toBeGreaterThanOrEqual(4);
  });
});

describe('60-i18n-engine Antigravity 2.37 dynamic, split-node, contextual & exclusion behavior', () => {
  type DomNode = {
    nodeType: 1 | 3;
    tagName: string;
    attrs: Map<string, string>;
    childNodes: DomNode[];
    parentNode: DomNode | null;
    parentElement: DomNode | null;
    isConnected: boolean;
    nodeValue: string;
    readonly previousSibling: DomNode | null;
    readonly nextSibling: DomNode | null;
    readonly nextElementSibling: DomNode | null;
    readonly textContent: string;
    append: (...children: DomNode[]) => DomNode;
    hasAttribute: (k: string) => boolean;
    getAttribute: (k: string) => string | null;
    setAttribute: (k: string, v: string) => void;
    removeAttribute: (k: string) => void;
    matches: (sel: string) => boolean;
    closest: (sel: string) => DomNode | null;
    querySelector: (sel: string) => DomNode | null;
  };

  const matchCompound = (el: DomNode, rawSel: string): boolean => {
    const sel = rawSel.trim();
    if (!sel || el.nodeType !== 1) return false;
    const tagMatch = sel.match(/^[a-z][a-z0-9-]*/i);
    if (tagMatch && el.tagName !== tagMatch[0].toUpperCase()) return false;
    let rest = tagMatch ? sel.slice(tagMatch[0].length) : sel;
    while (rest.length > 0) {
      if (rest.startsWith('#')) {
        const m = rest.match(/^#([a-z0-9_-]+)/i);
        if (!m || el.attrs.get('id') !== m[1]) return false;
        rest = rest.slice(m[0].length);
      } else if (rest.startsWith('.')) {
        const m = rest.match(/^\.([a-z0-9_-]+)/i);
        if (!m || !(el.attrs.get('class') || '').split(/\s+/).includes(m[1]!)) return false;
        rest = rest.slice(m[0].length);
      } else if (rest.startsWith('[')) {
        const m = rest.match(/^\[([a-z0-9_-]+)(?:(\*|\^)?="([^"]*)")?\]/i);
        if (!m) return false;
        const val = el.attrs.get(m[1]!);
        if (m[3] === undefined) {
          if (val === undefined) return false;
        } else if (m[2] === '*') {
          if (!val || !val.includes(m[3])) return false;
        } else if (m[2] === '^') {
          if (!val || !val.startsWith(m[3])) return false;
        } else if (val !== m[3]) {
          return false;
        }
        rest = rest.slice(m[0].length);
      } else {
        return false;
      }
    }
    return true;
  };

  const matchComplex = (el: DomNode, rawSel: string): boolean => {
    const parts = rawSel.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0 || !matchCompound(el, parts[parts.length - 1]!)) return false;
    let cur = el.parentElement;
    for (let i = parts.length - 2; i >= 0; i--) {
      while (cur && !matchCompound(cur, parts[i]!)) cur = cur.parentElement;
      if (!cur) return false;
      cur = cur.parentElement;
    }
    return true;
  };

  const makeText = (val: string): DomNode => {
    const node: DomNode = {
      nodeType: 3,
      tagName: '',
      attrs: new Map(),
      childNodes: [],
      parentNode: null,
      parentElement: null,
      isConnected: true,
      nodeValue: val,
      get previousSibling() {
        const p = node.parentNode;
        if (!p) return null;
        const idx = p.childNodes.indexOf(node);
        return idx > 0 ? p.childNodes[idx - 1] ?? null : null;
      },
      get nextSibling() {
        const p = node.parentNode;
        if (!p) return null;
        const idx = p.childNodes.indexOf(node);
        return idx >= 0 && idx + 1 < p.childNodes.length ? p.childNodes[idx + 1] ?? null : null;
      },
      get nextElementSibling() {
        return null;
      },
      get textContent() {
        return node.nodeValue;
      },
      append: () => node,
      hasAttribute: () => false,
      getAttribute: () => null,
      setAttribute: () => {},
      removeAttribute: () => {},
      matches: () => false,
      closest: () => null,
      querySelector: () => null
    };
    return node;
  };

  const makeEl = (tag: string, attrs: Record<string, string> = {}, ...children: Array<DomNode | string>): DomNode => {
    const map = new Map(Object.entries(attrs));
    const el: DomNode = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      attrs: map,
      childNodes: [],
      parentNode: null,
      parentElement: null,
      isConnected: true,
      nodeValue: '',
      get previousSibling() {
        const p = el.parentNode;
        if (!p) return null;
        const idx = p.childNodes.indexOf(el);
        return idx > 0 ? p.childNodes[idx - 1] ?? null : null;
      },
      get nextSibling() {
        const p = el.parentNode;
        if (!p) return null;
        const idx = p.childNodes.indexOf(el);
        return idx >= 0 && idx + 1 < p.childNodes.length ? p.childNodes[idx + 1] ?? null : null;
      },
      get nextElementSibling() {
        let cur = el.nextSibling;
        while (cur && cur.nodeType !== 1) cur = cur.nextSibling;
        return cur;
      },
      get textContent() {
        return el.childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('');
      },
      append(...nodes: DomNode[]) {
        for (const n of nodes) {
          n.parentNode = el;
          n.parentElement = el;
          el.childNodes.push(n);
        }
        return el;
      },
      hasAttribute: (k) => map.has(k),
      getAttribute: (k) => map.get(k) ?? null,
      setAttribute: (k, v) => {
        map.set(k, String(v));
      },
      removeAttribute: (k) => {
        map.delete(k);
      },
      matches: (sel) => sel.split(',').some((s) => matchComplex(el, s)),
      closest: (sel) => {
        let cur: DomNode | null = el;
        while (cur) {
          if (cur.matches(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector: (sel) => {
        const stack = [...el.childNodes].reverse();
        while (stack.length > 0) {
          const cur = stack.pop()!;
          if (cur.nodeType === 1) {
            if (cur.matches(sel)) return cur;
            for (let i = cur.childNodes.length - 1; i >= 0; i--) stack.push(cur.childNodes[i]!);
          }
        }
        return null;
      }
    };
    for (const ch of children) {
      el.append(typeof ch === 'string' ? makeText(ch) : ch);
    }
    return el;
  };

  const runI18nOnBody = (
    body: DomNode,
    opts: { dict?: Record<string, string>; swarmFrame?: boolean } = {}
  ) => {
    const fullDict =
      opts.dict ??
      (JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'core', 'i18n.json'), 'utf8')) as Record<string, string>);
    const extra: Record<string, unknown> = {
      __AG_BOOT_PAYLOAD__: {
        version: '2.37.0-test',
        platform: 'darwin',
        enabled: true,
        preset: 'light',
        cssText: '',
        i18nDict: fullDict,
        modules: { theme: false, i18n: true, metrics: false, deadlockHealer: false, zoomShortcuts: false }
      }
    };
    if (opts.swarmFrame) {
      extra.location = {
        protocol: 'plugin:',
        hostname: 'swarm--demo',
        pathname: '/',
        href: 'plugin://swarm--demo/',
        search: ''
      };
    }
    const sandbox = createSandbox(extra);
    if (opts.swarmFrame) {
      sandbox.top = {};
    }
    sandbox.document.body = body;
    sandbox.document.createTreeWalker = (
      root: DomNode,
      whatToShow: number,
      filter?: { acceptNode: (n: DomNode) => number }
    ) => {
      const accepted: DomNode[] = [];
      const visit = (n: DomNode) => {
        for (const ch of n.childNodes) {
          const want = ch.nodeType === 1 ? (whatToShow & 1) !== 0 : (whatToShow & 4) !== 0;
          const res = want && filter ? filter.acceptNode(ch) : 1;
          if (res === 2) continue;
          if (want && res === 1) accepted.push(ch);
          if (ch.nodeType === 1) visit(ch);
        }
      };
      visit(root);
      let idx = -1;
      return {
        get currentNode() {
          return idx >= 0 && idx < accepted.length ? accepted[idx] : null;
        },
        nextNode() {
          idx++;
          return idx < accepted.length;
        }
      };
    };

    const code = [
      readRuntimePart('00-head.js'),
      readRuntimePart('60-i18n-engine.js'),
      readRuntimePart('90-tail.js')
    ].join('\n');
    vm.runInContext(`const __AG_BOOT_PAYLOAD__ = globalThis.__AG_BOOT_PAYLOAD__;\n${code}`, sandbox);
    return sandbox;
  };

  test('translates quota, plan, model retry, floating composer, and voice dynamic templates', () => {
    const planDiv = makeEl('div', {}, makeText('Your plan: '), makeText('Google AI Ultra'));
    const genReset = makeEl('div', {}, 'Gemini 3 Pro, resets in 2h 30m');
    const winReset = makeEl('div', {}, '5h limit, resets in <1m');
    const credBanner = makeEl(
      'div',
      {},
      "You need at least 50 AI Credits to send messages. To continue using Gemini 4 now, purchase more AI Credits. Your plan's baseline quota will refresh on Dec 5."
    );
    const overageDesc = makeEl(
      'div',
      {},
      "When toggled on, Jetski will use your AI credits to fulfill model requests once you're out of model quota. Jetski will always use your model quota first before using AI credits."
    );
    const modelsSel = makeEl('span', {}, '3 models selected');
    const modelRetry = makeEl('span', {}, 'Model unavailable, retrying in 5s (attempt 2/5)');
    const attachedBadge = makeEl(
      'span',
      { 'data-testid': 'aux-pane-floating-composer-attachment-badge' },
      makeEl('svg'),
      makeEl('span', {}, makeText('2'), makeText(' Attached'))
    );
    const taskRun = makeEl('span', {}, '1 task running');
    const subTaskRun = makeEl('span', {}, '3 subagents/tasks running');
    const subBlocked = makeEl('span', {}, '2 subagents blocked');
    const durLeft = makeEl('span', {}, '2h 30m left');
    const thinkFor = makeEl('span', {}, 'Thinking for 8s…');
    const workSec = makeEl('span', {}, 'Working · 15s');
    const stillThink = makeEl('span', {}, 'Still thinking, 45 seconds');
    const voiceStart = makeEl('span', {}, 'Started voice chat · 2:15 PM');
    const voiceStop = makeEl('span', {}, 'Stopped voice chat · 3m 12s');
    const voiceRetry = makeEl('span', {}, 'Retrying transcription (attempt 2)…');
    const splitStatus = makeEl('button', { 'aria-label': 'Working — restore split view' });
    const splitTasks = makeEl('button', { 'aria-label': '2 tasks running — restore split view' });
    const voiceSpeed = makeEl('button', { 'aria-label': 'Voice speed, 1.25x' });
    const voiceDot = makeEl('button', { 'aria-label': 'Arlo, voice 1 of 9' });
    const micMute = makeEl('button', { 'aria-label': 'Mute MacBook Pro Microphone' });

    const body = makeEl(
      'body',
      {},
      planDiv,
      genReset,
      winReset,
      credBanner,
      overageDesc,
      modelsSel,
      modelRetry,
      attachedBadge,
      taskRun,
      subTaskRun,
      subBlocked,
      durLeft,
      thinkFor,
      workSec,
      stillThink,
      voiceStart,
      voiceStop,
      voiceRetry,
      splitStatus,
      splitTasks,
      voiceSpeed,
      voiceDot,
      micMute
    );
    runI18nOnBody(body);

    expect(planDiv.textContent).toBe('当前套餐：Google AI Ultra');
    expect(genReset.textContent).toBe('Gemini 3 Pro，2 小时 30 分钟后重置');
    expect(winReset.textContent).toBe('5 小时限额，不到 1 分钟后重置');
    expect(credBanner.textContent).toBe(
      '您需要至少 50 AI 积分才能发送消息。要立即继续使用 Gemini 4，请购买更多 AI 积分。您的套餐基础配额将于 Dec 5 刷新。'
    );
    expect(overageDesc.textContent).toBe(
      '开启后，当模型配额用尽时，Jetski 将使用您的 AI 积分继续响应模型请求。Jetski 始终会优先消耗您的模型配额，再使用 AI 积分。'
    );
    expect(modelsSel.textContent).toBe('已选择 3 个模型');
    expect(modelRetry.textContent).toBe('模型暂不可用，5 秒后重试（第 2/5 次尝试）');
    expect(attachedBadge.textContent).toBe('2 个附件');
    expect(taskRun.textContent).toBe('1 个任务运行中');
    expect(subTaskRun.textContent).toBe('3 个子代理/任务运行中');
    expect(subBlocked.textContent).toBe('2 个子代理已阻塞');
    expect(durLeft.textContent).toBe('剩余 2 小时 30 分钟');
    expect(thinkFor.textContent).toBe('正在思考 8s…');
    expect(workSec.textContent).toBe('工作中 · 15s');
    expect(stillThink.textContent).toBe('仍在思考，已用时 45 秒');
    expect(voiceStart.textContent).toBe('已开始语音对话 · 2:15 PM');
    expect(voiceStop.textContent).toBe('已结束语音对话 · 3 分钟 12 秒');
    expect(voiceRetry.textContent).toBe('正在重试转写（第 2 次尝试）…');
    expect(splitStatus.getAttribute('aria-label')).toBe('正在工作 — 恢复分栏视图');
    expect(splitTasks.getAttribute('aria-label')).toBe('2 个任务运行中 — 恢复分栏视图');
    expect(voiceSpeed.getAttribute('aria-label')).toBe('语音倍速，1.25x');
    expect(voiceDot.getAttribute('aria-label')).toBe('Arlo，第 1 / 9 个音色');
    expect(micMute.getAttribute('aria-label')).toBe('静音 MacBook Pro Microphone');
  });

  test('groups contiguous text runs alongside element siblings and translates mixed kbd/link layouts safely', () => {
    const zipRow = makeEl('div', {}, makeEl('svg'), makeText('Zipping '), makeText('project-dir'), makeText('…'));
    const showMoreBtn = makeEl('button', {}, makeEl('svg'), makeText('Show '), makeText('5'), makeText(' more'));
    const deckCounter = makeEl(
      'span',
      { 'data-testid': 'card-deck-counter' },
      makeEl('span', { class: 'sr-only' }, 'Card '),
      makeText('1'),
      makeText(' of '),
      makeText('4')
    );
    const dragUploadKbd = makeEl('kbd', {}, 'Shift');
    const dragUpload = makeEl(
      'div',
      { 'data-testid': 'input-card-drag-highlight' },
      makeEl('p', {}, makeEl('span', {}, makeText('Hold '), dragUploadKbd, makeText(' to upload')))
    );
    const dragAgentKbd = makeEl('kbd', {}, 'Shift');
    const dragAgent = makeEl(
      'div',
      { 'data-testid': 'input-card-drag-highlight' },
      makeEl('p', {}, makeEl('span', {}, makeText('Hold '), dragAgentKbd, makeText(' to add to Agent')))
    );
    const tipKbd = makeEl('kbd', {}, '⌘⇧A');
    const welcomeTip = makeEl(
      'p',
      { 'data-testid': 'post-onboarding-welcome-tip' },
      makeEl('span', {}, 'Tip:'),
      makeText(' Press'),
      makeText(' '),
      tipKbd,
      makeText(' to switch to the Gemini app. Your agents keep working in the background.')
    );
    const bizLink = makeEl('a', { href: 'https://antigravity.google/docs/enterprise' }, 'documentation');
    const bizRow = makeEl(
      'div',
      {},
      makeText('For Antigravity Business consumption options, see'),
      makeText(' '),
      bizLink,
      makeText('.')
    );

    const body = makeEl('body', {}, zipRow, showMoreBtn, deckCounter, dragUpload, dragAgent, welcomeTip, bizRow);
    runI18nOnBody(body);

    expect(zipRow.textContent).toBe('正在打包 project-dir…');
    expect(showMoreBtn.textContent).toBe('再显示 5 项...');
    expect(deckCounter.childNodes[1]!.nodeValue).toBe('1 / 4');
    expect(dragUploadKbd.textContent).toBe('Shift');
    expect(dragUpload.textContent).toBe('按住Shift 即可上传');
    expect(dragAgentKbd.textContent).toBe('Shift');
    expect(dragAgent.textContent).toBe('按住Shift 即可添加到智能体');
    expect(tipKbd.textContent).toBe('⌘⇧A');
    expect(welcomeTip.textContent).toBe('提示： 按下 ⌘⇧A 即可切换至 Gemini 应用，您的智能体会在后台继续运行。');
    expect(bizLink.textContent).toBe('文档');
    expect(bizRow.childNodes[0]!.nodeValue).toContain('Antigravity Business');
  });

  test('translates feeds, schedules, permissions, browser/CUA, git/diff, SSH, plugins, and remote session patterns', () => {
    const showAll = makeEl('button', {}, makeText('Show all ('), makeText('12'), makeText(')'));
    const restoreCleared = makeEl('button', {}, makeText('Restore '), makeText('3'), makeText(' cleared'));
    const resetCleared = makeEl('button', {}, makeText('Reset ('), makeText('3'), makeText(' cleared)'));
    const hideNonAdmin = makeEl('button', {}, makeText('Hide non-admin ('), makeText('4'), makeText(')'));
    const showHidden = makeEl('button', {}, makeText('Show all ('), makeText('4'), makeText(' hidden)'));
    const showSidebar = makeEl('span', {}, 'Show in Sidebar (3/8)');
    const startSub = makeEl('div', {}, 'Starting 3 subagents');
    const waitTimers = makeEl('div', {}, 'Waiting for 2 timers');
    const waitBg = makeEl('div', {}, 'Waiting on 2 background tasks');
    const stepsProg = makeEl('span', {}, '3/5 steps · 1 failed · 2 skipped');
    const schedMin = makeEl('span', {}, 'Every 15 minutes on weekdays');
    const schedHr = makeEl('span', {}, 'Every 2 hours');
    const schedDaily = makeEl('span', {}, 'Daily at 9:00 AM');
    const schedMonth = makeEl('span', {}, 'Monthly on the 15th at 9:00 AM and 5:00 PM');
    const schedDays = makeEl('span', {}, 'Mon, Wed and Fri at 8:30 AM');
    const nextRun = makeEl('span', {}, 'Next run tomorrow around 9:00 AM');
    const triggered = makeEl('span', {}, 'Triggered 5m ago');
    const readsRow = makeEl(
      'p',
      { 'data-testid': 'automation-instructions-reads' },
      makeText('Reads '),
      makeText('repo'),
      makeText(', read-only')
    );
    const noSettings = makeEl('p', {}, makeText('No settings match “'), makeText('proxy'), makeText('”'));
    const allowTo = makeEl('div', {}, 'Allow this plugin to read files?');
    const allowedIn = makeEl('span', {}, 'Allowed in AgyTheme');
    const disabledAdmin = makeEl('span', {}, 'Auto Mode (disabled by admin)');
    const conflictKey = makeEl('div', {}, 'Conflicts with "New Conversation" (press Enter to replace)');
    const browserAct = makeEl('span', {}, 'Using browser · Navigating (4s)');
    const cuaUnavail = makeEl('div', {}, '2 agents working, live preview unavailable');
    const livePrevDetail = makeEl('div', {}, 'Live preview unavailable · not installed');
    const certProceed = makeEl('button', {}, makeText('Proceed to '), makeText('localhost'), makeText(' (unsafe)'));
    const portNone = makeEl('div', {}, 'Nothing is running on port 3000');
    const gitPush = makeEl('span', {}, 'Push 2 commits to main');
    const gitCommit = makeEl('div', {}, makeText('Commit '), makeText('3'), makeText(' file '), makeText('changes'), makeText(' to'));
    const hiddenLines = makeEl('span', {}, makeText('… ('), makeText('12'), makeText(' '), makeText('lines'), makeText(' above hidden)'));
    const sshConn = makeEl('div', {}, 'Connecting to devbox…');
    const toolsEn = makeEl('span', {}, '5 tools enabled');
    const skillsTok = makeEl('span', {}, 'Skills: 1,240 tokens');
    const instIn = makeEl('span', {}, 'Installed in ~/.agy');
    const inclBy = makeEl('span', {}, 'Included by config.json');
    const replies = makeEl('span', {}, '5 replies');
    const reacted = makeEl('span', {}, 'You reacted with 👍');
    const reqField = makeEl('span', {}, 'API Key (required)');
    const intentSteps = makeEl('span', {}, 'Summary (Steps 1–4) (Intent Only)');
    const ptrWait = makeEl('span', {}, 'Agent · waiting for the pointer');
    const readOnlyVal = makeEl('span', {}, 'workspace, read-only');
    const digitArchived = makeEl('span', {}, '2026 Q1 (Archived)');
    const localRunVal = makeEl('span', {}, 'Gemini 4 · This computer');
    const remoteRunVal = makeEl('span', {}, 'Gemini 4 · Remote');
    const forkedFrom = makeEl('span', {}, 'Forked from Main');
    const credExpire = makeEl('span', {}, 'Credentials expire in 2 hours. Refresh credentials to keep this automation running');
    const proceedPlan = makeEl('span', {}, 'Proceed with implementation plan and 2 comments');
    const searchMarket = makeEl('span', {}, 'Search for "figma" in the Marketplace');
    const waitingOnYou = makeEl('span', {}, '2 waiting on you');
    const siteBtn = makeEl('button', { 'aria-label': 'Connection is secure. View site information' });
    const addLabelBtn = makeEl('button', { 'aria-label': 'Add label for work@example.com' });
    const installBtn = makeEl('button', { 'aria-label': 'Install Cloudflare' });
    const toggleSwitch = makeEl('div', { role: 'switch', 'aria-label': 'Toggle GitHub' });
    const bundleBtn = makeEl('button', { 'aria-label': 'Add bundle Workspace' });
    const rmAttBtn = makeEl('button', { 'aria-label': 'Remove screenshot.png' });
    const rmProjBtn = makeEl('button', { 'aria-label': 'Remove from Project' });
    const catInstSpan = makeEl('span', { 'aria-label': 'Plugin: Installed in ~/.agy' });
    const nonInteractiveInstallTitle = makeEl('span', { title: 'Install bun and fix tests' });
    const nonInteractiveRemoveTitle = makeEl('span', { title: 'Remove deprecated hooks' });

    const body = makeEl(
      'body',
      {},
      showAll,
      restoreCleared,
      resetCleared,
      hideNonAdmin,
      showHidden,
      showSidebar,
      startSub,
      waitTimers,
      waitBg,
      stepsProg,
      schedMin,
      schedHr,
      schedDaily,
      schedMonth,
      schedDays,
      nextRun,
      triggered,
      readsRow,
      noSettings,
      allowTo,
      allowedIn,
      disabledAdmin,
      conflictKey,
      browserAct,
      cuaUnavail,
      livePrevDetail,
      certProceed,
      portNone,
      gitPush,
      gitCommit,
      hiddenLines,
      sshConn,
      toolsEn,
      skillsTok,
      instIn,
      inclBy,
      replies,
      reacted,
      reqField,
      intentSteps,
      ptrWait,
      readOnlyVal,
      digitArchived,
      localRunVal,
      remoteRunVal,
      forkedFrom,
      credExpire,
      proceedPlan,
      searchMarket,
      waitingOnYou,
      siteBtn,
      addLabelBtn,
      installBtn,
      toggleSwitch,
      bundleBtn,
      rmAttBtn,
      rmProjBtn,
      catInstSpan,
      nonInteractiveInstallTitle,
      nonInteractiveRemoveTitle
    );
    runI18nOnBody(body);

    expect(showAll.textContent).toBe('显示全部 (12)');
    expect(restoreCleared.textContent).toBe('恢复已清除的 3 项');
    expect(resetCleared.textContent).toBe('重置（已清除 3 项）');
    expect(hideNonAdmin.textContent).toBe('隐藏非管理员 (4)');
    expect(showHidden.textContent).toBe('显示全部（已隐藏 4 项）');
    expect(showSidebar.textContent).toBe('在侧边栏显示 (3/8)');
    expect(startSub.textContent).toBe('正在启动 3 个子代理');
    expect(waitTimers.textContent).toBe('等待 2 个计时器');
    expect(waitBg.textContent).toBe('正在等待 2 个后台任务');
    expect(stepsProg.textContent).toBe('3/5 步 · 1 失败 · 2 跳过');
    expect(schedMin.textContent).toBe('工作日 每 15 分钟');
    expect(schedHr.textContent).toBe('每 2 小时');
    expect(schedDaily.textContent).toBe('每日 9:00 AM');
    expect(schedMonth.textContent).toBe('每月 15 日 9:00 AM、5:00 PM');
    expect(schedDays.textContent).toBe('周一、周三、周五 8:30 AM');
    expect(nextRun.textContent).toBe('下次运行：明天约 9:00 AM');
    expect(triggered.textContent).toBe('触发于 5 分钟前');
    expect(readsRow.textContent).toBe('读取 repo，只读');
    expect(noSettings.textContent).toBe('没有匹配“proxy”的设置');
    expect(allowTo.textContent).toBe('允许 this plugin 执行：read files？');
    expect(allowedIn.textContent).toBe('已在 AgyTheme 中允许');
    expect(disabledAdmin.textContent).toBe('Auto Mode（已由管理员禁用）');
    expect(conflictKey.textContent).toBe('与“New Conversation”冲突（按 Enter 替换）');
    expect(browserAct.textContent).toBe('正在使用浏览器 · Navigating（4s）');
    expect(cuaUnavail.textContent).toBe('2 个智能体正在运行，暂不可用实时预览');
    expect(livePrevDetail.textContent).toBe('实时预览不可用 · 未安装');
    expect(certProceed.textContent).toBe('继续前往 localhost（不安全）');
    expect(portNone.textContent).toBe('端口 3000 上没有正在运行的服务');
    expect(gitPush.textContent).toBe('推送 2 个提交至 main');
    expect(gitCommit.textContent).toBe('将 3 个文件变更提交至');
    expect(hiddenLines.textContent).toBe('…（上方已隐藏 12 行）');
    expect(sshConn.textContent).toBe('正在连接 devbox…');
    expect(toolsEn.textContent).toBe('已启用 5 个工具');
    expect(skillsTok.textContent).toBe('技能：1,240 tokens');
    expect(instIn.textContent).toBe('安装于 ~/.agy');
    expect(inclBy.textContent).toBe('引用自 config.json');
    expect(replies.textContent).toBe('5 条回复');
    expect(reacted.textContent).toBe('你 回应了 👍');
    expect(reqField.textContent).toBe('API 密钥（必填）');
    expect(intentSteps.textContent).toBe('Summary（步骤 1–4）（仅意图）');
    expect(ptrWait.textContent).toBe('Agent · 等待指针');
    expect(readOnlyVal.textContent).toBe('workspace，只读');
    expect(digitArchived.textContent).toBe('2026 Q1（已归档）');
    expect(localRunVal.textContent).toBe('Gemini 4 · 本机');
    expect(remoteRunVal.textContent).toBe('Gemini 4 · 远程');
    expect(forkedFrom.textContent).toBe('分叉自 Main');
    expect(credExpire.textContent).toBe('凭证将在 2 小时 后过期，请刷新凭证以保持此自动化任务运行。');
    expect(proceedPlan.textContent).toBe('按实施计划继续并附上 2 条评论');
    expect(searchMarket.textContent).toBe('在插件市场中搜索“figma”');
    expect(waitingOnYou.textContent).toBe('2 项等待您处理');
    expect(siteBtn.getAttribute('aria-label')).toBe('连接安全。查看网站信息');
    expect(addLabelBtn.getAttribute('aria-label')).toBe('为 work@example.com 添加标签');
    expect(installBtn.getAttribute('aria-label')).toBe('安装 Cloudflare');
    expect(toggleSwitch.getAttribute('aria-label')).toBe('切换 GitHub');
    expect(bundleBtn.getAttribute('aria-label')).toBe('添加组合包 Workspace');
    expect(rmAttBtn.getAttribute('aria-label')).toBe('移除 screenshot.png');
    expect(rmProjBtn.getAttribute('aria-label')).toBe('从项目移除');
    expect(catInstSpan.getAttribute('aria-label')).toBe('Plugin：安装于 ~/.agy');
    expect(nonInteractiveInstallTitle.getAttribute('title')).toBe('Install bun and fix tests');
    expect(nonInteractiveRemoveTitle.getAttribute('title')).toBe('Remove deprecated hooks');
  });

  test('scopes ambiguous short words strictly to their UI containers and leaves unrelated occurrences untouched', () => {
    const settingsPlanHeading = makeEl('h3', {}, 'Plan');
    const settingsPlanSection = makeEl(
      'div',
      { class: 'space-y-2' },
      makeEl('div', {}, settingsPlanHeading),
      makeEl('div', {}, 'Your plan: Google AI Ultra')
    );
    const agentPlanHeading = makeEl('h3', {}, 'Plan');
    const useVoiceBtn = makeEl('button', { 'data-testid': 'voice-picker-use' }, makeText('Use '), makeText('Arlo'));
    const plainUse = makeEl('span', {}, 'Use Arlo');
    const endCallBtn = makeEl('button', { 'data-testid': 'voice-call-end' }, 'End');
    const plainEnd = makeEl('span', {}, 'End');
    const feedsHeading = makeEl('div', { 'data-testid': 'feeds-view' }, makeEl('h1', {}, 'Feeds'));
    const plainFeeds = makeEl('span', {}, 'Feeds');
    const resolveBtn = makeEl('button', { 'data-testid': 'conversation-resolve-button' }, 'Resolve');
    const plainResolve = makeEl('span', {}, 'Resolve');
    const allFilterBtn = makeEl('button', { 'data-testid': 'filter-environment-all' }, 'All');
    const plainAll = makeEl('span', {}, 'All');
    const okBtn = makeEl('button', { 'data-testid': 'webview-prompt-ok' }, 'OK');
    const plainOk = makeEl('span', {}, 'OK');
    const fyiBadge = makeEl('div', { 'data-testid': 'session-message-fyi-badge' }, makeEl('span', {}, 'FYI'));
    const plainFyi = makeEl('span', {}, 'FYI');
    const authHere = makeEl('div', { 'data-banner-key': 'auth-status' }, makeEl('button', {}, 'here'));
    const plainHere = makeEl('span', {}, 'here');
    const eventOpt = makeEl('div', { 'data-testid': 'trigger-option-selector' }, makeEl('button', {}, 'Event'));
    const plainEvent = makeEl('span', {}, 'Event');
    const selfLabel = makeEl('span', {}, 'Self');
    const selfGroup = makeEl('div', {}, selfLabel, makeEl('div', { 'data-testid': 'trigger-cel-self-row' }));
    const plainSelf = makeEl('span', {}, 'Self');
    const repoOpt = makeEl('div', { 'data-testid': 'filter-sort-by' }, makeEl('span', {}, 'Repo'));
    const plainRepo = makeEl('span', {}, 'Repo');
    const appsHeading = makeEl('h3', {}, 'Apps');
    const plainApps = makeEl('p', {}, 'Apps');
    const runsHeading = makeEl('section', { 'data-testid': 'automation-runs' }, makeEl('h3', {}, 'Runs'));
    const plainRuns = makeEl('span', {}, 'Runs');
    const playBtn = makeEl('button', { 'aria-label': 'Play' });
    const seekSlider = makeEl('div', { role: 'slider', 'aria-label': 'Seek' });
    const cancelBtn = makeEl('button', { 'aria-label': 'Cancel' });
    const autoSummary = makeEl(
      'p',
      {},
      makeText('Runs '),
      makeEl('button', { 'data-testid': 'automation-schedule-value' }, 'Daily at 9:00 AM'),
      makeText(' '),
      makeText('in'),
      makeText(' '),
      makeEl('button', { 'data-testid': 'sidecar-project-link' }, 'AgyTheme'),
      makeText(' '),
      makeText('with'),
      makeText(' '),
      makeEl('button', { 'data-testid': 'automation-model-value' }, 'Gemini 4 Neon'),
      makeText(' '),
      makeText('on this computer.')
    );
    const nonSwarmThreads = makeEl('span', {}, 'Threads');
    const nonSwarmFrom = makeEl('span', {}, 'From coordinator');

    const body = makeEl(
      'body',
      {},
      settingsPlanSection,
      agentPlanHeading,
      useVoiceBtn,
      plainUse,
      endCallBtn,
      plainEnd,
      feedsHeading,
      plainFeeds,
      resolveBtn,
      plainResolve,
      allFilterBtn,
      plainAll,
      okBtn,
      plainOk,
      fyiBadge,
      plainFyi,
      authHere,
      plainHere,
      eventOpt,
      plainEvent,
      selfGroup,
      plainSelf,
      repoOpt,
      plainRepo,
      appsHeading,
      plainApps,
      runsHeading,
      plainRuns,
      playBtn,
      seekSlider,
      cancelBtn,
      autoSummary,
      nonSwarmThreads,
      nonSwarmFrom
    );
    runI18nOnBody(body);

    expect(settingsPlanHeading.textContent).toBe('方案套餐');
    expect(agentPlanHeading.textContent).toBe('计划');
    expect(useVoiceBtn.textContent).toBe('使用 Arlo');
    expect(plainUse.textContent).toBe('Use Arlo');
    expect(endCallBtn.textContent).toBe('结束');
    expect(plainEnd.textContent).toBe('End');
    expect(feedsHeading.textContent).toBe('动态');
    expect(plainFeeds.textContent).toBe('Feeds');
    expect(resolveBtn.textContent).toBe('标为已解决');
    expect(plainResolve.textContent).toBe('Resolve');
    expect(allFilterBtn.textContent).toBe('全部');
    expect(plainAll.textContent).toBe('All');
    expect(okBtn.textContent).toBe('确定');
    expect(plainOk.textContent).toBe('OK');
    expect(fyiBadge.textContent).toBe('仅供参考');
    expect(plainFyi.textContent).toBe('FYI');
    expect(authHere.textContent).toBe('此处登录');
    expect(plainHere.textContent).toBe('here');
    expect(eventOpt.textContent).toBe('事件');
    expect(plainEvent.textContent).toBe('Event');
    expect(selfLabel.textContent).toBe('自身');
    expect(plainSelf.textContent).toBe('Self');
    expect(repoOpt.textContent).toBe('仓库');
    expect(plainRepo.textContent).toBe('Repo');
    expect(appsHeading.textContent).toBe('应用');
    expect(plainApps.textContent).toBe('Apps');
    expect(runsHeading.textContent).toBe('运行记录');
    expect(plainRuns.textContent).toBe('Runs');
    expect(playBtn.getAttribute('aria-label')).toBe('播放');
    expect(seekSlider.getAttribute('aria-label')).toBe('拖动进度');
    expect(cancelBtn.getAttribute('aria-label')).toBe('Cancel');
    expect(autoSummary.textContent).toBe('运行：每日 9:00 AM，位于 AgyTheme，使用 Gemini 4 Neon，运行于本机。');
    expect(nonSwarmThreads.textContent).toBe('Threads');
    expect(nonSwarmFrom.textContent).toBe('From coordinator');
  });

  test('translates Swarm plugin frame dynamic templates and Swarm-only short labels', () => {
    const showPosts = makeEl('button', {}, 'Show 50 earlier posts (120 older)');
    const loadPosts = makeEl('span', {}, 'Loading earlier posts… (120 older)');
    const retryPosts = makeEl('button', {}, 'Retry loading 10 earlier posts');
    const waitAt = makeEl('span', {}, 'Waiting on @extractor');
    const workAt = makeEl('span', {}, 'Working for @extractor');
    const openAt = makeEl('button', {}, 'Open @translator');
    const tasksDone = makeEl('span', {}, '3 of 5 tasks done');
    const coordDone = makeEl('span', {}, 'Coordinator · 3 of 5 done');
    const goSeq = makeEl('button', {}, 'Go to #12 (extractor)');
    const postMissing = makeEl('div', {}, 'Post #12 was not found');
    const stuckAt = makeEl('div', {}, '@worker-1 looks stuck');
    const quotaAt = makeEl('div', {}, '@worker-2 ran out of quota');
    const errAt = makeEl('div', {}, '@worker-3 hit an error');
    const fromWho = makeEl('span', {}, 'From coordinator');
    const toWho = makeEl('span', {}, 'To extractor');
    const everyoneCh = makeEl('span', {}, 'Everyone in #main');
    const threadsLbl = makeEl('span', {}, 'Threads');
    const nowLbl = makeEl('span', {}, 'Now');
    const progressLbl = makeEl('span', {}, 'Progress');
    const stuckLbl = makeEl('span', {}, 'Stuck');
    const movingLbl = makeEl('span', {}, 'Moving');
    const restingLbl = makeEl('span', {}, 'Resting');
    const retiredLbl = makeEl('span', {}, 'Retired');

    const body = makeEl(
      'body',
      {},
      showPosts,
      loadPosts,
      retryPosts,
      waitAt,
      workAt,
      openAt,
      tasksDone,
      coordDone,
      goSeq,
      postMissing,
      stuckAt,
      quotaAt,
      errAt,
      fromWho,
      toWho,
      everyoneCh,
      threadsLbl,
      nowLbl,
      progressLbl,
      stuckLbl,
      movingLbl,
      restingLbl,
      retiredLbl
    );
    runI18nOnBody(body, { swarmFrame: true });

    expect(showPosts.textContent).toBe('显示更早的 50 条帖子（还有 120 条）');
    expect(loadPosts.textContent).toBe('正在加载更早的帖子…（还有 120 条）');
    expect(retryPosts.textContent).toBe('重试加载更早的 10 条帖子');
    expect(waitAt.textContent).toBe('等待 @extractor');
    expect(workAt.textContent).toBe('正为 @extractor 执行任务');
    expect(openAt.textContent).toBe('打开 @translator');
    expect(tasksDone.textContent).toBe('已完成 3 / 5 项任务');
    expect(coordDone.textContent).toBe('协调器 · 已完成 3 / 5');
    expect(goSeq.textContent).toBe('前往第 #12 条（extractor）');
    expect(postMissing.textContent).toBe('未找到第 #12 条帖子');
    expect(stuckAt.textContent).toBe('@worker-1 似乎卡住了');
    expect(quotaAt.textContent).toBe('@worker-2 额度已用尽');
    expect(errAt.textContent).toBe('@worker-3 遇到错误');
    expect(fromWho.textContent).toBe('来自 coordinator');
    expect(toWho.textContent).toBe('发给 extractor');
    expect(everyoneCh.textContent).toBe('#main 中的所有人');
    expect(threadsLbl.textContent).toBe('线程');
    expect(nowLbl.textContent).toBe('当前');
    expect(progressLbl.textContent).toBe('进度');
    expect(stuckLbl.textContent).toBe('阻塞');
    expect(movingLbl.textContent).toBe('推进中');
    expect(restingLbl.textContent).toBe('空闲');
    expect(retiredLbl.textContent).toBe('已退出');
  });

  test('preserves all immutable exclusion guards including markdown, code, editors, and AgyTheme widgets', () => {
    const codeEl = makeEl('code', {}, '20% left');
    const preEl = makeEl('pre', {}, 'Your plan: Google AI Ultra');
    const mdEl = makeEl('div', { 'data-markdown-root': 'true' }, makeEl('p', {}, 'Show all (12)'));
    const userMsg = makeEl('div', { 'data-testid': 'user-message-content' }, makeEl('span', {}, 'Settings'));
    const monaco = makeEl('div', { class: 'monaco-editor' }, makeEl('input', { placeholder: 'Settings' }), makeEl('span', {}, 'Settings'));
    const xterm = makeEl('div', { class: 'xterm' }, makeEl('span', {}, '2 tasks running'));
    const lexical = makeEl('div', { 'data-lexical-editor': 'true' }, makeEl('span', {}, 'Settings'));
    const studioOverlay = makeEl('div', { id: 'ag-studio-overlay' }, makeEl('span', {}, 'Settings'));
    const metricsPill = makeEl('div', { id: 'ag-live-metrics-pill' }, makeEl('span', {}, 'Settings'));
    const noI18nBtn = makeEl('button', { id: 'ag-sidebar-studio-btn', 'data-ag-no-i18n': 'true', title: 'Settings' }, 'Settings');
    const normalInput = makeEl('input', { placeholder: 'Settings' });

    const body = makeEl(
      'body',
      {},
      codeEl,
      preEl,
      mdEl,
      userMsg,
      monaco,
      xterm,
      lexical,
      studioOverlay,
      metricsPill,
      noI18nBtn,
      normalInput
    );
    runI18nOnBody(body, { dict: { Settings: '设置' } });

    expect(codeEl.textContent).toBe('20% left');
    expect(preEl.textContent).toBe('Your plan: Google AI Ultra');
    expect(mdEl.textContent).toBe('Show all (12)');
    expect(userMsg.textContent).toBe('Settings');
    expect(monaco.childNodes[0]!.getAttribute('placeholder')).toBe('Settings');
    expect(monaco.childNodes[1]!.textContent).toBe('Settings');
    expect(xterm.textContent).toBe('2 tasks running');
    expect(lexical.textContent).toBe('Settings');
    expect(studioOverlay.textContent).toBe('Settings');
    expect(metricsPill.textContent).toBe('Settings');
    expect(noI18nBtn.textContent).toBe('Settings');
    expect(noI18nBtn.getAttribute('title')).toBe('Settings');
    expect(normalInput.getAttribute('placeholder')).toBe('设置');
  });
});
