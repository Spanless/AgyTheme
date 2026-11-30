  // Left-sidebar AgyTheme Studio navigation entry & full-canvas embedded overlay.
  (() => {
    if (IS_SWARM_PLUGIN_FRAME || window.top !== window) return;

    const STUDIO_BTN_ID = 'ag-sidebar-studio-btn';
    const STUDIO_ITEM_ID = 'ag-sidebar-studio-item';
    const STUDIO_OVERLAY_ID = 'ag-studio-overlay';
    const STUDIO_IFRAME_ID = 'ag-studio-iframe';
    const STUDIO_STYLE_ID = 'ag-studio-host-style';
    const PANE_FRAME_SEL = 'iframe[src^="plugin://agytheme--agytheme-"]';

    const studioGen = (window.__ag_studio_gen = (window.__ag_studio_gen || 0) + 1);

    function removeById(id) {
      try {
        const el = document.getElementById(id);
        if (el && typeof el.remove === 'function') el.remove();
      } catch (e) {}
    }

    function postStudioAvailabilityToPanes(available) {
      try {
        if (!document.querySelectorAll) return;
        const frames = document.querySelectorAll(PANE_FRAME_SEL);
        for (let i = 0; i < frames.length; i++) {
          const w = frames[i] && frames[i].contentWindow;
          if (w && typeof w.postMessage === 'function') {
            w.postMessage({ type: 'agytheme:studio-available', available: Boolean(available) }, '*');
          }
        }
      } catch (e) {}
    }

    function destroyStudioDom() {
      removeById(STUDIO_ITEM_ID);
      removeById(STUDIO_BTN_ID);
      removeById(STUDIO_OVERLAY_ID);
      removeById(STUDIO_STYLE_ID);
      try {
        if (document.documentElement && document.documentElement.removeAttribute) {
          document.documentElement.removeAttribute('data-ag-studio-open');
        }
      } catch (e) {}
      window.__ag_studio_open = false;
      window.__ag_open_studio = null;
      window.__ag_close_studio = null;
      postStudioAvailabilityToPanes(false);
    }

    if (MODULES.theme === false) {
      destroyStudioDom();
      return;
    }

    let studioReady = false;
    let pendingTab = '';
    let nativeNavDetected = false;
    let sidebarObs = null;
    let sidebarRo = null;
    let observedSidebar = null;
    let ensureTimer = 0;
    let bootTimers = [];
    let routePoll = 0;
    let lastOpenPath = '';

    function resolveStudioUrl() {
      try {
        if (boot && typeof boot.studioUrl === 'string' && boot.studioUrl.trim()) {
          window.__ag_studio_url = boot.studioUrl.trim();
          return window.__ag_studio_url;
        }
        if (typeof window.__ag_studio_url === 'string' && window.__ag_studio_url.trim()) {
          return window.__ag_studio_url.trim();
        }
        if (document.querySelector) {
          const paneFrame = document.querySelector(PANE_FRAME_SEL);
          if (paneFrame && paneFrame.src && typeof URL === 'function') {
            const u = new URL(paneFrame.src);
            u.pathname = '/studio';
            u.searchParams.delete('conversationId');
            return u.toString();
          }
        }
      } catch (e) {}
      return '';
    }

    function getThemePayload() {
      try {
        if (typeof window.__ag_get_theme_payload === 'function') {
          const p = window.__ag_get_theme_payload();
          if (p && typeof p === 'object') return p;
        }
      } catch (e) {}
      let theme = '';
      let mode = 'light';
      let css = '';
      try {
        const root = document.documentElement;
        theme = (root && root.getAttribute && root.getAttribute('data-ag-theme')) || '';
        const attrMode = (root && root.getAttribute && root.getAttribute('data-ag-theme-mode')) || '';
        if (attrMode === 'dark' || attrMode === 'light') {
          mode = attrMode;
        } else if (document.body && document.body.classList && document.body.classList.contains('dark')) {
          mode = 'dark';
        }
        const pack = document.getElementById('ag-theme-pack');
        if (pack && typeof pack.textContent === 'string') css = pack.textContent;
      } catch (e) {}
      return { type: 'agytheme:theme', theme, mode, css };
    }

    function ensureHostStyle() {
      const head = document.head || (document.getElementsByTagName && document.getElementsByTagName('head')[0]);
      if (!head || typeof head.appendChild !== 'function') return;
      let style = document.getElementById(STUDIO_STYLE_ID);
      if (!style) {
        style = document.createElement('style');
        style.id = STUDIO_STYLE_ID;
        head.appendChild(style);
      }
      const css =
        '#' + STUDIO_ITEM_ID + '{list-style:none;margin:0;padding:0;}\n' +
        '#' + STUDIO_BTN_ID + '{' +
        'display:flex;align-items:center;gap:8px;width:100%;height:32px;padding:0 10px;margin:1px 0;' +
        'border:0;border-radius:var(--ag-radius-btn,8px);background:transparent;' +
        'color:var(--ag-sidebar-fg,var(--foreground,inherit));font-family:inherit;font-size:13px;' +
        'font-weight:500;line-height:1;letter-spacing:0.005em;text-align:left;cursor:pointer;' +
        'user-select:none;box-sizing:border-box;transition:background-color 0.14s ease,color 0.14s ease;' +
        '}\n' +
        '#' + STUDIO_BTN_ID + ':hover{' +
        'background-color:var(--sidebar-muted,rgba(128,128,128,0.10)) !important;' +
        '}\n' +
        '#' + STUDIO_BTN_ID + '[data-active="true"]{' +
        'background-color:var(--sidebar-secondary,rgba(128,128,128,0.16)) !important;' +
        'color:var(--ag-sidebar-selected-fg,var(--foreground,inherit)) !important;' +
        '}\n' +
        'html[data-ag-theme="monolith"] #' + STUDIO_BTN_ID + '{border-radius:2px !important;}\n' +
        'html[data-ag-theme="monolith"] #' + STUDIO_BTN_ID + '[data-active="true"]{' +
        'background-color:var(--ag-accent,var(--primary)) !important;' +
        'color:var(--primary-foreground) !important;' +
        '}\n' +
        '#' + STUDIO_BTN_ID + ' .ag-sb-icon{' +
        'display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;' +
        'flex-shrink:0;opacity:0.82;color:currentColor;' +
        '}\n' +
        '#' + STUDIO_BTN_ID + '[data-active="true"] .ag-sb-icon{opacity:1;}\n' +
        '#' + STUDIO_BTN_ID + ' .ag-sb-label{' +
        'flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;' +
        'color:currentColor !important;' +
        '}\n' +
        '#' + STUDIO_BTN_ID + ' .ag-sb-dot{' +
        'width:6px;height:6px;border-radius:999px;flex-shrink:0;' +
        'background-color:var(--ag-accent,var(--primary,#2B7FFF));opacity:0.86;' +
        'transition:background-color 0.16s ease,opacity 0.16s ease;' +
        '}\n' +
        'html[data-ag-theme="monolith"] #' + STUDIO_BTN_ID + ' .ag-sb-dot{border-radius:1px;}\n' +
        'html[data-ag-theme="monolith"] #' + STUDIO_BTN_ID + '[data-active="true"] .ag-sb-dot{' +
        'background-color:currentColor;' +
        '}\n' +
        '#' + STUDIO_BTN_ID + '[data-compact="true"]{justify-content:center;padding:0;gap:0;}\n' +
        '#' + STUDIO_BTN_ID + '[data-compact="true"] .ag-sb-label,' +
        '#' + STUDIO_BTN_ID + '[data-compact="true"] .ag-sb-dot{display:none;}\n' +
        '#' + STUDIO_OVERLAY_ID + '{' +
        'position:fixed;top:0;right:0;bottom:0;left:240px;z-index:60;display:none;' +
        'background:var(--background,#181818);' +
        'border-left:1px solid var(--sidebar-border,var(--border,rgba(128,128,128,0.14)));' +
        'overflow:hidden;box-sizing:border-box;' +
        '}\n' +
        '#' + STUDIO_OVERLAY_ID + '.is-open{display:block;}\n' +
        '#' + STUDIO_IFRAME_ID + '{' +
        'display:block;width:100%;height:100%;border:0;background:transparent;' +
        '}\n';
      if (style.textContent !== css) style.textContent = css;
    }

    function findSidebarRoot() {
      try {
        if (!document.querySelectorAll) return null;
        const candidates = document.querySelectorAll('.bg-sidebar, aside, [data-testid="sidebar"]');
        let best = null;
        let bestScore = -1;
        for (let i = 0; i < candidates.length; i++) {
          const el = candidates[i];
          if (!el) continue;
          let score = 0;
          if (el.classList && el.classList.contains('bg-sidebar')) score += 3;
          if (el.tagName === 'ASIDE') score += 2;
          if (el.querySelector && el.querySelector('[data-testid="conversation-row-sidebar"], a[href="/automations"], a[href="/customizations"], a[href="/skills"]')) {
            score += 5;
          }
          if (typeof el.getBoundingClientRect === 'function') {
            const r = el.getBoundingClientRect();
            if (r.width < 36 || r.height < 160 || r.left > 80 || r.width > 520) continue;
            score += 2;
          }
          if (score > bestScore) {
            bestScore = score;
            best = el;
          }
        }
        return best;
      } catch (e) {
        return null;
      }
    }

    function hasNativeStudioNav(sidebar) {
      try {
        if (!sidebar || !sidebar.querySelectorAll) return false;
        const items = sidebar.querySelectorAll('a, button, [role="button"]');
        for (let i = 0; i < items.length; i++) {
          const el = items[i];
          if (!el || el.id === STUDIO_BTN_ID) continue;
          const href = (el.getAttribute && el.getAttribute('href')) || '';
          const sidecarId = (el.getAttribute && el.getAttribute('data-sidecar-id')) || '';
          const testId = (el.getAttribute && el.getAttribute('data-testid')) || '';
          if (/\/studio\b|agytheme/i.test(href) || /agytheme/i.test(sidecarId) || /agytheme/i.test(testId)) {
            return true;
          }
          const txt = String(el.textContent || '').trim();
          if (txt === 'AgyTheme' || txt === '主题画廊') return true;
        }
      } catch (e) {}
      return false;
    }

    function normalizeNavText(el) {
      return String((el && el.textContent) || '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
    }

    function findNavAnchor(sidebar) {
      try {
        if (!sidebar || !sidebar.querySelectorAll) return null;
        const items = sidebar.querySelectorAll('a, button, [role="button"]');
        let skillsAnchor = null;
        let autoAnchor = null;
        let inboxAnchor = null;
        for (let i = 0; i < items.length; i++) {
          const el = items[i];
          if (!el || el.id === STUDIO_BTN_ID) continue;
          if (el.closest && el.closest('[data-testid="conversation-row-sidebar"]')) continue;
          const href = String((el.getAttribute && el.getAttribute('href')) || '').toLowerCase();
          const txt = normalizeNavText(el);
          if (
            href.indexOf('/customizations') !== -1 ||
            href.indexOf('/skills') !== -1 ||
            txt === '技能与自定义' ||
            txt === 'skills & customizations' ||
            txt === 'customizations' ||
            txt === '自定义' ||
            txt === 'skills'
          ) {
            skillsAnchor = el;
          } else if (
            href.indexOf('/automations') !== -1 ||
            txt === '自动化任务' ||
            txt === '自动化' ||
            txt === 'automations' ||
            txt === 'automation'
          ) {
            autoAnchor = el;
          } else if (href.indexOf('/inbox') !== -1 || txt === '收件箱' || txt === 'inbox') {
            inboxAnchor = el;
          }
        }
        return skillsAnchor || autoAnchor || inboxAnchor;
      } catch (e) {
        return null;
      }
    }

    function syncButtonState() {
      const btn = document.getElementById(STUDIO_BTN_ID);
      if (!btn) return;
      const isOpen = Boolean(window.__ag_studio_open);
      btn.setAttribute('data-active', isOpen ? 'true' : 'false');
      if (isOpen) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
      const sidebar = findSidebarRoot();
      if (sidebar && typeof sidebar.getBoundingClientRect === 'function') {
        const w = sidebar.getBoundingClientRect().width;
        btn.setAttribute('data-compact', w > 0 && w < 110 ? 'true' : 'false');
      }
    }

    function buildStudioButton() {
      const btn = document.createElement('button');
      btn.id = STUDIO_BTN_ID;
      btn.type = 'button';
      btn.title = 'AgyTheme';
      btn.setAttribute('aria-label', 'AgyTheme 主题画廊与设置');
      btn.setAttribute('data-ag-no-i18n', 'true');
      btn.innerHTML =
        '<span class="ag-sb-icon" aria-hidden="true">' +
        '<svg width="15" height="15" viewBox="0 0 16 16" fill="none">' +
        '<circle cx="8" cy="8" r="6.1" stroke="currentColor" stroke-width="1.35"></circle>' +
        '<path d="M8 1.9A6.1 6.1 0 0 1 8 14.1Z" fill="currentColor"></path>' +
        '</svg>' +
        '</span>' +
        '<span class="ag-sb-label">AgyTheme</span>' +
        '<i class="ag-sb-dot" aria-hidden="true"></i>';
      btn.addEventListener('click', (e) => {
        if (e && typeof e.preventDefault === 'function') e.preventDefault();
        if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
        toggleStudio();
      });
      return btn;
    }

    function ensureSidebarEntry() {
      const url = resolveStudioUrl();
      if (!url) {
        removeById(STUDIO_ITEM_ID);
        removeById(STUDIO_BTN_ID);
        return;
      }
      const sidebar = findSidebarRoot();
      if (!sidebar) return;

      if (sidebar !== observedSidebar && typeof ResizeObserver === 'function') {
        if (sidebarRo) {
          try { sidebarRo.disconnect(); } catch (e) {}
        }
        try {
          sidebarRo = new ResizeObserver(() => {
            syncButtonState();
            if (window.__ag_studio_open) syncOverlayBounds();
          });
          sidebarRo.observe(sidebar);
          observedSidebar = sidebar;
        } catch (e) {}
      }

      if (hasNativeStudioNav(sidebar)) {
        nativeNavDetected = true;
        removeById(STUDIO_ITEM_ID);
        removeById(STUDIO_BTN_ID);
        return;
      }
      nativeNavDetected = false;

      const existing = document.getElementById(STUDIO_BTN_ID);
      if (existing && sidebar.contains && sidebar.contains(existing)) {
        syncButtonState();
        return;
      }

      const anchor = findNavAnchor(sidebar);
      if (!anchor || !anchor.parentNode) return;

      removeById(STUDIO_ITEM_ID);
      removeById(STUDIO_BTN_ID);

      let insertRef = anchor;
      let parent = anchor.parentNode;
      let wrapTag = '';
      let wrapClass = '';
      if (parent && parent.tagName === 'LI' && parent.parentNode) {
        insertRef = parent;
        parent = parent.parentNode;
        wrapTag = 'li';
      } else if (
        parent &&
        parent.tagName === 'DIV' &&
        parent.children &&
        parent.children.length === 1 &&
        parent.parentNode &&
        parent.parentNode !== sidebar
      ) {
        insertRef = parent;
        wrapTag = 'div';
        wrapClass = typeof parent.className === 'string' ? parent.className : '';
        parent = parent.parentNode;
      }

      const btn = buildStudioButton();
      if (parent && (parent.tagName === 'UL' || parent.tagName === 'OL' || wrapTag === 'li')) {
        const li = document.createElement('li');
        li.id = STUDIO_ITEM_ID;
        li.appendChild(btn);
        if (typeof parent.insertBefore === 'function') {
          parent.insertBefore(li, insertRef.nextSibling);
        }
      } else if (wrapTag === 'div' && parent && typeof parent.insertBefore === 'function') {
        const wrap = document.createElement('div');
        wrap.id = STUDIO_ITEM_ID;
        if (wrapClass) wrap.className = wrapClass;
        wrap.appendChild(btn);
        parent.insertBefore(wrap, insertRef.nextSibling);
      } else if (parent && typeof parent.insertBefore === 'function') {
        parent.insertBefore(btn, insertRef.nextSibling);
      }
      syncButtonState();
    }

    function syncOverlayBounds() {
      const overlay = document.getElementById(STUDIO_OVERLAY_ID);
      if (!overlay) return;
      let left = 0;
      let top = 0;
      const vw = window.innerWidth || (document.documentElement && document.documentElement.clientWidth) || 1280;
      const sidebar = findSidebarRoot();
      if (sidebar && typeof sidebar.getBoundingClientRect === 'function') {
        const r = sidebar.getBoundingClientRect();
        if (r.width > 0 && r.right > 0 && r.right < vw - 160) {
          left = Math.max(0, Math.round(r.right));
          top = Math.max(0, Math.round(r.top));
        }
      }
      overlay.style.left = left + 'px';
      overlay.style.top = top + 'px';
      overlay.style.right = '0px';
      overlay.style.bottom = '0px';
    }

    function pushThemeToStudio() {
      const iframe = document.getElementById(STUDIO_IFRAME_ID);
      if (!iframe || !iframe.contentWindow || typeof iframe.contentWindow.postMessage !== 'function') return;
      try {
        iframe.contentWindow.postMessage(getThemePayload(), '*');
      } catch (e) {}
    }

    function pushThemeToPanes() {
      try {
        if (!document.querySelectorAll) return;
        const available = Boolean(resolveStudioUrl());
        const payload = Object.assign({}, getThemePayload(), { studioAvailable: available });
        const frames = document.querySelectorAll(PANE_FRAME_SEL);
        for (let i = 0; i < frames.length; i++) {
          const w = frames[i] && frames[i].contentWindow;
          if (w && typeof w.postMessage === 'function') {
            w.postMessage({ type: 'agytheme:studio-available', available }, '*');
            w.postMessage(payload, '*');
          }
        }
      } catch (e) {}
    }

    function ensureOverlay(url) {
      if (!document.body || typeof document.body.appendChild !== 'function') return null;
      let overlay = document.getElementById(STUDIO_OVERLAY_ID);
      if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = STUDIO_OVERLAY_ID;
        overlay.setAttribute('role', 'region');
        overlay.setAttribute('aria-label', 'AgyTheme Studio');
        document.body.appendChild(overlay);
      }
      let iframe = document.getElementById(STUDIO_IFRAME_ID);
      if (!iframe) {
        iframe = document.createElement('iframe');
        iframe.id = STUDIO_IFRAME_ID;
        iframe.title = 'AgyTheme Studio';
        iframe.setAttribute('data-ag-theme-frame', '1');
        iframe.setAttribute('allow', 'clipboard-write');
        overlay.appendChild(iframe);
        studioReady = false;
      }
      if (url && iframe.getAttribute('data-ag-src') !== url) {
        studioReady = false;
        iframe.setAttribute('data-ag-src', url);
        iframe.src = url;
      }
      return { overlay, iframe };
    }

    function startRouteWatcher() {
      if (routePoll) return;
      lastOpenPath = (window.location && window.location.pathname) || '';
      routePoll = setInterval(() => {
        if (!window.__ag_studio_open) {
          stopRouteWatcher();
          return;
        }
        const cur = (window.location && window.location.pathname) || '';
        if (cur !== lastOpenPath) {
          closeStudio();
        }
      }, 260);
    }

    function stopRouteWatcher() {
      if (routePoll) {
        clearInterval(routePoll);
        routePoll = 0;
      }
    }

    function openStudio(tab) {
      const url = resolveStudioUrl();
      if (!url) return false;
      ensureHostStyle();
      const refs = ensureOverlay(url);
      if (!refs) return false;
      syncOverlayBounds();
      refs.overlay.classList.add('is-open');
      window.__ag_studio_open = true;
      try {
        if (document.documentElement && document.documentElement.setAttribute) {
          document.documentElement.setAttribute('data-ag-studio-open', 'true');
        }
      } catch (e) {}
      syncButtonState();
      startRouteWatcher();
      const targetTab = tab === 'settings' ? 'settings' : tab === 'gallery' ? 'gallery' : '';
      if (targetTab) {
        pendingTab = targetTab;
        if (studioReady && refs.iframe.contentWindow) {
          try {
            refs.iframe.contentWindow.postMessage({ type: 'agytheme:navigate', tab: targetTab }, '*');
            pendingTab = '';
          } catch (e) {}
        }
      }
      if (studioReady) {
        pushThemeToStudio();
      }
      return true;
    }

    function closeStudio() {
      const overlay = document.getElementById(STUDIO_OVERLAY_ID);
      if (overlay && overlay.classList) overlay.classList.remove('is-open');
      window.__ag_studio_open = false;
      try {
        if (document.documentElement && document.documentElement.removeAttribute) {
          document.documentElement.removeAttribute('data-ag-studio-open');
        }
      } catch (e) {}
      stopRouteWatcher();
      syncButtonState();
    }

    function toggleStudio() {
      if (window.__ag_studio_open) closeStudio();
      else openStudio('gallery');
    }

    function isCloseTriggerInSidebar(target) {
      if (!target || typeof target.closest !== 'function') return false;
      if (target.closest('#' + STUDIO_BTN_ID)) return false;
      const sidebar = findSidebarRoot();
      if (!sidebar || !sidebar.contains || !sidebar.contains(target)) return false;
      if (
        target.closest('[data-testid="conversation-row-sidebar"]') ||
        target.closest('.agy-sidebar-row') ||
        target.closest('a[href]')
      ) {
        return true;
      }
      const btn = target.closest('button, [role="button"]');
      if (!btn) return false;
      const txt = normalizeNavText(btn);
      return (
        txt.indexOf('新建对话') !== -1 ||
        txt.indexOf('new conversation') !== -1 ||
        txt.indexOf('new chat') !== -1 ||
        txt === '自动化任务' ||
        txt === '技能与自定义' ||
        txt === '收件箱' ||
        txt === '设置' ||
        txt === 'automations' ||
        txt === 'skills & customizations' ||
        txt === 'inbox' ||
        txt === 'settings'
      );
    }

    const onDocClick = (e) => {
      if (!window.__ag_studio_open) return;
      if (isCloseTriggerInSidebar(e && e.target)) {
        closeStudio();
      }
    };

    const onKeyDown = (e) => {
      if (window.__ag_studio_open && e && e.key === 'Escape') {
        closeStudio();
      }
    };

    const onResize = () => {
      syncButtonState();
      if (window.__ag_studio_open) syncOverlayBounds();
    };

    const onOpenStudioEvent = (ev) => {
      const tab = ev && ev.detail && ev.detail.tab ? ev.detail.tab : 'settings';
      openStudio(tab);
    };

    const onThemeChangedEvent = () => {
      pushThemeToStudio();
      pushThemeToPanes();
    };

    const onMessage = (e) => {
      const d = e && e.data;
      if (!d || typeof d !== 'object' || typeof d.type !== 'string' || d.type.indexOf('agytheme:') !== 0) return;

      const studioFrame = document.getElementById(STUDIO_IFRAME_ID);
      const isFromStudio = Boolean(studioFrame && studioFrame.contentWindow && e.source === studioFrame.contentWindow);

      if (isFromStudio) {
        if (d.type === 'agytheme:ready') {
          studioReady = true;
          pushThemeToStudio();
          if (pendingTab) {
            try {
              studioFrame.contentWindow.postMessage({ type: 'agytheme:navigate', tab: pendingTab }, '*');
            } catch (err) {}
            pendingTab = '';
          }
        } else if (d.type === 'agytheme:select-theme' && typeof d.theme === 'string' && d.theme) {
          const cur = document.documentElement && document.documentElement.getAttribute('data-ag-theme');
          if (cur !== d.theme && typeof window.__ag_apply_theme === 'function') {
            try {
              window.__ag_apply_theme(d.theme);
            } catch (err) {}
          }
          pushThemeToStudio();
          pushThemeToPanes();
        } else if (d.type === 'agytheme:close-studio') {
          closeStudio();
        }
        return;
      }

      let isFromPane = false;
      try {
        if (document.querySelectorAll) {
          const frames = document.querySelectorAll(PANE_FRAME_SEL);
          for (let i = 0; i < frames.length; i++) {
            if (frames[i] && frames[i].contentWindow === e.source) {
              isFromPane = true;
              break;
            }
          }
        }
      } catch (err) {}

      if (!isFromPane) return;

      if (d.type === 'agytheme:ready') {
        const available = Boolean(resolveStudioUrl());
        try {
          e.source.postMessage({ type: 'agytheme:studio-available', available }, '*');
          e.source.postMessage(Object.assign({}, getThemePayload(), { studioAvailable: available }), '*');
        } catch (err) {}
      } else if (d.type === 'agytheme:open-studio') {
        const opened = openStudio(d.tab || 'settings');
        if (opened) {
          try {
            e.source.postMessage({ type: 'agytheme:studio-ack', opened: true }, '*');
          } catch (err) {}
        }
      }
    };

    function scheduleEnsure() {
      if (ensureTimer) return;
      ensureTimer = setTimeout(() => {
        ensureTimer = 0;
        ensureSidebarEntry();
      }, 120);
    }

    ensureHostStyle();
    window.__ag_open_studio = openStudio;
    window.__ag_close_studio = closeStudio;

    window.addEventListener('message', onMessage);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onResize);
    window.addEventListener('agytheme:open-studio', onOpenStudioEvent);
    window.addEventListener('agytheme:theme-changed', onThemeChangedEvent);
    if (document.addEventListener) {
      document.addEventListener('click', onDocClick, true);
    }

    if (typeof MutationObserver === 'function' && document.body) {
      try {
        sidebarObs = new MutationObserver(() => {
          if (nativeNavDetected) return;
          const btn = document.getElementById(STUDIO_BTN_ID);
          if (!btn || !btn.isConnected) {
            scheduleEnsure();
          }
        });
        sidebarObs.observe(document.body, { childList: true, subtree: true });
      } catch (e) {}
    }

    ensureSidebarEntry();
    bootTimers.push(setTimeout(ensureSidebarEntry, 350));
    bootTimers.push(setTimeout(ensureSidebarEntry, 1200));
    pushThemeToPanes();
    bootTimers.push(setTimeout(pushThemeToPanes, 450));

    // If Studio was already open prior to a hot re-injection, keep it seamlessly alive and synced.
    if (window.__ag_studio_open) {
      const existingOverlay = document.getElementById(STUDIO_OVERLAY_ID);
      if (existingOverlay && existingOverlay.classList) {
        existingOverlay.classList.add('is-open');
        try {
          if (document.documentElement && document.documentElement.setAttribute) {
            document.documentElement.setAttribute('data-ag-studio-open', 'true');
          }
        } catch (e) {}
        studioReady = true;
        syncOverlayBounds();
        syncButtonState();
        startRouteWatcher();
        pushThemeToStudio();
      }
    }

    const cleanup = () => {
      if (ensureTimer) {
        clearTimeout(ensureTimer);
        ensureTimer = 0;
      }
      for (let i = 0; i < bootTimers.length; i++) {
        try { clearTimeout(bootTimers[i]); } catch (e) {}
      }
      bootTimers = [];
      stopRouteWatcher();
      if (sidebarObs) {
        try { sidebarObs.disconnect(); } catch (e) {}
        sidebarObs = null;
      }
      if (sidebarRo) {
        try { sidebarRo.disconnect(); } catch (e) {}
        sidebarRo = null;
      }
      observedSidebar = null;
      window.removeEventListener('message', onMessage);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('agytheme:open-studio', onOpenStudioEvent);
      window.removeEventListener('agytheme:theme-changed', onThemeChangedEvent);
      if (document.removeEventListener) {
        document.removeEventListener('click', onDocClick, true);
      }
      const deferredDestroy = () => {
        if (window.__ag_studio_gen === studioGen) {
          destroyStudioDom();
        }
      };
      if (typeof queueMicrotask === 'function') {
        queueMicrotask(deferredDestroy);
      } else {
        setTimeout(deferredDestroy, 0);
      }
    };

    if (Array.isArray(window.__ag_cleanup_fns)) {
      window.__ag_cleanup_fns.push(cleanup);
    }
  })();
