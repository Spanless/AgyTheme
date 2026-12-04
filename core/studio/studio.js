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
    galleryDirty: false,
    settings: null,
    doctor: null,
    themeReqSeq: 0,
    themeCssCache: Object.create(null),
    themeCssReqSeq: 0,
    themeCssPendingId: '',
    settingsInFlight: false,
    doctorInFlight: false,
    lastSettingsAt: 0,
    lastDoctorAt: 0,
    accentRaf: 0,
    pollInFlight: false,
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
    washi: '宣墨',
    eclipse: '星空',
    monolith: '画册',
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

  const dom = {
    tabBtns: [],
    galleryPanel: null,
    settingsPanel: null,
    scroller: null,
    grid: null,
    segRows: [],
    modSwByKey: Object.create(null),
    modTagByKey: Object.create(null),
    dynSw: null,
    autoSw: null,
    rbBtn: null,
    updDot: null,
    verDot: null,
    verEl: null,
    updNote: null,
    updBtn: null,
    progEl: null,
    progBar: null,
    docDot: null,
    docNote: null,
    relaunchBtn: null,
    toastEl: null
  };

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
      const fg = lum > 0.62 ? '#110D06' : '#FFFFFF';
      if (root.style.getPropertyValue('--st-accent-fg') !== fg) {
        root.style.setProperty('--st-accent-fg', fg);
      }
    } catch (e) {}
  }

  function scheduleAccentContrast() {
    if (typeof requestAnimationFrame !== 'function') {
      syncAccentContrast();
      return;
    }
    if (st.accentRaf) return;
    st.accentRaf = requestAnimationFrame(() => {
      st.accentRaf = 0;
      syncAccentContrast();
    });
  }

  function setMode(mode) {
    const want = mode === 'dark' ? 'dark' : 'light';
    const changed = st.mode !== want;
    st.mode = want;
    const root = document.documentElement;
    if (root.getAttribute('data-ag-theme-mode') !== want) root.setAttribute('data-ag-theme-mode', want);
    if (root.getAttribute('data-ag-page-type') !== 'plugin') root.setAttribute('data-ag-page-type', 'plugin');
    if (root.style.colorScheme !== want) root.style.colorScheme = want;
    if (document.body) document.body.classList.toggle('dark', want === 'dark');
    scheduleAccentContrast();
    if (changed && st.themes.length > 0) {
      st.themesSig = '';
      if (document.hidden || st.tab !== 'gallery') {
        st.galleryDirty = true;
      } else {
        st.galleryDirty = false;
        renderGallery();
      }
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
      scheduleAccentContrast();
      return;
    }
    if (Object.prototype.hasOwnProperty.call(st.themeCssCache, id)) {
      setThemePackStyle(st.themeCssCache[id]);
      scheduleAccentContrast();
      return;
    }
    if (typeof fallbackCss === 'string' && fallbackCss) {
      setThemePackStyle(fallbackCss);
      scheduleAccentContrast();
    }
    if (typeof fetch !== 'function') {
      scheduleAccentContrast();
      return;
    }
    if (st.themeCssPendingId === id) {
      scheduleAccentContrast();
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
          scheduleAccentContrast();
        } else if (seq === st.themeCssReqSeq && typeof fallbackCss === 'string' && fallbackCss) {
          setThemePackStyle(fallbackCss);
          scheduleAccentContrast();
        }
      })
      .catch(() => {
        if (seq !== st.themeCssReqSeq) return;
        if (typeof fallbackCss === 'string' && fallbackCss) {
          setThemePackStyle(fallbackCss);
        }
        scheduleAccentContrast();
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
      scheduleAccentContrast();
    } else {
      scheduleAccentContrast();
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
      const now = Date.now();
      if (!st.settings || now - st.lastSettingsAt > 3000) {
        try {
          loadSettings();
        } catch (e) {}
      }
      if (!st.doctor || now - st.lastDoctorAt > 3000) {
        try {
          loadDoctor(false);
        } catch (e) {}
      }
    });
  }

  // Synchronous, bulletproof, non-blocking tab switch
  function setTab(nextTab) {
    const tab = nextTab === 'settings' ? 'settings' : 'gallery';
    st.tab = tab;
    postToHost({ type: 'agytheme:tab-changed', tab });

    const tabBtns = dom.tabBtns.length ? dom.tabBtns : document.querySelectorAll('.ag-st-tab[data-tab]');
    for (let i = 0; i < tabBtns.length; i++) {
      const btn = tabBtns[i];
      const on = btn.getAttribute('data-tab') === tab;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
      btn.tabIndex = on ? 0 : -1;
    }

    const galleryPanel = dom.galleryPanel || byId('ag-st-panel-gallery');
    const settingsPanel = dom.settingsPanel || byId('ag-st-panel-settings');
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
      const scroller = dom.scroller || byId('ag-st-scroll');
      if (scroller) scroller.scrollTop = 0;
    } catch (e) {}

    if (onGallery && st.galleryDirty && !document.hidden) {
      st.galleryDirty = false;
      try {
        renderGallery();
      } catch (e) {}
    }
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
    const dynRow = createEl('div', 'ag-st-row');
    const dynInfo = createEl('div', 'ag-st-row-info');
    dynInfo.appendChild(createEl('div', 'ag-st-row-label', '动态背景'));
    const dynCtrl = createEl('div', 'ag-st-row-ctrl');
    dynCtrl.appendChild(createSwitch('动态背景', 'ag-st-dynbg-sw', ''));
    dynRow.appendChild(dynInfo);
    dynRow.appendChild(dynCtrl);
    secDisplay.appendChild(dynRow);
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

    dom.tabBtns = [tabGallery, tabSettings];
    dom.galleryPanel = galleryPanel;
    dom.settingsPanel = settingsPanel;
    dom.scroller = scroller;
    dom.grid = grid;
    dom.segRows = [];
    document.querySelectorAll('[data-set-seg]').forEach((seg) => {
      dom.segRows.push({
        key: seg.getAttribute('data-set-seg'),
        el: seg,
        buttons: Array.prototype.slice.call(seg.querySelectorAll('button[data-val]'))
      });
    });
    for (let i = 0; i < MODULE_ITEMS.length; i++) {
      const k = MODULE_ITEMS[i].key;
      dom.modSwByKey[k] = document.querySelector('[data-set-mod="' + k + '"]');
      dom.modTagByKey[k] = document.querySelector('[data-mod-tag="' + k + '"]');
    }
    dom.dynSw = byId('ag-st-dynbg-sw');
    dom.autoSw = byId('ag-st-autoupd-sw');
    dom.rbBtn = rbBtn;
    dom.updDot = updDot;
    dom.verDot = verDot;
    dom.verEl = verNum;
    dom.updNote = updNote;
    dom.updBtn = updBtn;
    dom.progEl = prog;
    dom.progBar = progBar;
    dom.docDot = docDot;
    dom.docNote = docNote;
    dom.relaunchBtn = relaunchBtn;
    dom.toastEl = toast;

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

  function buildMiniComposerTop() {
    const top = createEl('div', 'ag-st-mini-top');
    top.appendChild(createEl('i'));
    return top;
  }

  function buildWashiStage(dark) {
    const stage = createEl('div', 'ag-st-stage');
    stage.setAttribute('data-preview', 'washi');
    stage.setAttribute('aria-hidden', 'true');

    // R9 4-level Washi tonal color-block palette (0 cyan/green)
    const p = dark
      ? {
          shell: '#0C0C0E',
          canvas: '#141417',
          composerTop: '#151419',
          composer: '#1C1B20',
          composerShadow: '0 6px 16px -4px rgba(0, 0, 0, 0.56), 0 1px 3px rgba(0, 0, 0, 0.34)',
          ink: '#FAF8F5',
          inkSoft: 'rgba(250, 248, 245, 0.28)',
          inkMuted: 'rgba(166, 159, 149, 0.48)',
          accent: '#F25C3B',
          sendBg: '#F25C3B',
          gold: '#F2BE42',
          accentFg: '#FFFBF5',
          selBg: '#292220',
          selInk: '#FAF8F5',
          teleRule: 'rgba(250, 248, 245, 0.14)',
          mtnFar: '#222127',
          mtnNear: '#1A191F',
          twig: '#4F4B52',
          blossom: '#F25C3B',
          stamen: '#F2BE42',
          bars: ['#4F8FF7', '#F2BE42', '#E87084', '#F25C3B']
        }
      : {
          shell: '#ECE6DA',
          canvas: '#FAF7F0',
          composerTop: '#F3EDE2',
          composer: '#FFFFFF',
          composerShadow: '0 4px 12px -3px rgba(22, 20, 18, 0.09), 0 1px 2px rgba(22, 20, 18, 0.05)',
          ink: '#161412',
          inkSoft: 'rgba(22, 20, 18, 0.22)',
          inkMuted: 'rgba(102, 94, 84, 0.42)',
          accent: '#D93E1E',
          sendBg: '#D93E1E',
          gold: '#C98A14',
          accentFg: '#FFFBF5',
          selBg: '#E4DAC6',
          selInk: '#161412',
          teleRule: 'rgba(22, 20, 18, 0.14)',
          mtnFar: '#DFD6C5',
          mtnNear: '#EBE3D4',
          twig: '#524538',
          blossom: '#D93E1E',
          stamen: '#C98A14',
          bars: ['#2B60C8', '#C98A14', '#C44560', '#D93E1E']
        };

    stage.style.setProperty('--p-shell', p.shell);
    stage.style.setProperty('--p-canvas', p.canvas);
    stage.style.setProperty('--p-composer-top', p.composerTop);
    stage.style.setProperty('--p-composer', p.composer);
    stage.style.setProperty('--p-composer-shadow', p.composerShadow);
    stage.style.setProperty('--p-ink', p.ink);
    stage.style.setProperty('--p-ink-soft', p.inkSoft);
    stage.style.setProperty('--p-ink-muted', p.inkMuted);
    stage.style.setProperty('--p-accent', p.accent);
    stage.style.setProperty('--p-send-bg', p.sendBg);
    stage.style.setProperty('--p-gold', p.gold);
    stage.style.setProperty('--p-accent-fg', p.accentFg);
    stage.style.setProperty('--p-sel-bg', p.selBg);
    stage.style.setProperty('--p-sel-ink', p.selInk);
    stage.style.setProperty('--p-row-radius', '5px');
    stage.style.setProperty('--p-stroke-radius', '2px');
    stage.style.setProperty('--p-tele-rule', p.teleRule);

    const gid = dark ? 'wd' : 'wl';
    // Pine-soot / Xuan paper ground: minimalist Song mountain horizon + gold ridge + ink-plum twig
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
    well.appendChild(buildMiniComposerTop());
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

    // R10 4-level Pure Cosmic Black & Optical Neutral Alabaster Eclipse palette (0% blue cast)
    const p = dark
      ? {
          shell: '#000000',
          canvas: '#070709',
          composerTop: '#0B0B0E',
          composer: '#111114',
          composerShadow: '0 8px 20px -4px rgba(0, 0, 0, 0.82), 0 1px 3px rgba(0, 0, 0, 0.56)',
          ink: '#F5F5F7',
          inkMuted: 'rgba(132, 134, 146, 0.52)',
          accent: '#F5C451',
          sendBg: '#F5C451',
          sendShadow: '0 0 8px -1px rgba(245, 196, 81, 0.48)',
          selBg: '#1C1C22',
          selInk: '#F5F5F7',
          teleRule: 'rgba(245, 245, 247, 0.14)',
          coronaLine:
            'linear-gradient(90deg, transparent 0%, rgba(88, 196, 220, 0.42) 15%, rgba(200, 122, 232, 0.56) 35%, rgba(247, 185, 85, 0.92) 56%, rgba(255, 253, 245, 0.98) 62%, rgba(217, 104, 168, 0.48) 82%, transparent 100%)',
          amber: '#F7B955',
          rose: '#D968A8',
          violet: '#C87AE8',
          cyan: '#58C4DC',
          flare: '#FFFDF5',
          starWhite: '#FFFFFF',
          bars: ['#6E6A85', '#7CC6DC', '#F5C451', '#E8857A']
        }
      : {
          shell: '#ECECEF',
          canvas: '#F9F9FA',
          composerTop: '#EFEFF2',
          composer: '#FFFFFF',
          composerShadow: '0 4px 12px -3px rgba(13, 13, 16, 0.10), 0 1px 2px rgba(13, 13, 16, 0.05)',
          ink: '#0D0D10',
          inkMuted: 'rgba(110, 112, 122, 0.44)',
          accent: '#9A48B8',
          sendBg: '#141418',
          sendShadow: '0 1px 3px rgba(13, 13, 16, 0.28)',
          selBg: '#E3E3E8',
          selInk: '#0D0D10',
          teleRule: 'rgba(13, 13, 16, 0.14)',
          coronaLine:
            'linear-gradient(90deg, transparent 0%, rgba(30, 136, 168, 0.48) 14%, rgba(154, 72, 184, 0.62) 36%, rgba(201, 138, 24, 0.88) 58%, rgba(247, 185, 85, 0.92) 64%, rgba(217, 104, 168, 0.52) 84%, transparent 100%)',
          amber: '#F7B955',
          rose: '#D968A8',
          violet: '#9A48B8',
          cyan: '#58C4DC',
          flare: '#FFFDF5',
          starWhite: '#262730',
          bars: ['#7B7890', '#2882A0', '#C98A18', '#C86048']
        };

    stage.style.setProperty('--p-shell', p.shell);
    stage.style.setProperty('--p-canvas', p.canvas);
    stage.style.setProperty('--p-composer-top', p.composerTop);
    stage.style.setProperty('--p-composer', p.composer);
    stage.style.setProperty('--p-composer-shadow', p.composerShadow);
    stage.style.setProperty('--p-ink', p.ink);
    stage.style.setProperty('--p-ink-muted', p.inkMuted);
    stage.style.setProperty('--p-accent', p.accent);
    stage.style.setProperty('--p-send-bg', p.sendBg);
    stage.style.setProperty('--p-send-shadow', p.sendShadow);
    stage.style.setProperty('--p-sel-bg', p.selBg);
    stage.style.setProperty('--p-sel-ink', p.selInk);
    stage.style.setProperty('--p-row-radius', '6px');
    stage.style.setProperty('--p-stroke-radius', '999px');
    stage.style.setProperty('--p-tele-rule', p.teleRule);
    stage.style.setProperty('--p-corona-line', p.coronaLine);

    const gid = dark ? 'ed' : 'el';
    const starPalette = {
      w: p.starWhite,
      a: dark ? p.amber : '#C98A18',
      r: dark ? p.rose : '#9A48B8',
      c: dark ? p.cyan : '#1E88A8'
    };

    // Crisp cosmic starfield dots [x, y, r, tint, darkOpacity, isHero] — clear of the eclipse disc (202, 74, r=27)
    const starDefs = [
      [96, 18, 0.85, 'w', 0.88, false],
      [112, 34, 0.60, 'c', 0.72, false],
      [128, 15, 0.70, 'a', 0.78, false],
      [144, 42, 1.05, 'w', 0.94, true],
      [158, 22, 0.65, 'r', 0.74, false],
      [102, 54, 0.55, 'w', 0.62, false],
      [134, 62, 0.65, 'c', 0.68, false],
      [164, 48, 0.55, 'w', 0.60, false],
      [92, 84, 0.75, 'a', 0.76, false],
      [116, 98, 0.60, 'w', 0.66, false],
      [148, 92, 0.70, 'r', 0.72, false],
      [104, 122, 0.80, 'c', 0.78, false],
      [136, 134, 0.60, 'w', 0.58, false],
      [160, 124, 0.75, 'a', 0.68, false],
      [182, 16, 0.65, 'c', 0.72, false],
      [206, 11, 0.80, 'w', 0.84, false],
      [232, 20, 0.65, 'a', 0.74, false],
      [252, 32, 0.70, 'r', 0.76, false],
      [274, 18, 0.95, 'w', 0.92, true],
      [294, 34, 0.65, 'c', 0.76, false],
      [308, 16, 0.60, 'w', 0.68, false],
      [266, 52, 0.60, 'a', 0.70, false],
      [288, 58, 0.75, 'w', 0.78, false],
      [306, 48, 0.55, 'r', 0.64, false],
      [254, 86, 0.65, 'c', 0.70, false],
      [278, 82, 0.70, 'r', 0.76, false],
      [302, 78, 0.85, 'w', 0.84, false],
      [268, 108, 0.90, 'a', 0.86, true],
      [294, 104, 0.60, 'w', 0.66, false],
      [310, 122, 0.70, 'c', 0.72, false],
      [246, 128, 0.55, 'w', 0.58, false],
      [194, 134, 0.65, 'r', 0.62, false]
    ];

    let starsSvg = '';
    for (let i = 0; i < starDefs.length; i++) {
      const s = starDefs[i];
      const col = starPalette[s[3]] || p.starWhite;
      const op = dark ? s[4] : Number((s[4] * 0.44).toFixed(2));
      if (s[5]) {
        starsSvg +=
          '<circle cx="' +
          s[0] +
          '" cy="' +
          s[1] +
          '" r="' +
          (s[2] * 2.5).toFixed(2) +
          '" fill="' +
          col +
          '" fill-opacity="' +
          (dark ? '0.18' : '0.12') +
          '"/>';
      }
      starsSvg +=
        '<circle cx="' + s[0] + '" cy="' + s[1] + '" r="' + s[2] + '" fill="' + col + '" fill-opacity="' + op + '"/>';
    }

    const cx = 202;
    const cy = 74;
    const fx = 224.4;
    const fy = 58.9;

    // Pure #000000 cosmic starfield + Total Solar Eclipse (#000000 core) + Multi-Spectral Diamond-Ring Chromatic Corona Halo
    const svg =
      '<svg class="ag-st-art-svg" viewBox="0 0 320 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' +
      '<defs>' +
      '<linearGradient id="ag-' + gid + '-sky" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="' + (dark ? '#000000' : '#F4F4F7') + '" stop-opacity="' + (dark ? '1' : '0.55') + '"/>' +
      '<stop offset="76%" stop-color="' + (dark ? '#000000' : '#F9F9FA') + '" stop-opacity="' + (dark ? '1' : '0.15') + '"/>' +
      '<stop offset="100%" stop-color="' + p.canvas + '" stop-opacity="' + (dark ? '1' : '0') + '"/>' +
      '</linearGradient>' +
      '<radialGradient id="ag-' + gid + '-cor-c" cx="0.5" cy="0.5" r="0.5">' +
      '<stop offset="32%" stop-color="' + p.cyan + '" stop-opacity="' + (dark ? '0.46' : '0.32') + '"/>' +
      '<stop offset="64%" stop-color="' + p.cyan + '" stop-opacity="' + (dark ? '0.16' : '0.11') + '"/>' +
      '<stop offset="100%" stop-color="' + p.cyan + '" stop-opacity="0"/>' +
      '</radialGradient>' +
      '<radialGradient id="ag-' + gid + '-cor-r" cx="0.5" cy="0.5" r="0.5">' +
      '<stop offset="34%" stop-color="' + p.rose + '" stop-opacity="' + (dark ? '0.48' : '0.34') + '"/>' +
      '<stop offset="66%" stop-color="' + p.violet + '" stop-opacity="' + (dark ? '0.18' : '0.12') + '"/>' +
      '<stop offset="100%" stop-color="' + p.rose + '" stop-opacity="0"/>' +
      '</radialGradient>' +
      '<radialGradient id="ag-' + gid + '-cor-a" cx="0.5" cy="0.5" r="0.5">' +
      '<stop offset="46%" stop-color="' + p.amber + '" stop-opacity="' + (dark ? '0.78' : '0.58') + '"/>' +
      '<stop offset="72%" stop-color="' + p.amber + '" stop-opacity="' + (dark ? '0.24' : '0.18') + '"/>' +
      '<stop offset="100%" stop-color="' + p.amber + '" stop-opacity="0"/>' +
      '</radialGradient>' +
      '<radialGradient id="ag-' + gid + '-wing" cx="0.5" cy="0.5" r="0.5">' +
      '<stop offset="28%" stop-color="' + p.amber + '" stop-opacity="' + (dark ? '0.34' : '0.24') + '"/>' +
      '<stop offset="62%" stop-color="' + p.rose + '" stop-opacity="' + (dark ? '0.16' : '0.12') + '"/>' +
      '<stop offset="100%" stop-color="' + p.cyan + '" stop-opacity="0"/>' +
      '</radialGradient>' +
      '<linearGradient id="ag-' + gid + '-ring" x1="0" y1="1" x2="1" y2="0">' +
      '<stop offset="0%" stop-color="' + p.cyan + '"/>' +
      '<stop offset="32%" stop-color="' + p.violet + '"/>' +
      '<stop offset="58%" stop-color="' + p.rose + '"/>' +
      '<stop offset="80%" stop-color="' + p.amber + '"/>' +
      '<stop offset="100%" stop-color="' + p.flare + '"/>' +
      '</linearGradient>' +
      '<linearGradient id="ag-' + gid + '-hot" x1="0.1" y1="0.95" x2="0.9" y2="0.05">' +
      '<stop offset="0%" stop-color="' + p.cyan + '" stop-opacity="0.55"/>' +
      '<stop offset="48%" stop-color="' + p.rose + '" stop-opacity="0.72"/>' +
      '<stop offset="78%" stop-color="' + p.amber + '" stop-opacity="0.96"/>' +
      '<stop offset="100%" stop-color="' + p.flare + '" stop-opacity="1"/>' +
      '</linearGradient>' +
      '<radialGradient id="ag-' + gid + '-flare" cx="0.5" cy="0.5" r="0.5">' +
      '<stop offset="0%" stop-color="' + p.flare + '" stop-opacity="0.98"/>' +
      '<stop offset="26%" stop-color="' + p.amber + '" stop-opacity="' + (dark ? '0.82' : '0.72') + '"/>' +
      '<stop offset="56%" stop-color="' + p.rose + '" stop-opacity="' + (dark ? '0.32' : '0.28') + '"/>' +
      '<stop offset="100%" stop-color="' + p.amber + '" stop-opacity="0"/>' +
      '</radialGradient>' +
      '<radialGradient id="ag-' + gid + '-flare-core" cx="0.5" cy="0.5" r="0.5">' +
      '<stop offset="0%" stop-color="#FFFFFF" stop-opacity="1"/>' +
      '<stop offset="46%" stop-color="' + p.flare + '" stop-opacity="0.94"/>' +
      '<stop offset="82%" stop-color="' + p.amber + '" stop-opacity="0.45"/>' +
      '<stop offset="100%" stop-color="' + p.amber + '" stop-opacity="0"/>' +
      '</radialGradient>' +
      '<linearGradient id="ag-' + gid + '-sph" x1="0" y1="0" x2="1" y2="0">' +
      '<stop offset="0%" stop-color="' + p.amber + '" stop-opacity="0"/>' +
      '<stop offset="32%" stop-color="' + p.amber + '" stop-opacity="' + (dark ? '0.72' : '0.68') + '"/>' +
      '<stop offset="50%" stop-color="' + p.flare + '" stop-opacity="1"/>' +
      '<stop offset="68%" stop-color="' + p.amber + '" stop-opacity="' + (dark ? '0.72' : '0.68') + '"/>' +
      '<stop offset="100%" stop-color="' + p.amber + '" stop-opacity="0"/>' +
      '</linearGradient>' +
      '<linearGradient id="ag-' + gid + '-spv" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="' + p.cyan + '" stop-opacity="0"/>' +
      '<stop offset="32%" stop-color="' + p.amber + '" stop-opacity="' + (dark ? '0.68' : '0.62') + '"/>' +
      '<stop offset="50%" stop-color="' + p.flare + '" stop-opacity="1"/>' +
      '<stop offset="68%" stop-color="' + p.rose + '" stop-opacity="' + (dark ? '0.68' : '0.62') + '"/>' +
      '<stop offset="100%" stop-color="' + p.rose + '" stop-opacity="0"/>' +
      '</linearGradient>' +
      '</defs>' +
      '<rect x="80" y="0" width="240" height="200" fill="url(#ag-' + gid + '-sky)"/>' +
      starsSvg +
      // Asymmetric solar coronal streamers + multi-spectral chromatic corona lobes
      '<ellipse cx="' + cx + '" cy="' + cy + '" rx="62" ry="26" transform="rotate(-18 ' + cx + ' ' + cy + ')" fill="url(#ag-' + gid + '-wing)"/>' +
      '<circle cx="' + (cx - 10) + '" cy="' + (cy - 6) + '" r="56" fill="url(#ag-' + gid + '-cor-c)"/>' +
      '<circle cx="' + (cx + 12) + '" cy="' + (cy + 8) + '" r="54" fill="url(#ag-' + gid + '-cor-r)"/>' +
      '<circle cx="' + cx + '" cy="' + cy + '" r="50" fill="url(#ag-' + gid + '-cor-a)"/>' +
      // Layered chromatic corona limb rings
      '<circle cx="' + cx + '" cy="' + cy + '" r="30.2" fill="none" stroke="url(#ag-' + gid + '-ring)" stroke-width="4.2" stroke-opacity="' + (dark ? '0.34' : '0.28') + '"/>' +
      '<circle cx="' + cx + '" cy="' + cy + '" r="28.1" fill="none" stroke="url(#ag-' + gid + '-ring)" stroke-width="2.1" stroke-opacity="0.96"/>' +
      '<circle cx="' + cx + '" cy="' + cy + '" r="27.2" fill="none" stroke="url(#ag-' + gid + '-hot)" stroke-width="1.05"/>' +
      // Dramatic Total Solar Eclipse pure #000000 occlusion core
      '<circle cx="' + cx + '" cy="' + cy + '" r="26.8" fill="#000000"/>' +
      // Incandescent diamond-ring pinpoint flare on upper-right solar limb
      '<circle cx="' + fx + '" cy="' + fy + '" r="20" fill="url(#ag-' + gid + '-flare)"/>' +
      '<circle cx="' + fx + '" cy="' + fy + '" r="6.8" fill="url(#ag-' + gid + '-flare-core)"/>' +
      '<g transform="translate(' + fx + ' ' + fy + ') rotate(-16)">' +
      (dark
        ? ''
        : '<line x1="-22" y1="0" x2="22" y2="0" stroke="#C98A18" stroke-opacity="0.45" stroke-width="2.0" stroke-linecap="round"/>' +
          '<line x1="0" y1="-17" x2="0" y2="17" stroke="#9A48B8" stroke-opacity="0.38" stroke-width="1.8" stroke-linecap="round"/>') +
      '<line x1="-25" y1="0" x2="25" y2="0" stroke="url(#ag-' + gid + '-sph)" stroke-width="1.2" stroke-linecap="round"/>' +
      '<line x1="0" y1="-19" x2="0" y2="19" stroke="url(#ag-' + gid + '-spv)" stroke-width="1.05" stroke-linecap="round"/>' +
      '<line x1="-7.5" y1="-7.5" x2="7.5" y2="7.5" stroke="' + p.flare + '" stroke-opacity="' + (dark ? '0.58' : '0.48') + '" stroke-width="0.65" stroke-linecap="round"/>' +
      '<line x1="-7.5" y1="7.5" x2="7.5" y2="-7.5" stroke="' + p.flare + '" stroke-opacity="' + (dark ? '0.58' : '0.48') + '" stroke-width="0.65" stroke-linecap="round"/>' +
      '</g>' +
      '<circle cx="' + fx + '" cy="' + fy + '" r="2.2" fill="' + p.flare + '"/>' +
      '<circle cx="' + fx + '" cy="' + fy + '" r="1.15" fill="#FFFFFF"/>' +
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
    well.appendChild(buildMiniComposerTop());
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

    // R11 Soft Tuscan Olive & 7-Pigment Rough Impasto palette (eye-safe, smooth canvas)
    const p = dark
      ? {
          shell: '#0E120F',
          canvas: '#151A16',
          composerTop: '#19201A',
          composer: '#1F2620',
          composerShadow: '0 8px 18px -5px rgba(5, 8, 6, 0.66), 0 1px 3px rgba(5, 8, 6, 0.38)',
          ink: '#F5F7F3',
          inkMuted: 'rgba(142, 155, 140, 0.50)',
          gilt: '#F2C65A',
          signal: '#E65882',
          sendBg: '#E65882',
          sendShadow: '0 1.5px 5px -1px rgba(230, 88, 130, 0.44)',
          selBg: '#29332B',
          selInk: '#F5F7F3',
          teleRule: 'rgba(245, 247, 243, 0.14)',
          washViridian: '#2B5440',
          washGold: '#DFB45E',
          washRose: '#E65882',
          dabShadow: '#070A08',
          dabShadowOp: '0.60',
          grooveCol: '#0A0F0B',
          grooveOp: '0.24',
          linenCol: '#E8EDE6',
          linenOp: '0.036',
          bars: ['#639E7E', '#DFB45E', '#E65882', '#EC8C52']
        }
      : {
          shell: '#E5EAE3',
          canvas: '#F5F7F3',
          composerTop: '#EFF3ED',
          composer: '#FFFFFF',
          composerShadow: '0 4px 12px -3px rgba(22, 28, 21, 0.10), 0 1px 2px rgba(22, 28, 21, 0.05)',
          ink: '#161C15',
          inkMuted: 'rgba(100, 112, 98, 0.44)',
          gilt: '#A8740A',
          signal: '#D43E6C',
          sendBg: '#D43E6C',
          sendShadow: '0 1.5px 4px -1px rgba(212, 62, 108, 0.38)',
          selBg: '#DAE2D7',
          selInk: '#161C15',
          teleRule: 'rgba(22, 28, 21, 0.14)',
          washViridian: '#8FC2A6',
          washGold: '#DFB45E',
          washRose: '#EE9DB6',
          dabShadow: '#161E17',
          dabShadowOp: '0.24',
          grooveCol: '#172018',
          grooveOp: '0.18',
          linenCol: '#243025',
          linenOp: '0.032',
          bars: ['#528A6C', '#C99424', '#D43E6C', '#D96A2C']
        };

    stage.style.setProperty('--p-shell', p.shell);
    stage.style.setProperty('--p-canvas', p.canvas);
    stage.style.setProperty('--p-composer-top', p.composerTop);
    stage.style.setProperty('--p-composer', p.composer);
    stage.style.setProperty('--p-composer-shadow', p.composerShadow);
    stage.style.setProperty('--p-ink', p.ink);
    stage.style.setProperty('--p-ink-muted', p.inkMuted);
    stage.style.setProperty('--p-gilt', p.gilt);
    stage.style.setProperty('--p-signal', p.signal);
    stage.style.setProperty('--p-send-bg', p.sendBg);
    stage.style.setProperty('--p-send-shadow', p.sendShadow);
    stage.style.setProperty('--p-sel-bg', p.selBg);
    stage.style.setProperty('--p-sel-ink', p.selInk);
    stage.style.setProperty('--p-row-radius', '5px');
    stage.style.setProperty('--p-stroke-radius', '2px');
    stage.style.setProperty('--p-tele-rule', p.teleRule);

    // 7 painterly oil pigments: Alizarin Rose, Tuscan Sage-Emerald, Warm Ochre, Tangerine, Cerulean, Iris Violet, Titanium Cream
    const PIG = {
      R: '#E65882',
      V: '#4EA37A',
      Y: '#F2C65A',
      T: '#EC8C52',
      B: '#5688DA',
      P: '#A884DC',
      C: '#F5EFE2'
    };

    function renderImpastoDab(x, y, w, h, ang, key, variant) {
      const col = PIG[key];
      const hw = w / 2;
      const hh = h / 2;
      let d;
      if (variant === 0) {
        d =
          'M' +
          (-hw + 1.2).toFixed(1) +
          ' ' +
          (-hh + 0.5).toFixed(1) +
          ' L' +
          (hw - 0.6).toFixed(1) +
          ' ' +
          (-hh - 0.4).toFixed(1) +
          ' L' +
          (hw + 1.0).toFixed(1) +
          ' ' +
          (-hh * 0.15).toFixed(1) +
          ' L' +
          (hw - 1.2).toFixed(1) +
          ' ' +
          (hh + 0.3).toFixed(1) +
          ' L' +
          (-hw + 0.4).toFixed(1) +
          ' ' +
          (hh - 0.5).toFixed(1) +
          ' L' +
          (-hw - 0.8).toFixed(1) +
          ' ' +
          (hh * 0.1).toFixed(1) +
          ' Z';
      } else if (variant === 1) {
        d =
          'M' +
          (-hw).toFixed(1) +
          ' ' +
          (-hh + 0.8).toFixed(1) +
          ' L' +
          (hw * 0.72).toFixed(1) +
          ' ' +
          (-hh - 0.5).toFixed(1) +
          ' L' +
          (hw + 0.8).toFixed(1) +
          ' ' +
          (-hh * 0.32).toFixed(1) +
          ' L' +
          (hw - 0.4).toFixed(1) +
          ' ' +
          (hh - 0.3).toFixed(1) +
          ' L' +
          (-hw * 0.85).toFixed(1) +
          ' ' +
          (hh + 0.6).toFixed(1) +
          ' L' +
          (-hw - 0.6).toFixed(1) +
          ' 0 Z';
      } else {
        d =
          'M' +
          (-hw + 0.6).toFixed(1) +
          ' ' +
          (-hh - 0.3).toFixed(1) +
          ' L' +
          (hw - 1.0).toFixed(1) +
          ' ' +
          (-hh + 0.5).toFixed(1) +
          ' L' +
          (hw + 0.6).toFixed(1) +
          ' ' +
          (hh * 0.35).toFixed(1) +
          ' L' +
          (hw - 1.5).toFixed(1) +
          ' ' +
          (hh + 0.4).toFixed(1) +
          ' L' +
          (-hw - 0.5).toFixed(1) +
          ' ' +
          (hh - 0.6).toFixed(1) +
          ' L' +
          (-hw + 0.3).toFixed(1) +
          ' ' +
          (-hh * 0.2).toFixed(1) +
          ' Z';
      }

      const isCream = key === 'C';
      const fillOp = dark ? (isCream ? '0.94' : '0.96') : isCream ? '0.96' : '0.92';
      const crestCol = isCream ? '#FFFFFF' : '#F5EFE2';
      const crestOp = dark ? (isCream ? '0.86' : '0.62') : isCream ? '0.90' : '0.72';
      const crestW = Math.max(1.0, Math.min(1.85, h * 0.15)).toFixed(2);
      const grooveW = Math.max(0.75, Math.min(1.3, h * 0.11)).toFixed(2);
      const creamRim = !dark && isCream ? ' stroke="#CFC6B4" stroke-opacity="0.45" stroke-width="0.6"' : '';

      return (
        '<g transform="translate(' +
        x +
        ' ' +
        y +
        ') rotate(' +
        ang +
        ')">' +
        '<path d="' +
        d +
        '" transform="translate(1.8 2.5)" fill="' +
        p.dabShadow +
        '" fill-opacity="' +
        p.dabShadowOp +
        '"/>' +
        '<path d="' +
        d +
        '" fill="' +
        col +
        '" fill-opacity="' +
        fillOp +
        '"' +
        creamRim +
        '/>' +
        '<path d="M' +
        (-hw * 0.66).toFixed(1) +
        ' ' +
        (hh * 0.28).toFixed(1) +
        ' Q0 ' +
        (hh * 0.42).toFixed(1) +
        ' ' +
        (hw * 0.64).toFixed(1) +
        ' ' +
        (hh * 0.22).toFixed(1) +
        '" fill="none" stroke="' +
        p.grooveCol +
        '" stroke-opacity="' +
        p.grooveOp +
        '" stroke-width="' +
        grooveW +
        '" stroke-linecap="round"/>' +
        '<path d="M' +
        (-hw * 0.72).toFixed(1) +
        ' ' +
        (-hh * 0.44).toFixed(1) +
        ' Q0 ' +
        (-hh * 0.62).toFixed(1) +
        ' ' +
        (hw * 0.68).toFixed(1) +
        ' ' +
        (-hh * 0.36).toFixed(1) +
        '" fill="none" stroke="' +
        crestCol +
        '" stroke-opacity="' +
        crestOp +
        '" stroke-width="' +
        crestW +
        '" stroke-linecap="round"/>' +
        '</g>'
      );
    }

    // Layered chunky tilted palette-knife dabs [x, y, w, h, angle, pigmentKey, variant]
    const dabDefs = [
      [194, 42, 42, 13, -24, 'V', 0],
      [246, 30, 46, 14, -14, 'V', 2],
      [286, 56, 40, 13, 18, 'B', 1],
      [216, 78, 44, 14, -18, 'P', 0],
      [268, 92, 42, 13, -10, 'V', 1],
      [182, 108, 36, 11, -26, 'V', 2],
      [222, 26, 34, 11, -20, 'P', 1],
      [274, 24, 32, 11, 12, 'T', 0],
      [186, 66, 34, 12, -30, 'R', 1],
      [238, 52, 38, 12, -16, 'Y', 0],
      [296, 40, 28, 10, 24, 'R', 2],
      [258, 70, 36, 12, -8, 'T', 1],
      [198, 96, 32, 11, -14, 'Y', 2],
      [242, 108, 36, 12, 8, 'B', 0],
      [294, 86, 30, 11, -22, 'P', 2],
      [274, 120, 34, 11, -12, 'R', 0],
      [216, 126, 28, 9.5, -6, 'T', 1],
      [218, 54, 30, 10, -24, 'R', 0],
      [254, 42, 28, 9.5, -10, 'C', 1],
      [276, 68, 28, 10, 14, 'Y', 2],
      [236, 86, 30, 10, -18, 'V', 0],
      [298, 108, 24, 9, 16, 'Y', 1],
      [198, 78, 22, 7.5, -28, 'C', 0],
      [260, 102, 20, 7, -12, 'C', 2],
      [286, 48, 18, 6.5, -18, 'C', 1]
    ];

    let dabsSvg = '';
    for (let i = 0; i < dabDefs.length; i++) {
      const d = dabDefs[i];
      dabsSvg += renderImpastoDab(d[0], d[1], d[2], d[3], d[4], d[5], d[6]);
    }

    const gid = dark ? 'md' : 'ml';

    // Deep Botanical Viridian woven linen canvas + vibrant rough 7-pigment impasto palette-knife dabs
    const svg =
      '<svg class="ag-st-art-svg" viewBox="0 0 320 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' +
      '<defs>' +
      '<pattern id="ag-' + gid + '-linen" width="6" height="6" patternUnits="userSpaceOnUse">' +
      '<path d="M0 3 H6 M3 0 V6" stroke="' + p.linenCol + '" stroke-opacity="' + p.linenOp + '" stroke-width="0.6"/>' +
      '</pattern>' +
      '<radialGradient id="ag-' + gid + '-wv" cx="0.76" cy="0.34" r="0.54">' +
      '<stop offset="0%" stop-color="' + p.washGold + '" stop-opacity="' + (dark ? '0.16' : '0.18') + '"/>' +
      '<stop offset="48%" stop-color="' + p.washViridian + '" stop-opacity="' + (dark ? '0.42' : '0.26') + '"/>' +
      '<stop offset="100%" stop-color="' + p.canvas + '" stop-opacity="0"/>' +
      '</radialGradient>' +
      '<radialGradient id="ag-' + gid + '-wr" cx="0.82" cy="0.64" r="0.42">' +
      '<stop offset="0%" stop-color="' + p.washRose + '" stop-opacity="' + (dark ? '0.18' : '0.16') + '"/>' +
      '<stop offset="56%" stop-color="' + p.washViridian + '" stop-opacity="' + (dark ? '0.22' : '0.14') + '"/>' +
      '<stop offset="100%" stop-color="' + p.canvas + '" stop-opacity="0"/>' +
      '</radialGradient>' +
      '</defs>' +
      '<rect x="80" y="0" width="240" height="200" fill="url(#ag-' + gid + '-linen)"/>' +
      '<rect x="80" y="0" width="240" height="200" fill="url(#ag-' + gid + '-wv)"/>' +
      '<rect x="80" y="0" width="240" height="200" fill="url(#ag-' + gid + '-wr)"/>' +
      dabsSvg +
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
    well.appendChild(buildMiniComposerTop());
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

    // R9 4-level neutral tonal color-block palette for Classic (and fallback for custom themes)
    const rawSwatches = t && t.swatches && Array.isArray(t.swatches[dark ? 'dark' : 'light']) ? t.swatches[dark ? 'dark' : 'light'] : [];
    const fallback = dark
      ? ['#0E0F12', '#15161A', '#1E2026', '#4C8DFF']
      : ['#EBECEF', '#F9FAFB', '#FFFFFF', '#2B7FFF'];

    const shell = isClassic ? fallback[0] : rawSwatches[0] || fallback[0];
    const canvas = isClassic ? fallback[1] : rawSwatches[1] || fallback[1];
    const composer = isClassic ? fallback[2] : rawSwatches[2] || fallback[2];
    const accent = isClassic
      ? fallback[3]
      : (t && t.accent && t.accent[dark ? 'dark' : 'light']) || rawSwatches[3] || fallback[3];
    const lightCanvas = isLightColor(canvas);

    stage.style.setProperty('--p-shell', shell);
    stage.style.setProperty('--p-canvas', canvas);
    stage.style.setProperty('--p-composer-top', lightCanvas ? '#F1F2F5' : '#181A20');
    stage.style.setProperty('--p-composer', composer);
    stage.style.setProperty(
      '--p-composer-shadow',
      lightCanvas
        ? '0 4px 12px -3px rgba(17, 19, 24, 0.09), 0 1px 2px rgba(17, 19, 24, 0.05)'
        : '0 6px 16px -4px rgba(0, 0, 0, 0.52), 0 1px 3px rgba(0, 0, 0, 0.30)'
    );
    stage.style.setProperty('--p-accent', accent);
    stage.style.setProperty('--p-send', accent);
    stage.style.setProperty('--p-ink', lightCanvas ? '#111318' : '#F5F6F9');
    stage.style.setProperty('--p-ink-muted', lightCanvas ? 'rgba(90, 96, 108, 0.42)' : 'rgba(153, 158, 169, 0.48)');
    stage.style.setProperty('--p-tele-rule', lightCanvas ? 'rgba(17, 19, 24, 0.13)' : 'rgba(255, 255, 255, 0.14)');
    stage.style.setProperty('--p-sel-bg', lightCanvas ? '#E4E7EE' : '#282B33');
    stage.style.setProperty('--p-sel-ink', lightCanvas ? '#111318' : '#F5F6F9');
    stage.style.setProperty('--p-row-radius', '5px');
    stage.style.setProperty('--p-stroke-radius', '999px');

    const bars = isClassic
      ? lightCanvas
        ? ['#059669', '#2B7FFF', '#7C3AED', '#D97706']
        : ['#34D399', '#4C8DFF', '#A78BFA', '#F59E0B']
      : lightCanvas
        ? ['rgba(17, 19, 24, 0.18)', 'rgba(17, 19, 24, 0.36)', 'rgba(17, 19, 24, 0.60)', accent]
        : ['rgba(245, 246, 249, 0.24)', 'rgba(245, 246, 249, 0.44)', 'rgba(245, 246, 249, 0.68)', accent];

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
    island.appendChild(buildMiniComposerTop());
    const deck = createEl('div', 'ag-st-cls-deck');
    deck.appendChild(createEl('span'));
    deck.appendChild(createEl('i'));
    island.appendChild(deck);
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
    const grid = dom.grid || byId('ag-st-grid');
    if (!grid) return;
    grid.textContent = '';
    if (!Array.isArray(st.themes) || st.themes.length === 0) {
      st.themesSig = '';
      grid.appendChild(createEl('div', 'ag-st-empty', '暂无主题'));
      return;
    }
    st.themesSig = themesSignature(st.themes);
    const sorted = st.themes.slice().sort((a, b) => (Number(a.order) || 99) - (Number(b.order) || 99));
    if (typeof document.createDocumentFragment === 'function') {
      const frag = document.createDocumentFragment();
      for (let i = 0; i < sorted.length; i++) {
        frag.appendChild(renderThemeCard(sorted[i]));
      }
      grid.appendChild(frag);
    } else {
      for (let i = 0; i < sorted.length; i++) {
        grid.appendChild(renderThemeCard(sorted[i]));
      }
    }
  }

  function syncGalleryActiveState() {
    const grid = dom.grid || byId('ag-st-grid');
    const cards = grid ? grid.children : document.querySelectorAll('.ag-st-card[data-theme-id]');
    for (let i = 0; i < cards.length; i++) {
      const card = cards[i];
      if (!card.hasAttribute('data-theme-id')) continue;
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

    const tabDot = dom.updDot || byId('ag-st-upd-dot');
    if (tabDot) tabDot.classList.toggle('is-on', avail && phase !== 'done');

    const verDot = dom.verDot || byId('ag-st-ver-dot');
    const verEl = dom.verEl || byId('ag-st-ver');
    const noteEl = dom.updNote || byId('ag-st-upd-note');
    const btn = dom.updBtn || byId('ag-st-upd-btn');
    const progEl = dom.progEl || byId('ag-st-prog');
    const barEl = dom.progBar || byId('ag-st-prog-bar');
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

      for (let i = 0; i < dom.segRows.length; i++) {
        const seg = dom.segRows[i];
        const cur = cfg[seg.key];
        for (let j = 0; j < seg.buttons.length; j++) {
          const b = seg.buttons[j];
          const on = b.getAttribute('data-val') === cur;
          b.classList.toggle('is-on', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        }
      }

      for (let i = 0; i < MODULE_ITEMS.length; i++) {
        const item = MODULE_ITEMS[i];
        const sw = dom.modSwByKey[item.key];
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
        const tag = dom.modTagByKey[item.key];
        if (tag) tag.style.display = installed ? 'none' : 'inline';
      }

      const dynSw = dom.dynSw || byId('ag-st-dynbg-sw');
      if (dynSw) {
        const dynOn = cfg.dynamicBackground !== false;
        dynSw.classList.toggle('is-on', dynOn);
        dynSw.setAttribute('aria-checked', dynOn ? 'true' : 'false');
      }

      const autoSw = dom.autoSw || byId('ag-st-autoupd-sw');
      if (autoSw) {
        const on = Boolean(cfg.autoUpdate);
        autoSw.classList.toggle('is-on', on);
        autoSw.setAttribute('aria-checked', on ? 'true' : 'false');
      }

      const rbBtn = dom.rbBtn || byId('ag-st-rb-btn');
      if (rbBtn) {
        const show = Boolean(s.rollbackAvailable);
        rbBtn.style.display = show ? 'inline-flex' : 'none';
        rbBtn.classList.toggle('is-confirm', st.rollbackConfirm);
        rbBtn.textContent = st.rollbackConfirm ? '确认回滚？' : '回滚';
      }
    }

    const docDot = dom.docDot || byId('ag-st-doc-dot');
    const docNote = dom.docNote || byId('ag-st-doc-note');
    const relaunchBtn = dom.relaunchBtn || byId('ag-st-relaunch-btn');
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
        st.lastSettingsAt = Date.now();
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
        st.lastDoctorAt = Date.now();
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

  function stopUpdatePoll() {
    if (st.pollTimer) {
      clearInterval(st.pollTimer);
      st.pollTimer = 0;
    }
    st.pollInFlight = false;
  }

  function startUpdatePoll() {
    if (st.pollTimer) return;
    st.pollTimer = setInterval(() => {
      if (st.pollInFlight) return;
      st.pollInFlight = true;
      apiFetch('/api/update/status', 'GET')
        .then((u) => {
          if (!st.settings) st.settings = {};
          st.settings.update = u;
          if (u.currentVersion) st.settings.version = u.currentVersion;
          renderUpdateSection();
          if (u.phase === 'done' || u.phase === 'error' || u.phase === 'idle') {
            stopUpdatePoll();
            if (u.phase === 'done') setTimeout(() => loadSettings(), 2200);
          }
        })
        .catch(() => {})
        .finally(() => {
          st.pollInFlight = false;
        });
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

    const dynSw = byId('ag-st-dynbg-sw');
    if (dynSw) {
      dynSw.addEventListener('click', () => {
        const cur = !(st.settings && st.settings.config && st.settings.config.dynamicBackground === false);
        saveSettingsPatch({ dynamicBackground: !cur });
      });
    }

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
  window.addEventListener('pagehide', stopUpdatePoll);
  window.addEventListener('beforeunload', stopUpdatePoll);
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && st.galleryDirty && st.tab === 'gallery') {
        st.galleryDirty = false;
        try { renderGallery(); } catch (e) {}
      }
    });
  }

  setMode(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  buildDom();
  setTab(initialTab);
  postToHost({ type: 'agytheme:ready', page: 'studio' });
  loadSettings();
  loadDoctor(false);
