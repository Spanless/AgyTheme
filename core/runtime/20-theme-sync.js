  const PRESETS = { LIGHT: 'light', DARK: 'dark' };
  const THEME_HOOKS = Object.create(null);
  /*__AG_THEME_HOOKS__*/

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
    return keys.length > 0 ? keys[0] : id || 'classic';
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
    let isDark;
    if (IS_SWARM_PLUGIN_FRAME) {
      const hostMode = window.__ag_host_theme_mode;
      if (hostMode === 'dark' || hostMode === 'light') {
        isDark = hostMode === 'dark';
      } else {
        const docTheme = document.documentElement ? document.documentElement.getAttribute('data-theme') : '';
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
        : !!(document.documentElement && document.documentElement.style.colorScheme === 'dark');
    }
    return isDark ? PRESETS.DARK : PRESETS.LIGHT;
  }

  let activeThemeId = resolveThemeId(
    DEFAULT_THEME || (window.__ag_active_theme_state && window.__ag_active_theme_state.id) || 'classic'
  );

  function getThemeCss(themeId) {
    const id = resolveThemeId(themeId || activeThemeId);
    return typeof THEME_CSS[id] === 'string' ? THEME_CSS[id] : '';
  }

  function getThemePayload(overrideId, overrideMode) {
    const id = resolveThemeId(overrideId || activeThemeId);
    const mode = overrideMode === 'dark' || overrideMode === 'light' ? overrideMode : detectThemeMode();
    return { type: 'agytheme:theme', theme: id, mode, css: getThemeCss(id) };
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
    if (prev && prev.id === id) {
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
    const factory = THEME_HOOKS[id];
    if (typeof factory === 'function') {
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
    window.__ag_active_theme_state = { id, mode, hook: nextHook };
  }

  function applyThemePack(themeId, forceBroadcast) {
    if (MODULES.theme === false) {
      unmountActiveThemeHook();
      const packEl = document.getElementById('ag-theme-pack');
      if (packEl) packEl.remove();
      document.documentElement.removeAttribute('data-ag-theme');
      document.documentElement.removeAttribute('data-ag-preset');
      document.documentElement.removeAttribute('data-ag-theme-mode');
      return '';
    }
    try {
      const id = resolveThemeId(themeId || activeThemeId);
      const mode = detectThemeMode();
      activeThemeId = id;

      const prevTheme = document.documentElement.getAttribute('data-ag-theme');
      const prevPreset = document.documentElement.getAttribute('data-ag-preset');
      const prevMode = document.documentElement.getAttribute('data-ag-theme-mode');

      if (prevTheme !== id) {
        document.documentElement.setAttribute('data-ag-theme', id);
      }
      if (prevPreset !== mode) {
        document.documentElement.setAttribute('data-ag-preset', mode);
      }
      if (prevMode !== mode) {
        document.documentElement.setAttribute('data-ag-theme-mode', mode);
      }

      const nextCss = getThemeCss(id);
      const head = document.head || document.getElementsByTagName('head')[0] || document.documentElement;
      let packEl = document.getElementById('ag-theme-pack');
      if (!packEl) {
        packEl = document.createElement('style');
        packEl.id = 'ag-theme-pack';
        if (head) head.appendChild(packEl);
      }
      if (packEl.textContent !== nextCss) {
        packEl.textContent = nextCss;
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
      if (modeChanged && !IS_SWARM_PLUGIN_FRAME && typeof window.__agSyncHostThemeMode === 'function') {
        try {
          window.__agSyncHostThemeMode(mode);
        } catch (e) {}
      }
      if (themeChanged || modeChanged) {
        syncTitleBarOverlay(mode === 'dark');
        if (!IS_SWARM_PLUGIN_FRAME) {
          broadcastThemeToFrames(null, id, mode);
          try {
            const manifest = THEMES.find((t) => t && t.id === id) || null;
            const ev =
              typeof CustomEvent === 'function'
                ? new CustomEvent('agytheme:theme-changed', { detail: { theme: id, mode, manifest } })
                : null;
            if (ev && typeof window.dispatchEvent === 'function') window.dispatchEvent(ev);
          } catch (e) {}
        }
      } else if (forceBroadcast && !IS_SWARM_PLUGIN_FRAME) {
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

    if (!window.__ag_preset_hook_installed) {
      window.__ag_preset_hook_installed = true;
      try {
        const origSetItem = localStorage.setItem.bind(localStorage);
        localStorage.setItem = function (key, val) {
          origSetItem(key, val);
          if (
            key === 'theme-preset-light' ||
            key === 'theme-preset-dark' ||
            key === 'theme-mode' ||
            key === 'theme-color-flavor'
          ) {
            setTimeout(() => {
              if (typeof window.__ag_sync_preset_fn === 'function') window.__ag_sync_preset_fn();
            }, 50);
          }
        };
      } catch (e) {}
    }

    if (typeof MutationObserver !== 'undefined') {
      try {
        const modeObs = new MutationObserver(() => {
          if (typeof window.__ag_sync_preset_fn === 'function') {
            window.__ag_sync_preset_fn();
          }
        });
        if (document.body) modeObs.observe(document.body, { attributes: true, attributeFilter: ['class'] });
        if (document.documentElement) modeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] });
        window.__ag_theme_mode_observer = modeObs;
      } catch (e) {}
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
