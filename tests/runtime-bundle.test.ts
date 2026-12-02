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
