  const PRESETS = { LIGHT: 'light', DARK: 'dark' };
  const THEME_HOOKS = Object.create(null);
  /*__AG_THEME_HOOKS__*/

  if (!window.__ag_theme_cache || typeof window.__ag_theme_cache !== 'object') {
    window.__ag_theme_cache = Object.create(null);
  }
  const themeCache = window.__ag_theme_cache;
  const mergedThemeCssCache = Object.create(null);
  window.__ag_theme_rev = (window.__ag_theme_rev || 0) + 1;
  let themeCssRev = window.__ag_theme_rev;

  // Seed persistent per-theme cache with freshly booted theme payloads so hot-swaps back are 0ms.
  const bootThemeIds = new Set(
    Object.keys(THEME_TOKENS_CSS).concat(Object.keys(THEME_CRAFT_CSS), Object.keys(THEME_CSS), Object.keys(THEME_HOOKS))
  );
  bootThemeIds.forEach((tid) => {
    const prev = themeCache[tid];
    themeCache[tid] = {
      hash: tid === DEFAULT_THEME && typeof boot.themeHash === 'string' ? boot.themeHash : (prev && prev.hash) || '',
      tokensCss: Object.prototype.hasOwnProperty.call(THEME_TOKENS_CSS, tid) ? THEME_TOKENS_CSS[tid] : null,
      craftCss: Object.prototype.hasOwnProperty.call(THEME_CRAFT_CSS, tid) ? THEME_CRAFT_CSS[tid] : null,
      fullCss: Object.prototype.hasOwnProperty.call(THEME_CSS, tid) ? THEME_CSS[tid] : null,
      hookFactory: typeof THEME_HOOKS[tid] === 'function' ? THEME_HOOKS[tid] : null
    };
  });
  for (let i = 0; i < THEMES.length; i++) {
    const tid = THEMES[i] && THEMES[i].id;
    if (!tid || bootThemeIds.has(tid)) continue;
    const cached = themeCache[tid];
    if (!cached) continue;
    if (typeof cached.tokensCss === 'string') THEME_TOKENS_CSS[tid] = cached.tokensCss;
    if (typeof cached.craftCss === 'string') THEME_CRAFT_CSS[tid] = cached.craftCss;
    if (typeof cached.fullCss === 'string') THEME_CSS[tid] = cached.fullCss;
    if (typeof cached.hookFactory === 'function') THEME_HOOKS[tid] = cached.hookFactory;
  }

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
    if (!IS_SWARM_PLUGIN_FRAME) {
      if (bodyExplicitDark) return PRESETS.DARK;
      const bodyExplicitLight = !!(
        bodyEl &&
        (bodyEl.classList.contains('theme-light') ||
          bodyEl.classList.contains('light-theme') ||
          bodyEl.classList.contains('light'))
      );
      if (bodyExplicitLight) return PRESETS.LIGHT;
      let storedThemeMode = null;
      try {
        storedThemeMode = Storage.prototype.getItem.call(localStorage, 'theme-mode');
      } catch (e) {}
      if (storedThemeMode === 'light') return PRESETS.LIGHT;
      if (storedThemeMode === 'dark') return PRESETS.DARK;
      const docTheme =
        document.documentElement && typeof document.documentElement.getAttribute === 'function'
          ? document.documentElement.getAttribute('data-theme')
          : '';
      if (docTheme === 'dark') return PRESETS.DARK;
      if (docTheme === 'light') return PRESETS.LIGHT;
      return document.documentElement && document.documentElement.style.colorScheme === 'dark'
        ? PRESETS.DARK
        : PRESETS.LIGHT;
    }
    const hostMode = window.__ag_host_theme_mode;
    if (hostMode === 'dark' || hostMode === 'light') {
      return hostMode === 'dark' ? PRESETS.DARK : PRESETS.LIGHT;
    }
    const docTheme =
      document.documentElement && typeof document.documentElement.getAttribute === 'function'
        ? document.documentElement.getAttribute('data-theme')
        : '';
    const isDark =
      docTheme === 'dark' ||
      bodyExplicitDark ||
      Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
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

  function hasLoadedThemeCss(id) {
    return (
      typeof THEME_CSS[id] === 'string' ||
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
    if (hasSplitThemeCss(id)) {
      return typeof THEME_CRAFT_CSS[id] === 'string' ? THEME_CRAFT_CSS[id] : '';
    }
    return typeof THEME_CSS[id] === 'string' ? THEME_CSS[id] : '';
  }

  function getThemeCss(themeId) {
    const id = resolveThemeId(themeId || activeThemeId);
    if (typeof THEME_CSS[id] === 'string') return THEME_CSS[id];
    if (typeof mergedThemeCssCache[id] === 'string') return mergedThemeCssCache[id];
    const tokens = typeof THEME_TOKENS_CSS[id] === 'string' ? THEME_TOKENS_CSS[id] : '';
    const craft = typeof THEME_CRAFT_CSS[id] === 'string' ? THEME_CRAFT_CSS[id] : '';
    const merged = tokens && craft ? tokens + '\n' + craft : tokens || craft;
    mergedThemeCssCache[id] = merged;
    return merged;
  }

  function getThemePayload(overrideId, overrideMode, omitCss) {
    const id = resolveThemeId(overrideId || activeThemeId);
    const mode = overrideMode === 'dark' || overrideMode === 'light' ? overrideMode : detectThemeMode();
    const payload = {
      type: 'agytheme:theme',
      theme: id,
      mode,
      nativeYield: isNativeThemeYieldActive()
    };
    if (!omitCss) payload.css = getThemeCss(id);
    return payload;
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

  function broadcastThemeToFrames(targetWin, overrideId, overrideMode, omitCss) {
    if (IS_SWARM_PLUGIN_FRAME) return;
    if (targetWin && typeof targetWin.postMessage === 'function') {
      try {
        targetWin.postMessage(getThemePayload(overrideId, overrideMode, omitCss), '*');
      } catch (e) {}
      return;
    }
    const frames = findThemeFrames();
    if (frames.length === 0) return;
    const payload = getThemePayload(overrideId, overrideMode, omitCss);
    for (let i = 0; i < frames.length; i++) {
      try {
        frames[i].postMessage(payload, '*');
      } catch (e) {}
    }
  }

  // Reading computed colors forces a full style pass; doing it inside the switch made the page restyle twice in
  // one frame. Read them in the next frame, after the browser has applied the new theme on its own.
  let titleBarRaf = 0;
  function syncTitleBarOverlay(isDark) {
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

  function applyTitleBarOverlay(isDark) {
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
    window.__ag_active_theme_state = { id, mode, hook: nextHook, factory: hasFactory ? factory : null, patchVersion: PATCH_VERSION };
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
      const hasCss = hasLoadedThemeCss(id);
      const prevStyledTheme = window.__ag_last_styled_theme || '';
      const styledThemeChanged = hasCss && Boolean(prevStyledTheme && prevStyledTheme !== id);

      // Only a real switch (not the first paint after injection) needs transitions held back.
      // When Studio prematurely switched data-ag-theme before CDP delivered the new theme's CSS,
      // styledThemeChanged fires once the real CSS arrives so transitions stay suppressed and titlebar updates.
      if ((prevTheme && prevTheme !== id) || styledThemeChanged || (prevMode && prevMode !== mode)) {
        markThemeSwitching();
      }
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

      const head = document.head || document.getElementsByTagName('head')[0] || document.documentElement;
      const cacheEntry = themeCache[id];
      const cssVerTag = (cacheEntry && cacheEntry.hash) || String(themeCssRev);
      const tokensKey = id + '|' + cssVerTag + '|' + (nativeYield ? '1' : '0');
      const craftKey = id + '|' + cssVerTag;
      let tokensEl = document.getElementById('ag-theme-tokens');
      if (!tokensEl) {
        tokensEl = document.createElement('style');
        tokensEl.id = 'ag-theme-tokens';
        if (head) head.appendChild(tokensEl);
      }
      let cssUpdated = false;
      if (hasCss || nativeYield) {
        if (tokensEl.__ag_css_key !== tokensKey) {
          const nextTokensCss = nativeYield ? '' : getThemeTokensCss(id);
          if (tokensEl.textContent !== nextTokensCss) {
            tokensEl.textContent = nextTokensCss;
            cssUpdated = true;
          }
          tokensEl.__ag_css_key = tokensKey;
        }
      }
      let packEl = document.getElementById('ag-theme-pack');
      if (!packEl) {
        packEl = document.createElement('style');
        packEl.id = 'ag-theme-pack';
        if (head) head.appendChild(packEl);
      }
      if (hasCss) {
        if (packEl.__ag_css_key !== craftKey) {
          const nextCraftCss = getThemeCraftCss(id);
          if (packEl.textContent !== nextCraftCss) {
            packEl.textContent = nextCraftCss;
            cssUpdated = true;
          }
          packEl.__ag_css_key = craftKey;
        }
        window.__ag_last_styled_theme = id;
      }
      ensureStylesAtEndOfHead();

      syncThemeHook(id, mode);

      if (IS_SWARM_PLUGIN_FRAME && document.documentElement) {
        document.documentElement.style.colorScheme = mode;
        lastDocColorScheme = mode;
      }
      if (window.__AGYTHEME_CTX__) {
        window.__AGYTHEME_CTX__.theme = id;
      }

      const themeChanged = prevTheme !== id || styledThemeChanged;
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
          // Omit ~40-60KB CSS on mode-only switches; Studio & panes cache per-theme CSS locally.
          const omitCss = !themeChanged && !nativeYieldChanged && !cssUpdated && !forceBroadcast;
          broadcastThemeToFrames(null, id, mode, omitCss);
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
        broadcastThemeToFrames(null, id, mode, false);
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
  window.__ag_hot_swap_theme = function (spec) {
    if (MODULES.theme === false || !spec || typeof spec !== 'object') return '';
    const id = typeof spec.id === 'string' ? spec.id.trim() : '';
    if (!id) return '';
    let hitSameCache = false;
    if (spec.cached) {
      const cached = themeCache[id];
      if (!cached || (spec.hash && cached.hash !== spec.hash)) return '';
      if (typeof cached.tokensCss === 'string') THEME_TOKENS_CSS[id] = cached.tokensCss;
      if (typeof cached.craftCss === 'string') THEME_CRAFT_CSS[id] = cached.craftCss;
      if (typeof cached.fullCss === 'string') THEME_CSS[id] = cached.fullCss;
      else delete THEME_CSS[id];
      if (typeof cached.hookFactory === 'function') THEME_HOOKS[id] = cached.hookFactory;
      else delete THEME_HOOKS[id];
      hitSameCache = true;
    } else {
      const tokensCss = typeof spec.tokensCss === 'string' ? spec.tokensCss : '';
      const craftCss = typeof spec.craftCss === 'string' ? spec.craftCss : '';
      const hookFn = typeof spec.hookFn === 'function' ? spec.hookFn : null;
      THEME_TOKENS_CSS[id] = tokensCss;
      THEME_CRAFT_CSS[id] = craftCss;
      delete THEME_CSS[id];
      if (hookFn) THEME_HOOKS[id] = hookFn;
      else delete THEME_HOOKS[id];
      themeCache[id] = {
        hash: typeof spec.hash === 'string' ? spec.hash : '',
        tokensCss,
        craftCss,
        fullCss: null,
        hookFactory: hookFn
      };
      delete mergedThemeCssCache[id];
      window.__ag_theme_rev = (window.__ag_theme_rev || 0) + 1;
      themeCssRev = window.__ag_theme_rev;
    }
    if (Array.isArray(spec.themes)) {
      THEMES.length = 0;
      for (let i = 0; i < spec.themes.length; i++) THEMES.push(spec.themes[i]);
      if (window.__AGYTHEME_CTX__) window.__AGYTHEME_CTX__.themes = THEMES.slice();
    }
    if (typeof spec.version === 'string' && spec.version) {
      PATCH_VERSION = spec.version;
      window.__ag_patch_version = PATCH_VERSION;
      if (window.__AGYTHEME_CTX__) window.__AGYTHEME_CTX__.version = PATCH_VERSION;
      const curState = window.__ag_active_theme_state;
      if (hitSameCache && curState && curState.id === id && curState.factory === (THEME_HOOKS[id] || null)) {
        curState.patchVersion = PATCH_VERSION;
      }
    }
    applyThemePack(id, !hitSameCache);
    return PATCH_VERSION;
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
              if (!r) {
                relevant = true;
                break;
              }
              if (r.type !== 'childList') {
                // Ignore custom-property style writes on <html> (--ag-scene-art, --ag-dock-w, etc.).
                if (r.type === 'attributes' && r.attributeName === 'style' && r.target === document.documentElement) {
                  const curCs = (document.documentElement.style && document.documentElement.style.colorScheme) || '';
                  if (curCs === lastDocColorScheme) continue;
                  lastDocColorScheme = curCs;
                }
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
        clearThemeSwitching();
        if (titleBarRaf && typeof window.cancelAnimationFrame === 'function') {
          try { window.cancelAnimationFrame(titleBarRaf); } catch (e) {}
          titleBarRaf = 0;
        }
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
  let themeSyncedWithBody = Boolean(document.body);
  window.__ag_patch_version = PATCH_VERSION;
