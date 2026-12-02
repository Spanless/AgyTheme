import { expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT_DIR, RUNTIME_DIR, STYLES_DIR, THEMES_DIR, readRuntimePart, sortedFiles } from './helpers.ts';

function extractCssVars(css: string): Set<string> {
  const out = new Set<string>();
  for (const m of css.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)) {
    if (m[1]) out.add(m[1]);
  }
  return out;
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
  expect(telemetryCss).toContain('.ag-lm-ring-arc');
  expect(telemetryCss).toContain('var(--ag-theme-c-cache');
  expect(telemetryCss).toContain('var(--ag-theme-c-fresh');
  expect(telemetryCss).toContain('var(--ag-theme-c-think');
  expect(telemetryCss).toContain('var(--ag-theme-c-resp');
  expect(telemetryCss).toContain('var(--ag-theme-c-mcp');
  expect(telemetryCss).toContain('var(--ag-theme-c-curve');
  expect(telemetryCss).toContain('var(--ag-theme-bar-radius');
  expect(telemetryCss).toContain('#ag-telemetry-dock-btn');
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
  expect(hostRenderJs).toContain('function renderContextPanel');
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

  const sidebarEntryJs = readRuntimePart('25-sidebar-entry.js');
  expect(sidebarEntryJs).toContain('-webkit-app-region:no-drag');
  expect(sidebarEntryJs).toContain('z-index:90');
  expect(sidebarEntryJs).toContain('[data-main-content-body]');
  expect(sidebarEntryJs).not.toContain('html[data-ag-theme="monolith"]');
});

test('all theme packs have valid manifests, scoped CSS, light/dark token parity, and CSP-safe hooks', () => {
  const dirs = fs
    .readdirSync(THEMES_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  expect(dirs).toContain('classic');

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

    const baseCss = fs.readFileSync(path.join(dir, 'base.css'), 'utf8');
    const lightCss = fs.readFileSync(path.join(dir, 'light.css'), 'utf8');
    const darkCss = fs.readFileSync(path.join(dir, 'dark.css'), 'utf8');
    const scope = `html[data-ag-theme="${id}"]`;
    const cssParts = [baseCss, lightCss, darkCss];
    for (const optFile of ['telemetry.css', 'icons.css']) {
      const p = path.join(dir, optFile);
      if (fs.existsSync(p)) cssParts.push(fs.readFileSync(p, 'utf8'));
    }
    for (const css of cssParts) {
      expect(css).toContain(scope);
      expect(css).not.toMatch(/url\(\s*['"]?https?:\/\//i);
    }

    const lightVars = extractCssVars(lightCss);
    const darkVars = extractCssVars(darkCss);
    expect([...lightVars].sort()).toEqual([...darkVars].sort());

    // Core surface tokens must stay 100% solid opaque hex (no translucent rgba bleed on cards/popovers/menus).
    for (const [modeName, css] of [
      ['light', lightCss],
      ['dark', darkCss]
    ] as const) {
      for (const tok of ['--background', '--card', '--popover', '--glass', '--muted', '--sidebar', '--sidebar-muted']) {
        const matches = [...css.matchAll(new RegExp(`${tok}\\s*:\\s*([^;]+);`, 'g'))];
        expect(matches.length).toBeGreaterThan(0);
        for (const m of matches) {
          expect(`${id}/${modeName} ${tok}=${m[1]}`).not.toMatch(/rgba\(|transparent/i);
        }
      }
    }

    const hookPath = path.join(dir, 'hook.js');
    if (fs.existsSync(hookPath)) {
      const hookSrc = fs.readFileSync(hookPath, 'utf8');
      expect(hookSrc).not.toMatch(/\beval\s*\(|\bnew\s+Function\b/);
      expect(() => new vm.Script(`(function(ctx){\n${hookSrc}\n})`, { filename: `themes/${id}/hook.js` })).not.toThrow();
    }
  }

  const classicTelemetry = fs.readFileSync(path.join(THEMES_DIR, 'classic', 'telemetry.css'), 'utf8');
  expect(classicTelemetry).toContain('--ag-theme-c-cache:');
  expect(classicTelemetry).toContain('--ag-theme-c-fresh:');
  expect(classicTelemetry).toContain('--ag-theme-c-think:');
  expect(classicTelemetry).toContain('--ag-theme-c-curve:');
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
  expect(dict['Enable Sandbox Mode']).toBe(dict['Enable sandbox mode']);
  expect(dict['Commands Outside Sandbox']).toBe(dict['Commands outside sandbox']);
  expect(typeof dict['Thinking effort']).toBe('string');
  expect(typeof dict['Inbox Mode']).toBe('string');
  expect(typeof dict['Export GIF']).toBe('string');
});

test('docs, assets and pane postMessage contract stay synchronized', () => {
  const readme = fs.readFileSync(path.join(ROOT_DIR, 'README.md'), 'utf8');
  const skill = fs.readFileSync(path.join(ROOT_DIR, 'SKILL.md'), 'utf8');
  const paneJs = fs.readFileSync(path.join(ROOT_DIR, 'core', 'pane', 'pane.js'), 'utf8');

  expect(readme).toContain('https://github.com/Spanless/AgyTheme');
  expect(readme).toContain('https://raw.githubusercontent.com/Spanless/AgyTheme/main/SKILL.md');
  expect(readme).toContain('<details>');
  expect(readme).toContain('assets/showcase.webp');
  expect(readme).toContain('assets/light-dark-themes.png');
  expect(readme).toContain('assets/status-bar.png');
  expect(readme).toContain('assets/telemetry-dock.png');
  expect(readme).toContain('autoUpdate');
  expect(readme).toContain('channel');
  expect(readme).toContain('cdpAutoRelaunch');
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
  expect(skill).toContain('cold-start-active-wal');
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

  const studioJs = fs.readFileSync(path.join(ROOT_DIR, 'core', 'studio', 'studio.js'), 'utf8');
  expect(studioJs).toContain('/api/themes/css');
  expect(studioJs).toContain('scope=studio');

  const paneCss = fs.readFileSync(path.join(ROOT_DIR, 'core', 'pane', 'pane.css'), 'utf8');
  expect(paneCss).not.toContain('#ag-dock-settings-btn');
  expect(paneCss).not.toContain('.ag-set-overlay');

  const skeletonCss = fs.readFileSync(path.join(ROOT_DIR, 'core', 'styles', '10-theme-skeleton.css'), 'utf8');
  expect(skeletonCss).toContain('[data-base-ui-portal]');
  expect(skeletonCss).toContain('[data-hover-card-popup]');
});
