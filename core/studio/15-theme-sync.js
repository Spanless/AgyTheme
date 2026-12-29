  // The window behind Studio reports what it paints. Its scene may only show through while both sides agree,
  // because the browser puts an opaque canvas under a page whose color scheme differs from its parent.
  const seeThrough = (() => {
    const root = document.documentElement;
    let theme = '';
    let mode = '';
    function sync() {
      root.toggleAttribute(
        'data-ag-see-through',
        Boolean(theme) && theme === root.getAttribute('data-ag-theme') && mode === root.getAttribute('data-ag-theme-mode')
      );
    }
    function onMessage(e) {
      const d = e.data;
      if (e.source !== window.parent || !d || d.type !== 'agytheme:theme') return;
      theme = d.nativeYield ? '' : String(d.theme || '');
      mode = d.mode;
      sync();
    }
    const observer = new MutationObserver(sync);
    return {
      start() {
        if (window.parent === window) return;
        window.addEventListener('message', onMessage);
        observer.observe(root, { attributeFilter: ['data-ag-theme', 'data-ag-theme-mode'] });
        window.parent.postMessage({ type: 'agytheme:ready' }, '*');
      },
      stop() {
        window.removeEventListener('message', onMessage);
        observer.disconnect();
      }
    };
  })();

  // Converts >1 KB data:image/* payloads in injected Studio theme/preview <style> blocks
  // into short blob: URLs so Blink does not re-tokenize multi-hundred-KB base64 custom
  // properties on matched controls. Old blob: URLs are revoked after each swap and on teardown.
  const studioCssBlobs = (() => {
    const DATA_URL_RE =
      /url\(\s*(?:"(data:image\/[^"]{1025,})"|'(data:image\/[^']{1025,})'|(data:image\/[^)\s'"]{1025,}))\s*\)/gi;
    const urlsByBucket = Object.create(null);

    function hexNibble(code) {
      if (code >= 48 && code <= 57) return code - 48;
      if (code >= 65 && code <= 70) return code - 55;
      if (code >= 97 && code <= 102) return code - 87;
      return -1;
    }

    // WHATWG data: URL percent-decoding over UTF-8 bytes so raw binary %XX images (e.g. non-base64 WebP)
    // and unescaped "%" in SVGs never throw URIError or UTF-8-corrupt binary bytes.
    function decodeDataUrlPercentBytes(body) {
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
          const hi = hexNibble(bytes[r + 1]);
          const lo = hexNibble(bytes[r + 2]);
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

    function revokeList(list) {
      if (!Array.isArray(list) || typeof URL === 'undefined' || typeof URL.revokeObjectURL !== 'function') return;
      for (let i = 0; i < list.length; i++) {
        try {
          URL.revokeObjectURL(list[i]);
        } catch (e) {}
      }
    }

    function dataUriToBlobUrl(dataUri) {
      if (
        typeof URL === 'undefined' ||
        typeof URL.createObjectURL !== 'function' ||
        typeof Blob !== 'function'
      ) {
        return '';
      }
      const comma = dataUri.indexOf(',');
      if (comma < 5) return '';
      const meta = dataUri.slice(5, comma);
      const semi = meta.indexOf(';');
      const mime = (semi >= 0 ? meta.slice(0, semi) : meta) || 'application/octet-stream';
      const payload = dataUri.slice(comma + 1);
      if (/;base64(?:;|$)/i.test(meta)) {
        if (typeof atob !== 'function') return '';
        const bin = atob(payload.replace(/\s+/g, ''));
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return URL.createObjectURL(new Blob([bytes], { type: mime }));
      }
      return URL.createObjectURL(new Blob([decodeDataUrlPercentBytes(payload)], { type: mime }));
    }

    function rewrite(css) {
      if (typeof css !== 'string' || css.indexOf('data:image/') < 0) {
        return { css, urls: [] };
      }
      const created = [];
      const dedup = Object.create(null);
      const out = css.replace(DATA_URL_RE, (match, dq, sq, uq) => {
        const dataUri = dq || sq || uq;
        if (!dataUri) return match;
        const quote = dq ? '"' : sq ? "'" : '';
        if (dedup[dataUri]) {
          return 'url(' + quote + dedup[dataUri] + quote + ')';
        }
        try {
          const blobUrl = dataUriToBlobUrl(dataUri);
          if (!blobUrl) return match;
          dedup[dataUri] = blobUrl;
          created.push(blobUrl);
          return 'url(' + quote + blobUrl + quote + ')';
        } catch (e) {
          return match;
        }
      });
      return { css: out, urls: created };
    }

    return {
      apply(bucket, styleEl, rawCss) {
        const prev = urlsByBucket[bucket];
        if (!styleEl) {
          urlsByBucket[bucket] = [];
          revokeList(prev);
          return false;
        }
        if (styleEl.__agRawCss === rawCss) return false;
        const next = rewrite(rawCss);
        styleEl.__agRawCss = rawCss;
        styleEl.textContent = next.css;
        urlsByBucket[bucket] = next.urls;
        revokeList(prev);
        return true;
      },
      revokeAll() {
        for (const bucket of Object.keys(urlsByBucket)) {
          revokeList(urlsByBucket[bucket]);
          delete urlsByBucket[bucket];
        }
      }
    };
  })();

  // Hook source is accepted exclusively from the app-only MCP call. Cached HTML
  // and ordinary settings/tool messages never supply executable user content.
  const studioSync = (() => {
    const FAST_POLL_MS = 1500;
    const SLOW_POLL_MS = 5000;
    let cursor = '';
    let inFlight = false;
    let stopped = false;
    let timer = 0;
    let timerDelay = 0;
    let epoch = 0;
    let snapshot = '';
    let warned = false;

    function pollDelay() {
      return st.tab === 'stats' || st.tab === 'changelog' ? SLOW_POLL_MS : FAST_POLL_MS;
    }

    function syncCadence() {
      if (stopped || st.disposed || !timer) return;
      const want = pollDelay();
      if (timerDelay === want) return;
      clearInterval(timer);
      timerDelay = want;
      timer = setInterval(onTick, want);
    }

    function onTick() {
      if (timerDelay !== pollDelay()) syncCadence();
      refresh();
    }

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
        changed.push([t, body]);
      }
      // Kept as text: the scene engine compiles it in a worker (05-scene-worker.js).
      for (const [t, body] of changed) {
        StudioSceneEngine.invalidate(t.id);
        THEME_HOOKS[t.id] = body;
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
      syncCadence,
      start() {
        if (timer || stopped) return;
        const preEl = typeof byId === 'function' ? byId('ag-studio-preview-tokens') : null;
        if (preEl && !preEl.__agRawCss && preEl.textContent) {
          studioCssBlobs.apply('preview', preEl, preEl.textContent);
        }
        refresh();
        timerDelay = pollDelay();
        timer = setInterval(onTick, timerDelay);
      },
      stop() {
        stopped = true;
        clearInterval(timer);
        timer = 0;
        studioCssBlobs.revokeAll();
      }
    };
  })();
