((boot) => {
  const IS_SWARM_PLUGIN_FRAME = Boolean(
    window.top !== window &&
      window.location &&
      window.location.protocol === 'plugin:' &&
      /^swarm--/i.test(window.location.hostname || '')
  );
  if (window.top !== window && !IS_SWARM_PLUGIN_FRAME) return;
  if (!boot || typeof boot !== 'object') return;

  let PATCH_VERSION = boot.version || '0.1.0';
  const ENABLED = boot.enabled !== false;
  const CSS_TEXT = boot.cssText || '';
  const CUSTOM_CSS_TEXT = boot.customCss || '';
  const THEME_VARS = boot.themeVars && typeof boot.themeVars === 'object' ? boot.themeVars : {};
  const MODULES = Object.assign(
    {
      theme: true,
      i18n: true,
      metrics: true,
      zoomShortcuts: true,
      customCss: true,
      customJs: true
    },
    boot.modules || {}
  );

  const DEFAULT_THEME = typeof boot.theme === 'string' ? boot.theme.trim() : '';
  const THEMES = Array.isArray(boot.themes) ? boot.themes : [];
  const THEME_TOKENS_CSS = boot.themeTokensCss && typeof boot.themeTokensCss === 'object' ? boot.themeTokensCss : {};
  const THEME_CRAFT_CSS = boot.themeCraftCss && typeof boot.themeCraftCss === 'object' ? boot.themeCraftCss : {};
  // Populated by 24-live-scene.js before 90-tail.js mounts theme hooks so hooks receive runtime helpers explicitly on ctx.
  const AG_THEME_SDK = { createLiveScene: null, blobUrl: null };
  const DEFAULT_PRESET = boot.preset || 'light';
  const DEFAULT_EXCLUDE_I18N =
    'code, pre, kbd, samp, textarea, input, style, script, noscript, [contenteditable="true"], [data-markdown-root], [data-testid="user-message-content"], .agy-user-bubble, .monaco-editor, .monaco-diff-editor, .xterm, [class*="onyx-key"], .prose, .markdown, [class*="chat-message"], [class*="group/file-title"], [class*="file-title"], [class*="file-path"], [data-path], [data-file-path], [data-testid="breadcrumb-segment"], [data-testid="conversation-row-sidebar"] a[href^="/c/"], [data-testid="conversation-row-sidebar"] span.truncate, [data-testid="conversation-row-history"] a[href^="/c/"], [data-testid="conversation-row-history"] span.truncate, [data-testid="conversation-navigator-turn"], #ag-live-metrics-pill, .ag-live-metrics-pill, #ag-live-metrics-tooltip';

  const SELECTORS = Object.assign(
    {
      inputBoxId: 'antigravity.agentSidePanelInputBox',
      excludeI18n: DEFAULT_EXCLUDE_I18N
    },
    boot.selectors || {}
  );

  function runRegisteredCleanups() {
    if (Array.isArray(window.__ag_cleanup_fns) && window.__ag_cleanup_fns.length > 0) {
      const prevCleanups = window.__ag_cleanup_fns.splice(0, window.__ag_cleanup_fns.length);
      for (let i = 0; i < prevCleanups.length; i++) {
        try {
          if (typeof prevCleanups[i] === 'function') prevCleanups[i]();
        } catch (e) {}
      }
    }
    window.__ag_cleanup_fns = [];
    window.__ag_zoom_keydown_fn = null;
    if (window.__ag_dcl_handler) {
      try {
        window.removeEventListener('DOMContentLoaded', window.__ag_dcl_handler);
      } catch (e) {}
      window.__ag_dcl_handler = null;
    }
    if (window.__ag_pane_route_observer) {
      try {
        window.__ag_pane_route_observer.disconnect();
      } catch (e) {}
      window.__ag_pane_route_observer = null;
    }
    if (window.__ag_lease_timer) {
      try {
        clearInterval(window.__ag_lease_timer);
      } catch (e) {}
      window.__ag_lease_timer = null;
    }
  }

  runRegisteredCleanups();

  if (!window.__ag_orig_text_map) {
    window.__ag_orig_text_map = new WeakMap();
  }
  const origTextMap = window.__ag_orig_text_map;

  function restoreAllTranslations(root = document.body) {
    if (!root) return;
    try {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        const rec = origTextMap.get(node);
        if (rec) {
          if (node.nodeValue === rec.lastVal) {
            node.nodeValue = rec.origRaw;
          }
          origTextMap.delete(node);
        }
      }
      const attrNames = ['title', 'placeholder', 'aria-label'];
      const attrEls = root.querySelectorAll
        ? root.querySelectorAll(
            '[data-ag-orig-title], [data-ag-orig-title-last], [data-ag-orig-placeholder], [data-ag-orig-placeholder-last], [data-ag-orig-aria-label], [data-ag-orig-aria-label-last]'
          )
        : [];
      for (let i = 0; i < attrEls.length; i++) {
        const el = attrEls[i];
        for (let j = 0; j < attrNames.length; j++) {
          const attr = attrNames[j];
          const origAttr = 'data-ag-orig-' + attr;
          const lastAttr = origAttr + '-last';
          if (el.hasAttribute(origAttr) || el.hasAttribute(lastAttr)) {
            const savedOrig = el.getAttribute(origAttr);
            const savedLast = el.getAttribute(lastAttr);
            const cur = el.getAttribute(attr);
            if (savedOrig !== null && (savedLast === null || cur === savedLast)) {
              el.setAttribute(attr, savedOrig);
            }
            el.removeAttribute(origAttr);
            el.removeAttribute(lastAttr);
            delete el['__ag_attr_ver_' + attr];
          }
        }
      }
      window.__ag_i18n_applied = false;
    } catch (e) {}
  }

  function clearHookManagedVars() {
    const vars = window.__ag_hook_managed_vars;
    if (!vars || typeof vars !== 'object') return;
    const style = document && document.documentElement && document.documentElement.style;
    for (const k in vars) {
      if (Object.prototype.hasOwnProperty.call(vars, k) && style && typeof style.removeProperty === 'function') {
        try { style.removeProperty(k); } catch (e) {}
      }
    }
    window.__ag_hook_managed_vars = null;
  }

  function unmountActiveThemeHook() {
    const prev = window.__ag_active_theme_state;
    if (prev && prev.hook && typeof prev.hook.unmount === 'function') {
      try {
        prev.hook.unmount();
      } catch (e) {}
    }
    clearHookManagedVars();
    window.__ag_active_theme_state = null;
  }

  const ORDERED_STYLE_IDS = ['agytheme-style', 'ag-theme-tokens', 'ag-theme-pack', 'ag-user-theme-vars', 'ag-user-custom-style'];
  const USE_ADOPTED_SHEETS = Boolean(
    typeof CSSStyleSheet === 'function' &&
      CSSStyleSheet.prototype &&
      typeof CSSStyleSheet.prototype.replaceSync === 'function' &&
      typeof document !== 'undefined' &&
      Array.isArray(document.adoptedStyleSheets)
  );

  function getAdoptedSlotsStore() {
    if (!window.__ag_style_sheets || typeof window.__ag_style_sheets !== 'object') {
      window.__ag_style_sheets = Object.create(null);
    }
    return window.__ag_style_sheets;
  }

  function ensureAdoptedSheetSlots() {
    if (!USE_ADOPTED_SHEETS) return null;
    const store = getAdoptedSlotsStore();
    const ordered = [];
    for (let i = 0; i < ORDERED_STYLE_IDS.length; i++) {
      const id = ORDERED_STYLE_IDS[i];
      let sheet = store[id];
      if (!sheet || !(sheet instanceof CSSStyleSheet)) {
        // Reuse any pre-existing slot sheet mounted by NewDocShim if present in adoptedStyleSheets.
        const current = document.adoptedStyleSheets;
        for (let j = 0; j < current.length; j++) {
          if (current[j] && current[j].__ag_slot_id === id) {
            sheet = current[j];
            break;
          }
        }
        if (!sheet) {
          sheet = new CSSStyleSheet();
          sheet.__ag_css_text = '';
          sheet.__ag_css_key = '';
        }
        sheet.__ag_slot_id = id;
        store[id] = sheet;
      }
      const legacyEl = document.getElementById(id);
      if (legacyEl && legacyEl.tagName === 'STYLE' && !legacyEl.hasAttribute('data-ag-fallback-slot')) {
        try { legacyEl.remove(); } catch (e) {}
      }
      ordered.push(sheet);
    }

    const cur = document.adoptedStyleSheets;
    const n = ordered.length;
    let alreadyAligned = cur.length >= n;
    if (alreadyAligned) {
      const baseIdx = cur.length - n;
      for (let i = 0; i < n; i++) {
        if (cur[baseIdx + i] !== ordered[i]) {
          alreadyAligned = false;
          break;
        }
      }
      if (alreadyAligned) {
        for (let i = 0; i < baseIdx; i++) {
          const s = cur[i];
          if (s && (s.__ag_slot_id || ordered.indexOf(s) !== -1)) {
            alreadyAligned = false;
            break;
          }
        }
      }
    }
    if (!alreadyAligned) {
      const owned = new Set(ordered);
      const kept = [];
      for (let i = 0; i < cur.length; i++) {
        const s = cur[i];
        if (!owned.has(s) && !(s && s.__ag_slot_id)) {
          kept.push(s);
        }
      }
      document.adoptedStyleSheets = kept.concat(ordered);
    }
    return store;
  }

  function insertFallbackStyleEl(el, slotId) {
    const head = document.head || document.getElementsByTagName('head')[0] || document.documentElement;
    if (!head) return;
    const idx = ORDERED_STYLE_IDS.indexOf(slotId);
    if (idx >= 0 && typeof head.insertBefore === 'function') {
      for (let i = idx + 1; i < ORDERED_STYLE_IDS.length; i++) {
        const nextEl = document.getElementById(ORDERED_STYLE_IDS[i]);
        if (nextEl && nextEl.parentNode === head) {
          if (el.parentNode !== head || el.nextElementSibling !== nextEl) {
            head.insertBefore(el, nextEl);
          }
          return;
        }
      }
    }
    if (el.parentNode !== head) {
      head.appendChild(el);
    }
  }

  function setStyleSlot(slotId, cssText, cacheKey) {
    const next = typeof cssText === 'string' ? cssText : '';
    let useFallbackEl = !USE_ADOPTED_SHEETS;
    if (!useFallbackEl) {
      const store = ensureAdoptedSheetSlots();
      const sheet = store && store[slotId];
      if (!sheet) return false;
      if (cacheKey !== undefined && sheet.__ag_css_key === cacheKey) return false;
      let changed = false;
      const fbEl = document.getElementById(slotId);
      if (sheet.__ag_css_text !== next) {
        try {
          sheet.replaceSync(next);
          sheet.__ag_css_text = next;
          changed = true;
        } catch (e) {
          // Constructable Stylesheets reject rules such as @import; fall back to a <style> element for this slot.
          try { sheet.replaceSync(''); } catch (err) {}
          sheet.__ag_css_text = '';
          sheet.__ag_css_key = '';
          useFallbackEl = true;
        }
      }
      if (!useFallbackEl) {
        if (fbEl && fbEl.tagName === 'STYLE' && fbEl.hasAttribute('data-ag-fallback-slot')) {
          try { fbEl.remove(); } catch (e) {}
          changed = true;
        }
        if (cacheKey !== undefined) sheet.__ag_css_key = cacheKey;
        return changed;
      }
    }
    let el = document.getElementById(slotId);
    if (!el) {
      el = document.createElement('style');
      el.id = slotId;
    }
    if (USE_ADOPTED_SHEETS) el.setAttribute('data-ag-fallback-slot', '1');
    insertFallbackStyleEl(el, slotId);
    if (cacheKey !== undefined && el.__ag_css_key === cacheKey) return false;
    let changed = false;
    if (el.textContent !== next) {
      el.textContent = next;
      changed = true;
    }
    if (cacheKey !== undefined) el.__ag_css_key = cacheKey;
    return changed;
  }

  function clearStyleSlot(slotId) {
    if (USE_ADOPTED_SHEETS) {
      const store = window.__ag_style_sheets;
      const sheet = store && store[slotId];
      if (sheet && sheet instanceof CSSStyleSheet) {
        if (sheet.__ag_css_text !== '') {
          try { sheet.replaceSync(''); } catch (e) {}
          sheet.__ag_css_text = '';
        }
        sheet.__ag_css_key = '';
      }
    }
    const el = document.getElementById(slotId);
    if (el && el.tagName === 'STYLE') {
      try { el.remove(); } catch (e) {}
    }
  }

  function clearAllStyleSlots() {
    if (USE_ADOPTED_SHEETS) {
      const store = window.__ag_style_sheets;
      const owned = new Set();
      if (store && typeof store === 'object') {
        for (let i = 0; i < ORDERED_STYLE_IDS.length; i++) {
          const s = store[ORDERED_STYLE_IDS[i]];
          if (s && s instanceof CSSStyleSheet) {
            owned.add(s);
            try { s.replaceSync(''); } catch (e) {}
            s.__ag_css_text = '';
            s.__ag_css_key = '';
          }
        }
      }
      const cur = document.adoptedStyleSheets;
      const kept = [];
      let removed = false;
      for (let i = 0; i < cur.length; i++) {
        const s = cur[i];
        if (owned.has(s) || (s && s.__ag_slot_id)) {
          try { s.replaceSync(''); } catch (e) {}
          removed = true;
        } else {
          kept.push(s);
        }
      }
      if (removed) {
        document.adoptedStyleSheets = kept;
      }
      window.__ag_style_sheets = null;
    }
    for (let i = 0; i < ORDERED_STYLE_IDS.length; i++) {
      const el = document.getElementById(ORDERED_STYLE_IDS[i]);
      if (el) {
        try { el.remove(); } catch (e) {}
      }
    }
  }

  function applyThemeVars(varsObj) {
    const keys = Object.keys(varsObj || {});
    const globalDecls = [];
    const darkDecls = [];

    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = varsObj[k];
      if (!k.startsWith('--') || v === null || v === undefined || String(v).trim() === '') continue;
      const cleanVal = String(v).trim().replace(/[;{}]/g, '');
      if (k.startsWith('--ag-dark-')) {
        darkDecls.push(`${k}: ${cleanVal} !important;`);
      } else {
        globalDecls.push(`${k}: ${cleanVal} !important;`);
      }
    }

    if (globalDecls.length === 0 && darkDecls.length === 0) {
      clearStyleSlot('ag-user-theme-vars');
    } else {
      const blocks = [];
      if (globalDecls.length > 0) {
        blocks.push(
          `:root, html[data-ag-os], html[data-ag-os][data-ag-theme], html[data-ag-os] body, html[data-ag-os] body[data-agy-theme], html[data-ag-os][data-ag-theme] body[data-agy-theme] { ${globalDecls.join(' ')} }`
        );
      }
      if (darkDecls.length > 0) {
        blocks.push(
          `html[data-ag-os][data-ag-theme-mode="dark"], html[data-ag-os][data-ag-theme][data-ag-theme-mode="dark"], html[data-ag-os][data-ag-theme-mode="dark"] body, html[data-ag-os][data-ag-theme-mode="dark"] body[data-agy-theme], html[data-ag-os][data-ag-theme][data-ag-theme-mode="dark"] body[data-agy-theme], html[data-ag-os] body.dark, html[data-ag-os] body.theme-dark { ${darkDecls.join(' ')} }`
        );
      }
      setStyleSlot('ag-user-theme-vars', blocks.join('\n'));
    }

    if (varsObj && varsObj['--ag-chat-font-size']) {
      document.documentElement.setAttribute('data-ag-custom-font-size', 'true');
    } else {
      document.documentElement.removeAttribute('data-ag-custom-font-size');
    }
  }

  function releaseGlobalMediaCaches() {
    const revoke = (u) => {
      if (typeof u === 'string' && u.indexOf('blob:') === 0 && window.URL && typeof window.URL.revokeObjectURL === 'function') {
        try { window.URL.revokeObjectURL(u); } catch (e) {}
      }
    };
    const zeroCanvas = (c) => {
      if (c && typeof c === 'object' && typeof c.width === 'number' && typeof c.height === 'number') {
        try { c.width = 0; c.height = 0; } catch (e) {}
      }
    };
    if (window.__agBlobUrls && typeof window.__agBlobUrls.forEach === 'function') {
      try { window.__agBlobUrls.forEach((u) => revoke(u)); } catch (e) {}
      try { window.__agBlobUrls.clear(); } catch (e) {}
    }
    window.__agBlobUrls = null;

    if (window.__agSceneArtStore && typeof window.__agSceneArtStore === 'object') {
      for (const k of Object.keys(window.__agSceneArtStore)) {
        revoke(window.__agSceneArtStore[k]);
      }
    }
    window.__agSceneArtStore = null;

    if (window.__ag_hook_disposers && typeof window.__ag_hook_disposers === 'object') {
      for (const k of Object.keys(window.__ag_hook_disposers)) {
        const fn = window.__ag_hook_disposers[k];
        if (typeof fn === 'function') {
          try { fn({ revoke, zeroCanvas }); } catch (e) {}
        }
      }
    }
    window.__ag_hook_disposers = null;

    if (window.__agSceneBuildCache && typeof window.__agSceneBuildCache.forEach === 'function') {
      try {
        window.__agSceneBuildCache.forEach((entry) => {
          const tex = entry && entry.tex;
          if (!tex || typeof tex !== 'object') return;
          for (const k of Object.keys(tex)) {
            const src = tex[k];
            if (!src) continue;
            if (Array.isArray(src.pack)) {
              for (let i = 0; i < src.pack.length; i++) zeroCanvas(src.pack[i]);
            } else {
              zeroCanvas(src);
            }
          }
        });
        window.__agSceneBuildCache.clear();
      } catch (e) {}
    }
    window.__agSceneBuildCache = null;
  }

  function detectDisabledHostMode() {
    const bodyEl = document.body;
    const rootEl = document.documentElement;
    const hasDarkClass = (el) =>
      Boolean(
        el &&
          el.classList &&
          (el.classList.contains('dark') || el.classList.contains('theme-dark') || el.classList.contains('dark-theme'))
      );
    const hasLightClass = (el) =>
      Boolean(
        el &&
          el.classList &&
          (el.classList.contains('theme-light') || el.classList.contains('light-theme') || el.classList.contains('light'))
      );
    if (hasDarkClass(bodyEl)) return 'dark';
    if (hasLightClass(bodyEl)) return 'light';
    if (hasDarkClass(rootEl)) return 'dark';
    if (hasLightClass(rootEl)) return 'light';
    const docTheme = rootEl && typeof rootEl.getAttribute === 'function' ? rootEl.getAttribute('data-theme') : '';
    if (docTheme === 'dark' || docTheme === 'light') return docTheme;
    const docCs = (rootEl && rootEl.style && rootEl.style.colorScheme) || '';
    if (docCs === 'dark' || docCs === 'light') return docCs;
    try {
      if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches) {
        return 'dark';
      }
    } catch (e) {}
    return 'light';
  }

  function teardownAll() {
    runRegisteredCleanups();
    unmountActiveThemeHook();
    if (window.__ag_theme_msg_fn) {
      try { window.removeEventListener('message', window.__ag_theme_msg_fn); } catch (e) {}
      window.__ag_theme_msg_fn = null;
    }
    clearAllStyleSlots();
    for (const id of [
      'ag-live-metrics-pill',
      'ag-side-metrics-pill',
      'ag-live-metrics-tooltip',
      'ag-pill-measure-host'
    ]) {
      const el = document.getElementById(id);
      if (el) el.remove();
    }
    document.querySelectorAll('.ag-live-metrics-pill').forEach((el) => el.remove());
    document.querySelectorAll('[data-ag-row-mode]').forEach((el) => el.removeAttribute('data-ag-row-mode'));
    document.querySelectorAll('svg[data-ag-icon]').forEach((el) => {
      try { el.removeAttribute('data-ag-icon'); } catch (e) {}
    });
    if (window.__ag_i18n_observer) {
      try { window.__ag_i18n_observer.disconnect(); } catch (e) {}
      window.__ag_i18n_observer = null;
    }
    if (window.__ag_icon_tagger_observer) {
      try { window.__ag_icon_tagger_observer.disconnect(); } catch (e) {}
      window.__ag_icon_tagger_observer = null;
    }
    if (window.__ag_icon_tagger_theme_fn) {
      try { window.removeEventListener('agytheme:theme-changed', window.__ag_icon_tagger_theme_fn); } catch (e) {}
      window.__ag_icon_tagger_theme_fn = null;
    }
    if (window.__ag_metrics_route_watcher) {
      try { clearInterval(window.__ag_metrics_route_watcher); } catch (e) {}
      window.__ag_metrics_route_watcher = null;
    }
    if (window.__ag_live_probe_timer) {
      try { clearInterval(window.__ag_live_probe_timer); } catch (e) {}
      window.__ag_live_probe_timer = null;
    }
    if (window.__ag_theme_mode_observer) {
      try { window.__ag_theme_mode_observer.disconnect(); } catch (e) {}
      window.__ag_theme_mode_observer = null;
    }
    if (!IS_SWARM_PLUGIN_FRAME && typeof document.querySelectorAll === 'function') {
      try {
        const mode = detectDisabledHostMode();
        const payload = { type: 'agytheme:theme', theme: '', mode, nativeYield: false, css: '' };
        const frames = document.querySelectorAll('iframe[src^="plugin://agytheme--agytheme-"]');
        for (let i = 0; i < frames.length; i++) {
          if (frames[i] && frames[i].contentWindow && typeof frames[i].contentWindow.postMessage === 'function') {
            try { frames[i].contentWindow.postMessage(payload, '*'); } catch (e) {}
          }
        }
      } catch (e) {}
    }
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem('ag_telemetry_dock_mode');
        localStorage.removeItem('ag_telemetry_dock_scope');
      }
    } catch (e) {}
    releaseGlobalMediaCaches();
    window.__AGYTHEME_CTX__ = null;
    window.__AG_LIVE_SCENE_CORE__ = null;
    window.__ag_teardown_all = null;
    window.__ag_i18n_dict = null;
    window.__ag_pane_states = null;
    window.__ag_zoom_keydown_fn = null;
    window.__ag_sync_preset_fn = null;
    window.__ag_set_host_theme_mode = null;
    window.__ag_apply_theme = null;
    window.__ag_apply_scene_prefs = null;
    window.__ag_load_theme_chunk = null;
    window.__ag_get_themes = null;
    window.__ag_get_theme_payload = null;
    window.__ag_theme_css = null;
    window.__ag_tag_icons = null;
    window.__ag_render_metrics = null;
    window.__ag_apply_prefs = null;
    window.__ag_on_route_change = null;
    window.__ag_emit_route_change = null;
    window.__ag_schedule_route_check = null;
    window.__ag_refresh_wait_ui = null;
    window.__ag_get_watched_cascade_ids = null;
    window.__ag_last_metrics = null;
    window.__ag_metrics_by_cid = null;
    window.__ag_native_theme_active = false;
    window.__ag_style_ready = false;
    window.__ag_body_ready = false;
    applyThemeVars({});
    for (const attr of [
      'data-ag-theme',
      'data-ag-preset',
      'data-ag-theme-mode',
      'data-ag-native-theme',
      'data-ag-icon-pack',
      'data-ag-page-type',
      'data-ag-os',
      'data-ag-custom-font-size',
      'data-ag-dynamic-bg',
      'data-ag-scene-res',
      'data-ag-scene-quality',
      'data-ag-scene-art',
      'data-ag-has-hole'
    ]) {
      document.documentElement.removeAttribute(attr);
    }
    document.documentElement.style.removeProperty('--ag-scene-art');
    clearHookManagedVars();
    restoreAllTranslations(document.body);
    window.__ag_patch_version = PATCH_VERSION + '-disabled';
  }

  if (!ENABLED) {
    teardownAll();
    return;
  }

  window.__ag_teardown_all = teardownAll;

  // Ephemeral lease watchdog: self-heals UI back to native state if the sidecar stops permanently
  // (e.g. plugin disabled or uninstalled in Antigravity, including Windows TerminateProcess).
  if (boot.ephemeralLease === true && !IS_SWARM_PLUGIN_FRAME && typeof setInterval === 'function') {
    const LEASE_INTERVAL_MS = 5000;
    const LEASE_SLEEP_JUMP_MS = 10000;
    const LEASE_MAX_MISSES = 3;
    let leaseLastTick = Date.now();
    let leaseLastPingAt = 0;
    let leaseMissed = 0;
    window.__ag_lease_ack = leaseLastTick;
    window.__ag_lease_timer = setInterval(() => {
      const now = Date.now();
      const dt = now - leaseLastTick;
      leaseLastTick = now;
      if (document.hidden || (document.visibilityState && document.visibilityState !== 'visible')) {
        leaseMissed = 0;
        leaseLastPingAt = 0;
        return;
      }
      if (dt > LEASE_SLEEP_JUMP_MS) {
        leaseMissed = 0;
        leaseLastPingAt = now;
        try {
          if (typeof window.__agLeasePing === 'function') window.__agLeasePing('1');
        } catch (e) {}
        return;
      }
      if (leaseLastPingAt > 0) {
        const latestAck = Math.max(Number(window.__ag_lease_ack) || 0, Number(window.__ag_last_daemon_hb) || 0);
        if (latestAck >= leaseLastPingAt) {
          leaseMissed = 0;
        } else {
          leaseMissed += 1;
          if (leaseMissed >= LEASE_MAX_MISSES) {
            teardownAll();
            return;
          }
        }
      }
      leaseLastPingAt = now;
      try {
        if (typeof window.__agLeasePing === 'function') window.__agLeasePing('1');
      } catch (e) {}
    }, LEASE_INTERVAL_MS);
  }

  const nextCssText = CSS_TEXT || '/* AgyTheme active */';
  setStyleSlot('agytheme-style', nextCssText);
  window.__ag_style_ready = true;

  const detectedOs =
    boot.platform || (/Win/i.test(navigator.platform || '') ? 'win32' : /Mac/i.test(navigator.platform || '') ? 'darwin' : 'linux');
  document.documentElement.setAttribute('data-ag-os', detectedOs);
  if (IS_SWARM_PLUGIN_FRAME) {
    document.documentElement.setAttribute('data-ag-page-type', 'plugin');
  }
  if (MODULES.theme !== false) {
    applyThemeVars(THEME_VARS);
  } else {
    unmountActiveThemeHook();
    if (window.__ag_theme_msg_fn) {
      try { window.removeEventListener('message', window.__ag_theme_msg_fn); } catch (e) {}
      window.__ag_theme_msg_fn = null;
    }
    clearStyleSlot('ag-theme-tokens');
    clearStyleSlot('ag-theme-pack');
    window.__ag_native_theme_active = false;
    applyThemeVars({});
    for (const attr of ['data-ag-theme', 'data-ag-preset', 'data-ag-theme-mode', 'data-ag-native-theme', 'data-ag-icon-pack', 'data-ag-custom-font-size', 'data-ag-dynamic-bg', 'data-ag-scene-art', 'data-ag-has-hole']) {
      document.documentElement.removeAttribute(attr);
    }
    document.documentElement.style.removeProperty('--ag-scene-art');
  }

  if (MODULES.customCss && CUSTOM_CSS_TEXT.trim()) {
    setStyleSlot('ag-user-custom-style', CUSTOM_CSS_TEXT);
  } else {
    clearStyleSlot('ag-user-custom-style');
  }

  function ensureStylesAtEndOfHead() {
    if (USE_ADOPTED_SHEETS) return;
    const h = document.head || document.getElementsByTagName('head')[0];
    if (!h) return;
    const base = document.getElementById('agytheme-style');
    if (!base) return;
    const present = [];
    let needsMove = base.parentNode !== h;
    for (let i = 0; i < ORDERED_STYLE_IDS.length; i++) {
      const el = document.getElementById(ORDERED_STYLE_IDS[i]);
      if (el) {
        present.push(el);
        if (el.parentNode !== h) needsMove = true;
      }
    }
    if (!needsMove) {
      let seenIdx = 0;
      let seenCount = 1;
      for (let sib = base.nextElementSibling; sib; sib = sib.nextElementSibling) {
        const orderPos = ORDERED_STYLE_IDS.indexOf(sib.id);
        if (orderPos !== -1) {
          if (orderPos <= seenIdx) {
            needsMove = true;
            break;
          }
          seenIdx = orderPos;
          seenCount++;
        } else if (sib.tagName === 'LINK' || sib.tagName === 'STYLE') {
          needsMove = true;
          break;
        }
      }
      if (!needsMove && seenCount !== present.length && base.nextElementSibling !== undefined) {
        needsMove = true;
      }
    }
    if (needsMove) {
      for (let i = 0; i < present.length; i++) {
        h.appendChild(present[i]);
      }
    }
  }
