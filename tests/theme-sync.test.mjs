import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const syncSource = readFileSync(new URL('../core/studio/15-theme-sync.js', import.meta.url), 'utf8');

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
      head: {
        appendChild(script) {
          context.document.currentScript = script;
          vm.runInContext(script.textContent, context);
        }
      }
    },
    clearInterval() {}
  });
  const sync = vm.runInContext(syncSource + '\nstudioSync', context);
  return {
    hooks, keys, warnings, released, sync, context,
    request: () => request.arguments,
    poll(data) { reply = data; return sync.refresh(); }
  };
}

function update(revision, body, allowed = true, source = 'user') {
  const themes = revision ? [{ id: 'ink', name: 'Ink', source, hookRevision: revision, hasScene: true }] : [];
  return {
    structuredContent: {
      cursor: revision || 'empty',
      settings: { themes, config: { modules: { customJs: allowed } } },
      hooks: { ink: body }
    }
  };
}

test('studioSync registers, retries syntax failures, swaps sources with matching digests, and releases on deletion', async () => {
  const s = studio();
  await s.poll(update('a', 'return 1'));
  assert.equal(s.hooks.ink(), 1);

  // Syntax failure retains previous factory, warns once, and retries without advancing known key.
  await s.poll(update('b', 'return ('));
  assert.equal(s.request().known.ink, 'user:a');
  assert.equal(s.hooks.ink(), 1);
  assert.equal(s.warnings.length, 1);

  await s.poll(update('c', 'return 2'));
  assert.equal(s.request().cursor, '');
  assert.equal(s.hooks.ink(), 2);

  // Switching official <-> user <-> builtin with identical digest still invalidates and swaps factory.
  s.sync.ingestPayload(update('c', 'return "official-vg"', true, 'official').structuredContent);
  assert.equal(s.hooks.ink(), 'official-vg');
  assert.equal(s.keys.ink, 'official:c');

  s.sync.reconcile(update('c', null, true, 'user').structuredContent.settings);
  assert.equal(s.hooks.ink, undefined);
  await s.poll(update('c', 'return "user-vg"', true, 'user'));
  assert.equal(s.hooks.ink(), 'user-vg');
  assert.equal(s.keys.ink, 'user:c');

  s.sync.reconcile(update('c', null, true, 'builtin').structuredContent.settings);
  await s.poll(update('c', 'return "builtin-vg"', false, 'builtin'));
  assert.equal(s.hooks.ink(), 'builtin-vg');
  assert.equal(s.keys.ink, 'builtin:c');

  // Theme removal releases registered hook and scene cache.
  await s.poll(update(null));
  assert.equal(s.hooks.ink, undefined);
  assert.equal(s.keys.ink, undefined);
  assert.equal(s.released.at(-1), 'ink');
});

test('studioSync enforces customJs permission gating for user and official packs and drops delayed replies after revocation or stop', async () => {
  const s = studio();
  await s.poll(update('a', 'return 7', false, 'official'));
  assert.equal(s.hooks.ink, undefined);

  await s.poll(update('a', 'return 7', true, 'official'));
  assert.equal(s.hooks.ink(), 7);

  // Revoking customJs while a refresh is in flight invalidates immediately and rejects the delayed reply.
  let resolvePending;
  const pending = s.poll(new Promise(ok => { resolvePending = ok; }));
  s.sync.reconcile(update('a', null, false, 'official').structuredContent.settings);
  resolvePending(update('b', 'return 8', true, 'official'));
  await pending;
  assert.equal(s.hooks.ink, undefined);
  assert.equal(s.keys.ink, undefined);
  assert.equal(s.released.at(-1), 'ink');

  // Teardown ignores late completions and subsequent ingestPayload calls.
  const late = s.poll(update('c', 'return 9', true, 'user'));
  s.sync.stop();
  await late;
  assert.equal(s.hooks.ink, undefined);
  assert.equal(s.sync.ingestPayload(update('d', 'return 10', true, 'official').structuredContent), false);
});

test('studioSync cursor handshake reuses complete snapshots, forces fetch on missing factories, and recovers error warnings', async () => {
  const s = studio();
  s.context.document.hidden = true;
  await s.poll(update('a', 'return 1'));
  assert.equal(s.keys.ink, undefined);
  s.context.document.hidden = false;

  const data = update('a', 'return "a"');
  s.sync.reconcile({ ...data.structuredContent.settings, cursor: 'a' });
  await s.poll(data);
  assert.equal(s.request().cursor, '');
  assert.equal(s.hooks.ink(), 'a');

  s.sync.reconcile({ ...data.structuredContent.settings, cursor: 'saved' });
  await s.poll({ structuredContent: { cursor: 'saved' } });
  assert.equal(s.request().cursor, 'saved');

  // Duplicate transport failures warn once until a healthy reply resets warning state.
  await s.poll(null);
  await s.poll(null);
  assert.equal(s.warnings.length, 1);
  await s.poll({ structuredContent: { cursor: 'saved' } });
  await s.poll(null);
  assert.equal(s.warnings.length, 2);
});

test('studioSync ingestPayload supersedes stale polls, cleans up uninstalled packs, and preserves optimistic edits', async () => {
  const s = studio();
  s.context.st.storeBusyIds = { ink: 'installing' };
  await s.poll(update('busy', 'return 99', true, 'official'));
  assert.equal(s.hooks.ink, undefined);
  delete s.context.st.storeBusyIds.ink;

  let resolveStale;
  const stalePoll = s.poll(new Promise(ok => { resolveStale = ok; }));
  assert.equal(s.sync.ingestPayload(update('v1', 'return "vg-v1"', true, 'official').structuredContent), true);
  resolveStale(update(null));
  await stalePoll;
  assert.equal(s.hooks.ink(), 'vg-v1');
  assert.equal(s.keys.ink, 'official:v1');

  // Uninstalling active official theme releases hook and advances cursor.
  assert.equal(s.sync.ingestPayload({
    cursor: 'after-rm',
    settings: {
      themes: [{ id: 'washi', name: '宣墨', source: 'builtin', hasScene: false }],
      config: { theme: 'washi', modules: { customJs: true } }
    },
    hooks: {}
  }), true);
  assert.equal(s.hooks.ink, undefined);
  assert.equal(s.released.at(-1), 'ink');

  // preserveOptimisticConfig keeps unsaved user config and forces next poll to resync cleanly.
  let captured = null;
  s.context.cloneConfig = (cfg) => JSON.parse(JSON.stringify(cfg));
  s.context.st.settings = { config: { theme: 'nord', modules: { customJs: false, i18n: false } } };
  const origApply = s.context.applySettingsData;
  s.context.applySettingsData = (d, keepActive) => { captured = { d, keepActive }; origApply(d); };
  s.sync.ingestPayload(update('v2', 'return "blocked"', true, 'official').structuredContent, {
    keepActiveTheme: true,
    preserveOptimisticConfig: true
  });
  assert.equal(captured.keepActive, true);
  assert.equal(captured.d.config.theme, 'nord');
  assert.equal(captured.d.cursor, '');
  assert.equal(s.hooks.ink, undefined);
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
      parent,
      location: { search: '' },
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
      getElementById: (id) => (id === 'ag-theme-pack' ? style : null),
      addEventListener() {}
    },
    URLSearchParams,
    setTimeout(fn) { timer = fn; return 1; },
    clearTimeout() { timer = null; },
    fetch: () => new Promise(resolve => requests.push(resolve))
  });
  vm.runInContext(pane + '\nfunction buildDom() {} function render() {} function repaintChartsForTheme() {}', context);
  function notify(revision) {
    message({ source: parent, origin: 'app://host', data: { type: 'agytheme:theme', theme: 'ink', revision } });
  }
  async function respond(index, revision, theme = 'ink') {
    requests[index]({
      ok: true,
      headers: new Map([['X-AgyTheme-Theme', theme], ['X-AgyTheme-Revision', revision]]),
      text: async () => (revision ? '/* ' + revision + ' */' : '')
    });
    await new Promise(setImmediate);
  }
  timer();
  return { requests, notify, respond, style, attrs, retry: () => timer, cleanup, state: vm.runInContext('st', context) };
}

test('Dock reuses cold response, rejects out-of-order/failed stylesheets, and cancels retries on supersede or teardown', async () => {
  const d = dock();
  await d.respond(0, 'first');
  d.notify('first');
  assert.equal(d.requests.length, 1);

  // Out-of-order replies keep the newer revision committed.
  d.notify('second');
  d.notify('third');
  await d.respond(2, 'third');
  await d.respond(1, 'second');
  assert.equal(d.style.textContent, '/* third */');

  // Failed/stale/empty replies retain committed CSS, then accept fallback builtin theme.
  d.notify('fourth');
  d.requests[3]({ ok: false, status: 503 });
  await new Promise(setImmediate);
  assert.equal(d.style.textContent, '/* third */');

  const obsoleteRetry = d.retry();
  d.notify('fifth');
  obsoleteRetry();
  assert.equal(d.requests.length, 5);
  await d.respond(4, 'builtin', 'classic');
  assert.equal(d.attrs.get('data-ag-theme'), 'classic');
  assert.equal(d.style.textContent, '/* builtin */');

  // Pagehide teardown cancels pending retry timers.
  d.notify('sixth');
  await d.respond(5, 'stale');
  const pendingRetry = d.retry();
  d.cleanup();
  pendingRetry();
  assert.equal(d.requests.length, 6);
});
