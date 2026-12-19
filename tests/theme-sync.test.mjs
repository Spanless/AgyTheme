import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../core/studio/15-theme-sync.js', import.meta.url), 'utf8');

function studio() {
  const hooks = Object.create(null);
  const keys = Object.create(null);
  const released = [];
  const warnings = [];
  let reply;
  let request;
  const context = vm.createContext({
    studioHookKeys: keys,
    THEME_HOOKS: hooks,
    mcpConnected: true,
    mcpApp: { callServerTool(req) { request = req; return reply; } },
    st: { settingsSaveSeq: 0 },
    StudioSceneEngine: { invalidate(id) { released.push(id); } },
    showToast(msg) { warnings.push(msg); },
    applySettingsData(data) { sync.reconcile(data); },
    document: {
      createElement() { return { remove() {} }; },
      head: { appendChild(script) {
        context.document.currentScript = script;
        vm.runInContext(script.textContent, context);
      } }
    },
    clearInterval() {}
  });
  const sync = vm.runInContext(source + '\nstudioSync', context);
  return {
    hooks, keys, warnings, released, sync, context,
    request: () => request.arguments,
    poll(data) { reply = data; return sync.refresh(); }
  };
}

function update(revision, body, allowed = true, source = 'user') {
  const themes = revision ? [{ id: 'ink', name: 'Ink', source, hookRevision: revision, hasScene: true }] : [];
  return { structuredContent: {
    cursor: revision || 'empty',
    settings: { themes, config: { modules: { customJs: allowed } } },
    hooks: { ink: body }
  } };
}

test('a new factory replaces the old one, failed registration retries and deletion releases it', async () => {
  const s = studio();
  await s.poll(update('a', 'return 1'));
  assert.equal(s.hooks.ink(), 1);
  await s.poll(update('b', 'return ('));
  assert.equal(s.request().known.ink, 'user:a');
  assert.equal(s.hooks.ink(), 1);
  assert.equal(s.warnings.length, 1);
  await s.poll(update('c', 'return 2'));
  assert.equal(s.request().cursor, '');
  assert.equal(s.hooks.ink(), 2);
  await s.poll(update(null));
  assert.equal(s.hooks.ink, undefined);
  assert.equal(s.keys.ink, undefined);
  assert.equal(s.released.at(-1), 'ink');
});

test('a delayed reply cannot restore a revoked factory or outlive teardown', async () => {
  const s = studio();
  await s.poll(update('a', 'return 1'));
  let resolve;
  const pending = s.poll(new Promise(ok => { resolve = ok; }));
  s.sync.reconcile(update('a', null, false).structuredContent.settings);
  resolve(update('b', 'return 2'));
  await pending;
  assert.equal(s.hooks.ink, undefined);
  await s.poll(update('c', 'return 3', false));
  assert.equal(s.hooks.ink, undefined);
  const last = s.poll(update('c', 'return 3'));
  s.sync.stop();
  await last;
  assert.equal(s.hooks.ink, undefined);
});

test('switching sources invalidates even a matching script digest', async () => {
  const s = studio();
  await s.poll(update('a', 'return 1'));
  s.sync.reconcile(update('a', null, true, 'builtin').structuredContent.settings);
  assert.equal(s.hooks.ink, undefined);
  await s.poll(update('a', 'return 2', false, 'builtin'));
  assert.equal(s.request().known.ink, undefined);
  assert.equal(s.hooks.ink(), 2);
  assert.equal(s.keys.ink, 'builtin:a');
});

test('official store theme obeys customJs gate and invalidates on revocation', async () => {
  const s = studio();
  await s.poll(update('a', 'return 7', false, 'official'));
  assert.equal(s.hooks.ink, undefined);
  await s.poll(update('a', 'return 7', true, 'official'));
  assert.equal(s.hooks.ink(), 7);
  assert.equal(s.keys.ink, 'official:a');
  s.sync.reconcile(update('a', null, false, 'official').structuredContent.settings);
  assert.equal(s.hooks.ink, undefined);
  assert.equal(s.keys.ink, undefined);
  assert.equal(s.released.at(-1), 'ink');
});

test('a settings cursor cannot suppress a missing or changed scene factory', async () => {
  const s = studio();
  for (const revision of ['a', 'b']) {
    const data = update(revision, 'return "' + revision + '"');
    s.sync.reconcile({ ...data.structuredContent.settings, cursor: revision });
    await s.poll(data);
    assert.equal(s.request().cursor, '');
    assert.equal(s.hooks.ink(), revision);
    s.sync.reconcile({ ...data.structuredContent.settings, cursor: revision });
    await s.poll({ structuredContent: { cursor: revision } });
    assert.equal(s.request().cursor, revision);
  }
});

test('hidden Studio pauses polling and a settings save reuses its snapshot cursor', async () => {
  const s = studio();
  s.context.document.hidden = true;
  await s.poll(update('a', 'return 1'));
  assert.equal(s.keys.ink, undefined);
  s.context.document.hidden = false;
  await s.poll(update('a', 'return 1'));
  s.sync.reconcile({ ...update('a').structuredContent.settings, cursor: 'saved' });
  await s.poll({ structuredContent: { cursor: 'saved' } });
  assert.equal(s.request().cursor, 'saved');
  assert.equal(s.hooks.ink(), 1);
});

test('duplicate boot hydration preserves the first hook reply, even after focus', async () => {
  const s = studio();
  const first = update('a', 'return 42');
  const boot = { ...first.structuredContent.settings, cursor: 'a' };
  s.sync.reconcile(boot);
  let resolve;
  const pending = s.poll(new Promise(ok => { resolve = ok; }));
  const request = s.request();
  s.sync.reconcile(JSON.parse(JSON.stringify(boot)));
  await s.sync.refresh();
  assert.equal(s.request(), request);
  resolve(first);
  await pending;
  assert.equal(s.hooks.ink(), 42);
  s.sync.reconcile({ ...update(null, null, false).structuredContent.settings, cursor: 'disabled' });
  await s.poll({ structuredContent: { cursor: 'disabled' } });
  assert.equal(s.request().cursor, 'disabled');
  assert.equal(s.hooks.ink, undefined);
});

test('unchanged sync resets warning suppression after a transport error', async () => {
  const s = studio();
  await s.poll(null);
  await s.poll(null);
  assert.equal(s.warnings.length, 1);
  await s.poll({ structuredContent: { cursor: 'ok' } });
  await s.poll(null);
  assert.equal(s.warnings.length, 2);
});

test('revoking permission before a first hook is installed rejects its delayed reply', async () => {
  const s = studio();
  const first = update('a', 'return 1');
  s.sync.reconcile(first.structuredContent.settings);
  const pending = s.poll(first);
  s.sync.reconcile(update('a', null, false).structuredContent.settings);
  await pending;
  assert.equal(s.hooks.ink, undefined);
});

test('ingestPayload beats an in-flight refresh, cleans up uninstalled official hooks, and no-ops after stop', async () => {
  const s = studio();
  s.context.st.storeBusyIds = Object.create(null);
  s.context.st.storeBusyIds.ink = 'installing';
  await s.poll(update('busy', 'return 99', true, 'official'));
  assert.equal(s.hooks.ink, undefined);
  delete s.context.st.storeBusyIds.ink;

  let resolvePoll;
  const stalePoll = s.poll(new Promise(ok => { resolvePoll = ok; }));
  const installed = update('v1', 'return "vg-v1"', true, 'official').structuredContent;
  assert.equal(s.sync.ingestPayload(installed), true);
  assert.equal(s.hooks.ink(), 'vg-v1');
  assert.equal(s.keys.ink, 'official:v1');

  resolvePoll(update(null));
  await stalePoll;
  assert.equal(s.hooks.ink(), 'vg-v1');
  assert.equal(s.keys.ink, 'official:v1');

  // Missing hook body warns once, retains prior working factory, and clears cursor for retry.
  s.sync.ingestPayload({
    cursor: 'v2',
    settings: {
      themes: [{ id: 'ink', name: 'Ink', source: 'official', hookRevision: 'v2', hasScene: true }],
      config: { modules: { customJs: true } }
    },
    hooks: {}
  });
  assert.equal(s.warnings.length, 1);
  assert.equal(s.hooks.ink(), 'vg-v1');
  await s.poll(update('v2', 'return "vg-v2"', true, 'official'));
  assert.equal(s.request().cursor, '');
  assert.equal(s.hooks.ink(), 'vg-v2');

  // Active official theme uninstall releases hook, key, and scene cache, and advances cursor.
  const uninstalled = {
    cursor: 'after-rm',
    settings: {
      themes: [{ id: 'washi', name: '宣墨', source: 'builtin', hasScene: false }],
      config: { theme: 'washi', modules: { customJs: true } }
    },
    hooks: {}
  };
  assert.equal(s.sync.ingestPayload(uninstalled), true);
  assert.equal(s.hooks.ink, undefined);
  assert.equal(s.keys.ink, undefined);
  assert.equal(s.released.at(-1), 'ink');
  await s.poll({ structuredContent: { cursor: 'after-rm' } });
  assert.equal(s.request().cursor, 'after-rm');

  // preserveOptimisticConfig keeps in-flight user config edits and clears cursor until saves drain.
  let capturedSettings = null;
  s.context.cloneConfig = (cfg) => JSON.parse(JSON.stringify(cfg));
  s.context.st.settings = { config: { theme: 'nord', modules: { customJs: false, i18n: false } } };
  const origApply = s.context.applySettingsData;
  s.context.applySettingsData = (data, keepActive) => {
    capturedSettings = { data, keepActive };
    origApply(data);
  };
  assert.equal(
    s.sync.ingestPayload(update('v2b', 'return "blocked"', true, 'official').structuredContent, {
      keepActiveTheme: true,
      preserveOptimisticConfig: true
    }),
    true
  );
  assert.equal(capturedSettings.keepActive, true);
  assert.equal(capturedSettings.data.config.theme, 'nord');
  assert.equal(capturedSettings.data.config.modules.i18n, false);
  assert.equal(capturedSettings.data.cursor, '');
  assert.equal(s.hooks.ink, undefined);

  // Post-stop ingestPayload is a strict no-op.
  s.sync.stop();
  assert.equal(s.sync.ingestPayload(update('v3', 'return "zombie"', true, 'official').structuredContent), false);
  assert.equal(s.hooks.ink, undefined);
});

test('official <-> user same-ID override transition invalidates and swaps matching hook digests', async () => {
  const s = studio();
  s.sync.ingestPayload(update('same', 'return "official-vg"', true, 'official').structuredContent);
  assert.equal(s.hooks.ink(), 'official-vg');
  assert.equal(s.keys.ink, 'official:same');

  // User drops user/themes/ink with identical hook digest: official factory must be invalidated and replaced.
  s.sync.reconcile(update('same', null, true, 'user').structuredContent.settings);
  assert.equal(s.hooks.ink, undefined);
  assert.equal(s.keys.ink, undefined);
  await s.poll(update('same', 'return "user-vg"', true, 'user'));
  assert.equal(s.request().known.ink, undefined);
  assert.equal(s.hooks.ink(), 'user-vg');
  assert.equal(s.keys.ink, 'user:same');

  // User removes user/themes/ink override, falling back to official store pack.
  s.sync.ingestPayload(update('same', 'return "official-vg"', true, 'official').structuredContent);
  assert.equal(s.hooks.ink(), 'official-vg');
  assert.equal(s.keys.ink, 'official:same');
});

test('StudioSceneEngine.setCustomJsEnabled invalidates official store themes on disable and re-enable', () => {
  const engineSrc = readFileSync(new URL('../core/studio/10-scene-engine.js', import.meta.url), 'utf8');
  let mounts = 0;
  let disposals = 0;
  let pendingJob = null;
  const ctx2d = new Proxy({}, {
    get: (_t, prop) => (prop === 'canvas' ? null : () => ({ width: 10, addColorStop() {} }))
  });
  const makeCanvas = () => ({
    width: 960,
    height: 600,
    classList: { add() {}, contains: () => false },
    getContext: (kind) => (kind === '2d' ? ctx2d : null)
  });
  const ctx = vm.createContext({
    FALLBACK_SCENE_QUALITY_PROFILES: { high: { level: 2, texScale: 1, texMaxPx: 6400000 } },
    FALLBACK_SCENE_RES_SCALES: { native: 1 },
    parseColorRgb: () => [20, 30, 50],
    isLightColor: () => false,
    showToast() {},
    st: {
      tab: 'gallery',
      mode: 'dark',
      themes: [
        { id: 'washi', source: 'builtin', hasScene: true },
        { id: 'vangogh', source: 'official', hasScene: true, swatches: { dark: ['#0C1A38', '#10182A', '#1B2B4B'] } }
      ]
    },
    window: {
      __AG_STUDIO_SCENE_HOOKS__: {
        vangogh(hookCtx) {
          mounts++;
          hookCtx.registerDisposer('art', () => { disposals++; });
          hookCtx.createLiveScene(null, {});
        }
      }
    },
    document: {
      hidden: false,
      documentElement: {},
      createElement: () => makeCanvas()
    },
    WeakMap,
    requestAnimationFrame(fn) { pendingJob = fn; return 1; },
    cancelAnimationFrame() { pendingJob = null; },
    setTimeout(fn) { pendingJob = fn; return 1; },
    clearTimeout() { pendingJob = null; }
  });
  const engine = vm.runInContext(engineSrc + '\nStudioSceneEngine', ctx);
  const flush = () => {
    while (pendingJob) {
      const fn = pendingJob;
      pendingJob = null;
      fn();
    }
  };

  engine.attach(makeCanvas(), 'vangogh', 'dark', true, true, true, true);
  flush();
  assert.equal(mounts, 1);
  assert.equal(disposals, 0);

  // Disabling customJs must report changed=true and dispose/invalidate official scene cache.
  assert.equal(engine.setCustomJsEnabled(false), true);
  assert.equal(disposals, 1);
  assert.equal(engine.setCustomJsEnabled(false), false);

  // Attaching while disabled must not mount the official hook and caches 2D fallback instead.
  engine.attach(makeCanvas(), 'vangogh', 'dark', true, true, true, true);
  flush();
  assert.equal(mounts, 1);

  // Re-enabling customJs must invalidate the cached fallback bitmap so re-attaching mounts the official hook.
  assert.equal(engine.setCustomJsEnabled(true), true);
  engine.attach(makeCanvas(), 'vangogh', 'dark', true, true, true, true);
  flush();
  assert.equal(mounts, 2);
});

test('Studio bundle compiles cleanly and enforces strict lazy store loading, manual refresh, and CSS sanitization', async () => {
  const files = ['00-state.js', '10-scene-engine.js', '15-theme-sync.js', '20-dom.js', '30-gallery.js', '40-settings.js', '50-boot.js'];
  const parts = Object.fromEntries(files.map((f) => [f, readFileSync(new URL('../core/studio/' + f, import.meta.url), 'utf8')]));
  assert.doesNotThrow(() => new vm.Script('(function(){\n' + files.map((f) => parts[f]).join('\n') + '\n})();'));

  const calls = [];
  const toasts = [];
  const timers = [];
  let rafCb = null;
  const refreshBtn = {
    disabled: false,
    textContent: '刷新',
    attrs: Object.create(null),
    setAttribute(k, v) { this.attrs[k] = String(v); }
  };
  const makeNode = () => ({
    hidden: false, textContent: '', style: { setProperty() {}, removeProperty() {} },
    children: [], appendChild(c) { this.children.push(c); return c; },
    setAttribute() {}, removeAttribute() {}, addEventListener() {}
  });
  const storeSec = makeNode();
  const storeGrid = makeNode();
  const storeStatus = makeNode();
  const storeSummary = makeNode();
  const ctx = vm.createContext({
    calls,
    toasts,
    window: { devicePixelRatio: 1 },
    document: {
      hidden: false,
      documentElement: { style: {} },
      createElement: () => makeNode(),
      getElementById: (id) => ({
        'ag-st-store-sec': storeSec,
        'ag-st-store-grid': storeGrid,
        'ag-st-store-status': storeStatus,
        'ag-st-store-summary': storeSummary,
        'ag-st-store-refresh': refreshBtn
      }[id] || null)
    },
    requestAnimationFrame(fn) { rafCb = fn; return 1; },
    cancelAnimationFrame() { rafCb = null; },
    setTimeout(fn) { timers.push(fn); return timers.length; },
    clearTimeout() {}
  });
  vm.runInContext(
    parts['00-state.js'] + '\n' + parts['30-gallery.js'] +
    '\nmcpConnected = true; mcpApp = { async callServerTool(req) { calls.push(req); return { structuredContent: { themes: [] } }; } };' +
    '\nshowToast = (msg, err) => toasts.push([msg, Boolean(err)]);' +
    '\nthemesSignature = () => "sig";',
    ctx
  );

  // Hidden or non-gallery tab must perform zero studio_store_catalog calls.
  vm.runInContext('st.tab = "settings"; scheduleLazyStoreCatalog();', ctx);
  assert.equal(rafCb, null);
  assert.equal(calls.length, 0);
  ctx.document.hidden = true;
  vm.runInContext('st.tab = "gallery"; scheduleLazyStoreCatalog();', ctx);
  assert.equal(rafCb, null);
  assert.equal(calls.length, 0);

  // Visible gallery tab defers behind RAF + timer, then fetches once with force=false.
  ctx.document.hidden = false;
  vm.runInContext('scheduleLazyStoreCatalog();', ctx);
  assert.equal(typeof rafCb, 'function');
  assert.equal(calls.length, 0);
  rafCb();
  assert.equal(timers.length, 1);
  timers.pop()();
  await new Promise(setImmediate);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'studio_store_catalog');
  assert.equal(calls[0].arguments.force, false);

  // Manual refresh passes force=true, toggles aria-busy + "刷新中…", and emits fresh toast.
  const p = vm.runInContext('loadStoreCatalog(true)', ctx);
  assert.equal(refreshBtn.disabled, true);
  assert.equal(refreshBtn.textContent, '刷新中…');
  assert.equal(refreshBtn.attrs['aria-busy'], 'true');
  await p;
  assert.equal(calls.length, 2);
  assert.equal(calls[1].name, 'studio_store_catalog');
  assert.equal(calls[1].arguments.force, true);
  assert.equal(refreshBtn.disabled, false);
  assert.equal(refreshBtn.textContent, '刷新');
  assert.equal(refreshBtn.attrs['aria-busy'], 'false');
  assert.equal(toasts.at(-1)[0], '已刷新官方扩展主题');
  assert.equal(toasts.at(-1)[1], false);

  // Remote catalog CSS/image defense-in-depth rejects external URLs and CSS injection tokens.
  assert.equal(vm.runInContext('resolveStorePreviewSrc({ previewDark: "https://evil.example/a.webp" }, "dark")', ctx), '');
  assert.equal(vm.runInContext('resolveStorePreviewSrc({ previewDark: "data:image/webp;base64,QUJD" }, "dark")', ctx), 'data:image/webp;base64,QUJD');
  assert.equal(vm.runInContext('sanitizePreviewCssValue("url(https://evil.example/x.png)")', ctx), '');
  assert.equal(vm.runInContext('sanitizePreviewCssValue("red; background:url(//evil)")', ctx), '');
  assert.equal(vm.runInContext('sanitizePreviewCssValue("linear-gradient(145deg, #111 0%, #222 100%)")', ctx), 'linear-gradient(145deg, #111 0%, #222 100%)');
});

function dock() {
  const pane = readFileSync(new URL('../core/pane/pane.js', import.meta.url), 'utf8');
  const parent = { postMessage() {} };
  const style = {};
  const requests = [];
  const attrs = new Map();
  let timer, message, cleanup;
  const context = vm.createContext({
    window: {
      parent, location: { search: '' },
      addEventListener(type, fn) {
        if (type === 'message') message = fn;
        if (type === 'pagehide') cleanup = fn;
      }
    },
    document: {
      documentElement: {
        getAttribute: (k) => attrs.get(k),
        setAttribute: (k, v) => attrs.set(k, v),
        removeAttribute: (k) => attrs.delete(k),
        style: {}
      },
      getElementById: (id) => id === 'ag-theme-pack' ? style : null,
      addEventListener() {}
    },
    URLSearchParams,
    setTimeout(fn) { timer = fn; return 1; },
    clearTimeout() { timer = null; },
    fetch: () => new Promise(resolve => requests.push(resolve))
  });
  // Keep the real boot timer, message handler and stylesheet cache. Skip chart rendering.
  vm.runInContext(pane + '\nfunction buildDom() {} function render() {} function repaintChartsForTheme() {}', context);
  function notify(revision) {
    message({ source: parent, origin: 'app://host', data: { type: 'agytheme:theme', theme: 'ink', revision } });
  }
  async function respond(index, revision, theme = "ink") {
    requests[index]({
      ok: true,
      headers: new Map([['X-AgyTheme-Theme', theme], ['X-AgyTheme-Revision', revision]]),
      text: async () => revision ? '/* ' + revision + ' */' : ''
    });
    await new Promise(setImmediate);
  }
  timer();
  return { requests, notify, respond, style, attrs, retry: () => timer, cleanup, state: vm.runInContext('st', context) };
}

test('Dock reuses the cold response and rejects an out-of-order stylesheet', async () => {
  const { requests, notify, respond, style } = dock();
  await respond(0, 'first');
  notify('first');
  assert.equal(requests.length, 1);
  notify('second');
  notify('third');
  await respond(2, 'third');
  await respond(1, 'second');
  notify('third');
  assert.equal(style.textContent, '/* third */');
  assert.equal(requests.length, 3);
});

test('Dock keeps committed state across empty, failed and mismatched replies, then accepts a published fallback', async () => {
  const d = dock();
  await d.respond(0, 'first');
  d.notify('second');
  d.requests[1]({ ok: false, status: 503 });
  await new Promise(setImmediate);
  d.retry()();
  await d.respond(2, 'stale');
  d.retry()();
  await d.respond(3, '', '');
  assert.equal(d.style.textContent, '/* first */');
  assert.equal(d.state.revisions.ink, 'first');
  assert.equal(d.state.themeCssCache.ink, '/* first */');
  d.retry()();
  await d.respond(4, 'second');
  assert.equal(d.state.revisions.ink, 'second');
  d.notify('third');
  await d.respond(5, 'builtin', 'classic');
  assert.equal(d.attrs.get('data-ag-theme'), 'classic');
  assert.equal(d.state.revisions.classic, 'builtin');
  assert.equal(d.state.revisions.ink, 'second');
  assert.equal(d.style.textContent, '/* builtin */');
});

test('a superseding theme or pane teardown cancels a scheduled retry', async () => {
  const d = dock();
  await d.respond(0, 'first');
  d.notify('second');
  await d.respond(1, 'stale');
  const obsolete = d.retry();
  d.notify('third');
  obsolete();
  assert.equal(d.requests.length, 3);
  await d.respond(2, 'stale');
  const pending = d.retry();
  d.cleanup();
  pending();
  assert.equal(d.requests.length, 3);
});
