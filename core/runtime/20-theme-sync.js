  const PRESETS = { LIGHT: 'light', DARK: 'dark' };
  const THEME_HOOKS = Object.create(null);
  /*__AG_THEME_HOOKS__*/

  // Live scene backgrounds read this attribute. It must be set before the first hook mounts, and it travels as a
  // lightweight pref so toggling it in Studio never re-injects the bundle.
  function applyDynamicBackgroundPref(on) {
    try { document.documentElement.setAttribute('data-ag-dynamic-bg', on ? 'on' : 'off'); } catch (e) {}
  }
  applyDynamicBackgroundPref(boot.dynamicBackground !== false);
  window.__ag_apply_scene_prefs = function (prefs) {
    if (prefs && typeof prefs.dynamicBackground === 'boolean') applyDynamicBackgroundPref(prefs.dynamicBackground);
  };

  if (window.__ag_theme_mode_observer) {
    try { window.__ag_theme_mode_observer.disconnect(); } catch (e) {}
    window.__ag_theme_mode_observer = null;
  }
  if (window.__ag_theme_msg_fn) {
    try { window.removeEventListener('message', window.__ag_theme_msg_fn); } catch (e) {}
    window.__ag_theme_msg_fn = null;
  }

  function hasThemeId(id) {
    if (!id) return false;
    if (Object.prototype.hasOwnProperty.call(THEME_CSS, id)) return true;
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
    const keys = Object.keys(THEME_CSS);
    if (keys.length > 0) return keys[0];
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

  function detectOfficialPluginTheme() {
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
      }
    } catch (e) {}
    return false;
  }

  function isNativeThemeYieldActive() {
    return MODULES.nativeThemeYield !== false && detectOfficialPluginTheme();
  }

  function detectThemeMode() {
    const bodyEl = document.body;
    const bodyExplicitDark = !!(
      bodyEl &&
      (bodyEl.classList.contains('dark') ||
        bodyEl.classList.contains('theme-dark') ||
        bodyEl.classList.contains('dark-theme'))
    );
    const bodyExplicitLight = !!(
      bodyEl &&
      (bodyEl.classList.contains('theme-light') ||
        bodyEl.classList.contains('light-theme') ||
        bodyEl.classList.contains('light'))
    );
    let storedThemeMode = null;
    try {
      storedThemeMode = Storage.prototype.getItem.call(localStorage, 'theme-mode');
    } catch (e) {}
    const docTheme =
      document.documentElement && typeof document.documentElement.getAttribute === 'function'
        ? document.documentElement.getAttribute('data-theme')
        : '';
    let isDark;
    if (IS_SWARM_PLUGIN_FRAME) {
      const hostMode = window.__ag_host_theme_mode;
      if (hostMode === 'dark' || hostMode === 'light') {
        isDark = hostMode === 'dark';
      } else {
        isDark =
          docTheme === 'dark' ||
          bodyExplicitDark ||
          Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
      }
    } else {
      isDark = bodyExplicitDark
        ? true
        : bodyExplicitLight || storedThemeMode === 'light'
        ? false
        : storedThemeMode === 'dark'
        ? true
        : docTheme === 'dark'
        ? true
        : docTheme === 'light'
        ? false
        : !!(document.documentElement && document.documentElement.style.colorScheme === 'dark');
    }
    return isDark ? PRESETS.DARK : PRESETS.LIGHT;
  }

  let activeThemeId = resolveThemeId(
    DEFAULT_THEME || (window.__ag_active_theme_state && window.__ag_active_theme_state.id) || 'classic'
  );

  function hasSplitThemeCss(id) {
    return (
      Object.prototype.hasOwnProperty.call(THEME_TOKENS_CSS, id) ||
      Object.prototype.hasOwnProperty.call(THEME_CRAFT_CSS, id)
    );
  }

  function getThemeTokensCss(themeId) {
    const id = resolveThemeId(themeId || activeThemeId);
    return typeof THEME_TOKENS_CSS[id] === 'string' ? THEME_TOKENS_CSS[id] : '';
  }

  function getThemeCraftCss(themeId) {
    const id = resolveThemeId(themeId || activeThemeId);
    if (hasSplitThemeCss(id)) {
      return typeof THEME_CRAFT_CSS[id] === 'string' ? THEME_CRAFT_CSS[id] : '';
    }
    return typeof THEME_CSS[id] === 'string' ? THEME_CSS[id] : '';
  }

  function getThemeCss(themeId) {
    const id = resolveThemeId(themeId || activeThemeId);
    if (typeof THEME_CSS[id] === 'string') return THEME_CSS[id];
    const tokens = typeof THEME_TOKENS_CSS[id] === 'string' ? THEME_TOKENS_CSS[id] : '';
    const craft = typeof THEME_CRAFT_CSS[id] === 'string' ? THEME_CRAFT_CSS[id] : '';
    return tokens && craft ? tokens + '\n' + craft : tokens || craft;
  }

  function getThemePayload(overrideId, overrideMode) {
    const id = resolveThemeId(overrideId || activeThemeId);
    const mode = overrideMode === 'dark' || overrideMode === 'light' ? overrideMode : detectThemeMode();
    return {
      type: 'agytheme:theme',
      theme: id,
      mode,
      css: getThemeCss(id),
      nativeYield: isNativeThemeYieldActive()
    };
  }

  function findThemeFrames() {
    const wins = [];
    const addWin = (el) => {
      if (el && el.contentWindow && wins.indexOf(el.contentWindow) === -1) {
        wins.push(el.contentWindow);
      }
    };
    try {
      addWin(document.getElementById('ag-studio-iframe'));
      const list = document.querySelectorAll('iframe[src^="plugin://agytheme--agytheme-"], iframe[data-ag-theme-frame]');
      for (let i = 0; i < list.length; i++) addWin(list[i]);
    } catch (e) {}
    return wins;
  }

  function broadcastThemeToFrames(targetWin, overrideId, overrideMode) {
    if (IS_SWARM_PLUGIN_FRAME) return;
    const payload = getThemePayload(overrideId, overrideMode);
    if (targetWin && typeof targetWin.postMessage === 'function') {
      try {
        targetWin.postMessage(payload, '*');
      } catch (e) {}
      return;
    }
    const frames = findThemeFrames();
    for (let i = 0; i < frames.length; i++) {
      try {
        frames[i].postMessage(payload, '*');
      } catch (e) {}
    }
  }

  function syncTitleBarOverlay(isDark) {
    try {
      const cs = getComputedStyle(document.body || document.documentElement);
      const sidebarBg = cs.getPropertyValue('--sidebar').trim() || (isDark ? '#141416' : '#F3F4F6');
      const fgColor = cs.getPropertyValue('--foreground').trim() || (isDark ? '#F2F3F5' : '#111214');
      window.electronNative?.setTitleBarOverlay?.({
        color: sidebarBg,
        symbolColor: fgColor
      });
    } catch (e) {}
  }

  function syncThemeHook(id, mode) {
    const prev = window.__ag_active_theme_state;
    const factory = THEME_HOOKS[id];
    const hasFactory = typeof factory === 'function';
    const sameVersion = Boolean(prev && prev.patchVersion === PATCH_VERSION);
    if (prev && prev.id === id && sameVersion && (prev.hook || !hasFactory)) {
      if (prev.mode !== mode) {
        prev.mode = mode;
        if (prev.hook && typeof prev.hook.update === 'function') {
          try {
            prev.hook.update(mode);
          } catch (e) {}
        }
      }
      return;
    }
    if (!document.body) return;
    if (prev && prev.hook && typeof prev.hook.unmount === 'function') {
      try {
        prev.hook.unmount();
      } catch (e) {}
    }
    let nextHook = null;
    if (hasFactory) {
      try {
        const inst = factory({
          id,
          mode,
          root: document.documentElement,
          body: document.body,
          isPluginFrame: IS_SWARM_PLUGIN_FRAME
        });
        if (inst && typeof inst === 'object') {
          nextHook = inst;
          if (typeof nextHook.mount === 'function') nextHook.mount();
        }
      } catch (e) {}
    }
    window.__ag_active_theme_state = { id, mode, hook: nextHook, patchVersion: PATCH_VERSION };
  }

  function applyThemePack(themeId, forceBroadcast) {
    if (MODULES.theme === false) {
      unmountActiveThemeHook();
      const tokensEl = document.getElementById('ag-theme-tokens');
      if (tokensEl) tokensEl.remove();
      const packEl = document.getElementById('ag-theme-pack');
      if (packEl) packEl.remove();
      window.__ag_native_theme_active = false;
      document.documentElement.removeAttribute('data-ag-theme');
      document.documentElement.removeAttribute('data-ag-preset');
      document.documentElement.removeAttribute('data-ag-theme-mode');
      document.documentElement.removeAttribute('data-ag-native-theme');
      return '';
    }
    try {
      const id = resolveThemeId(themeId || activeThemeId);
      const mode = detectThemeMode();
      const nativeYield = isNativeThemeYieldActive();
      activeThemeId = id;

      const prevTheme = document.documentElement.getAttribute('data-ag-theme');
      const prevPreset = document.documentElement.getAttribute('data-ag-preset');
      const prevMode = document.documentElement.getAttribute('data-ag-theme-mode');
      const prevNativeYield = document.documentElement.getAttribute('data-ag-native-theme') === 'active';

      if (prevTheme !== id) {
        document.documentElement.setAttribute('data-ag-theme', id);
      }
      if (prevPreset !== mode) {
        document.documentElement.setAttribute('data-ag-preset', mode);
      }
      if (prevMode !== mode) {
        document.documentElement.setAttribute('data-ag-theme-mode', mode);
      }

      window.__ag_native_theme_active = nativeYield;
      if (nativeYield) {
        if (!prevNativeYield) {
          document.documentElement.setAttribute('data-ag-native-theme', 'active');
        }
      } else if (prevNativeYield || document.documentElement.getAttribute('data-ag-native-theme') !== null) {
        document.documentElement.removeAttribute('data-ag-native-theme');
      }

      const nextTokensCss = nativeYield ? '' : getThemeTokensCss(id);
      const nextCraftCss = getThemeCraftCss(id);
      const head = document.head || document.getElementsByTagName('head')[0] || document.documentElement;
      let tokensEl = document.getElementById('ag-theme-tokens');
      if (!tokensEl) {
        tokensEl = document.createElement('style');
        tokensEl.id = 'ag-theme-tokens';
        if (head) head.appendChild(tokensEl);
      }
      let cssUpdated = false;
      if (tokensEl.textContent !== nextTokensCss) {
        tokensEl.textContent = nextTokensCss;
        cssUpdated = true;
      }
      let packEl = document.getElementById('ag-theme-pack');
      if (!packEl) {
        packEl = document.createElement('style');
        packEl.id = 'ag-theme-pack';
        if (head) head.appendChild(packEl);
      }
      if (packEl.textContent !== nextCraftCss) {
        packEl.textContent = nextCraftCss;
        cssUpdated = true;
      }
      ensureStylesAtEndOfHead();

      syncThemeHook(id, mode);

      if (IS_SWARM_PLUGIN_FRAME && document.documentElement) {
        document.documentElement.style.colorScheme = mode;
      }
      if (window.__AGYTHEME_CTX__) {
        window.__AGYTHEME_CTX__.theme = id;
      }

      const themeChanged = prevTheme !== id;
      const modeChanged = prevMode !== mode || prevPreset !== mode;
      const nativeYieldChanged = prevNativeYield !== nativeYield;
      if (modeChanged && !IS_SWARM_PLUGIN_FRAME && typeof window.__agSyncHostThemeMode === 'function') {
        try {
          window.__agSyncHostThemeMode(mode);
        } catch (e) {}
      }
      if (themeChanged || modeChanged || nativeYieldChanged) {
        if (themeChanged || modeChanged) {
          syncTitleBarOverlay(mode === 'dark');
        }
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
      } else if ((forceBroadcast || cssUpdated) && !IS_SWARM_PLUGIN_FRAME) {
        broadcastThemeToFrames(null, id, mode);
      }
      return id;
    } catch (e) {
      return '';
    }
  }

  function syncThemePreset() {
    return applyThemePack(activeThemeId, false);
  }

  window.__ag_sync_preset_fn = syncThemePreset;
  window.__ag_set_host_theme_mode = function (mode) {
    if (mode !== 'dark' && mode !== 'light') return;
    window.__ag_host_theme_mode = mode;
    syncThemePreset();
  };
  window.__ag_apply_theme = function (themeId) {
    if (MODULES.theme === false) return '';
    return applyThemePack(themeId, true);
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

  if (MODULES.theme !== false) {
    if (DEFAULT_PRESET && window.__ag_last_boot_preset !== DEFAULT_PRESET) {
      window.__ag_last_boot_preset = DEFAULT_PRESET;
      try {
        Storage.prototype.setItem.call(localStorage, 'theme-color-flavor', DEFAULT_PRESET);
      } catch (e) {}
    }

    if (typeof MutationObserver !== 'undefined') {
      try {
        const modeObs = new MutationObserver((records) => {
          if (Array.isArray(records) && records.length > 0) {
            let relevant = false;
            for (let i = 0; i < records.length; i++) {
              const r = records[i];
              if (!r || r.type !== 'childList') {
                relevant = true;
                break;
              }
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
        if (typeof modeObs.observe === 'function') {
          const rawObserve = modeObs.observe.bind(modeObs);
          modeObs.observe = function (target, opts) {
            if (target === document.body && opts && Array.isArray(opts.attributeFilter)) {
              const merged = Array.from(
                new Set(opts.attributeFilter.concat(['class', 'data-plugin-theme', 'data-custom-theme']))
              );
              return rawObserve(target, Object.assign({}, opts, { attributeFilter: merged }));
            }
            return rawObserve(target, opts);
          };
        }
        if (document.body) {
          modeObs.observe(document.body, {
            attributes: true,
            attributeFilter: ['class', 'data-plugin-theme', 'data-custom-theme']
          });
        }
        if (document.documentElement) {
          modeObs.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['class', 'style', 'data-theme', 'data-plugin-theme', 'data-custom-theme']
          });
        }
        if (document.head) {
          modeObs.observe(document.head, { childList: true });
        }
        window.__ag_theme_mode_observer = modeObs;
      } catch (e) {}
    }

    const THEME_STORAGE_KEYS = {
      'theme-preset-light': true,
      'theme-preset-dark': true,
      'theme-mode': true,
      'theme-color-flavor': true
    };
    const _onThemeStorage = (e) => {
      if (e && e.key && !THEME_STORAGE_KEYS[e.key]) return;
      if (typeof window.__ag_sync_preset_fn === 'function') {
        window.__ag_sync_preset_fn();
      }
    };
    const _onThemeChangeEvent = () => {
      if (typeof window.__ag_sync_preset_fn === 'function') {
        window.__ag_sync_preset_fn();
      }
    };
    try {
      window.addEventListener('storage', _onThemeStorage, { passive: true });
      window.addEventListener('themechange', _onThemeChangeEvent, { passive: true });
    } catch (e) {}
    if (Array.isArray(window.__ag_cleanup_fns)) {
      window.__ag_cleanup_fns.push(() => {
        try { window.removeEventListener('storage', _onThemeStorage); } catch (e) {}
        try { window.removeEventListener('themechange', _onThemeChangeEvent); } catch (e) {}
        if (window.__ag_theme_mode_observer) {
          try { window.__ag_theme_mode_observer.disconnect(); } catch (e) {}
          window.__ag_theme_mode_observer = null;
        }
      });
    }

    if (!IS_SWARM_PLUGIN_FRAME) {
      // Host <-> sidecar iframe postMessage bridge (/studio and /).
      const _onThemeMessage = (e) => {
        const d = e && e.data;
        if (!d || typeof d !== 'object' || typeof d.type !== 'string' || d.type.indexOf('agytheme:') !== 0) return;
        if (!e.source || e.source === window) return;
        const frames = findThemeFrames();
        if (frames.indexOf(e.source) === -1) return;
        if (d.type === 'agytheme:ready') {
          broadcastThemeToFrames(e.source);
        } else if (d.type === 'agytheme:select-theme') {
          if (typeof d.theme === 'string' && d.theme.trim()) {
            window.__ag_apply_theme(d.theme.trim());
          }
        } else if (d.type === 'agytheme:open-studio') {
          try {
            const ev =
              typeof CustomEvent === 'function'
                ? new CustomEvent('agytheme:open-studio', { detail: d })
                : typeof Event === 'function'
                ? new Event('agytheme:open-studio')
                : null;
            if (ev && typeof window.dispatchEvent === 'function') window.dispatchEvent(ev);
          } catch (err) {}
        }
      };
      window.__ag_theme_msg_fn = _onThemeMessage;
      window.addEventListener('message', _onThemeMessage);
    }
  }

  syncThemePreset();
  window.__ag_patch_version = PATCH_VERSION;
