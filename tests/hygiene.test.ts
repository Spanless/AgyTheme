import { expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT_DIR, RUNTIME_DIR, STYLES_DIR, THEMES_DIR, readRuntimePart, sortedFiles } from './helpers.ts';

const OPAQUE_HEX_RE = /^#[0-9a-fA-F]{6}$/;

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function contrastRatioHex(fg: string, bg: string): number {
  const lum = (hex: string) => {
    const r = parseInt(hex.slice(1, 3), 16) / 255;
    const g = parseInt(hex.slice(3, 5), 16) / 255;
    const b = parseInt(hex.slice(5, 7), 16) / 255;
    const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  };
  const l1 = lum(fg);
  const l2 = lum(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

test('neutral base CSS, telemetry CSS, and runtime JS follow theme pack architecture', () => {
  const styleFiles = sortedFiles(STYLES_DIR, '.css');
  expect(styleFiles).not.toContain('10-light.css');
  expect(styleFiles).not.toContain('20-dark.css');

  const baseCss = fs.readFileSync(path.join(STYLES_DIR, '00-base.css'), 'utf8');
  expect(baseCss).not.toContain('#2B7FFF');
  expect(baseCss).not.toContain('#181818');
  expect(baseCss).not.toContain('#363636');
  expect(baseCss).not.toContain('-0.012em');
  expect(baseCss).not.toContain('font-weight: 450');

  const telemetryCss = fs.readFileSync(path.join(STYLES_DIR, '30-telemetry.css'), 'utf8');
  expect(telemetryCss).toContain('.ag-live-metrics-pill');
  expect(telemetryCss).not.toContain('.ag-lm-ring-arc');
  expect(telemetryCss).not.toContain('.ag-lm-ring-btn');
  expect(telemetryCss).toContain('var(--ag-theme-c-cache');
  expect(telemetryCss).toContain('var(--ag-theme-c-fresh');
  expect(telemetryCss).toContain('var(--ag-theme-c-think');
  expect(telemetryCss).toContain('var(--ag-theme-c-resp');
  expect(telemetryCss).toContain('var(--ag-theme-c-mcp');
  expect(telemetryCss).toContain('var(--ag-theme-c-curve');
  expect(telemetryCss).toContain('var(--ag-theme-bar-radius');
  expect(telemetryCss).not.toContain('#ag-telemetry-dock-btn');
  expect(telemetryCss).not.toContain('.ag-dk-hrow');
  expect(telemetryCss).not.toMatch(/^#ag-telemetry-dock(\s|\{)/m);
  expect(telemetryCss).not.toMatch(/^#ag-telemetry-hover(\s|\{)/m);
  expect(telemetryCss).not.toContain('@container ag-dock');

  const dockCss = fs.readFileSync(path.join(ROOT_DIR, 'core', 'pane', 'dock.css'), 'utf8');
  expect(dockCss).toContain('#ag-telemetry-dock {');
  expect(dockCss).toContain('#ag-telemetry-hover {');
  expect(dockCss).toContain('@container ag-dock');
  expect(dockCss).not.toContain('.ag-dk-hrow');

  const hostRenderJs = readRuntimePart('45-telemetry-render.js');
  expect(hostRenderJs).toContain('function renderPillMetrics');
  expect(hostRenderJs).toContain('function renderDetailPanel');
  expect(hostRenderJs).not.toContain('renderContextPanel');
  expect(hostRenderJs).not.toContain('renderContextRing');
  expect(hostRenderJs).not.toContain('renderDockBody');
  expect(hostRenderJs).not.toContain('renderDockUnifiedChart');

  const dockRenderJs = fs.readFileSync(path.join(ROOT_DIR, 'core', 'pane', 'dock-render.js'), 'utf8');
  expect(dockRenderJs).toContain('function renderDockBody');
  expect(dockRenderJs).toContain('function renderDockUnifiedChart');
  expect(dockRenderJs).toContain('function renderDockContextHover');

  const js = sortedFiles(RUNTIME_DIR, '.js').map(readRuntimePart).join('\n');
  expect(js).toContain('data-ag-theme');
  expect(js).toContain('data-ag-preset');
  expect(js).toContain('data-ag-icon');
  expect(js).toContain("'agytheme-style'");
  expect(js).toContain("'ag-theme-pack'");
  expect(js).not.toContain('cascade-system-message-toolbar');
  expect(js).not.toContain('renderTurnBadge');
  expect(js).not.toContain('ag-telemetry-sash');
  expect(js).not.toContain('ctx-growth');

  expect(fs.existsSync(path.join(RUNTIME_DIR, '25-sidebar-entry.js'))).toBe(false);
  expect(fs.existsSync(path.join(STYLES_DIR, '25-icons.css'))).toBe(true);
  expect(fs.existsSync(path.join(ROOT_DIR, 'core', 'studio', 'mcp-app-sdk.js'))).toBe(true);
});

test('all theme packs have valid manifests, scoped CSS, palette.json SSOT with WCAG AA, and CSP-safe hooks', () => {
  const dirs = fs
    .readdirSync(THEMES_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  expect(dirs).toContain('classic');

  type ModePalette = {
    surfaces: Record<string, string>;
    ink: Record<string, string>;
    brand: Record<string, string>;
    telemetry?: Record<string, string>;
  };
  type ThemePalette = {
    version: number;
    light: ModePalette;
    dark: ModePalette;
  };

  const coreSurfaces = [
    'shell',
    'background',
    'card',
    'popover',
    'secondary',
    'muted',
    'sidebarSecondary',
    'sidebarMuted'
  ] as const;

  for (const id of dirs) {
    const dir = path.join(THEMES_DIR, id);
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'theme.json'), 'utf8')) as {
      id: string;
      name: string;
      subtitle: string;
      description: string;
      order: number;
      version: string;
      accent: { dark: string; light: string };
      swatches: { dark: string[]; light: string[] };
    };
    expect(manifest.id).toBe(id);
    expect(manifest.name.length).toBeGreaterThan(0);
    expect(typeof manifest.order).toBe('number');
    expect(manifest.accent.dark.length).toBeGreaterThan(0);
    expect(manifest.accent.light.length).toBeGreaterThan(0);
    expect(manifest.swatches.dark.length).toBeGreaterThan(0);
    expect(manifest.swatches.light.length).toBeGreaterThan(0);

    expect(fs.existsSync(path.join(dir, 'light.css'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'dark.css'))).toBe(false);

    const palette = JSON.parse(fs.readFileSync(path.join(dir, 'palette.json'), 'utf8')) as ThemePalette;
    expect(palette.version).toBe(1);
    for (const modeName of ['light', 'dark'] as const) {
      const mode = palette[modeName];
      for (const surface of coreSurfaces) {
        expect(`${id}/${modeName} surfaces.${surface}=${mode.surfaces[surface]}`).toMatch(
          new RegExp(`=${OPAQUE_HEX_RE.source.slice(1)}`)
        );
      }
      for (const [label, fg, bg] of [
        ['ink.foreground/background', mode.ink.foreground, mode.surfaces.background],
        ['ink.foreground/card', mode.ink.foreground, mode.surfaces.card],
        ['ink.foreground/popover', mode.ink.foreground, mode.surfaces.popover],
        ['ink.secondary/background', mode.ink.secondary, mode.surfaces.background],
        ['brand.primaryForeground/primary', mode.brand.primaryForeground, mode.brand.primary],
        ['brand.accentForeground/accent', mode.brand.accentForeground, mode.brand.accent]
      ] as const) {
        expect(`${id}/${modeName} ${label} fg=${fg}`).toMatch(/=#[0-9a-fA-F]{6}$/);
        expect(`${id}/${modeName} ${label} bg=${bg}`).toMatch(/=#[0-9a-fA-F]{6}$/);
        expect(contrastRatioHex(fg, bg)).toBeGreaterThanOrEqual(4.5);
      }
    }

    const baseCss = fs.readFileSync(path.join(dir, 'base.css'), 'utf8');
    const scope = `html[data-ag-theme="${id}"]`;
    const cssParts = [baseCss];
    for (const optFile of ['telemetry.css', 'icons.css']) {
      const p = path.join(dir, optFile);
      if (fs.existsSync(p)) cssParts.push(fs.readFileSync(p, 'utf8'));
    }
    for (const css of cssParts) {
      expect(css).toContain(scope);
      expect(css).not.toMatch(/url\(\s*['"]?https?:\/\//i);
    }

    const hookPath = path.join(dir, 'hook.js');
    if (fs.existsSync(hookPath)) {
      const hookSrc = fs.readFileSync(hookPath, 'utf8');
      expect(hookSrc).not.toMatch(/\beval\s*\(|\bnew\s+Function\b/);
      expect(() => new vm.Script(`(function(ctx){\n${hookSrc}\n})`, { filename: `themes/${id}/hook.js` })).not.toThrow();
    }
  }

  const washiManifest = JSON.parse(fs.readFileSync(path.join(THEMES_DIR, 'washi', 'theme.json'), 'utf8')) as {
    description: string;
  };
  const washiIconsCss = stripCssComments(fs.readFileSync(path.join(THEMES_DIR, 'washi', 'icons.css'), 'utf8'));
  const washiIconDefs = washiIconsCss.match(/--ag-ico-[a-z0-9-]+\s*:/g) ?? [];
  expect(washiIconDefs.length).toBe(21);
  expect(washiManifest.description).toContain('二十一枚');
  expect(washiManifest.description).not.toContain('二十二枚');

  const classicPalette = JSON.parse(
    fs.readFileSync(path.join(THEMES_DIR, 'classic', 'palette.json'), 'utf8')
  ) as ThemePalette;
  for (const modeName of ['light', 'dark'] as const) {
    const tel = classicPalette[modeName].telemetry ?? {};
    expect(tel.cache?.length ?? 0).toBeGreaterThan(0);
    expect(tel.fresh?.length ?? 0).toBeGreaterThan(0);
    expect(tel.think?.length ?? 0).toBeGreaterThan(0);
    expect(tel.curve?.length ?? 0).toBeGreaterThan(0);
  }
});

test('core/i18n.json has 2500+ entries and preserves English model/effort names', () => {
  const dict = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'core', 'i18n.json'), 'utf8')) as Record<string, unknown>;
  expect(Object.keys(dict).length).toBeGreaterThanOrEqual(2500);
  expect(typeof dict.Settings).toBe('string');
  expect(Object.hasOwn(dict, 'Minimal')).toBe(false);
  expect(Object.hasOwn(dict, 'Low')).toBe(false);
  expect(Object.hasOwn(dict, 'Medium')).toBe(false);
  expect(Object.hasOwn(dict, 'High')).toBe(false);
  expect(Object.hasOwn(dict, 'Extra')).toBe(false);
  expect(Object.hasOwn(dict, 'Extra High')).toBe(false);
  expect(Object.hasOwn(dict, 'XHigh')).toBe(false);
  expect(Object.hasOwn(dict, 'Max')).toBe(false);
  expect(Object.hasOwn(dict, 'Orchestrator')).toBe(false);
  expect(Object.hasOwn(dict, 'Orchestrator (Carbon)')).toBe(false);
  expect(Object.hasOwn(dict, 'Orchestrator (Argon)')).toBe(false);
  expect(Object.hasOwn(dict, 'Worktree')).toBe(false);
  expect(typeof dict['Enable Sandbox Mode']).toBe('string');
  expect(Object.hasOwn(dict, 'Enable sandbox mode')).toBe(false);
  expect(typeof dict['Commands Outside Sandbox']).toBe('string');
  expect(Object.hasOwn(dict, 'Commands outside sandbox')).toBe(false);
  expect(typeof dict['Thinking effort']).toBe('string');
  expect(typeof dict['Inbox Mode']).toBe('string');
  expect(typeof dict['Export GIF']).toBe('string');
});

test('docs, assets and pane postMessage contract stay synchronized', () => {
  const readme = fs.readFileSync(path.join(ROOT_DIR, 'README.md'), 'utf8');
  const skill = fs.readFileSync(path.join(ROOT_DIR, 'SKILL.md'), 'utf8');
  const security = fs.readFileSync(path.join(ROOT_DIR, 'SECURITY.md'), 'utf8');
  const paneJs = fs.readFileSync(path.join(ROOT_DIR, 'core', 'pane', 'pane.js'), 'utf8');
  const refFiles = sortedFiles(path.join(ROOT_DIR, 'references'), '.md');
  expect(refFiles.length).toBeGreaterThanOrEqual(3);

  const BANNED_DOC_STRINGS = [
    'cdpAutoRelaunch',
    'deadlockHealer',
    'studio_relaunch',
    'relaunch-host',
    'ListConversations',
    'buildClassicStage',
    'renderArtworkStage',
    '/api/settings',
    '/api/doctor',
    'conversationsDir',
    'single-icon-relay',
    '自动重连'
  ];
  const docsToScan: Array<[string, string]> = [
    ['README.md', readme],
    ['SKILL.md', skill],
    ['SECURITY.md', security],
    ...refFiles.map((f): [string, string] => [
      `references/${f}`,
      fs.readFileSync(path.join(ROOT_DIR, 'references', f), 'utf8')
    ])
  ];
  for (const [docName, content] of docsToScan) {
    for (const banned of BANNED_DOC_STRINGS) {
      expect(`${docName} contains banned legacy string "${banned}"`).toBe(
        content.includes(banned) ? `${docName} MUST NOT contain "${banned}"` : `${docName} contains banned legacy string "${banned}"`
      );
    }
  }

  expect(readme).toContain('https://github.com/Spanless/AgyTheme');
  expect(readme).toContain('https://raw.githubusercontent.com/Spanless/AgyTheme/main/SKILL.md');
  expect(readme).toContain('<details>');
  expect(readme).toContain('assets/showcase.webp');
  expect(readme).toContain('assets/light-dark-themes.png');
  expect(readme).toContain('assets/status-bar.png');
  expect(readme).toContain('assets/telemetry-dock.png');
  expect(readme).toContain('autoUpdate');
  expect(readme).toContain('channel');
  expect(readme).not.toContain('<your-username>');
  expect(readme).not.toContain('状态灯');
  expect(readme).not.toContain('琥珀');
  expect(readme).not.toContain('点击固定');
  expect(readme).not.toContain('turn-hover-card.png');
  expect(readme).not.toContain('每轮统计');
  expect(readme).not.toContain('每轮回复统计');

  expect(skill).toContain('autoUpdate');
  expect(skill).toContain('update');
  expect(skill).toContain('releases/latest');
  expect(skill).toContain('SHA256SUMS');
  expect(skill).toContain('dictCount >= 2500');

  expect(fs.existsSync(path.join(ROOT_DIR, 'assets', 'showcase.webp'))).toBe(true);
  expect(fs.existsSync(path.join(ROOT_DIR, 'assets', 'light-dark-themes.png'))).toBe(true);
  expect(fs.existsSync(path.join(ROOT_DIR, 'assets', 'status-bar.png'))).toBe(true);
  expect(fs.existsSync(path.join(ROOT_DIR, 'assets', 'telemetry-dock.png'))).toBe(true);
  expect(fs.existsSync(path.join(ROOT_DIR, 'assets', 'turn-hover-card.png'))).toBe(false);

  expect(paneJs).toContain('agytheme:state');
  expect(paneJs).toContain('agytheme:ready');
  expect(paneJs).toContain('agytheme:theme');
  expect(paneJs).toContain('getComputedStyle');
  expect(paneJs).toContain('ag-dock-alert');
  expect(paneJs).toContain('/api/themes/css');
  expect(paneJs).not.toContain('ag-dock-model');
  expect(paneJs).not.toContain('ag-dock-settings-btn');
  expect(paneJs).not.toContain('ag-dk-hrow');
  expect(paneJs).not.toContain('ag-settings-overlay');
  expect(paneJs).not.toContain('#ag-sidebar-studio-btn');

  const studioJs = fs.readFileSync(path.join(ROOT_DIR, 'core', 'studio', 'studio.js'), 'utf8');
  expect(studioJs).toContain('__AG_MCP_APP_SDK__');
  expect(studioJs).toContain('callServerTool');
  expect(studioJs).toContain('studio_get_theme_css');
  expect(studioJs).not.toContain('/api/settings');
  expect(studioJs).not.toContain('studio_relaunch');
  expect(studioJs).not.toContain('#ag-sidebar-studio-btn');

  const themeSyncJs = readRuntimePart('20-theme-sync.js');
  expect(themeSyncJs).not.toContain('agytheme:select-theme');
  expect(themeSyncJs).not.toContain('data-ag-theme-frame');

  const i18nEngineJs = readRuntimePart('60-i18n-engine.js');
  expect(i18nEngineJs).not.toContain('#ag-studio-overlay');
  expect(i18nEngineJs).not.toContain('#ag-studio-iframe');

  const paneCss = fs.readFileSync(path.join(ROOT_DIR, 'core', 'pane', 'pane.css'), 'utf8');
  expect(paneCss).not.toContain('#ag-dock-settings-btn');
  expect(paneCss).not.toContain('.ag-set-overlay');
});

test('vNext CSS and runtime performance & purity budget gates hold', () => {
  for (const file of sortedFiles(STYLES_DIR, '.css')) {
    const css = stripCssComments(fs.readFileSync(path.join(STYLES_DIR, file), 'utf8'));
    expect(css).not.toContain(':has(');
  }
  const themeDirs = fs
    .readdirSync(THEMES_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  for (const id of themeDirs) {
    const css = stripCssComments(fs.readFileSync(path.join(THEMES_DIR, id, 'base.css'), 'utf8'));
    expect(css).not.toContain(':has(');
  }

  const baseCss = stripCssComments(fs.readFileSync(path.join(STYLES_DIR, '00-base.css'), 'utf8'));
  expect(baseCss).not.toMatch(/\[class\*=/);

  const skeletonCss = fs.readFileSync(path.join(STYLES_DIR, '10-theme-skeleton.css'), 'utf8');
  expect(Buffer.byteLength(skeletonCss, 'utf8')).toBeLessThan(25 * 1024);
  const strippedSkeleton = stripCssComments(skeletonCss);
  expect(strippedSkeleton).not.toContain('[data-base-ui-portal]');
  expect(strippedSkeleton).not.toMatch(/:not\([^)]*#ag-live-metrics-pill/);

  // Every @scope block must gate on html[...] in its prelude (not inside the body, where implicit :scope makes it dead)
  // and must never nest &:pseudo inside a pseudo-element rule (invalid inside :is()).
  const extractScopeBlocks = (css: string): Array<{ prelude: string; body: string }> => {
    const blocks: Array<{ prelude: string; body: string }> = [];
    const re = /@scope\b([^{]*)\{/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(css)) !== null) {
      let depth = 1;
      let i = m.index + m[0].length;
      const start = i;
      while (i < css.length && depth > 0) {
        if (css[i] === '{') depth++;
        else if (css[i] === '}') depth--;
        i++;
      }
      blocks.push({ prelude: m[1].trim(), body: css.slice(start, i - 1) });
    }
    return blocks;
  };
  const cssFilesToAudit: Array<[string, string]> = [
    ...sortedFiles(STYLES_DIR, '.css').map((file): [string, string] => [
      `core/styles/${file}`,
      stripCssComments(fs.readFileSync(path.join(STYLES_DIR, file), 'utf8'))
    ]),
    ...themeDirs.map((id): [string, string] => [
      `core/themes/${id}/base.css`,
      stripCssComments(fs.readFileSync(path.join(THEMES_DIR, id, 'base.css'), 'utf8'))
    ])
  ];
  for (const [label, css] of cssFilesToAudit) {
    for (const { prelude, body } of extractScopeBlocks(css)) {
      expect(`${label} @scope body must not contain html[...]`).toBe(
        /\bhtml\s*\[/.test(body) ? `${label} has dead html[...] inside @scope body` : `${label} @scope body must not contain html[...]`
      );
      const rootPrelude = prelude.split(/\bto\s*\(/)[0] ?? '';
      if (rootPrelude.includes('[data-markdown-root]')) {
        // Markdown @scope rules must qualify with :scope so (0,1,1) beats 00-base.css (0,1,1) and host .prose rules.
        const selectors = Array.from(body.matchAll(/(?:^|[{}])\s*([^{}]+?)\s*\{/g)).map((sm) => sm[1].trim());
        for (const sel of selectors) {
          expect(`${label} markdown @scope selector "${sel}" must qualify with :scope`).toBe(
            sel.startsWith(':scope')
              ? `${label} markdown @scope selector "${sel}" must qualify with :scope`
              : `${label} markdown @scope selector "${sel}" lacks :scope specificity`
          );
        }
      }
    }
    expect(`${label} must not nest &:state inside ::-webkit-scrollbar-thumb`).toBe(
      /::-webkit-scrollbar-thumb\s*\{[^}]*&:/.test(css)
        ? `${label} nests &: inside ::-webkit-scrollbar-thumb`
        : `${label} must not nest &:state inside ::-webkit-scrollbar-thumb`
    );
  }

  const sceneArtCss = stripCssComments(fs.readFileSync(path.join(STYLES_DIR, '20-scene-art.css'), 'utf8'));
  expect(sceneArtCss).toContain('@container scroll-state(stuck: top)');
  expect(sceneArtCss).not.toMatch(/\[class\*=/);

  const iconsCss = stripCssComments(fs.readFileSync(path.join(STYLES_DIR, '25-icons.css'), 'utf8'));
  expect(iconsCss.match(/html\[data-ag-icon-pack="on"\]:not\(\[data-ag-native-theme="active"\]\)/g)?.length).toBe(2);
  expect(iconsCss).not.toContain('[data-ag-theme="classic"]');
  for (const { body } of extractScopeBlocks(iconsCss)) {
    expect(body).not.toMatch(/(?<!:scope)(?<!:where\()#antigravity\\\.agentSidePanelInputBox/);
    expect(body).not.toMatch(/(?<!:scope):is\(\.bg-sidebar,\s*aside/);
  }

  const telemetryUiJs = readRuntimePart('50-telemetry-ui.js');
  expect(telemetryUiJs).not.toContain('hostStore');
  expect(telemetryUiJs).not.toContain('store.subscribe');
  expect(telemetryUiJs).not.toContain('ag-telemetry-dock-btn');

  const iconTaggerJs = readRuntimePart('22-icon-tagger.js');
  expect(iconTaggerJs).not.toContain('getBoundingClientRect');
  expect(iconTaggerJs).not.toContain('attributes: true');

  const washiHookJs = fs.readFileSync(path.join(THEMES_DIR, 'washi', 'hook.js'), 'utf8');
  expect(washiHookJs).not.toContain('portalMutationObserver');
  expect(washiHookJs).not.toContain('composerMutationObserver');
});

test('skill references, version neutrality, and default user template stay synchronized', () => {
  const readme = fs.readFileSync(path.join(ROOT_DIR, 'README.md'), 'utf8');
  const skill = fs.readFileSync(path.join(ROOT_DIR, 'SKILL.md'), 'utf8');

  expect(skill).toContain('references/customization.md');
  expect(skill).toContain('references/theme-authoring.md');
  expect(skill).toContain('references/troubleshooting.md');
  expect(readme).toContain('references/customization.md');
  expect(readme).toContain('references/theme-authoring.md');
  expect(readme).toContain('references/troubleshooting.md');
  expect(skill).not.toMatch(/v\d+\.\d+\.\d+/);

  const customizationRef = fs.readFileSync(path.join(ROOT_DIR, 'references', 'customization.md'), 'utf8');
  const themeAuthoringRef = fs.readFileSync(path.join(ROOT_DIR, 'references', 'theme-authoring.md'), 'utf8');
  const troubleshootingRef = fs.readFileSync(path.join(ROOT_DIR, 'references', 'troubleshooting.md'), 'utf8');
  expect(customizationRef.trim().length).toBeGreaterThan(0);
  expect(themeAuthoringRef.trim().length).toBeGreaterThan(0);
  expect(troubleshootingRef.trim().length).toBeGreaterThan(0);

  const userCfg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'user', 'config.json'), 'utf8')) as {
    dynamicBackground: unknown;
    telemetryCacheMode: unknown;
    autoUpdate: unknown;
    modules: Record<string, unknown>;
  };
  expect(userCfg.dynamicBackground).toBe(true);
  expect(userCfg.telemetryCacheMode).toBe('session');
  expect(userCfg.autoUpdate).toBe(false);
  expect(Object.keys(userCfg.modules).sort()).toEqual([
    'customCss',
    'customJs',
    'i18n',
    'metrics',
    'theme',
    'zoomShortcuts'
  ]);

  const customCss = fs.readFileSync(path.join(ROOT_DIR, 'user', 'custom.css'), 'utf8');
  const customJs = fs.readFileSync(path.join(ROOT_DIR, 'user', 'custom.js'), 'utf8');
  expect(customCss.trim()).toBe('');
  expect(customJs.trim()).toBe('');
});
