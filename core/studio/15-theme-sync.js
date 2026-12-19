  // Hook source is accepted exclusively from the app-only MCP call. Cached HTML
  // and ordinary settings/tool messages never supply executable user content.
  const studioSync = (() => {
    let cursor = '';
    let inFlight = false;
    let stopped = false;
    let timer = 0;
    let epoch = 0;
    let snapshot = '';
    let warned = false;

    function key(theme) {
      return theme && theme.hasScene && theme.hookRevision ? theme.source + ':' + theme.hookRevision : '';
    }

    function reconcile(data) {
      const allowed = data.config && data.config.modules && data.config.modules.customJs === true;
      // Boot and open_studio can hydrate the same snapshot while its first
      // hook request is pending. Keep snapshot identity separate from the
      // request cursor, which must be empty until missing factories arrive.
      const identity = JSON.stringify([
        data.cursor, allowed, data.themes.map((t) => [t.id, t.revision, t.source, key(t)])
      ]);
      if (identity !== snapshot) {
        snapshot = identity;
        ++epoch;
      }
      cursor = data.cursor || '';
      for (const id of Object.keys(studioHookKeys)) {
        const next = data.themes.find((t) => t.id === id);
        // Retain a same-source factory until its replacement is registered.
        if (!next || !key(next) || !studioHookKeys[id].startsWith(next.source + ':') || (next.source !== 'builtin' && !allowed)) {
          StudioSceneEngine.invalidate(id);
          delete THEME_HOOKS[id];
          delete studioHookKeys[id];
        }
      }
      for (const t of data.themes) {
        if (key(t) && studioHookKeys[t.id] !== key(t) && (allowed || t.source === 'builtin')) cursor = '';
      }
    }

    function register(body) {
      // A separate script keeps a bad factory out of the Studio bootstrap.
      const script = document.createElement('script');
      script.textContent = 'document.currentScript.factory = function(ctx) {\n"use strict";\n' + body + '\n};';
      try {
        document.head.appendChild(script);
        if (typeof script.factory !== 'function') throw new Error('无法加载场景脚本');
        return script.factory;
      } finally {
        script.remove();
      }
    }

    function hasPendingBackdropTimers() {
      return Boolean(st.backdropSaveTimers && Object.keys(st.backdropSaveTimers).length > 0);
    }

    function hasPendingStoreOps() {
      return typeof hasBusyStoreOps === 'function'
        ? hasBusyStoreOps()
        : Boolean(st.storeBusyIds && Object.keys(st.storeBusyIds).length > 0);
    }

    function ingestPayload(update, opts) {
      if (stopped || st.disposed || !update || !update.settings) return false;
      ++epoch;
      const data = update.settings;
      const keepActive = Boolean(opts && opts.keepActiveTheme);
      const preserveConfig = Boolean(
        opts &&
        opts.preserveOptimisticConfig &&
        st.settings &&
        st.settings.config &&
        typeof cloneConfig === 'function'
      );
      let effectiveConfig = data.config;
      if (preserveConfig) {
        const mergedCfg = cloneConfig(st.settings.config);
        if (opts.resetThemeIfId && mergedCfg.theme === opts.resetThemeIfId && data.config && data.config.theme) {
          mergedCfg.theme = data.config.theme;
        }
        effectiveConfig = mergedCfg;
      }
      const allowed = Boolean(effectiveConfig && effectiveConfig.modules && effectiveConfig.modules.customJs === true);
      const changed = [];
      let failed = '';
      for (const t of data.themes || []) {
        if (!key(t) || studioHookKeys[t.id] === key(t) || (!allowed && t.source !== 'builtin')) continue;
        const body = update.hooks && update.hooks[t.id];
        if (typeof body !== 'string') {
          failed = t.name + ' · 缺少场景脚本';
          continue;
        }
        try {
          changed.push([t, register(body)]);
        } catch (e) {
          failed = t.name + ' · ' + e.message;
        }
      }
      for (const [t, factory] of changed) {
        StudioSceneEngine.invalidate(t.id);
        THEME_HOOKS[t.id] = factory;
        studioHookKeys[t.id] = key(t);
      }
      if (changed.length) st.themesSig = '';
      const nextData = Object.assign({}, data, {
        config: effectiveConfig,
        cursor: preserveConfig ? '' : (update.cursor || '')
      });
      applySettingsData(nextData, keepActive, update.themeCss, update.previewCss);
      if (failed && !warned) showToast(failed, true);
      warned = Boolean(failed);
      return true;
    }

    async function refresh() {
      if (
        stopped ||
        st.disposed ||
        document.hidden ||
        !mcpConnected ||
        inFlight ||
        st.themeSaving ||
        st.pendingSaveCount ||
        st.settingsInFlight ||
        hasPendingBackdropTimers() ||
        hasPendingStoreOps()
      ) {
        return;
      }
      inFlight = true;
      const seq = epoch;
      const save = st.settingsSaveSeq;
      try {
        const reply = await mcpApp.callServerTool({
          name: 'studio_sync_themes',
          arguments: { cursor, known: Object.assign({}, studioHookKeys) }
        });
        if (
          stopped ||
          st.disposed ||
          seq !== epoch ||
          save !== st.settingsSaveSeq ||
          st.themeSaving ||
          st.pendingSaveCount ||
          st.settingsInFlight ||
          hasPendingBackdropTimers() ||
          hasPendingStoreOps()
        ) {
          return;
        }
        const update = reply && reply.structuredContent;
        if (!update || reply.isError || !update.cursor) throw new Error('主题同步失败');
        if (!update.settings) {
          warned = false;
          return;
        }
        ingestPayload(update);
      } catch (e) {
        if (stopped || st.disposed || seq !== epoch || save !== st.settingsSaveSeq) return;
        if (!warned) showToast('主题同步失败，正在重试', true);
        warned = true;
      } finally {
        inFlight = false;
      }
    }
    return {
      reconcile,
      ingestPayload,
      refresh,
      start() {
        if (timer || stopped) return;
        refresh();
        timer = setInterval(refresh, 1500);
      },
      stop() {
        stopped = true;
        clearInterval(timer);
      }
    };
  })();
