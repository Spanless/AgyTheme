  // AgyTheme Studio — Museum-Grade Theme Exhibition Catalogue & Control Panel
  // Host postMessage contract (window.parent):
  // in: agytheme:theme, agytheme:navigate, theme-change
  // out: agytheme:ready, agytheme:select-theme, agytheme:close-studio

  const st = {
    tab: 'gallery',
    mode: 'light',
    activeTheme: '',
    themes: [],
    themesSig: '',
    settings: null,
    doctor: null,
    themeReqSeq: 0,
    themeCssCache: Object.create(null),
    themeCssReqSeq: 0,
    themeCssPendingId: '',
    settingsInFlight: false,
    doctorInFlight: false,
    userCheckedUpdate: false,
    userCheckedDoctor: false,
    doctorCheckNoticeTimer: 0,
    pollTimer: 0,
    rollbackConfirm: false,
    rollbackTimer: 0,
    relaunchConfirm: false,
    relaunchTimer: 0,
    relaunching: false,
    relaunchError: '',
    toastTimer: 0
  };

  const MODULE_ITEMS = [
    { key: 'theme', feature: 'theme', label: '主题外观' },
    { key: 'i18n', feature: 'i18n', label: '中文界面' },
    { key: 'metrics', feature: 'metrics', label: '实时用量' },
    { key: 'zoomShortcuts', feature: 'fixes', label: '快捷键缩放' },
    { key: 'deadlockHealer', feature: 'fixes', label: '卡死恢复' },
    { key: 'customCss', feature: '', label: '自定义样式' }
  ];

  const THEME_FALLBACK_NAMES = {
    washi: '宣纸朱砂',
    eclipse: '日蚀暗房',
    monolith: '印象油画',
    classic: '原生纯净'
  };

  const urlParams = (() => {
    try {
      return new URLSearchParams(window.location.search || '');
    } catch (e) {
      return new URLSearchParams();
    }
  })();
  const urlToken = (() => {
    const fromQuery = urlParams.get('token') || '';
    if (fromQuery) {
      try {
        if (typeof sessionStorage !== 'undefined') sessionStorage.setItem('ag_studio_token', fromQuery);
      } catch (e) {}
      return fromQuery;
    }
    try {
      if (typeof sessionStorage !== 'undefined') return sessionStorage.getItem('ag_studio_token') || '';
    } catch (e) {}
    return '';
  })();
  const initialTab = urlParams.get('tab') === 'settings' ? 'settings' : 'gallery';
  st.tab = initialTab;
  let lastReconnectReqAt = 0;

  function requestHostReconnect() {
    const now = Date.now();
    if (now - lastReconnectReqAt < 2500) return;
    lastReconnectReqAt = now;
    postToHost({ type: 'agytheme:studio-reconnect', tab: st.tab });
  }

  if (urlToken && typeof window.history !== 'undefined' && typeof window.history.replaceState === 'function') {
    try {
      const clean = new URL(window.location.href);
      clean.searchParams.delete('token');
      window.history.replaceState(null, '', clean.pathname + clean.search + clean.hash);
    } catch (e) {}
  }

  const byId = (id) => document.getElementById(id);

  function createEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }

  function createSwitch(label, id, modKey) {
    const sw = createEl('button', 'ag-st-sw');
    if (id) sw.id = id;
    sw.type = 'button';
    sw.setAttribute('role', 'switch');
    sw.setAttribute('aria-checked', 'false');
    sw.setAttribute('aria-label', label);
    if (modKey) sw.setAttribute('data-set-mod', modKey);
    const thumb = createEl('span', 'ag-st-sw-thumb');
    thumb.setAttribute('aria-hidden', 'true');
    sw.appendChild(thumb);
    return sw;
  }

  function postToHost(msg) {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage(msg, '*');
      }
    } catch (e) {}
  }

  function apiFetch(path, method, body, timeoutMs) {
    const headers = { 'X-AgyTheme-UI': '1' };
    if (urlToken) {
      headers['x-sidecar-token'] = urlToken;
    }
    const opts = { method: method || 'GET', credentials: 'same-origin', headers };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const ms = typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs : 15000;
    let ctrl = null;
    let timer = 0;
    if (typeof AbortController === 'function') {
      ctrl = new AbortController();
      opts.signal = ctrl.signal;
      timer = setTimeout(() => {
        try {
          ctrl.abort();
        } catch (e) {}
      }, ms);
    }
    return fetch(path, opts)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const err = new Error((data && data.error) || '请求失败 (' + res.status + ')');
          err.status = res.status;
          err.data = data;
          throw err;
        }
        return data;
      })
      .catch((err) => {
        if (err && err.name === 'AbortError') {
          const te = new Error('请求超时');
          te.code = 'TIMEOUT';
          throw te;
        }
        throw err;
      })
      .finally(() => {
        if (timer) clearTimeout(timer);
      });
  }

  function showToast(msg, isErr) {
    const el = byId('ag-st-toast');
    if (!el || !msg) return;
    if (st.toastTimer) clearTimeout(st.toastTimer);
    el.textContent = String(msg);
    el.className = 'ag-st-toast is-on' + (isErr ? ' is-err' : '');
    st.toastTimer = setTimeout(() => {
      el.classList.remove('is-on');
      st.toastTimer = 0;
    }, isErr ? 3400 : 2000);
  }

  function fmtVer(v) {
    const s = String(v || '').trim().replace(/^v/i, '');
    return s ? 'v' + s : 'v--';
  }

  function parseColorRgb(raw) {
    const s = String(raw || '').trim();
    if (!s) return null;
    if (s[0] === '#') {
      const hex = s.slice(1);
      if (hex.length === 3) {
        const r = parseInt(hex[0] + hex[0], 16);
        const g = parseInt(hex[1] + hex[1], 16);
        const b = parseInt(hex[2] + hex[2], 16);
        return Number.isNaN(r) ? null : [r, g, b];
      }
      if (hex.length >= 6) {
        const r = parseInt(hex.slice(0, 2), 16);
        const g = parseInt(hex.slice(2, 4), 16);
        const b = parseInt(hex.slice(4, 6), 16);
        return Number.isNaN(r) ? null : [r, g, b];
      }
      return null;
    }
    const m = s.match(/rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)/i);
    if (m) {
      const r = Number(m[1]);
      const g = Number(m[2]);
      const b = Number(m[3]);
      return Number.isNaN(r) ? null : [r, g, b];
    }
    return null;
  }

  function isLightColor(color) {
    const rgb = parseColorRgb(color);
    if (!rgb) return st.mode !== 'dark';
    const lum = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
    return lum > 0.58;
  }

  function syncAccentContrast() {
    try {
      const root = document.documentElement;
      if (!root || typeof window.getComputedStyle !== 'function') return;
      const accent = window.getComputedStyle(root).getPropertyValue('--st-accent').trim();
      const rgb = parseColorRgb(accent);
      if (!rgb) {
        if (root.style && typeof root.style.removeProperty === 'function') {
          root.style.removeProperty('--st-accent-fg');
        }
        return;
      }
      const lum = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
      root.style.setProperty('--st-accent-fg', lum > 0.62 ? '#110D06' : '#FFFFFF');
    } catch (e) {}
  }

  function setMode(mode) {
    const want = mode === 'dark' ? 'dark' : 'light';
    const changed = st.mode !== want;
    st.mode = want;
    const root = document.documentElement;
    if (root.getAttribute('data-ag-theme-mode') !== want) root.setAttribute('data-ag-theme-mode', want);
    if (root.getAttribute('data-ag-page-type') !== 'plugin') root.setAttribute('data-ag-page-type', 'plugin');
    root.style.colorScheme = want;
    if (document.body) document.body.classList.toggle('dark', want === 'dark');
    syncAccentContrast();
    if (changed && st.themes.length > 0) {
      st.themesSig = '';
      renderGallery();
    }
  }

  function setThemePackStyle(css) {
    if (typeof css !== 'string') return;
    const root = document.documentElement;
    let styleEl = document.getElementById('ag-theme-pack');
    if (!styleEl && css) {
      styleEl = document.createElement('style');
      styleEl.id = 'ag-theme-pack';
      (document.head || root).appendChild(styleEl);
    }
    if (styleEl && styleEl.textContent !== css) {
      styleEl.textContent = css;
    }
  }

  function fetchStudioThemeCss(themeId, fallbackCss) {
    const id = typeof themeId === 'string' ? themeId.trim() : '';
    if (!id) {
      if (typeof fallbackCss === 'string') setThemePackStyle(fallbackCss);
      syncAccentContrast();
      return;
    }
    if (Object.prototype.hasOwnProperty.call(st.themeCssCache, id)) {
      setThemePackStyle(st.themeCssCache[id]);
      syncAccentContrast();
      return;
    }
    if (typeof fallbackCss === 'string' && fallbackCss) {
      setThemePackStyle(fallbackCss);
      syncAccentContrast();
    }
    if (typeof fetch !== 'function') {
      syncAccentContrast();
      return;
    }
    if (st.themeCssPendingId === id) {
      syncAccentContrast();
      return;
    }
    const seq = ++st.themeCssReqSeq;
    st.themeCssPendingId = id;
    const headers = { 'X-AgyTheme-UI': '1' };
    if (urlToken) {
      headers['x-sidecar-token'] = urlToken;
    }
    fetch('/api/themes/css?theme=' + encodeURIComponent(id) + '&scope=studio', {
      method: 'GET',
      credentials: 'same-origin',
      headers
    })
      .then((res) => {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.text();
      })
      .then((css) => {
        if (typeof css === 'string' && css.trim()) {
          st.themeCssCache[id] = css;
          if (seq !== st.themeCssReqSeq) return;
          if (st.activeTheme && st.activeTheme !== id) return;
          setThemePackStyle(css);
          syncAccentContrast();
        } else if (seq === st.themeCssReqSeq && typeof fallbackCss === 'string' && fallbackCss) {
          setThemePackStyle(fallbackCss);
          syncAccentContrast();
        }
      })
      .catch(() => {
        if (seq !== st.themeCssReqSeq) return;
        if (typeof fallbackCss === 'string' && fallbackCss) {
          setThemePackStyle(fallbackCss);
        }
        syncAccentContrast();
      })
      .finally(() => {
        if (st.themeCssPendingId === id) st.themeCssPendingId = '';
      });
  }

  function applyThemePack(d) {
    if (!d || typeof d !== 'object') return;
    const root = document.documentElement;
    if (root.getAttribute('data-ag-page-type') !== 'plugin') root.setAttribute('data-ag-page-type', 'plugin');
    if (d.mode === 'dark' || d.mode === 'light') {
      setMode(d.mode);
    }
    let nextTheme = st.activeTheme;
    if (typeof d.theme === 'string') {
      nextTheme = d.theme.trim();
      if (nextTheme) {
        if (root.getAttribute('data-ag-theme') !== nextTheme) root.setAttribute('data-ag-theme', nextTheme);
        if (st.activeTheme !== nextTheme) {
          st.activeTheme = nextTheme;
          syncGalleryActiveState();
        }
      } else {
        st.activeTheme = '';
        root.removeAttribute('data-ag-theme');
      }
    }
    const fallbackCss = typeof d.css === 'string' ? d.css : '';
    if (nextTheme) {
      fetchStudioThemeCss(nextTheme, fallbackCss);
    } else if (typeof d.css === 'string') {
      setThemePackStyle(d.css);
      syncAccentContrast();
    } else {
      syncAccentContrast();
    }
  }

  function clearConfirmTimers() {
    st.rollbackConfirm = false;
    if (st.rollbackTimer) {
      clearTimeout(st.rollbackTimer);
      st.rollbackTimer = 0;
    }
    st.relaunchConfirm = false;
    if (st.relaunchTimer) {
      clearTimeout(st.relaunchTimer);
      st.relaunchTimer = 0;
    }
  }

  function scheduleSafeRefresh() {
    Promise.resolve().then(() => {
      try {
        loadSettings();
      } catch (e) {}
      try {
        loadDoctor(false);
      } catch (e) {}
    });
  }

  // Synchronous, bulletproof, non-blocking tab switch
  function setTab(nextTab) {
    const tab = nextTab === 'settings' ? 'settings' : 'gallery';
    st.tab = tab;
    postToHost({ type: 'agytheme:tab-changed', tab });

    const tabBtns = document.querySelectorAll('.ag-st-tab[data-tab]');
    for (let i = 0; i < tabBtns.length; i++) {
      const btn = tabBtns[i];
      const on = btn.getAttribute('data-tab') === tab;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
      btn.tabIndex = on ? 0 : -1;
    }

    const galleryPanel = byId('ag-st-panel-gallery');
    const settingsPanel = byId('ag-st-panel-settings');
    const onGallery = tab === 'gallery';
    const onSettings = tab === 'settings';

    if (galleryPanel) {
      galleryPanel.hidden = !onGallery;
      galleryPanel.style.display = onGallery ? '' : 'none';
      galleryPanel.classList.toggle('is-active', onGallery);
    }
    if (settingsPanel) {
      settingsPanel.hidden = !onSettings;
      settingsPanel.style.display = onSettings ? '' : 'none';
      settingsPanel.classList.toggle('is-active', onSettings);
    }

    try {
      const scroller = byId('ag-st-scroll');
      if (scroller) scroller.scrollTop = 0;
    } catch (e) {}

    if (onSettings) {
      clearConfirmTimers();
      st.relaunchError = '';
      try {
        renderSettings();
      } catch (e) {}
      scheduleSafeRefresh();
    }
  }

  function setInlineNote(el, text, tone) {
    if (!el) return;
    const msg = String(text || '').trim();
    el.textContent = msg;
    el.hidden = !msg;
    el.className = 'ag-st-inline-note' + (tone === 'err' ? ' is-err' : tone === 'warn' ? ' is-warn' : '');
  }

  function buildSegmentRow(label, key, items) {
    const row = createEl('div', 'ag-st-row');
    const info = createEl('div', 'ag-st-row-info');
    info.appendChild(createEl('div', 'ag-st-row-label', label));

    const ctrl = createEl('div', 'ag-st-row-ctrl');
    const seg = createEl('div', 'ag-st-seg');
    seg.setAttribute('data-set-seg', key);
    for (let i = 0; i < items.length; i++) {
      const b = createEl('button', '', items[i].label);
      b.type = 'button';
      b.setAttribute('data-val', items[i].val);
      seg.appendChild(b);
    }
    ctrl.appendChild(seg);
    row.appendChild(info);
    row.appendChild(ctrl);
    return row;
  }

  function buildDom() {
    const app = createEl('div');
    app.id = 'ag-studio-app';

    // Top 52px gallery bar: Segmented capsule switcher on left, 返回 ghost button on right
    const topbar = createEl('header', 'ag-st-topbar');
    const topInner = createEl('div', 'ag-st-topbar-inner');

    const tabs = createEl('nav', 'ag-st-tabs');
    tabs.id = 'ag-st-tabs';
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'AgyTheme');

    const tabGallery = createEl('button', 'ag-st-tab');
    tabGallery.type = 'button';
    tabGallery.setAttribute('role', 'tab');
    tabGallery.setAttribute('data-tab', 'gallery');
    tabGallery.setAttribute('aria-controls', 'ag-st-panel-gallery');
    tabGallery.appendChild(createEl('span', '', '主题'));

    const tabSettings = createEl('button', 'ag-st-tab');
    tabSettings.type = 'button';
    tabSettings.setAttribute('role', 'tab');
    tabSettings.setAttribute('data-tab', 'settings');
    tabSettings.setAttribute('aria-controls', 'ag-st-panel-settings');
    tabSettings.appendChild(createEl('span', '', '设置'));
    const updDot = createEl('i', 'ag-st-tab-dot');
    updDot.id = 'ag-st-upd-dot';
    tabSettings.appendChild(updDot);

    tabs.appendChild(tabGallery);
    tabs.appendChild(tabSettings);

    const backBtn = createEl('button', 'ag-st-back');
    backBtn.id = 'ag-st-back-btn';
    backBtn.type = 'button';
    backBtn.innerHTML =
      '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M9.75 3.5L5.25 8l4.5 4.5"></path>' +
      '</svg>' +
      '<span>返回</span>';
    if (window.parent === window) {
      backBtn.hidden = true;
    }

    topInner.appendChild(tabs);
    topInner.appendChild(backBtn);
    topbar.appendChild(topInner);

    const scroller = createEl('div', 'ag-st-scroll');
    scroller.id = 'ag-st-scroll';

    const main = createEl('main', 'ag-st-main');

    // Panel 1: Theme Exhibition Catalogue
    const galleryPanel = createEl('section', 'ag-st-panel');
    galleryPanel.id = 'ag-st-panel-gallery';
    galleryPanel.setAttribute('role', 'tabpanel');
    galleryPanel.setAttribute('aria-label', '主题');

    const grid = createEl('div', 'ag-st-grid');
    grid.id = 'ag-st-grid';
    grid.appendChild(createEl('div', 'ag-st-empty', '载入中…'));
    galleryPanel.appendChild(grid);

    // Panel 2: Dieter Rams Control Panel Settings
    const settingsPanel = createEl('section', 'ag-st-panel');
    settingsPanel.id = 'ag-st-panel-settings';
    settingsPanel.setAttribute('role', 'tabpanel');
    settingsPanel.setAttribute('aria-label', '设置');

    const setGrid = createEl('div', 'ag-st-settings-grid');

    // Section: 显示
    const secDisplay = createEl('section', 'ag-st-sec ag-st-sec-display');
    secDisplay.appendChild(createEl('h2', 'ag-st-sec-title', '显示'));
    secDisplay.appendChild(
      buildSegmentRow('状态栏', 'telemetryLayout', [
        { val: 'compact', label: '精简' },
        { val: 'detailed', label: '详细' }
      ])
    );
    secDisplay.appendChild(
      buildSegmentRow('缓存口径', 'telemetryCacheMode', [
        { val: 'step', label: '本轮' },
        { val: 'session', label: '整场' }
      ])
    );
    setGrid.appendChild(secDisplay);

    // Section: 功能
    const secMods = createEl('section', 'ag-st-sec ag-st-sec-modules');
    secMods.appendChild(createEl('h2', 'ag-st-sec-title', '功能'));
    for (let i = 0; i < MODULE_ITEMS.length; i++) {
      const m = MODULE_ITEMS[i];
      const row = createEl('div', 'ag-st-row');
      const info = createEl('div', 'ag-st-row-info');
      const lbl = createEl('div', 'ag-st-row-label');
      lbl.appendChild(createEl('span', '', m.label));
      const tag = createEl('span', 'ag-st-uninstalled', '未安装');
      tag.setAttribute('data-mod-tag', m.key);
      tag.style.display = 'none';
      lbl.appendChild(tag);
      info.appendChild(lbl);

      const ctrl = createEl('div', 'ag-st-row-ctrl');
      ctrl.appendChild(createSwitch(m.label, '', m.key));

      row.appendChild(info);
      row.appendChild(ctrl);
      secMods.appendChild(row);
    }
    setGrid.appendChild(secMods);

    // Section: 系统
    const secSys = createEl('section', 'ag-st-sec ag-st-sec-system');
    secSys.appendChild(createEl('h2', 'ag-st-sec-title', '系统'));

    // 静默更新
    const autoRow = createEl('div', 'ag-st-row');
    const autoInfo = createEl('div', 'ag-st-row-info');
    autoInfo.appendChild(createEl('div', 'ag-st-row-label', '静默更新'));
    const autoCtrl = createEl('div', 'ag-st-row-ctrl');
    autoCtrl.appendChild(createSwitch('静默更新', 'ag-st-autoupd-sw', ''));
    autoRow.appendChild(autoInfo);
    autoRow.appendChild(autoCtrl);
    secSys.appendChild(autoRow);

    // 版本
    const verRow = createEl('div', 'ag-st-row');
    verRow.id = 'ag-st-upd-row';
    const verInfo = createEl('div', 'ag-st-row-info');
    const verLabel = createEl('div', 'ag-st-row-label');
    const verDot = createEl('i', 'ag-st-dot is-warn');
    verDot.id = 'ag-st-ver-dot';
    verDot.style.display = 'none';
    verLabel.appendChild(verDot);
    verLabel.appendChild(createEl('span', '', '版本'));
    const verNum = createEl('span', 'ag-st-ver', 'v--');
    verNum.id = 'ag-st-ver';
    verLabel.appendChild(verNum);
    const updNote = createEl('div', 'ag-st-inline-note');
    updNote.id = 'ag-st-upd-note';
    updNote.hidden = true;
    verInfo.appendChild(verLabel);
    verInfo.appendChild(updNote);

    const verCtrl = createEl('div', 'ag-st-row-ctrl');
    const rbBtn = createEl('button', 'ag-st-text-btn', '回滚');
    rbBtn.id = 'ag-st-rb-btn';
    rbBtn.type = 'button';
    rbBtn.style.display = 'none';
    const updBtn = createEl('button', 'ag-st-btn', '检查更新');
    updBtn.id = 'ag-st-upd-btn';
    updBtn.type = 'button';
    verCtrl.appendChild(rbBtn);
    verCtrl.appendChild(updBtn);

    const prog = createEl('div', 'ag-st-prog');
    prog.id = 'ag-st-prog';
    const progBar = createEl('i');
    progBar.id = 'ag-st-prog-bar';
    prog.appendChild(progBar);

    verRow.appendChild(verInfo);
    verRow.appendChild(verCtrl);
    verRow.appendChild(prog);
    secSys.appendChild(verRow);

    // 连接
    const docRow = createEl('div', 'ag-st-row');
    const docInfo = createEl('div', 'ag-st-row-info');
    const docLabel = createEl('div', 'ag-st-row-label');
    const docDot = createEl('i', 'ag-st-dot is-idle');
    docDot.id = 'ag-st-doc-dot';
    docLabel.appendChild(docDot);
    docLabel.appendChild(createEl('span', '', '连接'));
    const docNote = createEl('div', 'ag-st-inline-note');
    docNote.id = 'ag-st-doc-note';
    docNote.hidden = true;
    docInfo.appendChild(docLabel);
    docInfo.appendChild(docNote);

    const docCtrl = createEl('div', 'ag-st-row-ctrl');
    const docBtn = createEl('button', 'ag-st-text-btn', '重检');
    docBtn.id = 'ag-st-doc-btn';
    docBtn.type = 'button';
    const relaunchBtn = createEl('button', 'ag-st-btn is-primary', '重启连接');
    relaunchBtn.id = 'ag-st-relaunch-btn';
    relaunchBtn.type = 'button';
    relaunchBtn.style.display = 'none';
    docCtrl.appendChild(docBtn);
    docCtrl.appendChild(relaunchBtn);
    docRow.appendChild(docInfo);
    docRow.appendChild(docCtrl);
    secSys.appendChild(docRow);

    // 配置目录
    const dirRow = createEl('div', 'ag-st-row');
    const dirInfo = createEl('div', 'ag-st-row-info');
    dirInfo.appendChild(createEl('div', 'ag-st-row-label', '配置目录'));
    const dirCtrl = createEl('div', 'ag-st-row-ctrl');
    const dirBtn = createEl('button', 'ag-st-btn', '打开');
    dirBtn.id = 'ag-st-dir-btn';
    dirBtn.type = 'button';
    dirCtrl.appendChild(dirBtn);
    dirRow.appendChild(dirInfo);
    dirRow.appendChild(dirCtrl);
    secSys.appendChild(dirRow);

    setGrid.appendChild(secSys);
    settingsPanel.appendChild(setGrid);

    main.appendChild(galleryPanel);
    main.appendChild(settingsPanel);
    scroller.appendChild(main);

    const toast = createEl('div', 'ag-st-toast');
    toast.id = 'ag-st-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');

    app.appendChild(topbar);
    app.appendChild(scroller);
    app.appendChild(toast);
    document.body.appendChild(app);

    bindEvents();
  }

  // ============================================================
  // Museum-Grade Miniature Theme Artworks (Zero Single-Side Bars)
  // ============================================================

  function buildMiniSidebar(rows) {
    const side = createEl('div', 'ag-st-mini-side');
    for (let i = 0; i < rows.length; i++) {
      const r = createEl('div', 'ag-st-mini-row' + (rows[i].sel ? ' is-sel' : ''));
      const line = createEl('i');
      line.style.width = rows[i].w;
      r.appendChild(line);
      side.appendChild(r);
    }
    return side;
  }

  function buildTelemetryStrip(colors, heights, barRadius) {
    const strip = createEl('div', 'ag-st-tele');
    if (barRadius !== undefined) {
      strip.style.setProperty('--p-bar-radius', barRadius);
    }
    const barsWrap = createEl('div', 'ag-st-tele-bars');
    const hs = heights || [58, 88, 44, 72];
    for (let i = 0; i < 4; i++) {
      const bar = createEl('i', 'ag-st-tele-bar');
      const col = colors[i] || colors[0] || '#8C8C92';
      bar.style.height = (hs[i] || 60) + '%';
      bar.style.backgroundColor = col;
      bar.style.color = col;
      barsWrap.appendChild(bar);
    }
    strip.appendChild(barsWrap);
    strip.appendChild(createEl('span', 'ag-st-tele-rule'));
    return strip;
  }

  function buildWashiStage(dark) {
    const stage = createEl('div', 'ag-st-stage');
    stage.setAttribute('data-preview', 'washi');
    stage.setAttribute('aria-hidden', 'true');

    const p = dark
      ? {
          shell: '#151518',
          canvas: '#111113',
          well: '#151518',
          wellShadow: 'inset 0 1.5px 4px rgba(0, 0, 0, 0.72), 0 6px 14px -4px rgba(0, 0, 0, 0.65)',
          composer: '#1F1F24',
          deckBorder: 'rgba(250, 248, 245, 0.13)',
          deckShadow: 'inset 0 1px 0 rgba(255, 246, 232, 0.10)',
          ink: '#FAF8F5',
          inkSoft: 'rgba(250, 248, 245, 0.28)',
          inkMuted: 'rgba(171, 164, 154, 0.44)',
          accent: '#F25C3B',
          sendBg: 'linear-gradient(180deg, #FF7152 0%, #F25C3B 52%, #D44424 100%)',
          sendRing: 'rgba(255, 248, 236, 0.50)',
          gold: '#F2BE42',
          accentFg: '#FFFBF5',
          line: 'rgba(250, 248, 245, 0.095)',
          selBg: '#252429',
          selBorder: 'rgba(242, 190, 66, 0.30)',
          selShadow: 'inset 0 1px 0 rgba(255, 246, 232, 0.09), 0 2px 6px rgba(0, 0, 0, 0.46)',
          selInk: '#FAF8F5',
          teleRule: 'rgba(250, 248, 245, 0.15)',
          mtnFar: '#23232A',
          mtnNear: '#1A1A20',
          twig: '#4C4B54',
          blossom: '#F25C3B',
          stamen: '#F2BE42',
          bars: ['#4F8FF7', '#F2BE42', '#E87084', '#F25C3B']
        }
      : {
          shell: '#F5F0E6',
          canvas: '#FAF8F3',
          well: '#ECE6D9',
          wellShadow: 'inset 0 1.5px 3px rgba(48, 36, 24, 0.10), 0 4px 10px -3px rgba(48, 36, 24, 0.08)',
          composer: '#FFFFFF',
          deckBorder: 'rgba(48, 36, 24, 0.11)',
          deckShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.96)',
          ink: '#141210',
          inkSoft: 'rgba(20, 18, 16, 0.22)',
          inkMuted: 'rgba(102, 94, 84, 0.38)',
          accent: '#D93E1E',
          sendBg: 'linear-gradient(180deg, #EC5232 0%, #D93E1E 52%, #BC3014 100%)',
          sendRing: 'rgba(255, 248, 236, 0.52)',
          gold: '#C98A14',
          accentFg: '#FFFBF5',
          line: 'rgba(48, 36, 24, 0.10)',
          selBg: '#FFFFFF',
          selBorder: 'rgba(201, 138, 20, 0.30)',
          selShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.94), 0 1.5px 4px rgba(48, 36, 24, 0.07)',
          selInk: '#141210',
          teleRule: 'rgba(48, 36, 24, 0.15)',
          mtnFar: '#DED5C5',
          mtnNear: '#E9E1D3',
          twig: '#4F4236',
          blossom: '#D93E1E',
          stamen: '#C98A14',
          bars: ['#2B60C8', '#C98A14', '#C44560', '#D93E1E']
        };

    stage.style.setProperty('--p-shell', p.shell);
    stage.style.setProperty('--p-canvas', p.canvas);
    stage.style.setProperty('--p-well', p.well);
    stage.style.setProperty('--p-well-shadow', p.wellShadow);
    stage.style.setProperty('--p-composer', p.composer);
    stage.style.setProperty('--p-deck-border', p.deckBorder);
    stage.style.setProperty('--p-deck-shadow', p.deckShadow);
    stage.style.setProperty('--p-ink', p.ink);
    stage.style.setProperty('--p-ink-soft', p.inkSoft);
    stage.style.setProperty('--p-ink-muted', p.inkMuted);
    stage.style.setProperty('--p-accent', p.accent);
    stage.style.setProperty('--p-send-bg', p.sendBg);
    stage.style.setProperty('--p-send-ring', p.sendRing);
    stage.style.setProperty('--p-gold', p.gold);
    stage.style.setProperty('--p-accent-fg', p.accentFg);
    stage.style.setProperty('--p-line', p.line);
    stage.style.setProperty('--p-sel-bg', p.selBg);
    stage.style.setProperty('--p-sel-border', p.selBorder);
    stage.style.setProperty('--p-sel-shadow', p.selShadow);
    stage.style.setProperty('--p-sel-ink', p.selInk);
    stage.style.setProperty('--p-row-radius', '5px');
    stage.style.setProperty('--p-stroke-radius', '2px');
    stage.style.setProperty('--p-tele-rule', p.teleRule);

    const gid = dark ? 'wd' : 'wl';
    // Aman lacquer / warm porcelain ground: minimalist Song mountain horizon + gold ridge + subtle ink-plum twig cue
    const svg =
      '<svg class="ag-st-art-svg" viewBox="0 0 320 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' +
      '<defs>' +
      '<linearGradient id="ag-' + gid + '-m1" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="' + p.mtnFar + '" stop-opacity="' + (dark ? '0.82' : '0.68') + '"/>' +
      '<stop offset="100%" stop-color="' + p.canvas + '" stop-opacity="0"/>' +
      '</linearGradient>' +
      '<linearGradient id="ag-' + gid + '-m2" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="' + p.mtnNear + '" stop-opacity="' + (dark ? '0.92' : '0.74') + '"/>' +
      '<stop offset="100%" stop-color="' + p.canvas + '" stop-opacity="0"/>' +
      '</linearGradient>' +
      '<linearGradient id="ag-' + gid + '-gold" x1="0" y1="0" x2="1" y2="0">' +
      '<stop offset="0%" stop-color="' + p.gold + '" stop-opacity="0"/>' +
      '<stop offset="48%" stop-color="' + p.gold + '" stop-opacity="' + (dark ? '0.46' : '0.40') + '"/>' +
      '<stop offset="100%" stop-color="' + p.gold + '" stop-opacity="0.12"/>' +
      '</linearGradient>' +
      '</defs>' +
      '<path d="M80 140 C122 126 160 102 200 108 C236 113 272 92 320 102 L320 160 L80 160 Z" fill="url(#ag-' + gid + '-m1)"/>' +
      '<path d="M138 152 C182 134 224 120 262 126 C286 130 304 121 320 117 L320 164 L138 164 Z" fill="url(#ag-' + gid + '-m2)"/>' +
      '<path d="M104 134 C146 118 176 104 206 108 C242 113 276 94 318 102" fill="none" stroke="url(#ag-' + gid + '-gold)" stroke-width="0.95" stroke-linecap="round"/>' +
      '<path d="M320 20 C299 26 282 35 266 48 C258 54 249 58 238 61" fill="none" stroke="' + p.twig + '" stroke-opacity="' + (dark ? '0.86' : '0.62') + '" stroke-width="1.35" stroke-linecap="round"/>' +
      '<path d="M286 34 C279 25 273 20 264 16" fill="none" stroke="' + p.twig + '" stroke-opacity="' + (dark ? '0.72' : '0.52') + '" stroke-width="0.95" stroke-linecap="round"/>' +
      '<path d="M268 47 C264 56 260 62 253 67" fill="none" stroke="' + p.twig + '" stroke-opacity="' + (dark ? '0.68' : '0.48') + '" stroke-width="0.85" stroke-linecap="round"/>' +
      '<circle cx="277" cy="39" r="3.4" fill="' + p.blossom + '" fill-opacity="0.92"/>' +
      '<circle cx="277" cy="39" r="1.05" fill="' + p.stamen + '"/>' +
      '<circle cx="256" cy="54" r="2.8" fill="' + p.blossom + '" fill-opacity="0.88"/>' +
      '<circle cx="256" cy="54" r="0.9" fill="' + p.stamen + '"/>' +
      '<circle cx="265" cy="19" r="2.4" fill="' + p.blossom + '" fill-opacity="0.84"/>' +
      '<circle cx="265" cy="19" r="0.75" fill="' + p.stamen + '"/>' +
      '<circle cx="241" cy="60" r="1.5" fill="' + p.blossom + '" fill-opacity="0.72"/>' +
      '</svg>';

    stage.innerHTML = svg;

    const fg = createEl('div', 'ag-st-art-fg');
    const shell = createEl('div', 'ag-st-mini-shell');

    shell.appendChild(
      buildMiniSidebar([
        { w: '74%', sel: true },
        { w: '56%', sel: false },
        { w: '66%', sel: false },
        { w: '44%', sel: false }
      ])
    );

    const main = createEl('div', 'ag-st-mini-main');
    const compose = createEl('div', 'ag-st-washi-compose');
    const titleRow = createEl('div', 'ag-st-washi-title-row');
    titleRow.appendChild(createEl('span', 'ag-st-washi-chars', '宣墨'));
    titleRow.appendChild(createEl('span', 'ag-st-washi-seal', '印'));
    compose.appendChild(titleRow);
    compose.appendChild(createEl('div', 'ag-st-washi-rule'));
    main.appendChild(compose);

    const well = createEl('div', 'ag-st-washi-well');
    const slip = createEl('div', 'ag-st-washi-slip');
    slip.appendChild(createEl('span'));
    slip.appendChild(createEl('i'));
    well.appendChild(slip);
    main.appendChild(well);

    shell.appendChild(main);
    fg.appendChild(shell);
    fg.appendChild(buildTelemetryStrip(p.bars, [58, 86, 52, 74], '2px'));
    stage.appendChild(fg);
    return stage;
  }

  function buildEclipseStage(dark) {
    const stage = createEl('div', 'ag-st-stage');
    stage.setAttribute('data-preview', 'eclipse');
    stage.setAttribute('aria-hidden', 'true');

    const p = dark
      ? {
          shell: '#11141C',
          canvas: '#0C0E13',
          well: '#12161F',
          wellShadow: 'inset 0 1.5px 4px rgba(0, 0, 0, 0.76), 0 8px 18px -6px rgba(0, 0, 0, 0.76)',
          composer: '#1B212E',
          deckBorder: 'rgba(248, 250, 252, 0.13)',
          deckShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.12)',
          ink: '#F8FAFC',
          inkMuted: 'rgba(162, 172, 190, 0.44)',
          accent: '#F2C97D',
          sendBg: 'linear-gradient(180deg, #F8D89A 0%, #F2C97D 50%, #D9A84E 100%)',
          line: 'rgba(248, 250, 252, 0.09)',
          selBg: '#222938',
          selBorder: 'rgba(242, 201, 125, 0.30)',
          selShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.10), 0 2px 6px rgba(0, 0, 0, 0.46)',
          selInk: '#F8FAFC',
          teleRule: 'rgba(248, 250, 252, 0.14)',
          domeTop: '#07090E',
          domeOp: '0.86',
          tungsten: '#FFFDF8',
          champagne: '#F2C97D',
          sapphire: '#5B9CF6',
          tick: '#E2E7F0',
          bars: ['#4D94FF', '#F2C464', '#E2E8F0', '#F28444']
        }
      : {
          shell: '#F2F4F7',
          canvas: '#F8F9FB',
          well: '#E8ECF2',
          wellShadow: 'inset 0 1.5px 3px rgba(15, 18, 24, 0.09), 0 4px 10px -3px rgba(15, 18, 24, 0.08)',
          composer: '#FFFFFF',
          deckBorder: 'rgba(15, 18, 24, 0.11)',
          deckShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.96)',
          ink: '#0F1218',
          inkMuted: 'rgba(98, 107, 124, 0.38)',
          accent: '#C48A18',
          sendBg: 'linear-gradient(180deg, #D99E2C 0%, #C48A18 52%, #A67210 100%)',
          line: 'rgba(15, 18, 24, 0.095)',
          selBg: '#FFFFFF',
          selBorder: 'rgba(196, 138, 24, 0.30)',
          selShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.95), 0 1.5px 4px rgba(15, 18, 24, 0.07)',
          selInk: '#0F1218',
          teleRule: 'rgba(15, 18, 24, 0.14)',
          domeTop: '#E5E8EF',
          domeOp: '0.62',
          tungsten: '#FFFFFF',
          champagne: '#C48A18',
          sapphire: '#2563EB',
          tick: '#343A46',
          bars: ['#2563EB', '#C48A18', '#475569', '#DC6424']
        };

    stage.style.setProperty('--p-shell', p.shell);
    stage.style.setProperty('--p-canvas', p.canvas);
    stage.style.setProperty('--p-well', p.well);
    stage.style.setProperty('--p-well-shadow', p.wellShadow);
    stage.style.setProperty('--p-composer', p.composer);
    stage.style.setProperty('--p-deck-border', p.deckBorder);
    stage.style.setProperty('--p-deck-shadow', p.deckShadow);
    stage.style.setProperty('--p-ink', p.ink);
    stage.style.setProperty('--p-ink-muted', p.inkMuted);
    stage.style.setProperty('--p-accent', p.accent);
    stage.style.setProperty('--p-send-bg', p.sendBg);
    stage.style.setProperty('--p-line', p.line);
    stage.style.setProperty('--p-sel-bg', p.selBg);
    stage.style.setProperty('--p-sel-border', p.selBorder);
    stage.style.setProperty('--p-sel-shadow', p.selShadow);
    stage.style.setProperty('--p-sel-ink', p.selInk);
    stage.style.setProperty('--p-row-radius', '6px');
    stage.style.setProperty('--p-stroke-radius', '999px');
    stage.style.setProperty('--p-tele-rule', p.teleRule);

    const gid = dark ? 'ed' : 'el';
    let ticks = '';
    for (let x = 104; x <= 296; x += 16) {
      const isCenter = x === 200;
      const isMajor = x === 136 || x === 200 || x === 264;
      const y2 = isCenter ? 16 : isMajor ? 14 : 12;
      const stroke = isCenter ? p.champagne : p.tick;
      const op = isCenter ? (dark ? '0.62' : '0.58') : isMajor ? '0.24' : '0.14';
      ticks += '<line x1="' + x + '" y1="8" x2="' + x + '" y2="' + y2 + '" stroke="' + stroke + '" stroke-opacity="' + op + '" stroke-width="0.7"/>';
    }

    // Zeiss 3-band apochromatic curved HDR eclipse horizon arc (tungsten-white + warm champagne + sapphire-silver, ZERO blurry fog, ZERO purple/pink)
    const svg =
      '<svg class="ag-st-art-svg" viewBox="0 0 320 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' +
      '<defs>' +
      '<linearGradient id="ag-' + gid + '-dome" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="' + p.domeTop + '" stop-opacity="' + p.domeOp + '"/>' +
      '<stop offset="100%" stop-color="' + p.canvas + '" stop-opacity="0"/>' +
      '</linearGradient>' +
      '<linearGradient id="ag-' + gid + '-sap" x1="0" y1="0" x2="1" y2="0">' +
      '<stop offset="0%" stop-color="' + p.sapphire + '" stop-opacity="0"/>' +
      '<stop offset="28%" stop-color="' + p.sapphire + '" stop-opacity="' + (dark ? '0.52' : '0.44') + '"/>' +
      '<stop offset="50%" stop-color="' + p.sapphire + '" stop-opacity="' + (dark ? '0.92' : '0.82') + '"/>' +
      '<stop offset="72%" stop-color="' + p.sapphire + '" stop-opacity="' + (dark ? '0.52' : '0.44') + '"/>' +
      '<stop offset="100%" stop-color="' + p.sapphire + '" stop-opacity="0"/>' +
      '</linearGradient>' +
      '<linearGradient id="ag-' + gid + '-chm" x1="0" y1="0" x2="1" y2="0">' +
      '<stop offset="0%" stop-color="' + p.champagne + '" stop-opacity="0"/>' +
      '<stop offset="26%" stop-color="' + p.champagne + '" stop-opacity="' + (dark ? '0.58' : '0.52') + '"/>' +
      '<stop offset="50%" stop-color="' + p.champagne + '" stop-opacity="0.98"/>' +
      '<stop offset="74%" stop-color="' + p.champagne + '" stop-opacity="' + (dark ? '0.58' : '0.52') + '"/>' +
      '<stop offset="100%" stop-color="' + p.champagne + '" stop-opacity="0"/>' +
      '</linearGradient>' +
      '<linearGradient id="ag-' + gid + '-tun" x1="0" y1="0" x2="1" y2="0">' +
      '<stop offset="0%" stop-color="' + p.tungsten + '" stop-opacity="0"/>' +
      '<stop offset="30%" stop-color="' + p.tungsten + '" stop-opacity="' + (dark ? '0.68' : '0.60') + '"/>' +
      '<stop offset="50%" stop-color="' + p.tungsten + '" stop-opacity="1"/>' +
      '<stop offset="70%" stop-color="' + p.tungsten + '" stop-opacity="' + (dark ? '0.68' : '0.60') + '"/>' +
      '<stop offset="100%" stop-color="' + p.tungsten + '" stop-opacity="0"/>' +
      '</linearGradient>' +
      '</defs>' +
      ticks +
      '<path d="M80 120.4 Q200 52.6 320 120.4 L320 162 L80 162 Z" fill="url(#ag-' + gid + '-dome)"/>' +
      '<path d="M82 116.4 Q200 47.4 318 116.4" fill="none" stroke="url(#ag-' + gid + '-sap)" stroke-opacity="' + (dark ? '0.24' : '0.18') + '" stroke-width="4.2" stroke-linecap="round"/>' +
      '<path d="M84 117.2 Q200 48.6 316 117.2" fill="none" stroke="url(#ag-' + gid + '-sap)" stroke-width="1.6" stroke-linecap="round"/>' +
      '<path d="M86 119.8 Q200 51.8 314 119.8" fill="none" stroke="url(#ag-' + gid + '-chm)" stroke-width="1.15" stroke-linecap="round"/>' +
      '<path d="M84 118.4 Q200 50.0 316 118.4" fill="none" stroke="url(#ag-' + gid + '-tun)" stroke-width="1.4" stroke-linecap="round"/>' +
      '<path d="M165.2 87.28 Q200 81.12 234.8 87.28" fill="none" stroke="' + p.tungsten + '" stroke-opacity="' + (dark ? '0.96' : '0.88') + '" stroke-width="1.9" stroke-linecap="round"/>' +
      '</svg>';

    stage.innerHTML = svg;

    const fg = createEl('div', 'ag-st-art-fg');
    const shell = createEl('div', 'ag-st-mini-shell');

    shell.appendChild(
      buildMiniSidebar([
        { w: '72%', sel: true },
        { w: '54%', sel: false },
        { w: '64%', sel: false },
        { w: '46%', sel: false }
      ])
    );

    const main = createEl('div', 'ag-st-mini-main');
    main.appendChild(createEl('div'));
    const well = createEl('div', 'ag-st-eclipse-well');
    const prism = createEl('div', 'ag-st-eclipse-prism');
    prism.appendChild(createEl('span'));
    prism.appendChild(createEl('i'));
    well.appendChild(prism);
    main.appendChild(well);

    shell.appendChild(main);
    fg.appendChild(shell);
    fg.appendChild(buildTelemetryStrip(p.bars, [50, 68, 82, 92], '2px'));
    stage.appendChild(fg);
    return stage;
  }

  function buildMonolithStage(dark) {
    const stage = createEl('div', 'ag-st-stage');
    stage.setAttribute('data-preview', 'monolith');
    stage.setAttribute('aria-hidden', 'true');

    const p = dark
      ? {
          shell: '#11151E',
          canvas: '#0C0E14',
          well: '#111520',
          wellShadow: 'inset 0 1.5px 4px rgba(0, 0, 0, 0.74), 0 8px 18px -6px rgba(0, 0, 0, 0.74)',
          composer: '#1C2232',
          deckBorder: 'rgba(245, 191, 62, 0.26)',
          deckShadow: 'inset 0 1px 0 rgba(250, 240, 216, 0.12)',
          ink: '#F8FAFC',
          inkMuted: 'rgba(162, 172, 194, 0.46)',
          gilt: '#F5BF3E',
          giltFrame: 'rgba(245, 191, 62, 0.30)',
          signal: '#F25547',
          sendBg: 'linear-gradient(160deg, #FF6C5E 0%, #F25547 52%, #D6392B 100%)',
          line: 'rgba(246, 226, 184, 0.105)',
          lineStrong: 'rgba(245, 191, 62, 0.36)',
          selBg: '#22293B',
          selBorder: 'rgba(245, 191, 62, 0.34)',
          selShadow: 'inset 0 1px 0 rgba(250, 240, 216, 0.11), 0 2px 6px rgba(0, 0, 0, 0.46)',
          selInk: '#F8FAFC',
          teleRule: 'rgba(246, 226, 184, 0.16)',
          washBlue: '#254C9E',
          washGold: '#F5BF3E',
          washWarm: '#F25547',
          ultraDeep: '#1C3985',
          ultra: '#4E94FF',
          gold: '#F5BF3E',
          goldHi: '#FDE69E',
          red: '#F25547',
          violet: '#9D8BF9',
          sienna: '#F28C38',
          cream: '#FFFDF8',
          bars: ['#4E94FF', '#F5BF3E', '#9D8BF9', '#F25547']
        }
      : {
          shell: '#F4F0E8',
          canvas: '#FAF8F4',
          well: '#ECE7DC',
          wellShadow: 'inset 0 1.5px 3px rgba(38, 32, 22, 0.10), 0 4px 10px -3px rgba(38, 32, 22, 0.08)',
          composer: '#FFFFFF',
          deckBorder: 'rgba(212, 139, 18, 0.28)',
          deckShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.96)',
          ink: '#111318',
          inkMuted: 'rgba(88, 96, 114, 0.40)',
          gilt: '#D48B12',
          giltFrame: 'rgba(212, 139, 18, 0.30)',
          signal: '#D93629',
          sendBg: 'linear-gradient(160deg, #EC4C3F 0%, #D93629 52%, #BC281C 100%)',
          line: 'rgba(38, 32, 22, 0.105)',
          lineStrong: 'rgba(212, 139, 18, 0.34)',
          selBg: '#FFFFFF',
          selBorder: 'rgba(212, 139, 18, 0.32)',
          selShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.94), 0 1.5px 4px rgba(38, 32, 22, 0.07)',
          selInk: '#111318',
          teleRule: 'rgba(38, 32, 22, 0.15)',
          washBlue: '#79ACE6',
          washGold: '#F2C15A',
          washWarm: '#E69B84',
          ultraDeep: '#1D4ED8',
          ultra: '#2563EB',
          gold: '#D48B12',
          goldHi: '#F5C760',
          red: '#D93629',
          violet: '#6D50E8',
          sienna: '#D96B16',
          cream: '#FFFDF8',
          bars: ['#2563EB', '#D48B12', '#6D50E8', '#D93629']
        };

    stage.style.setProperty('--p-shell', p.shell);
    stage.style.setProperty('--p-canvas', p.canvas);
    stage.style.setProperty('--p-well', p.well);
    stage.style.setProperty('--p-well-shadow', p.wellShadow);
    stage.style.setProperty('--p-composer', p.composer);
    stage.style.setProperty('--p-deck-border', p.deckBorder);
    stage.style.setProperty('--p-deck-shadow', p.deckShadow);
    stage.style.setProperty('--p-ink', p.ink);
    stage.style.setProperty('--p-ink-muted', p.inkMuted);
    stage.style.setProperty('--p-gilt', p.gilt);
    stage.style.setProperty('--p-gilt-frame', p.giltFrame);
    stage.style.setProperty('--p-signal', p.signal);
    stage.style.setProperty('--p-send-bg', p.sendBg);
    stage.style.setProperty('--p-line', p.line);
    stage.style.setProperty('--p-line-strong', p.lineStrong);
    stage.style.setProperty('--p-sel-bg', p.selBg);
    stage.style.setProperty('--p-sel-border', p.selBorder);
    stage.style.setProperty('--p-sel-shadow', p.selShadow);
    stage.style.setProperty('--p-sel-ink', p.selInk);
    stage.style.setProperty('--p-row-radius', '5px');
    stage.style.setProperty('--p-stroke-radius', '2px');
    stage.style.setProperty('--p-tele-rule', p.teleRule);

    const gid = dark ? 'md' : 'ml';
    const op = dark ? 0.90 : 0.82;
    const hiOp = dark ? 0.50 : 0.68;

    // Musée d'Orsay wet underpainting imprimatura washes + overlapping curved impasto oil ribbons (pure radial gradients & crisp vector strokes)
    const svg =
      '<svg class="ag-st-art-svg" viewBox="0 0 320 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' +
      '<defs>' +
      '<radialGradient id="ag-' + gid + '-wb" cx="0.72" cy="0.28" r="0.52">' +
      '<stop offset="0%" stop-color="' + p.washGold + '" stop-opacity="' + (dark ? '0.32' : '0.30') + '"/>' +
      '<stop offset="48%" stop-color="' + p.washBlue + '" stop-opacity="' + (dark ? '0.36' : '0.24') + '"/>' +
      '<stop offset="100%" stop-color="' + p.canvas + '" stop-opacity="0"/>' +
      '</radialGradient>' +
      '<radialGradient id="ag-' + gid + '-ww" cx="0.82" cy="0.62" r="0.44">' +
      '<stop offset="0%" stop-color="' + p.washWarm + '" stop-opacity="' + (dark ? '0.22' : '0.20') + '"/>' +
      '<stop offset="56%" stop-color="' + p.washBlue + '" stop-opacity="' + (dark ? '0.20' : '0.14') + '"/>' +
      '<stop offset="100%" stop-color="' + p.canvas + '" stop-opacity="0"/>' +
      '</radialGradient>' +
      '</defs>' +
      '<rect x="80" y="0" width="240" height="200" fill="url(#ag-' + gid + '-wb)"/>' +
      '<rect x="80" y="0" width="240" height="200" fill="url(#ag-' + gid + '-ww)"/>' +
      '<rect x="88" y="8" width="224" height="184" rx="5" fill="none" stroke="' + p.gilt + '" stroke-opacity="' + (dark ? '0.22' : '0.24') + '" stroke-width="0.8"/>' +
      '<rect x="91" y="11" width="218" height="178" rx="3.5" fill="none" stroke="' + p.gilt + '" stroke-opacity="' + (dark ? '0.09' : '0.11') + '" stroke-width="0.6"/>' +
      // Broad wet imprimatura celestial sweep
      '<path d="M156 42 C192 16 242 20 278 44 C294 55 304 61 314 57" fill="none" stroke="' + p.ultraDeep + '" stroke-opacity="' + (dark ? '0.62' : '0.26') + '" stroke-width="18" stroke-linecap="round"/>' +
      // Ribbon 1: Sweeping Ultramarine impasto current
      '<path d="M168 44 C198 24 240 27 272 48 C286 58 298 61 308 55" fill="none" stroke="' + p.ultra + '" stroke-opacity="' + op + '" stroke-width="9.5" stroke-linecap="round"/>' +
      '<path d="M174 41 C202 24 238 27 268 46" fill="none" stroke="' + p.cream + '" stroke-opacity="' + (hiOp * 0.58) + '" stroke-width="1.35" stroke-linecap="round"/>' +
      // Ribbon 2: Cobalt Violet counter-arc
      '<path d="M190 64 C218 46 256 48 286 68 C295 74 303 77 310 74" fill="none" stroke="' + p.violet + '" stroke-opacity="' + (op * 0.88) + '" stroke-width="8" stroke-linecap="round"/>' +
      '<path d="M196 61 C222 46 254 48 282 65" fill="none" stroke="' + p.cream + '" stroke-opacity="' + (hiOp * 0.52) + '" stroke-width="1.15" stroke-linecap="round"/>' +
      // Ribbon 3: Luminous Cadmium Gold celestial swirl
      '<path d="M158 84 C192 66 234 66 268 85 C284 94 298 96 310 89" fill="none" stroke="' + p.gold + '" stroke-opacity="0.94" stroke-width="9.2" stroke-linecap="round"/>' +
      '<path d="M165 81 C195 66 232 67 264 83" fill="none" stroke="' + p.goldHi + '" stroke-opacity="0.88" stroke-width="2.8" stroke-linecap="round"/>' +
      '<path d="M170 79 C197 66 229 67 258 80" fill="none" stroke="' + p.cream + '" stroke-opacity="' + hiOp + '" stroke-width="1.2" stroke-linecap="round"/>' +
      // Ribbon 4: Bold Alizarin Crimson + Burnt Sienna twilight horizon stroke
      '<path d="M206 102 C234 93 264 95 294 107" fill="none" stroke="' + p.sienna + '" stroke-opacity="0.72" stroke-width="8.5" stroke-linecap="round"/>' +
      '<path d="M212 101 C238 93 266 95 292 106" fill="none" stroke="' + p.red + '" stroke-opacity="0.94" stroke-width="6.2" stroke-linecap="round"/>' +
      '<path d="M218 99 C240 93 264 94 286 103" fill="none" stroke="' + p.cream + '" stroke-opacity="' + (hiOp * 0.68) + '" stroke-width="1.1" stroke-linecap="round"/>' +
      // Shimmering Impressionist horizontal reflections
      '<path d="M174 118 Q202 114 230 118" fill="none" stroke="' + p.ultra + '" stroke-opacity="' + (dark ? '0.64' : '0.50') + '" stroke-width="4.4" stroke-linecap="round"/>' +
      '<path d="M234 122 Q262 119 290 123" fill="none" stroke="' + p.gold + '" stroke-opacity="' + (dark ? '0.74' : '0.58') + '" stroke-width="4" stroke-linecap="round"/>' +
      '<path d="M198 132 Q226 129 254 133" fill="none" stroke="' + p.violet + '" stroke-opacity="' + (dark ? '0.54' : '0.42') + '" stroke-width="3.2" stroke-linecap="round"/>' +
      '</svg>';

    stage.innerHTML = svg;

    const fg = createEl('div', 'ag-st-art-fg');
    const shell = createEl('div', 'ag-st-mini-shell');

    shell.appendChild(
      buildMiniSidebar([
        { w: '72%', sel: true },
        { w: '56%', sel: false },
        { w: '66%', sel: false },
        { w: '46%', sel: false }
      ])
    );

    const main = createEl('div', 'ag-st-mini-main');
    const plaque = createEl('div', 'ag-st-mono-plaque');
    plaque.appendChild(createEl('span', 'ag-st-mono-title', '印象'));
    plaque.appendChild(createEl('i', 'ag-st-mono-datum'));
    main.appendChild(plaque);

    const well = createEl('div', 'ag-st-mono-well');
    const draft = createEl('div', 'ag-st-mono-draft');
    draft.appendChild(createEl('span'));
    draft.appendChild(createEl('i'));
    well.appendChild(draft);
    main.appendChild(well);

    shell.appendChild(main);
    fg.appendChild(shell);
    fg.appendChild(buildTelemetryStrip(p.bars, [74, 92, 60, 78], '2px'));
    stage.appendChild(fg);
    return stage;
  }

  function buildClassicStage(t, dark) {
    const isClassic = !t || t.id === 'classic';
    const stage = createEl('div', 'ag-st-stage');
    stage.setAttribute('data-preview', isClassic ? 'classic' : 'custom');
    stage.setAttribute('aria-hidden', 'true');

    const rawSwatches = t && t.swatches && Array.isArray(t.swatches[dark ? 'dark' : 'light']) ? t.swatches[dark ? 'dark' : 'light'] : [];
    const fallback = dark
      ? ['#141416', '#1B1B1E', '#242428', '#4C8DFF']
      : ['#F3F4F6', '#FAFAFA', '#FFFFFF', '#2B7FFF'];

    const shell = isClassic ? fallback[0] : rawSwatches[0] || fallback[0];
    const canvas = isClassic ? fallback[1] : rawSwatches[1] || fallback[1];
    const composer = isClassic ? fallback[2] : rawSwatches[2] || fallback[2];
    const accent = isClassic
      ? fallback[3]
      : (t && t.accent && t.accent[dark ? 'dark' : 'light']) || rawSwatches[3] || fallback[3];
    const lightCanvas = isLightColor(canvas);

    stage.style.setProperty('--p-shell', shell);
    stage.style.setProperty('--p-canvas', canvas);
    stage.style.setProperty('--p-composer', composer);
    stage.style.setProperty('--p-accent', accent);
    stage.style.setProperty('--p-send', isClassic ? (lightCanvas ? '#1C1E22' : '#ECEEF2') : accent);
    stage.style.setProperty('--p-ink', lightCanvas ? '#111214' : '#F2F3F5');
    stage.style.setProperty('--p-ink-muted', lightCanvas ? 'rgba(17, 18, 20, 0.28)' : 'rgba(242, 243, 245, 0.30)');
    stage.style.setProperty('--p-line', lightCanvas ? 'rgba(17, 18, 20, 0.085)' : 'rgba(255, 255, 255, 0.085)');
    stage.style.setProperty('--p-tele-rule', lightCanvas ? 'rgba(17, 18, 20, 0.13)' : 'rgba(255, 255, 255, 0.14)');
    stage.style.setProperty(
      '--p-sel-bg',
      lightCanvas
        ? 'linear-gradient(180deg, #FFFFFF 0%, #F1F3F6 56%, #E7E9EE 100%)'
        : 'linear-gradient(180deg, #2C2C32 0%, #25252A 54%, #202025 100%)'
    );
    stage.style.setProperty(
      '--p-sel-border',
      lightCanvas ? 'rgba(17, 18, 20, 0.11)' : 'rgba(255, 255, 255, 0.12)'
    );
    stage.style.setProperty(
      '--p-sel-shadow',
      lightCanvas
        ? 'inset 0 1px 0 rgba(255, 255, 255, 0.92), 0 1px 3px rgba(0, 0, 0, 0.05)'
        : 'inset 0 1px 0 rgba(255, 255, 255, 0.10), 0 2px 5px rgba(0, 0, 0, 0.36)'
    );
    stage.style.setProperty(
      '--p-deck-shadow',
      lightCanvas
        ? 'inset 0 1px 0 rgba(255, 255, 255, 0.94), 0 3px 10px rgba(0, 0, 0, 0.06)'
        : 'inset 0 1px 0 rgba(255, 255, 255, 0.10), 0 4px 12px rgba(0, 0, 0, 0.34)'
    );
    stage.style.setProperty('--p-sel-ink', lightCanvas ? '#111214' : '#F6F7F9');
    stage.style.setProperty('--p-row-radius', '5px');
    stage.style.setProperty('--p-stroke-radius', '999px');

    const bars = lightCanvas
      ? ['rgba(17, 18, 20, 0.18)', 'rgba(17, 18, 20, 0.36)', 'rgba(17, 18, 20, 0.60)', accent]
      : ['rgba(242, 243, 245, 0.24)', 'rgba(242, 243, 245, 0.44)', 'rgba(242, 243, 245, 0.68)', accent];

    const fg = createEl('div', 'ag-st-art-fg');
    const shellEl = createEl('div', 'ag-st-mini-shell');

    shellEl.appendChild(
      buildMiniSidebar([
        { w: '74%', sel: true },
        { w: '56%', sel: false },
        { w: '68%', sel: false },
        { w: '48%', sel: false }
      ])
    );

    const main = createEl('div', 'ag-st-mini-main');
    const prose = createEl('div', 'ag-st-cls-prose');
    prose.appendChild(createEl('span'));
    prose.appendChild(createEl('span'));
    prose.appendChild(createEl('span'));
    main.appendChild(prose);

    const island = createEl('div', 'ag-st-cls-island');
    island.appendChild(createEl('span'));
    island.appendChild(createEl('i'));
    main.appendChild(island);

    shellEl.appendChild(main);
    fg.appendChild(shellEl);
    fg.appendChild(buildTelemetryStrip(bars, [52, 74, 88, 66], '2px'));
    stage.appendChild(fg);
    return stage;
  }

  function renderArtworkStage(t) {
    const id = String((t && t.id) || 'classic');
    const dark = st.mode === 'dark';
    if (id === 'washi') return buildWashiStage(dark);
    if (id === 'eclipse') return buildEclipseStage(dark);
    if (id === 'monolith') return buildMonolithStage(dark);
    return buildClassicStage(t, dark);
  }

  function renderThemeCard(t) {
    const id = String(t.id || '');
    const active = id !== '' && id === st.activeTheme;
    const displayName = (t && typeof t.name === 'string' && t.name.trim()) || THEME_FALLBACK_NAMES[id] || id;

    const card = createEl('button', 'ag-st-card' + (active ? ' is-active' : ''));
    card.type = 'button';
    card.setAttribute('data-theme-id', id);
    card.setAttribute('data-active', active ? 'true' : 'false');
    card.setAttribute('aria-pressed', active ? 'true' : 'false');

    card.appendChild(renderArtworkStage(t));

    // Museum placard footer: dynamic theme name from /api/themes left + quiet closed active badge right
    const foot = createEl('div', 'ag-st-card-foot');
    foot.appendChild(createEl('span', 'ag-st-card-name', displayName));
    const activeBadge = createEl('span', 'ag-st-card-active');
    activeBadge.appendChild(createEl('i'));
    activeBadge.appendChild(createEl('span', '', '当前'));
    foot.appendChild(activeBadge);

    card.appendChild(foot);
    card.addEventListener('click', () => selectTheme(id));
    return card;
  }

  function renderGallery() {
    const grid = byId('ag-st-grid');
    if (!grid) return;
    grid.textContent = '';
    if (!Array.isArray(st.themes) || st.themes.length === 0) {
      grid.appendChild(createEl('div', 'ag-st-empty', '暂无主题'));
      return;
    }
    const sorted = st.themes.slice().sort((a, b) => (Number(a.order) || 99) - (Number(b.order) || 99));
    for (let i = 0; i < sorted.length; i++) {
      grid.appendChild(renderThemeCard(sorted[i]));
    }
  }

  function syncGalleryActiveState() {
    const cards = document.querySelectorAll('.ag-st-card[data-theme-id]');
    for (let i = 0; i < cards.length; i++) {
      const card = cards[i];
      const on = card.getAttribute('data-theme-id') === st.activeTheme;
      card.classList.toggle('is-active', on);
      card.setAttribute('data-active', on ? 'true' : 'false');
      card.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  function selectTheme(id) {
    if (!id) return;
    st.activeTheme = id;
    if (document.documentElement) {
      document.documentElement.setAttribute('data-ag-theme', id);
    }
    syncGalleryActiveState();
    fetchStudioThemeCss(id, '');
    postToHost({ type: 'agytheme:select-theme', theme: id });

    const seq = ++st.themeReqSeq;
    apiFetch('/api/settings', 'POST', { theme: id })
      .then((data) => {
        if (seq !== st.themeReqSeq) return;
        applySettingsData(data, true);
      })
      .catch((err) => {
        if (seq !== st.themeReqSeq) return;
        showToast((err && err.message) || '保存失败', true);
      });
  }

  // ============================================================
  // Settings Rendering (Silent by Default, Inline Feedback Only When Active/Warning)
  // ============================================================

  function renderUpdateSection() {
    const s = st.settings;
    const u = (s && s.update) || {};
    const cur = fmtVer(u.currentVersion || (s && s.version) || '');
    const latest = fmtVer(u.latestVersion || '');
    const phase = u.phase || 'idle';
    const busy = phase === 'downloading' || phase === 'verifying' || phase === 'installing' || phase === 'restarting';
    const avail = Boolean(u.updateAvailable && u.latestVersion);

    const tabDot = byId('ag-st-upd-dot');
    if (tabDot) tabDot.classList.toggle('is-on', avail && phase !== 'done');

    const verDot = byId('ag-st-ver-dot');
    const verEl = byId('ag-st-ver');
    const noteEl = byId('ag-st-upd-note');
    const btn = byId('ag-st-upd-btn');
    const progEl = byId('ag-st-prog');
    const barEl = byId('ag-st-prog-bar');
    if (!verEl || !btn || !noteEl) return;

    if (busy) {
      if (verDot) verDot.style.display = 'inline-block';
      verEl.textContent = avail ? cur + ' → ' + latest : cur;
      setInlineNote(noteEl, u.message || '正在更新…', '');
      btn.className = 'ag-st-btn is-primary';
      btn.disabled = true;
      btn.textContent = phase === 'downloading' ? '下载中…' : phase === 'restarting' ? '重启中…' : '安装中…';
      if (progEl && barEl) {
        progEl.classList.add('is-on');
        barEl.style.width = Math.max(6, Math.min(100, Number(u.percent) || 12)) + '%';
      }
      return;
    }

    if (progEl && barEl) {
      progEl.classList.remove('is-on');
      barEl.style.width = '0%';
    }

    if (avail) {
      if (verDot) verDot.style.display = 'inline-block';
      verEl.textContent = cur + ' → ' + latest;
      setInlineNote(noteEl, u.releaseNote || '发现新版本', 'warn');
      btn.className = 'ag-st-btn is-primary';
      btn.disabled = false;
      btn.textContent = '立即更新';
      return;
    }

    if (verDot) verDot.style.display = 'none';
    verEl.textContent = cur;
    btn.className = 'ag-st-btn';
    btn.disabled = phase === 'checking';
    btn.textContent = phase === 'checking' ? '检查中…' : '检查更新';

    if (u.error) {
      setInlineNote(noteEl, u.error, 'err');
    } else if (phase === 'done') {
      setInlineNote(noteEl, u.message || '已更新', '');
    } else if (st.userCheckedUpdate && u.checkStatus === 'no_release') {
      setInlineNote(noteEl, '暂无发布版本', '');
    } else if (st.userCheckedUpdate && u.checkStatus === 'up_to_date') {
      setInlineNote(noteEl, '已是最新', '');
    } else {
      setInlineNote(noteEl, '', '');
    }
  }

  function renderSettings() {
    renderUpdateSection();
    const s = st.settings;
    if (s) {
      const cfg = s.config || {};
      const feats = s.installedFeatures || {};

      document.querySelectorAll('[data-set-seg]').forEach((seg) => {
        const key = seg.getAttribute('data-set-seg');
        const cur = cfg[key];
        seg.querySelectorAll('button[data-val]').forEach((b) => {
          const on = b.getAttribute('data-val') === cur;
          b.classList.toggle('is-on', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
      });

      for (let i = 0; i < MODULE_ITEMS.length; i++) {
        const item = MODULE_ITEMS[i];
        const sw = document.querySelector('[data-set-mod="' + item.key + '"]');
        if (!sw) continue;
        const installed = !item.feature || feats[item.feature] !== false;
        const modVal =
          cfg.modules && Object.prototype.hasOwnProperty.call(cfg.modules, item.key)
            ? Boolean(cfg.modules[item.key])
            : installed;
        const on = installed && modVal;
        sw.classList.toggle('is-on', on);
        sw.setAttribute('aria-checked', on ? 'true' : 'false');
        sw.disabled = !installed;
        const tag = document.querySelector('[data-mod-tag="' + item.key + '"]');
        if (tag) tag.style.display = installed ? 'none' : 'inline';
      }

      const autoSw = byId('ag-st-autoupd-sw');
      if (autoSw) {
        const on = Boolean(cfg.autoUpdate);
        autoSw.classList.toggle('is-on', on);
        autoSw.setAttribute('aria-checked', on ? 'true' : 'false');
      }

      const rbBtn = byId('ag-st-rb-btn');
      if (rbBtn) {
        const show = Boolean(s.rollbackAvailable);
        rbBtn.style.display = show ? 'inline-flex' : 'none';
        rbBtn.classList.toggle('is-confirm', st.rollbackConfirm);
        rbBtn.textContent = st.rollbackConfirm ? '确认回滚？' : '回滚';
      }
    }

    const docDot = byId('ag-st-doc-dot');
    const docNote = byId('ag-st-doc-note');
    const relaunchBtn = byId('ag-st-relaunch-btn');
    if (docDot && docNote && relaunchBtn) {
      const doc = st.doctor;
      const disconnected = Boolean(doc && doc.cdpReachable === false);
      if (!doc) {
        docDot.className = 'ag-st-dot is-idle';
        setInlineNote(docNote, st.userCheckedDoctor ? '检测中…' : '', '');
        relaunchBtn.style.display = 'none';
      } else if (disconnected) {
        docDot.className = 'ag-st-dot is-warn';
        relaunchBtn.style.display = 'inline-flex';
        if (st.relaunching) {
          setInlineNote(docNote, '正在重启连接…', '');
          relaunchBtn.textContent = '重启中…';
          relaunchBtn.className = 'ag-st-btn';
          relaunchBtn.disabled = true;
        } else if (st.relaunchConfirm) {
          setInlineNote(docNote, st.relaunchError || '有活跃对话，再次点击强制重启', 'warn');
          relaunchBtn.textContent = '确认重启？';
          relaunchBtn.className = 'ag-st-btn is-warn';
          relaunchBtn.disabled = false;
        } else if (doc.pendingRelaunch) {
          setInlineNote(docNote, st.relaunchError || '对话空闲后自动重连', 'warn');
          relaunchBtn.textContent = '立即重启';
          relaunchBtn.className = 'ag-st-btn is-primary';
          relaunchBtn.disabled = false;
        } else {
          setInlineNote(docNote, st.relaunchError || '连接未就绪', st.relaunchError ? 'err' : 'warn');
          relaunchBtn.textContent = '重启连接';
          relaunchBtn.className = 'ag-st-btn is-primary';
          relaunchBtn.disabled = false;
        }
      } else if (doc.ok) {
        docDot.className = 'ag-st-dot';
        relaunchBtn.style.display = 'none';
        setInlineNote(docNote, st.userCheckedDoctor ? '已连接' : '', '');
      } else {
        docDot.className = 'ag-st-dot is-warn';
        relaunchBtn.style.display = 'none';
        const rawSummary = String(doc.summary || '').trim();
        const cleanSummary = !rawSummary || /\bCDP\b/i.test(rawSummary) ? '连接异常' : rawSummary;
        setInlineNote(docNote, cleanSummary, 'err');
      }
    }
  }

  function themesSignature(list) {
    if (!Array.isArray(list) || list.length === 0) return '';
    return st.mode + '|' + list.map((t) => [t.id, t.name, t.order].join(':')).join(';');
  }

  function applySettingsData(data, keepActiveTheme) {
    if (!data || typeof data !== 'object') return;
    st.settings = data;
    if (Array.isArray(data.themes)) {
      st.themes = data.themes;
    }
    const cfgTheme = data.config && typeof data.config.theme === 'string' ? data.config.theme.trim() : '';
    if (!keepActiveTheme && cfgTheme && !st.activeTheme) {
      st.activeTheme = cfgTheme;
    } else if (!keepActiveTheme && cfgTheme && document.documentElement.getAttribute('data-ag-theme') === cfgTheme) {
      st.activeTheme = cfgTheme;
    } else if (!st.activeTheme && st.themes.length > 0) {
      st.activeTheme = String(st.themes[0].id || '');
    }
    if (st.activeTheme) {
      if (!document.documentElement.getAttribute('data-ag-theme')) {
        document.documentElement.setAttribute('data-ag-theme', st.activeTheme);
      }
      fetchStudioThemeCss(st.activeTheme, '');
    }
    const nextSig = themesSignature(st.themes);
    if (nextSig !== st.themesSig) {
      st.themesSig = nextSig;
      renderGallery();
    } else {
      syncGalleryActiveState();
    }
    renderSettings();
    const phase = data.update && data.update.phase;
    if (phase === 'downloading' || phase === 'verifying' || phase === 'installing' || phase === 'restarting') {
      startUpdatePoll();
    }
  }

  function loadThemesFallback() {
    return apiFetch('/api/themes', 'GET')
      .then((td) => {
        if (td && Array.isArray(td.themes) && td.themes.length > 0) {
          st.themes = td.themes;
          if (!st.activeTheme && typeof td.active === 'string') st.activeTheme = td.active;
          if (st.activeTheme) {
            if (!document.documentElement.getAttribute('data-ag-theme')) {
              document.documentElement.setAttribute('data-ag-theme', st.activeTheme);
            }
            fetchStudioThemeCss(st.activeTheme, '');
          }
          st.themesSig = themesSignature(st.themes);
          renderGallery();
          return true;
        }
        return false;
      })
      .catch(() => false);
  }

  function loadSettings() {
    if (st.settingsInFlight) return Promise.resolve();
    st.settingsInFlight = true;
    return apiFetch('/api/settings', 'GET')
      .then((data) => {
        applySettingsData(data, false);
        if (!Array.isArray(st.themes) || st.themes.length === 0) {
          return loadThemesFallback();
        }
      })
      .catch((err) => {
        if (!err || !err.status || err.status === 403) {
          requestHostReconnect();
        }
        return loadThemesFallback().then((ok) => {
          if (ok) return;
          const grid = byId('ag-st-grid');
          if (grid && st.themes.length === 0) {
            grid.textContent = '';
            grid.appendChild(createEl('div', 'ag-st-empty', '未连接到本地服务'));
          }
        });
      })
      .finally(() => {
        st.settingsInFlight = false;
      });
  }

  function loadDoctor(fromUser) {
    if (fromUser) {
      st.userCheckedDoctor = true;
      if (st.doctorCheckNoticeTimer) {
        clearTimeout(st.doctorCheckNoticeTimer);
        st.doctorCheckNoticeTimer = 0;
      }
      const docNote = byId('ag-st-doc-note');
      setInlineNote(docNote, '检测中…', '');
      if (st.doctor && !st.doctor.ok && st.doctor.cdpReachable !== false) {
        requestHostReconnect();
      }
    }
    if (st.doctorInFlight) return Promise.resolve();
    st.doctorInFlight = true;
    return apiFetch('/api/doctor', 'GET')
      .then((data) => {
        st.doctor = data;
        renderSettings();
        if (fromUser && data && data.ok && data.cdpReachable !== false) {
          st.doctorCheckNoticeTimer = setTimeout(() => {
            st.userCheckedDoctor = false;
            st.doctorCheckNoticeTimer = 0;
            renderSettings();
          }, 2200);
        }
      })
      .catch((err) => {
        if (!err || !err.status || err.status === 403) {
          requestHostReconnect();
        }
        const summary =
          err && err.status === 403
            ? '本地服务认证已过期，正在重连…'
            : err && err.code === 'TIMEOUT'
            ? '本地服务响应超时'
            : '本地服务连接中断';
        st.doctor = { ok: false, summary };
        renderSettings();
      })
      .finally(() => {
        st.doctorInFlight = false;
      });
  }

  function saveSettingsPatch(patch) {
    return apiFetch('/api/settings', 'POST', patch)
      .then((data) => {
        applySettingsData(data, true);
      })
      .catch((err) => {
        showToast((err && err.message) || '保存失败', true);
      });
  }

  function startUpdatePoll() {
    if (st.pollTimer) return;
    st.pollTimer = setInterval(() => {
      apiFetch('/api/update/status', 'GET')
        .then((u) => {
          if (!st.settings) st.settings = {};
          st.settings.update = u;
          if (u.currentVersion) st.settings.version = u.currentVersion;
          renderUpdateSection();
          if (u.phase === 'done' || u.phase === 'error' || u.phase === 'idle') {
            clearInterval(st.pollTimer);
            st.pollTimer = 0;
            if (u.phase === 'done') setTimeout(() => loadSettings(), 2200);
          }
        })
        .catch(() => {});
    }, 300);
  }

  function resetRollbackConfirm() {
    st.rollbackConfirm = false;
    if (st.rollbackTimer) {
      clearTimeout(st.rollbackTimer);
      st.rollbackTimer = 0;
    }
    renderSettings();
  }

  function resetRelaunchConfirm() {
    st.relaunchConfirm = false;
    if (st.relaunchTimer) {
      clearTimeout(st.relaunchTimer);
      st.relaunchTimer = 0;
    }
  }

  function bindEvents() {
    const tabBtns = document.querySelectorAll('.ag-st-tab[data-tab]');
    for (let i = 0; i < tabBtns.length; i++) {
      tabBtns[i].addEventListener('click', (e) => {
        const target =
          (e.currentTarget && e.currentTarget.getAttribute && e.currentTarget) ||
          (e.target && e.target.closest ? e.target.closest('.ag-st-tab[data-tab]') : null);
        if (!target) return;
        setTab(target.getAttribute('data-tab'));
      });
    }

    const tabsEl = byId('ag-st-tabs');
    if (tabsEl) {
      tabsEl.addEventListener('keydown', (e) => {
        const list = Array.prototype.slice.call(tabsEl.querySelectorAll('.ag-st-tab[data-tab]'));
        if (list.length === 0) return;
        const current = e.target && e.target.closest ? e.target.closest('.ag-st-tab[data-tab]') : null;
        const idx = current ? list.indexOf(current) : 0;
        let nextIdx = -1;
        if (e.key === 'ArrowRight') nextIdx = (idx + 1) % list.length;
        else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + list.length) % list.length;
        else if (e.key === 'Home') nextIdx = 0;
        else if (e.key === 'End') nextIdx = list.length - 1;
        else if ((e.key === 'Enter' || e.key === ' ') && current) {
          e.preventDefault();
          setTab(current.getAttribute('data-tab'));
          return;
        }
        if (nextIdx >= 0 && list[nextIdx]) {
          e.preventDefault();
          list[nextIdx].focus();
          setTab(list[nextIdx].getAttribute('data-tab'));
        }
      });
    }

    const backBtn = byId('ag-st-back-btn');
    if (backBtn) {
      backBtn.addEventListener('click', () => postToHost({ type: 'agytheme:close-studio' }));
    }

    document.querySelectorAll('[data-set-seg]').forEach((seg) => {
      const key = seg.getAttribute('data-set-seg');
      seg.addEventListener('click', (e) => {
        const b = e.target && e.target.closest ? e.target.closest('button[data-val]') : null;
        if (!b) return;
        const val = b.getAttribute('data-val');
        const patch = {};
        patch[key] = val;
        saveSettingsPatch(patch);
      });
    });

    document.querySelectorAll('[data-set-mod]').forEach((sw) => {
      sw.addEventListener('click', () => {
        if (sw.disabled) return;
        const key = sw.getAttribute('data-set-mod');
        const cur = sw.classList.contains('is-on');
        const modules = {};
        modules[key] = !cur;
        saveSettingsPatch({ modules });
      });
    });

    const autoSw = byId('ag-st-autoupd-sw');
    if (autoSw) {
      autoSw.addEventListener('click', () => {
        const cur = Boolean(st.settings && st.settings.config && st.settings.config.autoUpdate);
        saveSettingsPatch({ autoUpdate: !cur });
      });
    }

    const updBtn = byId('ag-st-upd-btn');
    if (updBtn) {
      updBtn.addEventListener('click', () => {
        st.userCheckedUpdate = true;
        const u = (st.settings && st.settings.update) || {};
        if (u.updateAvailable && u.latestVersion) {
          apiFetch('/api/update/apply', 'POST')
            .then((next) => {
              if (!st.settings) st.settings = {};
              st.settings.update = next;
              renderUpdateSection();
              startUpdatePoll();
            })
            .catch((err) => {
              if (!st.settings) st.settings = {};
              st.settings.update = Object.assign({}, u, { phase: 'error', error: err.message });
              renderUpdateSection();
            });
          return;
        }
        if (!st.settings) st.settings = {};
        st.settings.update = Object.assign({}, u, { phase: 'checking', error: '' });
        renderUpdateSection();
        apiFetch('/api/update/check', 'POST', undefined, 25000)
          .then((next) => {
            st.settings.update = next;
            renderUpdateSection();
            const phase = next && next.phase;
            if (phase === 'downloading' || phase === 'verifying' || phase === 'installing' || phase === 'restarting') {
              startUpdatePoll();
            }
          })
          .catch((err) => {
            st.settings.update = Object.assign({}, u, { phase: 'idle', error: err.message });
            renderUpdateSection();
          });
      });
    }

    const rbBtn = byId('ag-st-rb-btn');
    if (rbBtn) {
      rbBtn.addEventListener('click', () => {
        if (!st.rollbackConfirm) {
          st.rollbackConfirm = true;
          renderSettings();
          st.rollbackTimer = setTimeout(() => resetRollbackConfirm(), 3500);
          return;
        }
        resetRollbackConfirm();
        rbBtn.textContent = '回滚中…';
        apiFetch('/api/rollback', 'POST')
          .then(() => {
            if (st.settings) {
              st.settings.update = Object.assign({}, st.settings.update, { phase: 'done', updateAvailable: false });
            }
            renderSettings();
            setTimeout(() => loadSettings(), 2000);
          })
          .catch((err) => {
            showToast((err && err.message) || '回滚失败', true);
            renderSettings();
          });
      });
    }

    const docBtn = byId('ag-st-doc-btn');
    if (docBtn) {
      docBtn.addEventListener('click', () => loadDoctor(true));
    }

    const relaunchBtn = byId('ag-st-relaunch-btn');
    if (relaunchBtn) {
      relaunchBtn.addEventListener('click', () => {
        if (st.relaunching) return;
        const force = st.relaunchConfirm;
        resetRelaunchConfirm();
        st.relaunching = true;
        st.relaunchError = '';
        renderSettings();
        apiFetch('/api/relaunch', 'POST', force ? { force: true } : {})
          .then(() => {
            setTimeout(() => {
              st.relaunching = false;
              loadDoctor(false);
            }, 8000);
          })
          .catch((err) => {
            st.relaunching = false;
            if (err && err.data && err.data.busy) {
              st.relaunchConfirm = true;
              st.relaunchError = err.message || '';
              renderSettings();
              st.relaunchTimer = setTimeout(() => {
                resetRelaunchConfirm();
                renderSettings();
              }, 4500);
              return;
            }
            st.relaunchError = (err && err.message) || '重启失败';
            renderSettings();
          });
      });
    }

    const dirBtn = byId('ag-st-dir-btn');
    if (dirBtn) {
      dirBtn.addEventListener('click', () => {
        apiFetch('/api/open-dir', 'POST')
          .then(() => showToast('已打开目录', false))
          .catch((err) => showToast((err && err.message) || '打开失败', true));
      });
    }
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window.parent || e.source === window) return;
    const d = e.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'agytheme:theme') {
      applyThemePack(d);
    } else if (d.type === 'agytheme:navigate') {
      setTab(d.tab);
    } else if (d.type === 'theme-change') {
      const p = d.payload && typeof d.payload === 'object' ? d.payload : d;
      const name = String(p.themeType || p.theme || '');
      if (name) setMode(/dark/i.test(name) ? 'dark' : 'light');
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && window.parent && window.parent !== window) {
      postToHost({ type: 'agytheme:close-studio' });
    }
  });

  setMode(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  buildDom();
  setTab(initialTab);
  postToHost({ type: 'agytheme:ready', page: 'studio' });
  loadSettings();
  loadDoctor(false);
