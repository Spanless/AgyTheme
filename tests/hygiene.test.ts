import { expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR, RUNTIME_DIR, STYLES_DIR, readRuntimePart, sortedFiles } from './helpers.ts';

test('runtime CSS and JS define light/dark presets and context ring without legacy dock remnants', () => {
  const css = sortedFiles(STYLES_DIR, '.css')
    .map((f) => fs.readFileSync(path.join(STYLES_DIR, f), 'utf8'))
    .join('\n');
  const js = sortedFiles(RUNTIME_DIR, '.js').map(readRuntimePart).join('\n');
  expect(css).toContain('#2B7FFF');
  expect(css).toContain('#181818');
  expect(css).toContain('#363636');
  expect(css).toContain('.ag-lm-ring-arc');
  expect(js).toContain('data-ag-preset');
  expect(js).not.toContain('cascade-system-message-toolbar');
  expect(js).not.toContain('renderTurnBadge');
  expect(js).toContain("'agytheme-style'");
  expect(js).not.toContain('ag-telemetry-sash');
  expect(js).not.toContain('ctx-growth');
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

  expect(paneJs).toContain(
    '// in: agytheme:state, agytheme:focus, theme-change | out: agytheme:ready, agytheme:hb, agytheme:prefs, agytheme:toggle'
  );
});
