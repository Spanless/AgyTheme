  const PRESETS = { LIGHT: 'light', DARK: 'dark' };
  const THEME_HOOKS = Object.create(null);
  /*__AG_THEME_HOOKS__*/

  const mergedThemeCssCache = Object.create(null);
  const pendingThemeRequests = Object.create(null);
  const themeHookRevs = (window.__ag_theme_hook_revs = window.__ag_theme_hook_revs || Object.create(null));
  let pendingThemeId = '';
  let pendingForceBroadcast = false;
  window.__ag_theme_rev = (window.__ag_theme_rev || 0) + 1;
  let themeCssRev = window.__ag_theme_rev;
  let themeHooksReady = false;

  let themeSettingsMap =
    boot.themeSettings && typeof boot.themeSettings === 'object' ? Object.assign(Object.create(null), boot.themeSettings) : Object.create(null);
  let globalDynamicBg = boot.dynamicBackground !== false;

  function clampInt(v, lo, hi, fallback) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(lo, Math.min(hi, Math.round(n)));
  }

  function findThemeManifest(id) {
    for (let i = 0; i < THEMES.length; i++) {
      if (THEMES[i] && THEMES[i].id === id) return THEMES[i];
    }
    return null;
  }

  function clearBackdropPrefs() {
    window.__ag_backdrop_prefs = null;
    try {
      const root = document.documentElement;
      if (!root) return;
      root.removeAttribute('data-ag-backdrop-style');
      root.removeAttribute('data-ag-clean-chat');
      root.removeAttribute('data-ag-chrome-blur');
      root.removeAttribute('data-ag-canvas-stage');
    } catch (e) {}
  }

  function applyThemeBackdropPrefs(id, mode, emitEvent) {
    const root = document.documentElement;
    if (!root || MODULES.theme === false) return;
    const manifest = findThemeManifest(id);
    const bd = manifest && manifest.backdrop;
    if (!bd || !bd.enabled) {
      clearBackdropPrefs();
      return;
    }
    const isDark = mode === PRESETS.DARK;
    const defs = (isDark ? bd.dark : bd.light) || {};
    const ov = (themeSettingsMap && themeSettingsMap[id]) || {};
    const rawStyle = typeof ov.style === 'string' && ov.style.trim() ? ov.style.trim().toLowerCase() : (defs.style || 'scenic');
    const style = rawStyle === 'off' || rawStyle === 'soft' || rawStyle === 'scenic' || rawStyle === 'immersive' ? rawStyle : 'scenic';

    const supportsDyn = Boolean(bd.supportsDynamic);
    const supportsInt = Boolean(bd.supportsInteractive);
    const dynamic = supportsDyn && (typeof ov.dynamic === 'boolean' ? ov.dynamic : (globalDynamicBg && defs.dynamic !== false));
    const interactive = supportsInt && (typeof ov.interactive === 'boolean' ? ov.interactive : (defs.interactive !== false));

    const defChrome = clampInt(defs.chrome, 20, 98, 80);
    const defChromeEnd = clampInt(defs.chromeEnd, 15, 98, Math.max(15, defChrome - 5));
    const chromeDelta = Math.max(0, defChrome - defChromeEnd);
    const defChromeBlur = clampInt(defs.chromeBlur, 0, 24, 12);
    const defChatCore = clampInt(defs.chatCore, 80, 100, 90);
    const defChatEdge = clampInt(defs.chatEdge, 20, 98, 50);
    const defFeather = clampInt(defs.chatFeather, 0, 100, 80);
    const defBlur = clampInt(defs.ambientBlur, 0, 40, 6);
    const defEdgeReveal = clampInt(defs.edgeReveal, 0, 100, 100);
    const defSide = clampInt(defs.sidePanel, 65, 100, isDark ? 88 : 86);

    const imm = style === 'immersive';
    const soft = style === 'soft';
    const baseChrome = imm ? clampInt(defChrome - 10, 20, 98, defChrome) : defChrome;
    const baseChatCore = imm ? clampInt(defChatCore - 3, 80, 100, defChatCore) : defChatCore;
    const baseChatEdge = soft
      ? clampInt(defChatEdge + 14, 48, 88, defChatEdge)
      : imm
        ? clampInt(defChatEdge - 10, 20, 98, defChatEdge)
        : defChatEdge;
    const baseBlur = soft ? clampInt(defBlur + 14, 28, 40, defBlur) : defBlur;
    const baseEdgeReveal = soft ? 0 : imm ? clampInt(defEdgeReveal + 18, 0, 100, defEdgeReveal) : defEdgeReveal;
    const baseSide = imm ? clampInt(defSide - 5, 65, 100, defSide) : defSide;

    const chrome = ov.chrome != null ? clampInt(ov.chrome, 20, 98, baseChrome) : baseChrome;
    const chromeEnd = clampInt(chrome - chromeDelta, 15, 98, defChromeEnd);
    const chromeBlur = ov.chromeBlur != null ? clampInt(ov.chromeBlur, 0, 24, defChromeBlur) : defChromeBlur;
    const chatCore = ov.chatCore != null ? clampInt(ov.chatCore, 80, 100, baseChatCore) : baseChatCore;
    const chatEdge = ov.chatEdge != null ? clampInt(ov.chatEdge, 20, 98, baseChatEdge) : baseChatEdge;
    const chatFeather = ov.chatFeather != null ? clampInt(ov.chatFeather, 0, 100, defFeather) : defFeather;
    const ambientBlur = ov.ambientBlur != null ? clampInt(ov.ambientBlur, 0, 40, baseBlur) : baseBlur;
    const edgeReveal = soft ? 0 : ov.edgeReveal != null ? clampInt(ov.edgeReveal, 0, 100, baseEdgeReveal) : baseEdgeReveal;
    const sidePanel = ov.sidePanel != null ? clampInt(ov.sidePanel, 65, 100, baseSide) : baseSide;
    const cleanChat = typeof ov.cleanChat === 'boolean' ? ov.cleanChat : Boolean(defs.cleanChat);

    const detail = {
      theme: id,
      mode,
      dynamic,
      interactive,
      style,
      cleanChat,
      chrome: chrome / 100,
      chromeEnd: chromeEnd / 100,
      chromeBlur,
      chatCore: chatCore / 100,
      chatEdge: chatEdge / 100,
      chatFeather: chatFeather / 100,
      ambientBlur,
      edgeReveal: edgeReveal / 100,
      sidePanel: sidePanel / 100
    };
    window.__ag_backdrop_prefs = detail;

    try {
      root.setAttribute('data-ag-backdrop-style', style);
      root.setAttribute('data-ag-clean-chat', cleanChat ? 'on' : 'off');
      root.setAttribute('data-ag-dynamic-bg', dynamic ? 'on' : 'off');
      root.removeAttribute('data-ag-chrome-blur');
    } catch (e) {}

    if (emitEvent && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      try {
        window.dispatchEvent(new CustomEvent('agytheme:backdrop-prefs', { detail }));
      } catch (e) {}
    }
  }

  // Live scene backgrounds read these attributes. They must be set before the first hook mounts, and theme /
  // scene prefs travel as lightweight live patches so switching them never re-injects the bundle.
  function applyDynamicBackgroundPref(on) {
    try { document.documentElement.setAttribute('data-ag-dynamic-bg', on ? 'on' : 'off'); } catch (e) {}
  }
  function normalizeSceneResolution(v) {
    const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
    return s === 'low' || s === 'medium' || s === 'high' || s === 'native' ? s : 'native';
  }
  function normalizeSceneQuality(v) {
    const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
    return s === 'low' || s === 'medium' || s === 'high' || s === 'ultra' ? s : 'high';
  }
  function applySceneResolutionPref(v) {
    try { document.documentElement.setAttribute('data-ag-scene-res', normalizeSceneResolution(v)); } catch (e) {}
  }
  function applySceneQualityPref(v) {
    try { document.documentElement.setAttribute('data-ag-scene-quality', normalizeSceneQuality(v)); } catch (e) {}
  }
  if (MODULES.theme !== false) {
    applyDynamicBackgroundPref(boot.dynamicBackground !== false);
    applySceneResolutionPref(boot.sceneResolution);
    applySceneQualityPref(boot.sceneQuality);
  }
  window.__ag_apply_scene_prefs = function (prefs) {
    if (!prefs || typeof prefs !== 'object') return;
    let backdropUpdated = false;
    if (typeof prefs.dynamicBackground === 'boolean' && MODULES.theme !== false) {
      globalDynamicBg = prefs.dynamicBackground;
      applyDynamicBackgroundPref(prefs.dynamicBackground);
      backdropUpdated = true;
    }
    if (typeof prefs.sceneResolution === 'string' && MODULES.theme !== false) {
      applySceneResolutionPref(prefs.sceneResolution);
    }
    if (typeof prefs.sceneQuality === 'string' && MODULES.theme !== false) {
      applySceneQualityPref(prefs.sceneQuality);
    }
    if (Object.prototype.hasOwnProperty.call(prefs, 'themeSettings')) {
      themeSettingsMap =
        prefs.themeSettings && typeof prefs.themeSettings === 'object'
          ? Object.assign(Object.create(null), prefs.themeSettings)
          : Object.create(null);
      backdropUpdated = true;
    }
    if (typeof prefs.theme === 'string' && prefs.theme.trim() && MODULES.theme !== false) {
      pendingThemeId = '';
      pendingForceBroadcast = false;
      applyThemePack(resolveThemeId(prefs.theme.trim()), false);
    }
    if (backdropUpdated && MODULES.theme !== false && !isNativeThemeYieldActive()) {
      applyThemeBackdropPrefs(activeThemeId, detectThemeMode(), true);
    }
  };

  if (window.__ag_theme_mode_observer) {
    try { window.__ag_theme_mode_observer.disconnect(); } catch (e) {}
    window.__ag_theme_mode_observer = null;
  }
  if (window.__ag_theme_wallpaper_observer) {
    try { window.__ag_theme_wallpaper_observer.disconnect(); } catch (e) {}
    window.__ag_theme_wallpaper_observer = null;
  }
  if (window.__ag_theme_msg_fn) {
    try { window.removeEventListener('message', window.__ag_theme_msg_fn); } catch (e) {}
    window.__ag_theme_msg_fn = null;
  }

  function hasThemeId(id) {
    if (!id) return false;
    if (Object.prototype.hasOwnProperty.call(THEME_TOKENS_CSS, id)) return true;
    if (Object.prototype.hasOwnProperty.call(THEME_CRAFT_CSS, id)) return true;
    for (let i = 0; i < THEMES.length; i++) {
      if (THEMES[i] && THEMES[i].id === id) return true;
    }
    return false;
  }

  function resolveThemeId(requested) {
    const id = typeof requested === 'string' ? requested.trim() : '';
    if (id && hasThemeId(id)) return id;
    if (hasThemeId('classic')) return 'classic';
    if (THEMES.length > 0 && THEMES[0] && THEMES[0].id) return THEMES[0].id;
    const tokenKeys = Object.keys(THEME_TOKENS_CSS);
    if (tokenKeys.length > 0) return tokenKeys[0];
    const craftKeys = Object.keys(THEME_CRAFT_CSS);
    return craftKeys.length > 0 ? craftKeys[0] : id || 'classic';
  }

  function hasNonEmptyAttr(el, name) {
    if (!el || typeof el.getAttribute !== 'function') return false;
    const v = el.getAttribute(name);
    return typeof v === 'string' && v.trim().length > 0;
  }

  const OFFICIAL_BUILTIN_PRESETS = {
    light: Object.assign(Object.create(null), {
      '': true,
      default: true,
      'default light': true,
      'legacy light': true,
      custom: true,
      light: true,
      system: true,
      auto: true,
      onyx: true,
      'onyx light': true,
      catppuccin: true,
      everforest: true,
      'gruvbox material': true,
      'one light': true,
      'solarized light': true
    }),
    dark: Object.assign(Object.create(null), {
      '': true,
      default: true,
      'default dark': true,
      'legacy dark': true,
      custom: true,
      dark: true,
      system: true,
      auto: true,
      onyx: true,
      'onyx dark': true,
      catppuccin: true,
      dracula: true,
      everforest: true,
      'gruvbox material': true,
      monokai: true,
      nord: true,
      'one dark pro': true,
      'tokyo night': true,
      'solarized dark': true,
      vesper: true
    })
  };
  let nativeStorageCache = null;
  let nativeStorageLoaded = false;
  let nativeStorageActive = true;
  let lastPluginWallpaperPresent = false;
  let bodyWallpaperObserved = false;

  function hasNativeStorageApi() {
    return Boolean(
      !IS_SWARM_PLUGIN_FRAME &&
        typeof window !== 'undefined' &&
        window.nativeStorage &&
        typeof window.nativeStorage.getItems === 'function'
    );
  }

  function readHostThemeStorage(key) {
    if (IS_SWARM_PLUGIN_FRAME) return null;
    if (hasNativeStorageApi()) {
      if (!nativeStorageLoaded || !nativeStorageCache) return null;
      const v = nativeStorageCache[key];
      return typeof v === 'string' ? v : null;
    }
    try {
      const raw =
        typeof Storage !== 'undefined' && Storage.prototype && typeof Storage.prototype.getItem === 'function'
          ? Storage.prototype.getItem.call(localStorage, key)
          : typeof localStorage !== 'undefined'
          ? localStorage.getItem(key)
          : null;
      return typeof raw === 'string' ? raw : null;
    } catch (e) {
      return null;
    }
  }

  function isOfficialBuiltinPreset(mode, name) {
    const key = String(name || '').trim().toLowerCase();
    const map = mode === PRESETS.DARK ? OFFICIAL_BUILTIN_PRESETS.dark : OFFICIAL_BUILTIN_PRESETS.light;
    return Boolean(map[key]);
  }

  function hasPluginWallpaperInDom() {
    try {
      return Boolean(typeof document.querySelector === 'function' && document.querySelector('[data-plugin-theme-wallpaper]'));
    } catch (e) {
      return false;
    }
  }

  function detectOfficialPluginTheme(modeHint) {
    try {
      const root = document.documentElement;
      const body = document.body;
      if (
        hasNonEmptyAttr(root, 'data-plugin-theme') ||
        hasNonEmptyAttr(root, 'data-custom-theme') ||
        hasNonEmptyAttr(body, 'data-plugin-theme') ||
        hasNonEmptyAttr(body, 'data-custom-theme')
      ) {
        return true;
      }
      if (typeof document.querySelector === 'function') {
        if (document.querySelector('style[data-plugin-theme], style[data-ag-official-theme]')) {
          return true;
        }
        const hasWp = Boolean(document.querySelector('[data-plugin-theme-wallpaper]'));
        lastPluginWallpaperPresent = hasWp;
        if (hasWp) {
          return true;
        }
      }
      if (!IS_SWARM_PLUGIN_FRAME) {
        const mode = modeHint === PRESETS.DARK || modeHint === PRESETS.LIGHT ? modeHint : detectThemeMode();
        const presetRaw = readHostThemeStorage('theme-preset-' + mode);
        const preset = typeof presetRaw === 'string' ? presetRaw.trim() : '';
        if (preset) {
          return !isOfficialBuiltinPreset(mode, preset);
        }
      }
    } catch (e) {}
    return false;
  }

  function isNativeThemeYieldActive(modeHint) {
    return MODULES.nativeThemeYield !== false && detectOfficialPluginTheme(modeHint);
  }

  function detectExplicitThemeMode() {
    return detectExplicitHostThemeMode();
  }

  function detectThemeMode() {
    return detectExplicitHostThemeMode() || PRESETS.LIGHT;
  }

  let activeThemeId = resolveThemeId(
    DEFAULT_THEME || (window.__ag_active_theme_state && window.__ag_active_theme_state.id) || 'classic'
  );

  function hasLoadedThemeCss(id) {
    return (
      typeof THEME_TOKENS_CSS[id] === 'string' ||
      typeof THEME_CRAFT_CSS[id] === 'string'
    );
  }

  function getThemeTokensCss(themeId) {
    const id = resolveThemeId(themeId || activeThemeId);
    return typeof THEME_TOKENS_CSS[id] === 'string' ? THEME_TOKENS_CSS[id] : '';
  }

  function getThemeCraftCss(themeId) {
    const id = resolveThemeId(themeId || activeThemeId);
    return typeof THEME_CRAFT_CSS[id] === 'string' ? THEME_CRAFT_CSS[id] : '';
  }

  function hasThemeIconPack(themeId) {
    const craft = getThemeCraftCss(themeId);
    return craft.indexOf('--ag-ico-') !== -1;
  }

  function getThemeCss(themeId) {
    const id = resolveThemeId(themeId || activeThemeId);
    if (typeof mergedThemeCssCache[id] === 'string') return mergedThemeCssCache[id];
    const tokens = typeof THEME_TOKENS_CSS[id] === 'string' ? THEME_TOKENS_CSS[id] : '';
    const craft = typeof THEME_CRAFT_CSS[id] === 'string' ? THEME_CRAFT_CSS[id] : '';
    const merged = tokens && craft ? tokens + '\n' + craft : tokens || craft;
    mergedThemeCssCache[id] = merged;
    return merged;
  }

  let dockRevisions = boot.dockRevisions || Object.create(null);

  window.__ag_update_dock = function (revisions) {
    if (IS_SWARM_PLUGIN_FRAME || !revisions) return;
    const previous = dockRevisions[activeThemeId];
    dockRevisions = revisions;
    if (previous !== revisions[activeThemeId]) {
      broadcastThemeToFrames(null, activeThemeId, detectThemeMode());
    }
    return true;
  };

  function getThemePayload(overrideId, overrideMode) {
    const mode = overrideMode === 'dark' || overrideMode === 'light' ? overrideMode : detectThemeMode();
    if (MODULES.theme === false) {
      return {
        type: 'agytheme:theme',
        theme: '',
        mode,
        nativeYield: false,
        css: ''
      };
    }
    const id = resolveThemeId(overrideId || activeThemeId);
    const nativeYield = isNativeThemeYieldActive(mode);
    // Dock loads its own scoped CSS from the published snapshot.
    return {
      type: 'agytheme:theme',
      theme: id,
      revision: dockRevisions[id] || '',
      mode,
      nativeYield
    };
  }

  // The usage dock and Studio. Studio loads its own CSS and only needs to know what the window behind it shows.
  const THEME_FRAME_SELECTOR =
    'iframe[src^="plugin://agytheme--agytheme-"], iframe[title="open_studio"]';

  function findThemeFrames() {
    const wins = [];
    const addWin = (el) => {
      if (el && el.contentWindow && wins.indexOf(el.contentWindow) === -1) {
        wins.push(el.contentWindow);
      }
    };
    try {
      const list = document.querySelectorAll(THEME_FRAME_SELECTOR);
      for (let i = 0; i < list.length; i++) addWin(list[i]);
    } catch (e) {}
    return wins;
  }

  function broadcastThemeToFrames(targetWin, overrideId, overrideMode) {
    if (IS_SWARM_PLUGIN_FRAME) return;
    if (targetWin && typeof targetWin.postMessage === 'function') {
      try {
        targetWin.postMessage(getThemePayload(overrideId, overrideMode), '*');
      } catch (e) {}
      return;
    }
    const frames = findThemeFrames();
    if (frames.length === 0) return;
    const payload = getThemePayload(overrideId, overrideMode);
    for (let i = 0; i < frames.length; i++) {
      try {
        frames[i].postMessage(payload, '*');
      } catch (e) {}
    }
  }

  // Reading computed colors forces a full style pass; doing it inside the switch made the page restyle twice in
  // one frame. Read them in the next frame, after the browser has applied the new theme on its own.
  let titleBarRaf = 0;
  let titleBarSynced = false;
  function syncTitleBarOverlay(isDark) {
    if (IS_SWARM_PLUGIN_FRAME) return;
    if (typeof window.requestAnimationFrame !== 'function') {
      applyTitleBarOverlay(isDark);
      return;
    }
    if (titleBarRaf) {
      try { window.cancelAnimationFrame(titleBarRaf); } catch (e) {}
    }
    titleBarRaf = window.requestAnimationFrame(() => {
      titleBarRaf = 0;
      applyTitleBarOverlay(isDark);
    });
  }

  // Keep the theme's light/dark RGB luminance with alpha 0 so scene-art titlebars show seamlessly
  // behind native Windows caption buttons without flipping Chromium's light/dark hover heuristic.
  function toTransparentTitleBarColor(raw, isDark) {
    const s = String(raw || '').trim();
    if (s.charAt(0) === '#') {
      const hex = s.slice(1);
      if (hex.length === 3 || hex.length === 4) {
        const r = parseInt(hex[0] + hex[0], 16);
        const g = parseInt(hex[1] + hex[1], 16);
        const b = parseInt(hex[2] + hex[2], 16);
        if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
          return 'rgba(' + r + ', ' + g + ', ' + b + ', 0)';
        }
      } else if (hex.length === 6 || hex.length === 8) {
        const r = parseInt(hex.slice(0, 2), 16);
        const g = parseInt(hex.slice(2, 4), 16);
        const b = parseInt(hex.slice(4, 6), 16);
        if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
          return 'rgba(' + r + ', ' + g + ', ' + b + ', 0)';
        }
      }
    }
    const m = s.match(/^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)/i);
    if (m) {
      const r = Math.round(Number(m[1]));
      const g = Math.round(Number(m[2]));
      const b = Math.round(Number(m[3]));
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
        return 'rgba(' + r + ', ' + g + ', ' + b + ', 0)';
      }
    }
    return isDark ? 'rgba(0, 0, 0, 0)' : 'rgba(255, 255, 255, 0)';
  }

  function parseOpaqueColorLiteral(cur) {
    if (!cur) return '';
    if (/^#[0-9a-fA-F]{6}$/.test(cur)) return cur.toUpperCase();
    const h3 = cur.match(/^#([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])$/);
    if (h3) {
      return ('#' + h3[1] + h3[1] + h3[2] + h3[2] + h3[3] + h3[3]).toUpperCase();
    }
    const h8 = cur.match(/^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})$/);
    if (h8) {
      if (parseInt(h8[2], 16) < 255) return '';
      return ('#' + h8[1]).toUpperCase();
    }
    const h4 = cur.match(/^#([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])$/);
    if (h4) {
      if (parseInt(h4[4] + h4[4], 16) < 255) return '';
      return ('#' + h4[1] + h4[1] + h4[2] + h4[2] + h4[3] + h4[3]).toUpperCase();
    }
    const rgb = cur.match(/^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i);
    if (rgb) {
      if (rgb[4] !== undefined) {
        const a = rgb[4].endsWith('%') ? parseFloat(rgb[4]) / 100 : parseFloat(rgb[4]);
        if (!Number.isFinite(a) || a < 1) return '';
      }
      const h2 = (v) => Math.max(0, Math.min(255, Math.round(Number(v)))).toString(16).padStart(2, '0');
      return ('#' + h2(rgb[1]) + h2(rgb[2]) + h2(rgb[3])).toUpperCase();
    }
    return '';
  }

  function toHex6Color(raw, cs) {
    let cur = String(raw || '').trim();
    for (let depth = 0; depth < 3 && cur; depth++) {
      const direct = parseOpaqueColorLiteral(cur);
      if (direct) return direct;
      const vm = cur.match(/^var\(\s*(--[a-zA-Z0-9_-]+)\s*(?:,\s*(.+?))?\s*\)$/);
      if (!vm) break;
      const resolved = cs && typeof cs.getPropertyValue === 'function' ? cs.getPropertyValue(vm[1]).trim() : '';
      cur = resolved || (vm[2] ? vm[2].trim() : '');
    }
    return parseOpaqueColorLiteral(cur);
  }

  function applyTitleBarOverlay(isDark) {
    if (IS_SWARM_PLUGIN_FRAME) return;
    try {
      const target = document.body || document.documentElement;
      const cs = getComputedStyle(target);
      if (window.electronNative?.customWindowControls !== true) {
        const sidebarBg = cs.getPropertyValue('--sidebar').trim() || (isDark ? '#141416' : '#F3F4F6');
        const fgColor = cs.getPropertyValue('--foreground').trim() || (isDark ? '#F2F3F5' : '#111214');
        const res = window.electronNative?.setTitleBarOverlay?.({
          color: toTransparentTitleBarColor(sidebarBg, isDark),
          symbolColor: fgColor
        });
        if (res && typeof res.catch === 'function') res.catch(() => {});
      }
      const wcv = window.electronNative?.wcvBrowser;
      if (wcv && typeof wcv.setThemeColor === 'function') {
        const rootCs = document.documentElement && document.documentElement !== target ? getComputedStyle(document.documentElement) : cs;
        const hasBodyHole = Boolean(
          document.body && typeof document.body.hasAttribute === 'function' && document.body.hasAttribute('data-has-browser-hole')
        );
        const bgHex =
          toHex6Color(cs.getPropertyValue('--background'), cs) ||
          toHex6Color(rootCs.getPropertyValue('--background'), rootCs) ||
          (!hasBodyHole ? toHex6Color(cs.backgroundColor, cs) || toHex6Color(rootCs.backgroundColor, rootCs) : '') ||
          (isDark ? '#070708' : '#FFFFFF');
        if (bgHex) {
          const wcvRes = wcv.setThemeColor(bgHex);
          if (wcvRes && typeof wcvRes.catch === 'function') wcvRes.catch(() => {});
        }
      }
      if (document.body) titleBarSynced = true;
    } catch (e) {}
  }

  // Suppresses CSS transitions while a switch restyles the page; cleared two frames later, once the new colors
  // have been painted.
  let switchRafs = [0, 0];
  function clearThemeSwitching() {
    for (let i = 0; i < switchRafs.length; i++) {
      if (switchRafs[i] && typeof window.cancelAnimationFrame === 'function') {
        try { window.cancelAnimationFrame(switchRafs[i]); } catch (e) {}
      }
      switchRafs[i] = 0;
    }
    try { document.documentElement.removeAttribute('data-ag-theme-switching'); } catch (e) {}
  }
  function markThemeSwitching() {
    if (typeof window.requestAnimationFrame !== 'function') return;
    clearThemeSwitching();
    try { document.documentElement.setAttribute('data-ag-theme-switching', ''); } catch (e) {
      return;
    }
    switchRafs[0] = window.requestAnimationFrame(() => {
      switchRafs[0] = 0;
      switchRafs[1] = window.requestAnimationFrame(() => {
        switchRafs[1] = 0;
        clearThemeSwitching();
      });
    });
  }

  const SAFE_HOOK_VAR_RE = /^--[a-zA-Z0-9_-]+$/;
  function setHookVar(name, val) {
    if (typeof name !== 'string' || !SAFE_HOOK_VAR_RE.test(name)) return;
    const style = document && document.documentElement && document.documentElement.style;
    if (!style || typeof style.setProperty !== 'function') return;
    const store = window.__ag_hook_managed_vars || (window.__ag_hook_managed_vars = Object.create(null));
    if (val === null || val === undefined || val === '') {
      try { style.removeProperty(name); } catch (e) {}
      delete store[name];
      return;
    }
    try {
      style.setProperty(name, String(val));
      store[name] = true;
    } catch (e) {}
  }
  function removeHookVar(name) {
    setHookVar(name, null);
  }
  function registerHookDisposer(key, fn, ownerThemeId) {
    if (typeof key !== 'string' || !key || typeof fn !== 'function') return;
    const store = window.__ag_hook_disposers || (window.__ag_hook_disposers = Object.create(null));
    store[key] = fn;
    if (ownerThemeId) {
      const owners = window.__ag_hook_disposer_owners || (window.__ag_hook_disposer_owners = Object.create(null));
      owners[key] = ownerThemeId;
    }
  }

  function syncThemeHook(id, mode) {
    if (!themeHooksReady || !document.body) return;
    const prev = window.__ag_active_theme_state;
    const manifest = findThemeManifest(id);
    const sdk = typeof AG_THEME_SDK === 'object' && AG_THEME_SDK ? AG_THEME_SDK : null;
    const rawFactory = THEME_HOOKS[id];
    const usesStaticBackdrop =
      typeof rawFactory !== 'function' &&
      Boolean(manifest && manifest.backdrop && manifest.backdrop.hasStaticWallpaper) &&
      Boolean(sdk && typeof sdk.createStaticBackdrop === 'function');
    const factory = typeof rawFactory === 'function' ? rawFactory : usesStaticBackdrop ? sdk.createStaticBackdrop : null;
    const hasFactory = typeof factory === 'function';
    const sameVersion = Boolean(prev && prev.patchVersion === PATCH_VERSION);
    const curHookChunkRev = themeHookRevs[id] || 0;
    const sameChunk = Boolean(prev && (prev.chunkRev || 0) === curHookChunkRev);
    if (prev && prev.id === id && sameVersion && sameChunk && prev.status !== 'failed' && (prev.hook || !hasFactory)) {
      if (prev.mode !== mode) {
        prev.mode = mode;
        if (prev.hook && typeof prev.hook.update === 'function') {
          try {
            prev.hook.update(mode);
          } catch (e) {
            prev.status = 'failed';
            prev.error = e && e.message ? String(e.message) : String(e);
            try { console.error('[agytheme] theme hook update failed (' + id + '):', e); } catch (err) {}
          }
        }
      }
      return;
    }
    const prevId = prev && typeof prev.id === 'string' ? prev.id : '';
    if (prev && prev.hook && typeof prev.hook.unmount === 'function') {
      try {
        prev.hook.unmount();
      } catch (e) {
        try { console.error('[agytheme] theme hook unmount failed:', e); } catch (err) {}
      }
    }
    clearHookManagedVars();
    window.__ag_active_theme_state = null;
    if (prevId) {
      runHookDisposers(prevId);
    }
    const nextState = {
      id,
      mode,
      status: hasFactory ? 'mounted' : 'none',
      error: null,
      hook: null,
      chunkRev: curHookChunkRev,
      patchVersion: PATCH_VERSION
    };
    if (hasFactory) {
      let inst = null;
      try {
        inst = factory({
          id,
          mode,
          root: document.documentElement,
          body: document.body,
          isPluginFrame: IS_SWARM_PLUGIN_FRAME,
          // A scene created later (e.g. after decoding artwork) depends on page-owned state.
          createLiveScene: sdk && typeof sdk.createLiveScene === 'function'
            ? (ctx, spec) => sdk.createLiveScene(ctx, spec, inst ? null : rawFactory)
            : null,
          blobUrl: sdk && typeof sdk.blobUrl === 'function' ? sdk.blobUrl : null,
          setVar: setHookVar,
          removeVar: removeHookVar,
          registerDisposer: (key, fn) => registerHookDisposer(key, fn, id)
        });
        if (inst && typeof inst === 'object') {
          nextState.hook = inst;
          // Register state before mount() so re-entrant syncs see the active hook and failures can roll it back.
          window.__ag_active_theme_state = nextState;
          if (typeof inst.mount === 'function') inst.mount();
          return;
        }
        nextState.status = 'failed';
        nextState.error = 'theme hook factory did not return a lifecycle object';
        try { console.error('[agytheme] theme hook invalid return (' + id + ')'); } catch (err) {}
      } catch (e) {
        if (inst && typeof inst.unmount === 'function' && window.__ag_active_theme_state === nextState) {
          try {
            inst.unmount();
          } catch (ue) {
            try { console.error('[agytheme] theme hook rollback unmount failed (' + id + '):', ue); } catch (err) {}
          }
        }
        runHookDisposers(id);
        nextState.status = 'failed';
        nextState.error = e && e.message ? String(e.message) : String(e);
        nextState.hook = null;
        try { console.error('[agytheme] theme hook failed (' + id + '):', e); } catch (err) {}
      }
    }
    if (!window.__ag_active_theme_state || window.__ag_active_theme_state === nextState) {
      window.__ag_active_theme_state = nextState;
    }
  }

  function clearSceneArtResidue() {
    try {
      const root = document.documentElement;
      if (root) {
        root.removeAttribute('data-ag-wallpaper');
        root.removeAttribute('data-ag-canvas-stage');
        root.removeAttribute('data-ag-view');
        if (root.style) {
          root.style.removeProperty('--ag-wallpaper');
          root.style.removeProperty('--ag-wallpaper-chat');
          root.style.removeProperty('--ag-wallpaper-ambient');
          root.style.removeProperty('--ag-main-art-pos');
          root.style.removeProperty('--ag-side-art-pos');
          root.style.removeProperty('--ag-sidebar-art-pos');
        }
      }
      clearBackdropPrefs();
      if (typeof document.querySelectorAll === 'function') {
        document.querySelectorAll('[data-ag-chrome-veil="1"], [data-ag-main-backdrop="1"], [data-ag-side-backdrop="1"]').forEach((el) => el.remove());
      }
    } catch (e) {}
  }

  const LARGE_THEME_DATA_IMAGE_RE =
    /url\(\s*(?:"(data:image\/[^"]{1025,})"|'(data:image\/[^']{1025,})'|(data:image\/[^)\s'"]{1025,}))\s*\)/g;

  function themeHexNibble(code) {
    if (code >= 48 && code <= 57) return code - 48;
    if (code >= 65 && code <= 70) return code - 55;
    if (code >= 97 && code <= 102) return code - 87;
    return -1;
  }

  // WHATWG data: URL percent-decoding over UTF-8 bytes so raw binary %XX images (e.g. non-base64 WebP) and unescaped "%" in SVGs never throw or corrupt.
  function decodeThemeDataUrlPercentBytes(body) {
    let bytes;
    if (typeof TextEncoder === 'function') {
      bytes = new TextEncoder().encode(body);
    } else {
      const arr = [];
      for (let i = 0; i < body.length; i++) {
        let c = body.charCodeAt(i);
        if (c < 0x80) {
          arr.push(c);
        } else if (c < 0x800) {
          arr.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
        } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < body.length) {
          const lo = body.charCodeAt(i + 1);
          if (lo >= 0xdc00 && lo <= 0xdfff) {
            c = 0x10000 + ((c - 0xd800) << 10) + (lo - 0xdc00);
            i++;
            arr.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 0x3f), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
          } else {
            arr.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
          }
        } else {
          arr.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
        }
      }
      bytes = new Uint8Array(arr);
    }
    const len = bytes.length;
    let w = 0;
    for (let r = 0; r < len; r++) {
      const b = bytes[r];
      if (b === 37 && r + 2 < len) {
        const hi = themeHexNibble(bytes[r + 1]);
        const lo = themeHexNibble(bytes[r + 2]);
        if (hi >= 0 && lo >= 0) {
          bytes[w++] = (hi << 4) | lo;
          r += 2;
          continue;
        }
      }
      bytes[w++] = b;
    }
    return w === len ? bytes : bytes.subarray(0, w);
  }

  function themeDataUrlToBlobUrl(dataUrl, created, seen) {
    const hit = seen.get(dataUrl);
    if (hit) return hit;
    try {
      const comma = dataUrl.indexOf(',');
      if (comma < 5 || !window.URL || typeof window.URL.createObjectURL !== 'function' || typeof window.Blob !== 'function') {
        return '';
      }
      const meta = dataUrl.slice(5, comma);
      const semi = meta.indexOf(';');
      const mime = (semi >= 0 ? meta.slice(0, semi) : meta) || 'application/octet-stream';
      const body = dataUrl.slice(comma + 1);
      let blob;
      if (/;base64(?:;|$)/i.test(meta)) {
        if (typeof window.atob !== 'function') return '';
        const bin = window.atob(body);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        blob = new window.Blob([bytes], { type: mime });
      } else {
        blob = new window.Blob([decodeThemeDataUrlPercentBytes(body)], { type: mime });
      }
      const url = window.URL.createObjectURL(blob);
      if (!url) return '';
      seen.set(dataUrl, url);
      created.push(url);
      return url;
    } catch (e) {
      return '';
    }
  }

  function rewriteThemeCssDataUrls(cssText) {
    if (typeof cssText !== 'string' || cssText.length <= 1024 || cssText.indexOf('data:image/') === -1) {
      return { css: typeof cssText === 'string' ? cssText : '', urls: [] };
    }
    const urls = [];
    const seen = new Map();
    const css = cssText.replace(LARGE_THEME_DATA_IMAGE_RE, (full, dq, sq, bare) => {
      const blobUrl = themeDataUrlToBlobUrl(dq || sq || bare, urls, seen);
      if (!blobUrl) return full;
      const q = dq ? '"' : sq ? "'" : '"';
      return 'url(' + q + blobUrl + q + ')';
    });
    return { css, urls };
  }

  // Converts >1 KB data:image/* tokens to short blob: URLs so Blink does not re-tokenize multi-100 KB base64 custom properties.
  function setThemeStyleSlot(slotId, rawCss, cacheKey) {
    const nextRaw = typeof rawCss === 'string' ? rawCss : '';
    const store = window.__ag_slot_blob_state || (window.__ag_slot_blob_state = Object.create(null));
    const prev = store[slotId];
    if (prev && cacheKey !== undefined && prev.key === cacheKey && prev.raw === nextRaw) {
      return setStyleSlot(slotId, prev.css, cacheKey);
    }
    const converted = rewriteThemeCssDataUrls(nextRaw);
    const changed = setStyleSlot(slotId, converted.css, cacheKey);
    if (prev && Array.isArray(prev.urls)) {
      for (let i = 0; i < prev.urls.length; i++) revokeMediaBlobUrl(prev.urls[i]);
    }
    store[slotId] = { key: cacheKey, raw: nextRaw, css: converted.css, urls: converted.urls };
    return changed;
  }

  let themeOffSynced = false;
  let lastThemeOffMode = '';

  function applyThemePack(themeId, forceBroadcast) {
    if (MODULES.theme === false) {
      pendingThemeId = '';
      pendingForceBroadcast = false;
      clearThemeSwitching();
      unmountActiveThemeHook();
      runHookDisposers();
      invalidateThemeMediaCaches();
      clearStyleSlot('ag-theme-tokens');
      clearStyleSlot('ag-theme-pack');
      window.__ag_native_theme_active = false;
      try {
        document.documentElement.removeAttribute('data-ag-theme');
        document.documentElement.removeAttribute('data-ag-preset');
        document.documentElement.removeAttribute('data-ag-theme-mode');
        document.documentElement.removeAttribute('data-ag-native-theme');
        document.documentElement.removeAttribute('data-ag-icon-pack');
        document.documentElement.removeAttribute('data-ag-dynamic-bg');
        document.documentElement.removeAttribute('data-ag-scene-res');
        document.documentElement.removeAttribute('data-ag-scene-quality');
        document.documentElement.removeAttribute('data-ag-has-hole');
      } catch (e) {}
      clearSceneArtResidue();
      const mode = detectThemeMode();
      const modeChanged = themeOffSynced && lastThemeOffMode !== mode;
      if (modeChanged && !IS_SWARM_PLUGIN_FRAME && typeof window.__agSyncHostThemeMode === 'function') {
        try {
          window.__agSyncHostThemeMode(mode);
        } catch (e) {}
      }
      if (!IS_SWARM_PLUGIN_FRAME && (!themeOffSynced || modeChanged || forceBroadcast)) {
        syncTitleBarOverlay(mode === 'dark');
        broadcastThemeToFrames(null, '', mode);
      }
      if (document.body) {
        themeOffSynced = true;
        lastThemeOffMode = mode;
      }
      return '';
    }
    try {
      const id = resolveThemeId(themeId || activeThemeId);
      const explicitMode = detectExplicitThemeMode();
      const mode = explicitMode || PRESETS.LIGHT;
      const shouldWriteModeAttrs = Boolean(document.body || explicitMode !== null);
      const nativeYield = isNativeThemeYieldActive(mode);

      const prevTheme = document.documentElement.getAttribute('data-ag-theme');
      const prevPreset = document.documentElement.getAttribute('data-ag-preset');
      const prevMode = document.documentElement.getAttribute('data-ag-theme-mode');
      const prevNativeYield = document.documentElement.getAttribute('data-ag-native-theme') === 'active';
      const hasCss = hasLoadedThemeCss(id);
      const canLazyLoad = !hasCss && !nativeYield && typeof window.__agRequestTheme === 'function';

      if (canLazyLoad) {
        pendingThemeId = id;
        if (forceBroadcast) pendingForceBroadcast = true;
        const now = Date.now();
        if (!pendingThemeRequests[id] || now - pendingThemeRequests[id] > 1500) {
          pendingThemeRequests[id] = now;
          try {
            window.__agRequestTheme(id);
          } catch (e) {}
        }
        // Hold the active theme (data-ag-theme, style slots, icon pack, and live hook) until the requested
        // lazy chunk arrives so switching never flashes native Antigravity colors during the CDP round-trip.
        if (prevTheme && prevTheme !== id && hasLoadedThemeCss(prevTheme)) {
          return id;
        }
      } else if (nativeYield || (id === pendingThemeId && hasCss)) {
        pendingThemeId = '';
        pendingForceBroadcast = false;
      }

      activeThemeId = id;
      const iconPackReady = !nativeYield && hasCss && hasThemeIconPack(id);
      const targetThemeAttr = nativeYield ? null : id;

      // Only a live switch (not initial pre-DOM boot) needs CSS transitions held back.
      if (
        themeHooksReady &&
        ((prevTheme && prevTheme !== targetThemeAttr) ||
          (shouldWriteModeAttrs && prevMode && prevMode !== mode) ||
          prevNativeYield !== nativeYield)
      ) {
        markThemeSwitching();
      }
      // Clear icon-pack readiness before switching data-ag-theme so lazy chunks never flash solid mask squares.
      if (!iconPackReady && document.documentElement.getAttribute('data-ag-icon-pack') !== null) {
        document.documentElement.removeAttribute('data-ag-icon-pack');
      }
      if (nativeYield) {
        if (prevTheme !== null) {
          document.documentElement.removeAttribute('data-ag-theme');
        }
      } else if (prevTheme !== id) {
        document.documentElement.setAttribute('data-ag-theme', id);
      }
      if (shouldWriteModeAttrs) {
        if (prevPreset !== mode) {
          document.documentElement.setAttribute('data-ag-preset', mode);
        }
        if (prevMode !== mode) {
          document.documentElement.setAttribute('data-ag-theme-mode', mode);
        }
      }

      window.__ag_native_theme_active = nativeYield;
      if (nativeYield) {
        if (!prevNativeYield) {
          document.documentElement.setAttribute('data-ag-native-theme', 'active');
        }
      } else if (prevNativeYield || document.documentElement.getAttribute('data-ag-native-theme') !== null) {
        document.documentElement.removeAttribute('data-ag-native-theme');
      }

      const cssVerTag = String(themeCssRev);
      const tokensKey = id + '|' + cssVerTag + '|' + (nativeYield ? '1' : '0');
      const craftKey = id + '|' + cssVerTag + '|' + (nativeYield ? '1' : '0');
      let cssUpdated = false;
      if (hasCss || nativeYield) {
        const nextTokensCss = nativeYield ? '' : getThemeTokensCss(id);
        if (setThemeStyleSlot('ag-theme-tokens', nextTokensCss, tokensKey)) {
          cssUpdated = true;
        }
        const nextCraftCss = nativeYield ? '' : getThemeCraftCss(id);
        if (setThemeStyleSlot('ag-theme-pack', nextCraftCss, craftKey)) {
          cssUpdated = true;
        }
      }
      if (iconPackReady) {
        if (document.documentElement.getAttribute('data-ag-icon-pack') !== 'on') {
          document.documentElement.setAttribute('data-ag-icon-pack', 'on');
        }
      } else if (document.documentElement.getAttribute('data-ag-icon-pack') !== null) {
        document.documentElement.removeAttribute('data-ag-icon-pack');
      }
      ensureStylesAtEndOfHead();

      if (nativeYield) {
        unmountActiveThemeHook();
        clearSceneArtResidue();
      } else {
        applyThemeBackdropPrefs(id, mode, false);
        syncThemeHook(id, mode);
      }

      if (IS_SWARM_PLUGIN_FRAME && document.documentElement) {
        document.documentElement.style.colorScheme = mode;
        lastDocColorScheme = mode;
      }
      if (window.__AGYTHEME_CTX__) {
        window.__AGYTHEME_CTX__.theme = id;
      }

      const themeChanged = prevTheme !== targetThemeAttr;
      const modeChanged = shouldWriteModeAttrs && (prevMode !== mode || prevPreset !== mode);
      const nativeYieldChanged = prevNativeYield !== nativeYield;
      if (modeChanged && !IS_SWARM_PLUGIN_FRAME && typeof window.__agSyncHostThemeMode === 'function') {
        try {
          window.__agSyncHostThemeMode(mode);
        } catch (e) {}
      }
      const needsTitleBarSync = !titleBarSynced && Boolean(document.body);
      if (themeChanged || modeChanged || nativeYieldChanged || cssUpdated) {
        syncTitleBarOverlay(mode === 'dark');
        if (!IS_SWARM_PLUGIN_FRAME) {
          broadcastThemeToFrames(null, id, mode);
          try {
            const manifest = THEMES.find((t) => t && t.id === id) || null;
            const ev =
              typeof CustomEvent === 'function'
                ? new CustomEvent('agytheme:theme-changed', { detail: { theme: id, mode, manifest, nativeYield } })
                : null;
            if (ev && typeof window.dispatchEvent === 'function') window.dispatchEvent(ev);
          } catch (e) {}
        }
      } else {
        if (needsTitleBarSync) {
          syncTitleBarOverlay(mode === 'dark');
        }
        if (forceBroadcast && !IS_SWARM_PLUGIN_FRAME) {
          broadcastThemeToFrames(null, id, mode);
        }
      }
      return id;
    } catch (e) {
      try { console.error('[agytheme] applyThemePack failed:', e); } catch (err) {}
      return '';
    }
  }

  function syncThemePreset() {
    return applyThemePack(activeThemeId, false);
  }

  let headObserved = false;
  function initThemeHooks() {
    themeHooksReady = true;
    if (MODULES.theme === false) return;
    if (!themeSyncedWithBody) {
      syncThemePreset();
      if (window.__ag_theme_mode_observer && document.body) {
        try {
          window.__ag_theme_mode_observer.observe(document.body, {
            attributes: true,
            attributeFilter: ['class', 'data-theme', 'data-agy-theme', 'style']
          });
        } catch (e) {}
      }
      if (window.__ag_theme_mode_observer && document.head && !headObserved) {
        try {
          window.__ag_theme_mode_observer.observe(document.head, { childList: true });
          headObserved = true;
        } catch (e) {}
      }
      if (window.__ag_theme_wallpaper_observer && document.body && !bodyWallpaperObserved) {
        try {
          window.__ag_theme_wallpaper_observer.observe(document.body, { childList: true, subtree: true });
          bodyWallpaperObserved = true;
        } catch (e) {}
      }
      themeSyncedWithBody = true;
    } else if (isNativeThemeYieldActive()) {
      unmountActiveThemeHook();
      clearSceneArtResidue();
    } else {
      syncThemeHook(activeThemeId, detectThemeMode());
    }
  }

  window.__ag_sync_preset_fn = syncThemePreset;
  window.__ag_set_host_theme_mode = function (mode) {
    if (mode !== 'dark' && mode !== 'light') return;
    window.__ag_host_theme_mode = mode;
    syncThemePreset();
  };
  window.__ag_apply_theme = function (themeId) {
    if (MODULES.theme === false) return '';
    pendingThemeId = '';
    pendingForceBroadcast = false;
    return applyThemePack(themeId, true);
  };
  window.__ag_load_theme_chunk = function (id, chunk) {
    const themeId = typeof id === 'string' ? id.trim() : '';
    if (!themeId || !chunk || typeof chunk !== 'object') return false;
    const target = THEMES.find((t) => t.id === themeId);
    if (!target || target.revision !== chunk.revision) return false;
    if (target.source === 'user' && MODULES.customJs === false && typeof chunk.hookFn === 'function') return false;
    const hadLoadedBefore = hasLoadedThemeCss(themeId) || typeof THEME_HOOKS[themeId] === 'function';
    if (typeof chunk.tokensCss === 'string') {
      THEME_TOKENS_CSS[themeId] = chunk.tokensCss;
    }
    if (typeof chunk.craftCss === 'string') {
      THEME_CRAFT_CSS[themeId] = chunk.craftCss;
    }
    let hookUpdated = false;
    if (typeof chunk.hookFn === 'function') {
      THEME_HOOKS[themeId] = chunk.hookFn;
      hookUpdated = true;
    } else if (chunk.hookFn === null) {
      delete THEME_HOOKS[themeId];
      hookUpdated = true;
    }
    delete mergedThemeCssCache[themeId];
    delete pendingThemeRequests[themeId];
    window.__ag_theme_rev = (window.__ag_theme_rev || 0) + 1;
    themeCssRev = window.__ag_theme_rev;
    const staticWallpaperChunk = Boolean(typeof chunk.tokensCss === 'string' && target.backdrop && target.backdrop.hasStaticWallpaper);
    if (hookUpdated || hadLoadedBefore || staticWallpaperChunk) {
      window.__ag_hook_chunk_rev = (window.__ag_hook_chunk_rev || 0) + 1;
      themeHookRevs[themeId] = window.__ag_hook_chunk_rev;
      if (hadLoadedBefore) {
        invalidateThemeMediaCaches(themeId);
        const curActive = window.__ag_active_theme_state;
        if (!curActive || curActive.id !== themeId) {
          runHookDisposers(themeId);
        }
      }
    }
    if (MODULES.theme !== false) {
      if (themeId === pendingThemeId) {
        const shouldBroadcast = pendingForceBroadcast;
        pendingThemeId = '';
        pendingForceBroadcast = false;
        applyThemePack(themeId, shouldBroadcast);
      } else if (themeId === activeThemeId) {
        applyThemePack(themeId, false);
      }
    }
    return true;
  };
  window.__ag_get_themes = function () {
    return THEMES.slice();
  };
  window.__ag_theme_css = function (themeId) {
    return getThemeCss(themeId);
  };
  window.__ag_get_theme_payload = function (themeId) {
    return getThemePayload(themeId);
  };

  let lastDocColorScheme =
    (document.documentElement && document.documentElement.style && document.documentElement.style.colorScheme) || '';
  let lastBodyColorScheme =
    (document.body && document.body.style && document.body.style.colorScheme) || '';

  const themeEnabled = MODULES.theme !== false;
  if (themeEnabled && DEFAULT_PRESET && window.__ag_last_boot_preset !== DEFAULT_PRESET) {
    window.__ag_last_boot_preset = DEFAULT_PRESET;
    try {
      Storage.prototype.setItem.call(localStorage, 'theme-color-flavor', DEFAULT_PRESET);
    } catch (e) {}
  }

  const watchMode = themeEnabled || !IS_SWARM_PLUGIN_FRAME;
  let _onThemeStorage = null;
  let _onThemeChangeEvent = null;
  let _onColorSchemeChange = null;
  let _onThemeRouteChange = null;
  let _onWallpaperVisibility = null;
  let _unsubNativeStorage = null;
  let wallpaperCheckTimer = null;
  let wallpaperCheckRaf = 0;
  let colorSchemeMql = null;
  let _onThemeOffDcl = null;

  function nodeHasPluginWallpaper(list) {
    if (!list || !list.length) return false;
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      if (n && n.nodeType === 1 && typeof n.hasAttribute === 'function' && n.hasAttribute('data-plugin-theme-wallpaper')) {
        return true;
      }
    }
    return false;
  }

  function scheduleWallpaperRecheck(immediate) {
    if (document.hidden || IS_SWARM_PLUGIN_FRAME || MODULES.nativeThemeYield === false) return;
    if (immediate) {
      if (wallpaperCheckTimer) {
        try { clearTimeout(wallpaperCheckTimer); } catch (e) {}
        wallpaperCheckTimer = null;
      }
      if (wallpaperCheckRaf) return;
      const run = () => {
        wallpaperCheckRaf = 0;
        const present = hasPluginWallpaperInDom();
        if (present !== lastPluginWallpaperPresent) {
          lastPluginWallpaperPresent = present;
          if (typeof window.__ag_sync_preset_fn === 'function') window.__ag_sync_preset_fn();
        }
      };
      if (typeof window.requestAnimationFrame === 'function') {
        wallpaperCheckRaf = window.requestAnimationFrame(run);
      } else {
        run();
      }
      return;
    }
    if (wallpaperCheckTimer || wallpaperCheckRaf) return;
    wallpaperCheckTimer = setTimeout(() => {
      wallpaperCheckTimer = null;
      const present = hasPluginWallpaperInDom();
      if (present !== lastPluginWallpaperPresent) {
        lastPluginWallpaperPresent = present;
        if (typeof window.__ag_sync_preset_fn === 'function') window.__ag_sync_preset_fn();
      }
    }, 150);
  }

  if (watchMode) {
    if (typeof MutationObserver !== 'undefined') {
      try {
        const modeObs = new MutationObserver((records) => {
          if (Array.isArray(records) && records.length > 0) {
            let relevant = false;
            for (let i = 0; i < records.length; i++) {
              const r = records[i];
              if (!r) {
                relevant = true;
                break;
              }
              if (r.type !== 'childList') {
                // Ignore custom-property or non-colorScheme inline style writes (e.g. --ag-wallpaper, Radix pointerEvents).
                if (r.type === 'attributes' && r.attributeName === 'style') {
                  if (r.target === document.documentElement) {
                    const curCs = (document.documentElement.style && document.documentElement.style.colorScheme) || '';
                    if (curCs === lastDocColorScheme) continue;
                    lastDocColorScheme = curCs;
                  } else if (r.target === document.body) {
                    const curBodyCs = (document.body && document.body.style && document.body.style.colorScheme) || '';
                    if (curBodyCs === lastBodyColorScheme) continue;
                    lastBodyColorScheme = curBodyCs;
                  }
                }
                relevant = true;
                break;
              }
              if (!themeEnabled) continue;
              const hasOfficialStyle = (list) => {
                if (!list) return false;
                for (let j = 0; j < list.length; j++) {
                  const n = list[j];
                  if (
                    n &&
                    n.tagName === 'STYLE' &&
                    typeof n.hasAttribute === 'function' &&
                    (n.hasAttribute('data-plugin-theme') || n.hasAttribute('data-ag-official-theme'))
                  ) {
                    return true;
                  }
                }
                return false;
              };
              if (hasOfficialStyle(r.addedNodes) || hasOfficialStyle(r.removedNodes)) {
                relevant = true;
                break;
              }
            }
            if (!relevant) return;
          }
          if (typeof window.__ag_sync_preset_fn === 'function') {
            window.__ag_sync_preset_fn();
          }
        });
        if (themeEnabled && typeof modeObs.observe === 'function') {
          const rawObserve = modeObs.observe.bind(modeObs);
          modeObs.observe = function (target, opts) {
            if (target === document.body && opts && Array.isArray(opts.attributeFilter)) {
              const merged = Array.from(
                new Set(
                  opts.attributeFilter.concat([
                    'class',
                    'data-theme',
                    'data-agy-theme',
                    'style',
                    'data-plugin-theme',
                    'data-custom-theme'
                  ])
                )
              );
              return rawObserve(target, Object.assign({}, opts, { attributeFilter: merged }));
            }
            return rawObserve(target, opts);
          };
        }
        if (document.body) {
          modeObs.observe(document.body, {
            attributes: true,
            attributeFilter: themeEnabled
              ? ['class', 'data-theme', 'data-agy-theme', 'style', 'data-plugin-theme', 'data-custom-theme']
              : ['class', 'data-theme', 'data-agy-theme', 'style']
          });
        }
        if (document.documentElement) {
          modeObs.observe(document.documentElement, {
            attributes: true,
            attributeFilter: themeEnabled
              ? ['class', 'style', 'data-theme', 'data-plugin-theme', 'data-custom-theme']
              : ['class', 'style', 'data-theme']
          });
        }
        if (themeEnabled && document.head) {
          modeObs.observe(document.head, { childList: true });
          headObserved = true;
        }
        window.__ag_theme_mode_observer = modeObs;

        if (themeEnabled && MODULES.nativeThemeYield !== false && !IS_SWARM_PLUGIN_FRAME) {
          const WP_QUIET_SELECTOR =
            '[data-markdown-root], .prose, .monaco-editor, .xterm, [data-testid="conversation-list-sidebar"], [role="dialog"], [data-base-ui-portal]';
          const isWpQuietTarget = (target) => {
            if (!target || target.nodeType !== 1 || typeof target.closest !== 'function') return false;
            try {
              return Boolean(target.closest(WP_QUIET_SELECTOR));
            } catch (e) {
              return false;
            }
          };
          const wpObs = new MutationObserver((records) => {
            if (document.hidden || wallpaperCheckRaf) return;
            let directHit = false;
            let hasContainerEl = false;
            if (Array.isArray(records)) {
              for (let i = 0; i < records.length; i++) {
                const r = records[i];
                if (!r) continue;
                if (nodeHasPluginWallpaper(r.addedNodes) || nodeHasPluginWallpaper(r.removedNodes)) {
                  directHit = true;
                  break;
                }
                if (isWpQuietTarget(r.target)) continue;
                if (!wallpaperCheckTimer && !hasContainerEl) {
                  const hasWrap = (list) => {
                    if (!list) return false;
                    for (let j = 0; j < list.length; j++) {
                      const n = list[j];
                      if (!n || n.nodeType !== 1 || !n.firstElementChild) continue;
                      if (typeof n.matches === 'function') {
                        try {
                          if (n.matches(WP_QUIET_SELECTOR)) continue;
                        } catch (e) {}
                      }
                      return true;
                    }
                    return false;
                  };
                  if (hasWrap(r.addedNodes) || hasWrap(r.removedNodes)) {
                    hasContainerEl = true;
                  }
                }
              }
            }
            if (directHit) {
              scheduleWallpaperRecheck(true);
            } else if (hasContainerEl) {
              scheduleWallpaperRecheck(false);
            }
          });
          if (document.body) {
            wpObs.observe(document.body, { childList: true, subtree: true });
            bodyWallpaperObserved = true;
          }
          window.__ag_theme_wallpaper_observer = wpObs;
        }
      } catch (e) {}
    }

    const THEME_STORAGE_KEYS = {
      'theme-preset-light': true,
      'theme-preset-dark': true,
      'theme-mode': true,
      'theme-color-flavor': true
    };
    _onThemeStorage = (e) => {
      if (e && e.key && !THEME_STORAGE_KEYS[e.key]) return;
      if (typeof window.__ag_sync_preset_fn === 'function') {
        window.__ag_sync_preset_fn();
      }
    };
    _onThemeChangeEvent = () => {
      if (typeof window.__ag_sync_preset_fn === 'function') {
        window.__ag_sync_preset_fn();
      }
    };
    _onColorSchemeChange = () => {
      if (typeof window.__ag_sync_preset_fn === 'function') {
        window.__ag_sync_preset_fn();
      }
    };
    if (themeEnabled && MODULES.nativeThemeYield !== false && !IS_SWARM_PLUGIN_FRAME) {
      _onThemeRouteChange = () => {
        if (typeof window.__ag_sync_preset_fn === 'function') {
          window.__ag_sync_preset_fn();
        }
        scheduleWallpaperRecheck(true);
      };
      _onWallpaperVisibility = () => {
        if (!document.hidden) {
          scheduleWallpaperRecheck(true);
        }
      };
      try {
        window.addEventListener('agytheme:route-change', _onThemeRouteChange, { passive: true });
        window.addEventListener('popstate', _onThemeRouteChange, { passive: true });
        if (typeof document.addEventListener === 'function') {
          document.addEventListener('visibilitychange', _onWallpaperVisibility, { passive: true });
        }
      } catch (e) {}

      if (hasNativeStorageApi()) {
        const watchedNativeKeys = {
          'theme-preset-light': true,
          'theme-preset-dark': true
        };
        const touchedKeys = Object.create(null);
        const applyInitialItems = (items, shouldSync) => {
          if (!nativeStorageActive) return;
          if (!nativeStorageCache) nativeStorageCache = Object.create(null);
          if (items && typeof items === 'object') {
            for (const k in watchedNativeKeys) {
              if (touchedKeys[k]) continue;
              if (typeof items[k] === 'string') nativeStorageCache[k] = items[k];
              else delete nativeStorageCache[k];
            }
          }
          nativeStorageLoaded = true;
          if (shouldSync && typeof window.__ag_sync_preset_fn === 'function') {
            window.__ag_sync_preset_fn();
          }
        };
        if (typeof window.nativeStorage.onChanged === 'function') {
          try {
            const unsub = window.nativeStorage.onChanged((changes) => {
              if (!nativeStorageActive || !changes || typeof changes !== 'object') return;
              let hit = false;
              if (!nativeStorageCache) nativeStorageCache = Object.create(null);
              for (const k in watchedNativeKeys) {
                if (Object.prototype.hasOwnProperty.call(changes, k)) {
                  const val = changes[k];
                  if (typeof val === 'string') nativeStorageCache[k] = val;
                  else delete nativeStorageCache[k];
                  touchedKeys[k] = true;
                  hit = true;
                }
              }
              if (hit) {
                nativeStorageLoaded = true;
                if (typeof window.__ag_sync_preset_fn === 'function') {
                  window.__ag_sync_preset_fn();
                }
              }
            });
            if (typeof unsub === 'function') _unsubNativeStorage = unsub;
          } catch (e) {}
        }
        try {
          const initP = window.nativeStorage.getItems();
          if (initP && typeof initP.then === 'function') {
            initP.then((items) => applyInitialItems(items, true)).catch(() => {});
          } else if (initP && typeof initP === 'object') {
            applyInitialItems(initP, false);
          }
        } catch (e) {}
      }
    }
    try {
      window.addEventListener('storage', _onThemeStorage, { passive: true });
      window.addEventListener('themechange', _onThemeChangeEvent, { passive: true });
    } catch (e) {}
    try {
      if (typeof window.matchMedia === 'function') {
        colorSchemeMql = window.matchMedia('(prefers-color-scheme: dark)');
        if (colorSchemeMql && typeof colorSchemeMql.addEventListener === 'function') {
          colorSchemeMql.addEventListener('change', _onColorSchemeChange);
        } else if (colorSchemeMql && typeof colorSchemeMql.addListener === 'function') {
          colorSchemeMql.addListener(_onColorSchemeChange);
        } else {
          colorSchemeMql = null;
        }
      }
    } catch (e) {
      colorSchemeMql = null;
    }

    if (!themeEnabled && !document.body && typeof window.addEventListener === 'function') {
      _onThemeOffDcl = () => {
        _onThemeOffDcl = null;
        if (window.__ag_theme_mode_observer && document.body) {
          try {
            window.__ag_theme_mode_observer.observe(document.body, {
              attributes: true,
              attributeFilter: ['class', 'data-theme', 'data-agy-theme', 'style']
            });
          } catch (e) {}
        }
        if (typeof window.__ag_sync_preset_fn === 'function') {
          window.__ag_sync_preset_fn();
        }
      };
      try {
        window.addEventListener('DOMContentLoaded', _onThemeOffDcl, { once: true });
      } catch (e) {}
    }
  }

  if (themeEnabled && !IS_SWARM_PLUGIN_FRAME) {
    // Host <-> plugin page postMessage bridge.
    const _onThemeMessage = (e) => {
      const d = e && e.data;
      if (!d || typeof d !== 'object' || typeof d.type !== 'string' || d.type.indexOf('agytheme:') !== 0) return;
      if (!e.source || e.source === window) return;
      const frames = findThemeFrames();
      if (frames.indexOf(e.source) === -1) return;
      if (d.type === 'agytheme:ready') {
        broadcastThemeToFrames(e.source);
      }
    };
    window.__ag_theme_msg_fn = _onThemeMessage;
    window.addEventListener('message', _onThemeMessage);
  }

  if (Array.isArray(window.__ag_cleanup_fns)) {
    window.__ag_cleanup_fns.push(() => {
      clearThemeSwitching();
      nativeStorageActive = false;
      if (wallpaperCheckTimer) {
        try { clearTimeout(wallpaperCheckTimer); } catch (e) {}
        wallpaperCheckTimer = null;
      }
      if (wallpaperCheckRaf && typeof window.cancelAnimationFrame === 'function') {
        try { window.cancelAnimationFrame(wallpaperCheckRaf); } catch (e) {}
        wallpaperCheckRaf = 0;
      }
      if (_unsubNativeStorage) {
        try { _unsubNativeStorage(); } catch (e) {}
        _unsubNativeStorage = null;
      }
      if (_onThemeRouteChange) {
        try { window.removeEventListener('agytheme:route-change', _onThemeRouteChange); } catch (e) {}
        try { window.removeEventListener('popstate', _onThemeRouteChange); } catch (e) {}
        _onThemeRouteChange = null;
      }
      if (_onWallpaperVisibility) {
        try {
          if (typeof document.removeEventListener === 'function') {
            document.removeEventListener('visibilitychange', _onWallpaperVisibility);
          }
        } catch (e) {}
        _onWallpaperVisibility = null;
      }
      if (window.__ag_theme_wallpaper_observer) {
        try { window.__ag_theme_wallpaper_observer.disconnect(); } catch (e) {}
        window.__ag_theme_wallpaper_observer = null;
      }
      if (titleBarRaf && typeof window.cancelAnimationFrame === 'function') {
        try { window.cancelAnimationFrame(titleBarRaf); } catch (e) {}
        titleBarRaf = 0;
      }
      if (_onThemeStorage) {
        try { window.removeEventListener('storage', _onThemeStorage); } catch (e) {}
      }
      if (_onThemeChangeEvent) {
        try { window.removeEventListener('themechange', _onThemeChangeEvent); } catch (e) {}
      }
      if (colorSchemeMql && _onColorSchemeChange) {
        try {
          if (typeof colorSchemeMql.removeEventListener === 'function') {
            colorSchemeMql.removeEventListener('change', _onColorSchemeChange);
          } else if (typeof colorSchemeMql.removeListener === 'function') {
            colorSchemeMql.removeListener(_onColorSchemeChange);
          }
        } catch (e) {}
        colorSchemeMql = null;
      }
      if (_onThemeOffDcl) {
        try { window.removeEventListener('DOMContentLoaded', _onThemeOffDcl); } catch (e) {}
        _onThemeOffDcl = null;
      }
      if (window.__ag_theme_msg_fn) {
        try { window.removeEventListener('message', window.__ag_theme_msg_fn); } catch (e) {}
        window.__ag_theme_msg_fn = null;
      }
      if (window.__ag_theme_mode_observer) {
        try { window.__ag_theme_mode_observer.disconnect(); } catch (e) {}
        window.__ag_theme_mode_observer = null;
      }
      window.__ag_sync_preset_fn = null;
      window.__ag_set_host_theme_mode = null;
      window.__ag_apply_scene_prefs = null;
      window.__ag_apply_theme = null;
      window.__ag_load_theme_chunk = null;
      window.__ag_get_themes = null;
      window.__ag_theme_css = null;
      window.__ag_get_theme_payload = null;
      window.__ag_update_dock = null;
    });
  }

  syncThemePreset();
  let themeSyncedWithBody = Boolean(document.body);
