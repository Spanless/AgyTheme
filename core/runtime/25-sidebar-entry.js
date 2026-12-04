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
      window.__ag_studio_ready = false;
      window.__ag_open_studio = null;
      window.__ag_close_studio = null;
      window.__ag_toggle_studio = null;
      postStudioAvailabilityToPanes(false);
    }

    if (MODULES.theme === false) {
      destroyStudioDom();
      return;
    }

    let studioReady = false;
    let studioLoadAt = 0;
    let studioLoadTimer = 0;
    let studioFallbackTried = false;
    let pendingTab = '';
    let nativeNavDetected = false;
    let sidebarObs = null;
    let observedSidebarParent = null;
    let sidebarRo = null;
    let observedSidebar = null;
    let sheetRo = null;
    let observedSheet = null;
    let ensureTimer = 0;
    let bootTimers = [];
    let routePoll = 0;
    let lastOpenPath = '';
    let layoutRaf = 0;
    let lastBoundsSig = '';
    let lastSidebarWidth = -1;

    function resolvePaneDerivedUrl() {
      try {
        if (document.querySelector) {
          const paneFrame = document.querySelector(PANE_FRAME_SEL);
          if (paneFrame && paneFrame.src && typeof URL === 'function') {
            const u = new URL(paneFrame.src);
            u.pathname = '/studio';
            u.searchParams.delete('conversationId');
            return u.toString() || '';
          }
        }
      } catch (e) {}
      return '';
    }

    function resolveStudioUrl() {
      try {
        if (boot && typeof boot.studioUrl === 'string' && boot.studioUrl.trim()) {
          window.__ag_studio_url = boot.studioUrl.trim();
          return window.__ag_studio_url;
        }
        const derived = resolvePaneDerivedUrl();
        if (derived) {
          window.__ag_studio_url = derived;
          return derived;
        }
        if (typeof window.__ag_studio_url === 'string' && window.__ag_studio_url.trim()) {
          return window.__ag_studio_url.trim();
        }
      } catch (e) {}
      return '';
    }

    function clearStudioLoadTimer() {
      if (studioLoadTimer) {
        clearTimeout(studioLoadTimer);
        studioLoadTimer = 0;
      }
    }

    function bindIframeLoadWatch(iframe) {
      if (!iframe) return;
      iframe.onload = () => {
        if (studioReady) return;
        clearStudioLoadTimer();
        studioLoadTimer = setTimeout(() => {
          studioLoadTimer = 0;
          if (studioReady || studioFallbackTried) return;
          const alt = resolvePaneDerivedUrl();
          const cur = (iframe.getAttribute && iframe.getAttribute('data-ag-src')) || '';
          if (alt && alt !== cur) {
            studioFallbackTried = true;
            syncStudioIframeUrl(alt, window.__ag_studio_open ? window.__ag_studio_tab : '');
          }
        }, 1400);
      };
    }

    function syncStudioIframeUrl(url, preferredTab, forceReload) {
      if (!url) return false;
      const iframe = document.getElementById(STUDIO_IFRAME_ID);
      if (!iframe) return false;
      const curSrc = iframe.getAttribute('data-ag-src') || '';
      if (!forceReload && curSrc === url) return false;
      studioReady = false;
      window.__ag_studio_ready = false;
      studioLoadAt = Date.now();
      if (curSrc !== url) studioFallbackTried = false;
      clearStudioLoadTimer();
      const targetTab = preferredTab === 'settings' || preferredTab === 'gallery'
        ? preferredTab
        : window.__ag_studio_tab === 'settings' || window.__ag_studio_tab === 'gallery'
        ? window.__ag_studio_tab
        : '';
      if (targetTab) pendingTab = targetTab;
      bindIframeLoadWatch(iframe);
      iframe.setAttribute('data-ag-src', url);
      iframe.src = url;
      return true;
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
        const tokens = document.getElementById('ag-theme-tokens');
        const pack = document.getElementById('ag-theme-pack');
        const tokCss = tokens && typeof tokens.textContent === 'string' ? tokens.textContent : '';
        const packCss = pack && typeof pack.textContent === 'string' ? pack.textContent : '';
        css = tokCss && packCss ? tokCss + '\n' + packCss : tokCss || packCss;
      } catch (e) {}
      return { type: 'agytheme:theme', theme, mode, css, nativeYield: Boolean(window.__ag_native_theme_active) };
    }

    function ensureHostStyle() {
      const head = document.head || (document.getElementsByTagName && document.getElementsByTagName('head')[0]);
      if (!head || typeof head.appendChild !== 'function') return;
      let style = document.getElementById(STUDIO_STYLE_ID);
      if (!style) {
        style = document.createElement('style');
        style.id = STUDIO_STYLE_ID;
        // Insert before #agytheme-style so ensureStylesAtEndOfHead never moves all 5 AgyTheme sheets.
        const baseStyle = document.getElementById('agytheme-style');
        if (baseStyle && baseStyle.parentNode === head && typeof head.insertBefore === 'function') {
          head.insertBefore(style, baseStyle);
        } else {
          head.appendChild(style);
        }
      }
      const css =
        '#' + STUDIO_ITEM_ID + '{list-style:none;margin:0;padding:0;}\n' +
        '#' + STUDIO_BTN_ID + '{' +
        'display:flex;align-items:center;gap:8px;width:100%;height:32px;padding:0 8px;margin:0;' +
        'border:1px solid transparent;border-radius:var(--ag-radius-btn,6px);background:transparent;' +
        'color:var(--ag-sidebar-fg,var(--foreground,inherit));font-family:inherit;font-size:13px;' +
        'font-weight:500;line-height:1.2;letter-spacing:0;text-align:left;cursor:pointer;' +
        'user-select:none;box-sizing:border-box;transition:background-color 0.14s ease,color 0.14s ease,border-color 0.14s ease;' +
        '-webkit-app-region:no-drag;' +
        '}\n' +
        '#' + STUDIO_BTN_ID + ':hover{' +
        'background-color:var(--sidebar-muted,rgba(128,128,128,0.10));' +
        'color:var(--ag-sidebar-row-hover-fg,var(--foreground,inherit));' +
        '}\n' +
        '#' + STUDIO_BTN_ID + ':focus-visible{' +
        'outline:none;border-color:var(--ag-accent,var(--primary,rgba(128,128,128,0.42)));' +
        '}\n' +
        '#' + STUDIO_BTN_ID + '[data-active="true"]{' +
        'background-color:var(--ag-sidebar-selected-bg,var(--sidebar-secondary,rgba(128,128,128,0.16)));' +
        'border-color:var(--ag-sidebar-selected-border,var(--sidebar-border,var(--border,rgba(128,128,128,0.16))));' +
        'color:var(--ag-sidebar-selected-fg,var(--foreground,inherit));' +
        '}\n' +
        '#' + STUDIO_BTN_ID + ' .ag-sb-icon{' +
        'display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;' +
        'flex-shrink:0;opacity:0.80;color:currentColor;transition:opacity 0.14s ease;' +
        '}\n' +
        '#' + STUDIO_BTN_ID + ':hover .ag-sb-icon,' +
        '#' + STUDIO_BTN_ID + '[data-active="true"] .ag-sb-icon{opacity:1;}\n' +
        '#' + STUDIO_BTN_ID + ' .ag-sb-label{' +
        'flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;' +
        'color:currentColor;' +
        '}\n' +
        '#' + STUDIO_BTN_ID + ' .ag-sb-dot{' +
        'width:5px;height:5px;border-radius:999px;flex-shrink:0;' +
        'background-color:var(--ag-accent,var(--primary,#2B7FFF));opacity:0;transform:scale(0.6);' +
        'transition:opacity 0.16s ease,transform 0.16s ease,background-color 0.16s ease;' +
        '}\n' +
        '#' + STUDIO_BTN_ID + '[data-active="true"] .ag-sb-dot{opacity:0.82;transform:scale(1);}\n' +
        '#' + STUDIO_BTN_ID + '[data-compact="true"]{justify-content:center;padding:0;gap:0;}\n' +
        '#' + STUDIO_BTN_ID + '[data-compact="true"] .ag-sb-label,' +
        '#' + STUDIO_BTN_ID + '[data-compact="true"] .ag-sb-dot{display:none;}\n' +
        '#' + STUDIO_OVERLAY_ID + '{' +
        'position:fixed;top:42px;left:240px;width:calc(100vw - 240px);height:calc(100vh - 42px);' +
        'z-index:90;display:none;-webkit-app-region:no-drag;' +
        'background:var(--background,#181818);' +
        'border-left:1px solid var(--sidebar-border,var(--border,rgba(128,128,128,0.14)));' +
        'overflow:hidden;box-sizing:border-box;' +
        '}\n' +
        '#' + STUDIO_OVERLAY_ID + '.is-open{display:block;}\n' +
        '#' + STUDIO_IFRAME_ID + '{' +
        'display:block;width:100%;height:100%;border:0;background:transparent;-webkit-app-region:no-drag;' +
        '}\n' +
        'html[data-ag-theme-mode="dark"] #' + STUDIO_IFRAME_ID + '{color-scheme:dark;}\n';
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

    function scanSidebarNav(sidebar) {
      let hasNative = false;
      let skillsAnchor = null;
      let autoAnchor = null;
      let inboxAnchor = null;
      try {
        if (!sidebar || !sidebar.querySelectorAll) return { hasNative, anchor: null };
        const items = sidebar.querySelectorAll('a, button, [role="button"]');
        for (let i = 0; i < items.length; i++) {
          const el = items[i];
          if (!el || el.id === STUDIO_BTN_ID) continue;
          if (el.closest && el.closest('[data-testid="conversation-row-sidebar"]')) continue;
          const href = String((el.getAttribute && el.getAttribute('href')) || '');
          const sidecarId = (el.getAttribute && el.getAttribute('data-sidecar-id')) || '';
          const testId = (el.getAttribute && el.getAttribute('data-testid')) || '';
          if (/\/studio\b|agytheme/i.test(href) || /agytheme/i.test(sidecarId) || /agytheme/i.test(testId)) {
            return { hasNative: true, anchor: null };
          }
          const rawTxt = String(el.textContent || '').trim();
          if (rawTxt === 'AgyTheme' || rawTxt === '主题画廊') {
            return { hasNative: true, anchor: null };
          }
          const lowHref = href.toLowerCase();
          const txt = rawTxt.replace(/\s+/g, ' ').toLowerCase();
          if (
            lowHref.indexOf('/customizations') !== -1 ||
            lowHref.indexOf('/skills') !== -1 ||
            txt === '技能与自定义' ||
            txt === 'skills & customizations' ||
            txt === 'customizations' ||
            txt === '自定义' ||
            txt === 'skills'
          ) {
            skillsAnchor = el;
          } else if (
            lowHref.indexOf('/automations') !== -1 ||
            txt === '自动化任务' ||
            txt === '自动化' ||
            txt === 'automations' ||
            txt === 'automation'
          ) {
            autoAnchor = el;
          } else if (lowHref.indexOf('/inbox') !== -1 || txt === '收件箱' || txt === 'inbox') {
            inboxAnchor = el;
          }
        }
      } catch (e) {}
      return { hasNative, anchor: skillsAnchor || autoAnchor || inboxAnchor };
    }

    function normalizeNavText(el) {
      return String((el && el.textContent) || '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
    }

    function syncButtonState(knownSidebarWidth) {
      const btn = document.getElementById(STUDIO_BTN_ID);
      if (!btn) return;
      const isOpen = Boolean(window.__ag_studio_open);
      const wantActive = isOpen ? 'true' : 'false';
      if (btn.getAttribute('data-active') !== wantActive) btn.setAttribute('data-active', wantActive);
      if (isOpen) {
        if (btn.getAttribute('aria-current') !== 'page') btn.setAttribute('aria-current', 'page');
      } else if (btn.hasAttribute('aria-current')) {
        btn.removeAttribute('aria-current');
      }
      let w = typeof knownSidebarWidth === 'number' ? knownSidebarWidth : -1;
      if (w < 0) {
        const sidebar = observedSidebar && observedSidebar.isConnected ? observedSidebar : findSidebarRoot();
        if (sidebar && typeof sidebar.getBoundingClientRect === 'function') {
          w = sidebar.getBoundingClientRect().width;
        }
      }
      if (w >= 0) {
        lastSidebarWidth = w;
        const wantCompact = w > 0 && w < 110 ? 'true' : 'false';
        if (btn.getAttribute('data-compact') !== wantCompact) btn.setAttribute('data-compact', wantCompact);
      }
    }

    function bindStudioButtonClick(btn) {
      if (!btn) return;
      if (typeof btn.setAttribute === 'function') {
        btn.setAttribute('data-ag-click-delegated', '1');
      }
      // Delegate via window.__ag_toggle_studio so hot re-injections never leave a stale generation's closure bound.
      btn.onclick = (e) => {
        if (e && typeof e.preventDefault === 'function') e.preventDefault();
        if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
        if (typeof window.__ag_toggle_studio === 'function') {
          window.__ag_toggle_studio();
        }
      };
    }

    function buildStudioButton(anchor) {
      const btn = document.createElement('button');
      btn.id = STUDIO_BTN_ID;
      btn.type = 'button';
      btn.title = 'AgyTheme';
      btn.setAttribute('aria-label', 'AgyTheme 主题画廊与设置');
      btn.setAttribute('data-ag-no-i18n', 'true');
      btn.innerHTML =
        '<span class="ag-sb-icon" aria-hidden="true">' +
        '<svg data-ag-icon="studio" width="15" height="15" viewBox="0 0 16 16" fill="none">' +
        '<circle cx="8" cy="8" r="6.1" stroke="currentColor" stroke-width="1.35"></circle>' +
        '<path d="M8 1.9A6.1 6.1 0 0 1 8 14.1Z" fill="currentColor"></path>' +
        '</svg>' +
        '</span>' +
        '<span class="ag-sb-label">AgyTheme</span>' +
        '<i class="ag-sb-dot" aria-hidden="true"></i>';
      if (anchor && typeof window.getComputedStyle === 'function') {
        try {
          const cs = window.getComputedStyle(anchor);
          const h = parseFloat(cs.height);
          if (Number.isFinite(h) && h >= 24 && h <= 44) btn.style.height = Math.round(h) + 'px';
          if (cs.paddingLeft && cs.paddingRight) {
            btn.style.paddingLeft = cs.paddingLeft;
            btn.style.paddingRight = cs.paddingRight;
          }
          if (cs.fontSize) btn.style.fontSize = cs.fontSize;
          if (cs.gap && cs.gap !== 'normal') btn.style.gap = cs.gap;
        } catch (e) {}
      }
      bindStudioButtonClick(btn);
      return btn;
    }

    function isSingleItemNavWrapper(parent, sidebar) {
      if (!parent || parent.tagName !== 'DIV' || !parent.parentNode || parent.parentNode === sidebar) {
        return false;
      }
      if (!parent.children || parent.children.length !== 1) return false;
      const prev = parent.previousElementSibling;
      const next = parent.nextElementSibling;
      const looksLikeNavRow = (el) => {
        if (!el || el.tagName !== 'DIV' || !el.children || el.children.length !== 1) return false;
        const child = el.children[0];
        return Boolean(child && (child.tagName === 'A' || child.tagName === 'BUTTON'));
      };
      return looksLikeNavRow(prev) || looksLikeNavRow(next);
    }

    function syncSidebarObserverTarget(target) {
      if (!sidebarObs || !target) return;
      if (observedSidebarParent === target) return;
      try {
        sidebarObs.disconnect();
        sidebarObs.observe(target, { childList: true, subtree: true });
        observedSidebarParent = target;
      } catch (e) {}
    }

    function pickSidebarObserverTarget(sidebar) {
      if (!sidebar) return document.body;
      const p = sidebar.parentElement;
      if (p && p !== document.body) {
        let sharesChatPane = false;
        try {
          if (typeof p.querySelector === 'function') {
            sharesChatPane = Boolean(
              p.querySelector('[data-main-content-body], [data-markdown-root], main')
            );
          }
        } catch (e) {}
        if (!sharesChatPane) return p;
      }
      return sidebar;
    }

    function ensureSidebarEntry() {
      const url = resolveStudioUrl();
      if (!url) {
        removeById(STUDIO_ITEM_ID);
        removeById(STUDIO_BTN_ID);
        if (sidebarObs) {
          try { sidebarObs.disconnect(); } catch (e) {}
          observedSidebarParent = null;
        }
        return;
      }
      const sidebar = findSidebarRoot();
      if (!sidebar) {
        if (
          observedSidebarParent &&
          observedSidebarParent !== document.body &&
          observedSidebarParent.isConnected === false &&
          document.body
        ) {
          syncSidebarObserverTarget(document.body);
        }
        return;
      }

      const nextObsTarget = pickSidebarObserverTarget(sidebar);
      if (nextObsTarget) {
        syncSidebarObserverTarget(nextObsTarget);
      }

      if (sidebar !== observedSidebar && typeof ResizeObserver === 'function') {
        if (sidebarRo) {
          try { sidebarRo.disconnect(); } catch (e) {}
        }
        try {
          sidebarRo = new ResizeObserver((entries) => {
            if (entries && entries.length > 0 && entries[0] && entries[0].contentRect) {
              const rw = entries[0].contentRect.width;
              if (Number.isFinite(rw) && rw >= 0) lastSidebarWidth = rw;
            }
            if (
              observedSidebarParent &&
              observedSidebarParent !== document.body &&
              observedSidebarParent.isConnected === false &&
              document.body
            ) {
              syncSidebarObserverTarget(document.body);
              scheduleEnsure();
            }
            scheduleLayoutSync();
          });
          sidebarRo.observe(sidebar);
          observedSidebar = sidebar;
        } catch (e) {}
      }

      const navScan = scanSidebarNav(sidebar);
      if (navScan.hasNative) {
        nativeNavDetected = true;
        removeById(STUDIO_ITEM_ID);
        removeById(STUDIO_BTN_ID);
        return;
      }
      nativeNavDetected = false;

      const existing = document.getElementById(STUDIO_BTN_ID);
      if (existing && sidebar.contains && sidebar.contains(existing)) {
        const isDelegated = existing.getAttribute && existing.getAttribute('data-ag-click-delegated') === '1';
        if (!isDelegated && existing.parentNode && typeof existing.parentNode.replaceChild === 'function') {
          // Evict any legacy anonymous click listener bound by an older generation before delegated onclick existed.
          const fresh = buildStudioButton(navScan.anchor);
          existing.parentNode.replaceChild(fresh, existing);
          if (typeof window.__ag_tag_icons === 'function') {
            try { window.__ag_tag_icons(fresh); } catch (e) {}
          }
        } else {
          bindStudioButtonClick(existing);
        }
        syncButtonState(lastSidebarWidth >= 0 ? lastSidebarWidth : undefined);
        return;
      }

      const anchor = navScan.anchor;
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
      } else if (isSingleItemNavWrapper(parent, sidebar)) {
        insertRef = parent;
        wrapTag = 'div';
        wrapClass = typeof parent.className === 'string' ? parent.className : '';
        parent = parent.parentNode;
      }

      const btn = buildStudioButton(anchor);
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
      if (typeof window.__ag_tag_icons === 'function') {
        try { window.__ag_tag_icons(btn); } catch (e) {}
      }
      syncButtonState(lastSidebarWidth >= 0 ? lastSidebarWidth : undefined);
    }

    function findMainContentSheet(sidebar) {
      try {
        if (!document.querySelectorAll) return null;
        const selectors = ['[data-main-content-body]', '[data-sheet-inset]', 'main'];
        for (let s = 0; s < selectors.length; s++) {
          const list = document.querySelectorAll(selectors[s]);
          for (let i = 0; i < list.length; i++) {
            const el = list[i];
            if (!el || el.id === STUDIO_OVERLAY_ID) continue;
            if (sidebar && sidebar.contains && sidebar.contains(el)) continue;
            if (typeof el.getBoundingClientRect !== 'function') return el;
            const r = el.getBoundingClientRect();
            if (r.width >= 200 && r.height >= 160) return el;
          }
        }
      } catch (e) {}
      return null;
    }

    function observeMainContentSheet(sheet) {
      if (!sheet || sheet === observedSheet || typeof ResizeObserver !== 'function') return;
      if (sheetRo) {
        try { sheetRo.disconnect(); } catch (e) {}
        sheetRo = null;
      }
      try {
        sheetRo = new ResizeObserver(() => {
          if (window.__ag_studio_open) scheduleLayoutSync();
        });
        sheetRo.observe(sheet);
        observedSheet = sheet;
      } catch (e) {}
    }

    function syncOverlayBounds() {
      const overlay = document.getElementById(STUDIO_OVERLAY_ID);
      if (!overlay) return;
      const TITLEBAR_SAFE_TOP = 42;
      const vw = window.innerWidth || (document.documentElement && document.documentElement.clientWidth) || 1280;
      const vh = window.innerHeight || (document.documentElement && document.documentElement.clientHeight) || 800;

      let sidebarRight = 0;
      let sidebarTop = 0;
      let sidebarW = -1;
      const sidebar = observedSidebar && observedSidebar.isConnected ? observedSidebar : findSidebarRoot();
      if (sidebar && typeof sidebar.getBoundingClientRect === 'function') {
        const r = sidebar.getBoundingClientRect();
        sidebarW = r.width;
        lastSidebarWidth = sidebarW;
        if (r.width > 0 && r.right > 0 && r.right < vw - 160) {
          sidebarRight = Math.max(0, Math.round(r.right));
          sidebarTop = Math.max(0, Math.round(r.top));
        }
      }

      const sheet = observedSheet && observedSheet.isConnected ? observedSheet : findMainContentSheet(sidebar);
      if (sheet) observeMainContentSheet(sheet);

      let left = sidebarRight;
      let top = Math.max(sidebarTop, TITLEBAR_SAFE_TOP);
      let width = Math.max(240, vw - left);
      let height = Math.max(200, vh - top);

      if (sheet && typeof sheet.getBoundingClientRect === 'function') {
        const sr = sheet.getBoundingClientRect();
        if (sr.width >= 200 && sr.height >= 160) {
          left = Math.max(sidebarRight, Math.round(sr.left));
          // Keep Studio strictly below Electron's macOS top window drag region (~40px).
          const rawTop = Math.max(0, Math.round(sr.top));
          top = rawTop < TITLEBAR_SAFE_TOP ? TITLEBAR_SAFE_TOP : rawTop;
          const right = Math.min(vw, Math.max(left + 240, Math.round(sr.right)));
          const bottom = Math.min(vh, Math.max(top + 200, Math.round(sr.bottom)));
          width = Math.max(240, right - left);
          height = Math.max(200, bottom - top);
        }
      }

      const sig = left + ',' + top + ',' + width + ',' + height;
      if (sig !== lastBoundsSig) {
        lastBoundsSig = sig;
        overlay.style.left = left + 'px';
        overlay.style.top = top + 'px';
        overlay.style.width = width + 'px';
        overlay.style.height = height + 'px';
        overlay.style.right = 'auto';
        overlay.style.bottom = 'auto';
      }
      return sidebarW;
    }

    function scheduleLayoutSync() {
      if (layoutRaf) return;
      const run = () => {
        layoutRaf = 0;
        if (window.__ag_studio_open) {
          const w = syncOverlayBounds();
          syncButtonState(w);
        } else {
          syncButtonState(lastSidebarWidth >= 0 ? lastSidebarWidth : undefined);
        }
      };
      if (typeof requestAnimationFrame === 'function') {
        layoutRaf = requestAnimationFrame(run);
      } else {
        run();
      }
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
        const frames = document.querySelectorAll(PANE_FRAME_SEL);
        if (!frames || frames.length === 0) return;
        const available = Boolean(resolveStudioUrl());
        const payload = Object.assign({}, getThemePayload(), { studioAvailable: available });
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
        window.__ag_studio_ready = false;
      }
      if (url && iframe.getAttribute('data-ag-src') !== url) {
        studioReady = false;
        window.__ag_studio_ready = false;
        studioLoadAt = Date.now();
        studioFallbackTried = false;
        clearStudioLoadTimer();
        bindIframeLoadWatch(iframe);
        iframe.setAttribute('data-ag-src', url);
        iframe.src = url;
      } else if (url) {
        bindIframeLoadWatch(iframe);
      }
      return { overlay, iframe };
    }

    function startRouteWatcher() {
      if (routePoll) return;
      lastOpenPath = (window.location && window.location.pathname) || '';
      const pollMs = window.__ag_history_hooked ? 2500 : 600;
      routePoll = setInterval(() => {
        if (!window.__ag_studio_open) {
          stopRouteWatcher();
          return;
        }
        const cur = (window.location && window.location.pathname) || '';
        if (cur !== lastOpenPath) {
          closeStudio();
        }
      }, pollMs);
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
      if (!studioReady && studioLoadAt > 0 && Date.now() - studioLoadAt > 1500) {
        // Recover if an earlier load landed on a dead-port error page while the overlay was closed.
        const alt = resolvePaneDerivedUrl();
        const curSrc = (refs.iframe.getAttribute && refs.iframe.getAttribute('data-ag-src')) || '';
        const retryUrl = !studioFallbackTried && alt && alt !== curSrc ? alt : url;
        if (retryUrl === alt && alt !== curSrc) studioFallbackTried = true;
        syncStudioIframeUrl(retryUrl, tab, true);
      }
      const sidebarW = syncOverlayBounds();
      refs.overlay.classList.add('is-open');
      window.__ag_studio_open = true;
      try {
        if (document.documentElement && document.documentElement.setAttribute) {
          document.documentElement.setAttribute('data-ag-studio-open', 'true');
        }
      } catch (e) {}
      syncButtonState(sidebarW);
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
      syncButtonState(lastSidebarWidth >= 0 ? lastSidebarWidth : undefined);
    }

    function toggleStudio() {
      if (window.__ag_studio_open) closeStudio();
      else openStudio('gallery');
    }

    function isCloseTriggerInSidebar(target) {
      if (!target || typeof target.closest !== 'function') return false;
      if (target.closest('#' + STUDIO_BTN_ID)) return false;
      const sidebar = observedSidebar && observedSidebar.isConnected ? observedSidebar : findSidebarRoot();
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
      scheduleLayoutSync();
    };

    const onOpenStudioEvent = (ev) => {
      const tab = ev && ev.detail && ev.detail.tab ? ev.detail.tab : 'settings';
      openStudio(tab);
    };

    const onThemeChangedEvent = () => {
      // 20-theme-sync.js already broadcasts agytheme:theme to Studio and panes before dispatching this event.
      postStudioAvailabilityToPanes(Boolean(resolveStudioUrl()));
    };

    const onRouteNavigate = () => {
      if (
        observedSidebarParent &&
        observedSidebarParent !== document.body &&
        observedSidebarParent.isConnected === false &&
        document.body
      ) {
        syncSidebarObserverTarget(document.body);
        scheduleEnsure();
      }
      if (!window.__ag_studio_open) return;
      const cur = (window.location && window.location.pathname) || '';
      if (cur !== lastOpenPath) {
        closeStudio();
      }
    };

    const onMessage = (e) => {
      const d = e && e.data;
      if (!d || typeof d !== 'object' || typeof d.type !== 'string' || d.type.indexOf('agytheme:') !== 0) return;

      const studioFrame = document.getElementById(STUDIO_IFRAME_ID);
      const isFromStudio = Boolean(studioFrame && studioFrame.contentWindow && e.source === studioFrame.contentWindow);

      if (isFromStudio) {
        if (d.type === 'agytheme:ready') {
          studioReady = true;
          window.__ag_studio_ready = true;
          clearStudioLoadTimer();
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
          } else if (typeof window.__ag_apply_theme !== 'function') {
            pushThemeToStudio();
            pushThemeToPanes();
          }
        } else if (d.type === 'agytheme:tab-changed' && (d.tab === 'gallery' || d.tab === 'settings')) {
          window.__ag_studio_tab = d.tab;
        } else if (d.type === 'agytheme:studio-reconnect') {
          const wantTab = d.tab === 'settings' || d.tab === 'gallery' ? d.tab : window.__ag_studio_tab || '';
          const freshUrl = resolveStudioUrl();
          if (freshUrl) {
            syncStudioIframeUrl(freshUrl, wantTab);
          }
        } else if (d.type === 'agytheme:close-studio') {
          closeStudio();
        }
        return;
      }

      if (d.type !== 'agytheme:ready' && d.type !== 'agytheme:open-studio') return;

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
          // 20-theme-sync.js already handles agytheme:ready and replies with agytheme:theme;
          // only push theme here if 20-theme-sync.js is not present.
          if (typeof window.__ag_apply_theme !== 'function') {
            e.source.postMessage(Object.assign({}, getThemePayload(), { studioAvailable: available }), '*');
          }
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
    window.__ag_toggle_studio = toggleStudio;

    window.addEventListener('message', onMessage);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onResize);
    window.addEventListener('agytheme:open-studio', onOpenStudioEvent);
    window.addEventListener('agytheme:theme-changed', onThemeChangedEvent);
    window.addEventListener('popstate', onRouteNavigate, { passive: true });
    window.addEventListener('agytheme:route-change', onRouteNavigate, { passive: true });
    if (document.addEventListener) {
      document.addEventListener('click', onDocClick, true);
    }

    if (typeof MutationObserver === 'function' && document.body) {
      try {
        sidebarObs = new MutationObserver(() => {
          if (
            observedSidebarParent &&
            observedSidebarParent !== document.body &&
            observedSidebarParent.isConnected === false &&
            document.body
          ) {
            syncSidebarObserverTarget(document.body);
            scheduleEnsure();
            return;
          }
          if (nativeNavDetected) return;
          const btn = document.getElementById(STUDIO_BTN_ID);
          if (!btn || !btn.isConnected) {
            scheduleEnsure();
          }
        });
        syncSidebarObserverTarget(document.body);
      } catch (e) {}
    }

    ensureSidebarEntry();
    const ensureIfMissing = () => {
      if (nativeNavDetected) return;
      const btn = document.getElementById(STUDIO_BTN_ID);
      if (btn && btn.isConnected && btn.getAttribute('data-ag-click-delegated') === '1' && observedSidebar && observedSidebar.isConnected) {
        return;
      }
      ensureSidebarEntry();
    };
    bootTimers.push(setTimeout(ensureIfMissing, 350));
    bootTimers.push(setTimeout(ensureIfMissing, 1200));
    postStudioAvailabilityToPanes(Boolean(resolveStudioUrl()));
    bootTimers.push(setTimeout(() => postStudioAvailabilityToPanes(Boolean(resolveStudioUrl())), 450));

    // Refresh any pre-existing Studio iframe immediately when sidecar restarts onto a new port/token.
    const liveStudioUrl = resolveStudioUrl();
    const studioIframeReloaded = syncStudioIframeUrl(liveStudioUrl, window.__ag_studio_open ? window.__ag_studio_tab : '');
    if (!studioIframeReloaded && document.getElementById(STUDIO_IFRAME_ID)) {
      studioReady = Boolean(window.__ag_studio_ready);
    }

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
        studioReady = !studioIframeReloaded && (window.__ag_studio_ready !== false);
        const reW = syncOverlayBounds();
        syncButtonState(reW);
        startRouteWatcher();
        if (!studioIframeReloaded) {
          pushThemeToStudio();
        }
      }
    }

    const cleanup = () => {
      clearStudioLoadTimer();
      if (layoutRaf && typeof cancelAnimationFrame === 'function') {
        try { cancelAnimationFrame(layoutRaf); } catch (e) {}
        layoutRaf = 0;
      }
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
      observedSidebarParent = null;
      if (sidebarRo) {
        try { sidebarRo.disconnect(); } catch (e) {}
        sidebarRo = null;
      }
      observedSidebar = null;
      if (sheetRo) {
        try { sheetRo.disconnect(); } catch (e) {}
        sheetRo = null;
      }
      observedSheet = null;
      window.removeEventListener('message', onMessage);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('agytheme:open-studio', onOpenStudioEvent);
      window.removeEventListener('agytheme:theme-changed', onThemeChangedEvent);
      window.removeEventListener('popstate', onRouteNavigate);
      window.removeEventListener('agytheme:route-change', onRouteNavigate);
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
