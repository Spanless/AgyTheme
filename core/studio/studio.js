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

  const urlParams = (() => {
    try {
      return new URLSearchParams(window.location.search || '');
    } catch (e) {
      return new URLSearchParams();
    }
  })();
  const urlToken = urlParams.get('token') || '';
  const initialTab = urlParams.get('tab') === 'settings' ? 'settings' : 'gallery';
  st.tab = initialTab;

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
      root.style.setProperty('--st-accent-fg', lum > 0.62 ? '#111210' : '#FAF8F5');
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

  function applyThemePack(d) {
    if (!d || typeof d !== 'object') return;
    const root = document.documentElement;
    if (root.getAttribute('data-ag-page-type') !== 'plugin') root.setAttribute('data-ag-page-type', 'plugin');
    if (d.mode === 'dark' || d.mode === 'light') {
      setMode(d.mode);
    }
    if (typeof d.theme === 'string') {
      const nextTheme = d.theme.trim();
      if (nextTheme) {
        if (root.getAttribute('data-ag-theme') !== nextTheme) root.setAttribute('data-ag-theme', nextTheme);
        if (st.activeTheme !== nextTheme) {
          st.activeTheme = nextTheme;
          syncGalleryActiveState();
        }
      } else {
        root.removeAttribute('data-ag-theme');
      }
    }
    if (typeof d.css === 'string') {
      let styleEl = document.getElementById('ag-theme-pack');
      if (!styleEl && d.css) {
        styleEl = document.createElement('style');
        styleEl.id = 'ag-theme-pack';
        (document.head || root).appendChild(styleEl);
      }
      if (styleEl && styleEl.textContent !== d.css) {
        styleEl.textContent = d.css;
      }
    }
    syncAccentContrast();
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
      const col = colors[i] || colors[0] || '#4C8DFF';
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
          shell: 'rgba(21, 19, 16, 0.82)',
          canvas: '#1C1915',
          composer: 'rgba(35, 31, 26, 0.90)',
          ink: '#F4EDE0',
          inkSoft: 'rgba(244, 237, 224, 0.28)',
          inkMuted: 'rgba(244, 237, 224, 0.34)',
          accent: '#D94B38',
          nib: 'rgba(214, 160, 78, 0.78)',
          nibBorder: 'rgba(244, 237, 224, 0.22)',
          line: 'rgba(232, 222, 204, 0.14)',
          selBg: 'linear-gradient(180deg, rgba(46, 40, 33, 0.96), rgba(37, 32, 26, 0.96))',
          selBorder: 'rgba(214, 160, 78, 0.28)',
          selInk: '#F6EFE2',
          teleRule: 'rgba(232, 222, 204, 0.16)',
          glow: 'rgba(214, 160, 78, 0.08)',
          glow2: 'rgba(94, 158, 130, 0.085)',
          mtn1: '#3E372D',
          mtn2: '#2F2922',
          mtn3: '#24201A',
          mist: '#D6A04E',
          mistOp: '0.13',
          fiber: '#E8DECC',
          bars: ['#5E9E82', '#5C8BB0', '#C89242', '#D94B38']
        }
      : {
          shell: 'rgba(238, 231, 216, 0.80)',
          canvas: '#F8F3E8',
          composer: 'rgba(253, 250, 243, 0.92)',
          ink: '#1C1712',
          inkSoft: 'rgba(28, 23, 18, 0.24)',
          inkMuted: 'rgba(28, 23, 18, 0.28)',
          accent: '#B83828',
          nib: 'rgba(166, 126, 68, 0.72)',
          nibBorder: 'rgba(28, 23, 18, 0.12)',
          line: 'rgba(28, 23, 18, 0.11)',
          selBg: 'linear-gradient(180deg, rgba(252, 249, 241, 0.96), rgba(235, 226, 208, 0.94))',
          selBorder: 'rgba(148, 118, 82, 0.30)',
          selInk: '#1C1712',
          teleRule: 'rgba(28, 23, 18, 0.14)',
          glow: 'rgba(184, 56, 40, 0.05)',
          glow2: 'rgba(94, 158, 130, 0.075)',
          mtn1: '#6D7E75',
          mtn2: '#55605A',
          mtn3: '#3E433F',
          mist: '#F8F3E8',
          mistOp: '0.84',
          fiber: '#2E261E',
          bars: ['#5E9E82', '#5C8BB0', '#BA8638', '#B83828']
        };

    stage.style.setProperty('--p-shell', p.shell);
    stage.style.setProperty('--p-canvas', p.canvas);
    stage.style.setProperty('--p-composer', p.composer);
    stage.style.setProperty('--p-ink', p.ink);
    stage.style.setProperty('--p-ink-soft', p.inkSoft);
    stage.style.setProperty('--p-ink-muted', p.inkMuted);
    stage.style.setProperty('--p-accent', p.accent);
    stage.style.setProperty('--p-nib', p.nib);
    stage.style.setProperty('--p-nib-border', p.nibBorder);
    stage.style.setProperty('--p-line', p.line);
    stage.style.setProperty('--p-sel-bg', p.selBg);
    stage.style.setProperty('--p-sel-border', p.selBorder);
    stage.style.setProperty('--p-sel-ink', p.selInk);
    stage.style.setProperty('--p-row-radius', '5px');
    stage.style.setProperty('--p-stroke-radius', '2px');
    stage.style.setProperty('--p-tele-rule', p.teleRule);
    stage.style.setProperty('--p-glow', p.glow);
    stage.style.setProperty('--p-glow-2', p.glow2);

    const gid = dark ? 'wd' : 'wl';
    const svg =
      '<svg class="ag-st-art-svg" viewBox="0 0 320 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' +
      '<defs>' +
      '<linearGradient id="ag-' + gid + '-m1" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="' + p.mtn1 + '" stop-opacity="' + (dark ? '0.44' : '0.16') + '"/>' +
      '<stop offset="100%" stop-color="' + p.mtn1 + '" stop-opacity="0"/>' +
      '</linearGradient>' +
      '<linearGradient id="ag-' + gid + '-m2" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="' + p.mtn2 + '" stop-opacity="' + (dark ? '0.70' : '0.22') + '"/>' +
      '<stop offset="100%" stop-color="' + p.mtn2 + '" stop-opacity="0.02"/>' +
      '</linearGradient>' +
      '<linearGradient id="ag-' + gid + '-m3" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="' + p.mtn3 + '" stop-opacity="' + (dark ? '0.88' : '0.26') + '"/>' +
      '<stop offset="100%" stop-color="' + p.mtn3 + '" stop-opacity="0.04"/>' +
      '</linearGradient>' +
      '<linearGradient id="ag-' + gid + '-mist" x1="0" y1="0" x2="1" y2="0">' +
      '<stop offset="0%" stop-color="' + p.mist + '" stop-opacity="0"/>' +
      '<stop offset="48%" stop-color="' + p.mist + '" stop-opacity="' + p.mistOp + '"/>' +
      '<stop offset="100%" stop-color="' + p.mist + '" stop-opacity="0"/>' +
      '</linearGradient>' +
      '</defs>' +
      // Subtle laid Xuan paper grain
      '<g stroke="' + p.fiber + '" stroke-opacity="' + (dark ? '0.032' : '0.036') + '" stroke-width="0.6">' +
      '<line x1="0" y1="30" x2="320" y2="30"/>' +
      '<line x1="0" y1="62" x2="320" y2="62"/>' +
      '<line x1="0" y1="94" x2="320" y2="94"/>' +
      '<line x1="0" y1="126" x2="320" y2="126"/>' +
      '<line x1="0" y1="158" x2="320" y2="158"/>' +
      '</g>' +
      // Layered Song ink-wash misty distant mountains
      '<path d="M-8 148 Q56 106 124 124 T236 96 T328 118 L328 200 L-8 200 Z" fill="url(#ag-' + gid + '-m1)"/>' +
      '<path d="M-8 164 Q72 128 144 146 T262 116 T328 138 L328 200 L-8 200 Z" fill="url(#ag-' + gid + '-m2)"/>' +
      '<ellipse cx="204" cy="144" rx="126" ry="18" fill="url(#ag-' + gid + '-mist)"/>' +
      '<path d="M-8 182 Q82 152 164 168 T328 156 L328 200 L-8 200 Z" fill="url(#ag-' + gid + '-m3)"/>' +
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
    titleRow.appendChild(createEl('span', 'ag-st-washi-chars', '墨韵'));
    titleRow.appendChild(createEl('span', 'ag-st-washi-seal', '印'));
    compose.appendChild(titleRow);
    compose.appendChild(createEl('div', 'ag-st-washi-rule'));
    main.appendChild(compose);

    const slip = createEl('div', 'ag-st-washi-slip');
    slip.appendChild(createEl('span'));
    slip.appendChild(createEl('i'));
    main.appendChild(slip);

    shell.appendChild(main);
    fg.appendChild(shell);
    fg.appendChild(buildTelemetryStrip(p.bars, [58, 86, 48, 72], '2px'));
    stage.appendChild(fg);
    return stage;
  }

  function buildEclipseStage(dark) {
    const stage = createEl('div', 'ag-st-stage');
    stage.setAttribute('data-preview', 'eclipse');
    stage.setAttribute('aria-hidden', 'true');

    const p = dark
      ? {
          shell: 'rgba(11, 15, 25, 0.72)',
          canvas: '#080B12',
          composer: 'linear-gradient(180deg, rgba(24, 31, 48, 0.82), rgba(16, 21, 34, 0.86))',
          ink: '#F2F6FC',
          inkMuted: 'rgba(214, 228, 250, 0.34)',
          accent: '#F0C68C',
          accent2: '#62A4FF',
          line: 'rgba(182, 208, 248, 0.16)',
          selBg: 'linear-gradient(180deg, rgba(36, 46, 68, 0.88), rgba(24, 31, 48, 0.84))',
          selBorder: 'rgba(210, 226, 255, 0.22)',
          selInk: '#F4F7FF',
          teleRule: 'rgba(180, 206, 248, 0.18)',
          glow: 'rgba(98, 164, 255, 0.20)',
          glow2: 'rgba(240, 198, 140, 0.15)',
          arc: '#A9C8FA',
          arcOp: '0.16',
          star: '#EBF3FF',
          core: '#080B12',
          ring1: '#F0C68C',
          ring2: '#62A4FF',
          bars: ['#46D9B8', '#62A4FF', '#B28DFF', '#F0C68C']
        }
      : {
          shell: 'rgba(232, 240, 252, 0.78)',
          canvas: '#F2F6FC',
          composer: 'linear-gradient(180deg, rgba(255, 255, 255, 0.92), rgba(244, 248, 255, 0.88))',
          ink: '#0E1726',
          inkMuted: 'rgba(14, 23, 38, 0.28)',
          accent: '#2F6FE4',
          accent2: '#62A4FF',
          line: 'rgba(47, 111, 228, 0.18)',
          selBg: 'linear-gradient(180deg, rgba(255, 255, 255, 0.94), rgba(235, 243, 255, 0.92))',
          selBorder: 'rgba(47, 111, 228, 0.26)',
          selInk: '#0E1726',
          teleRule: 'rgba(14, 23, 38, 0.14)',
          glow: 'rgba(47, 111, 228, 0.14)',
          glow2: 'rgba(98, 164, 255, 0.14)',
          arc: '#3B6EC8',
          arcOp: '0.16',
          star: '#3B6EC8',
          core: '#EFF4FB',
          ring1: '#2F6FE4',
          ring2: '#9E7DE8',
          bars: ['#24B596', '#2F6FE4', '#7C5CD6', '#C87A2B']
        };

    stage.style.setProperty('--p-shell', p.shell);
    stage.style.setProperty('--p-canvas', p.canvas);
    stage.style.setProperty('--p-composer', p.composer);
    stage.style.setProperty('--p-ink', p.ink);
    stage.style.setProperty('--p-ink-muted', p.inkMuted);
    stage.style.setProperty('--p-accent', p.accent);
    stage.style.setProperty('--p-accent-2', p.accent2);
    stage.style.setProperty('--p-line', p.line);
    stage.style.setProperty('--p-sel-bg', p.selBg);
    stage.style.setProperty('--p-sel-border', p.selBorder);
    stage.style.setProperty('--p-sel-ink', p.selInk);
    stage.style.setProperty('--p-row-radius', '6px');
    stage.style.setProperty('--p-stroke-radius', '999px');
    stage.style.setProperty('--p-tele-rule', p.teleRule);
    stage.style.setProperty('--p-glow', p.glow);
    stage.style.setProperty('--p-glow-2', p.glow2);

    const gid = dark ? 'ed' : 'el';
    const svg =
      '<svg class="ag-st-art-svg" viewBox="0 0 320 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' +
      '<defs>' +
      '<radialGradient id="ag-' + gid + '-corona" cx="50%" cy="50%" r="50%">' +
      '<stop offset="44%" stop-color="' + p.ring1 + '" stop-opacity="' + (dark ? '0.40' : '0.24') + '"/>' +
      '<stop offset="68%" stop-color="' + p.ring2 + '" stop-opacity="' + (dark ? '0.16' : '0.11') + '"/>' +
      '<stop offset="100%" stop-color="' + p.ring2 + '" stop-opacity="0"/>' +
      '</radialGradient>' +
      '<linearGradient id="ag-' + gid + '-ring" x1="0.15" y1="0.1" x2="0.85" y2="0.9">' +
      '<stop offset="0%" stop-color="' + p.ring1 + '" stop-opacity="0.96"/>' +
      '<stop offset="52%" stop-color="' + p.ring2 + '" stop-opacity="0.72"/>' +
      '<stop offset="100%" stop-color="' + p.ring1 + '" stop-opacity="0.28"/>' +
      '</linearGradient>' +
      '<radialGradient id="ag-' + gid + '-flare" cx="50%" cy="50%" r="50%">' +
      '<stop offset="0%" stop-color="#FFFFFF" stop-opacity="' + (dark ? '0.94' : '0.84') + '"/>' +
      '<stop offset="42%" stop-color="' + p.ring1 + '" stop-opacity="0.48"/>' +
      '<stop offset="100%" stop-color="' + p.ring1 + '" stop-opacity="0"/>' +
      '</radialGradient>' +
      '</defs>' +
      // Observatory dome concentric meridian arcs centered in main canvas
      '<g fill="none" stroke="' + p.arc + '" stroke-opacity="' + p.arcOp + '" stroke-width="0.7">' +
      '<circle cx="200" cy="76" r="42"/>' +
      '<circle cx="200" cy="76" r="74" stroke-dasharray="2 3"/>' +
      '<circle cx="200" cy="76" r="110"/>' +
      '<ellipse cx="200" cy="76" rx="134" ry="44" stroke-opacity="' + (dark ? '0.10' : '0.11') + '"/>' +
      '<line x1="80" y1="76" x2="314" y2="76" stroke-opacity="' + (dark ? '0.09' : '0.10') + '"/>' +
      '<line x1="200" y1="8" x2="200" y2="148" stroke-opacity="' + (dark ? '0.08' : '0.09') + '"/>' +
      '</g>' +
      // Pinpoint starlight dust
      '<g fill="' + p.star + '">' +
      '<circle cx="104" cy="30" r="1" opacity="0.52"/>' +
      '<circle cx="132" cy="52" r="0.8" opacity="0.36"/>' +
      '<circle cx="152" cy="22" r="0.9" opacity="0.46"/>' +
      '<circle cx="256" cy="26" r="1.1" opacity="0.56"/>' +
      '<circle cx="284" cy="46" r="0.8" opacity="0.40"/>' +
      '<circle cx="298" cy="88" r="0.9" opacity="0.34"/>' +
      '<circle cx="116" cy="112" r="0.8" opacity="0.32"/>' +
      '<circle cx="270" cy="112" r="0.9" opacity="0.38"/>' +
      '</g>' +
      // Delicate solar eclipse ring & lunar occluding core
      '<circle cx="200" cy="76" r="44" fill="url(#ag-' + gid + '-corona)"/>' +
      '<circle cx="200" cy="76" r="22" fill="' + p.core + '" stroke="url(#ag-' + gid + '-ring)" stroke-width="1.4"/>' +
      // Diamond-ring refraction flare
      '<circle cx="216" cy="61" r="8.5" fill="url(#ag-' + gid + '-flare)"/>' +
      '<path d="M216 54.5 L216 67.5 M209.5 61 L222.5 61" stroke="#FFFFFF" stroke-opacity="' + (dark ? '0.68' : '0.52') + '" stroke-width="0.65"/>' +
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
    const prism = createEl('div', 'ag-st-eclipse-prism');
    prism.appendChild(createEl('span'));
    prism.appendChild(createEl('i'));
    main.appendChild(prism);

    shell.appendChild(main);
    fg.appendChild(shell);
    fg.appendChild(buildTelemetryStrip(p.bars, [54, 86, 68, 44], '2px'));
    stage.appendChild(fg);
    return stage;
  }

  function buildMonolithStage(dark) {
    const stage = createEl('div', 'ag-st-stage');
    stage.setAttribute('data-preview', 'monolith');
    stage.setAttribute('aria-hidden', 'true');

    const p = dark
      ? {
          shell: '#121312',
          canvas: '#171817',
          composer: '#20211F',
          ink: '#F5F4EF',
          inkMuted: 'rgba(245, 244, 239, 0.40)',
          signal: '#E5483B',
          line: 'rgba(245, 244, 239, 0.14)',
          lineStrong: 'rgba(245, 244, 239, 0.30)',
          selBg: '#262725',
          selBorder: 'rgba(245, 244, 239, 0.24)',
          selInk: '#F5F4EF',
          teleRule: 'rgba(245, 244, 239, 0.22)',
          seam: '#F5F4EF',
          seamOp: '0.065',
          dotOp: '0.14',
          beam: '#FFFDF7',
          beamOp1: '0.10',
          beamOp2: '0.024',
          crossOp: '0.28',
          bars: ['#558BEE', '#E5A038', '#4DB8A4', '#EAE8E1']
        }
      : {
          shell: '#E2DFD7',
          canvas: '#ECE9E2',
          composer: '#F7F5F0',
          ink: '#141514',
          inkMuted: 'rgba(20, 21, 20, 0.44)',
          signal: '#D13426',
          line: 'rgba(20, 21, 20, 0.14)',
          lineStrong: 'rgba(20, 21, 20, 0.28)',
          selBg: '#F6F4EE',
          selBorder: 'rgba(20, 21, 20, 0.24)',
          selInk: '#141514',
          teleRule: 'rgba(20, 21, 20, 0.24)',
          seam: '#141514',
          seamOp: '0.085',
          dotOp: '0.15',
          beam: '#FFFFFF',
          beamOp1: '0.46',
          beamOp2: '0.06',
          crossOp: '0.28',
          bars: ['#3B71D6', '#C8851E', '#2F9482', '#141514']
        };

    stage.style.setProperty('--p-shell', p.shell);
    stage.style.setProperty('--p-canvas', p.canvas);
    stage.style.setProperty('--p-composer', p.composer);
    stage.style.setProperty('--p-ink', p.ink);
    stage.style.setProperty('--p-ink-muted', p.inkMuted);
    stage.style.setProperty('--p-signal', p.signal);
    stage.style.setProperty('--p-line', p.line);
    stage.style.setProperty('--p-line-strong', p.lineStrong);
    stage.style.setProperty('--p-sel-bg', p.selBg);
    stage.style.setProperty('--p-sel-border', p.selBorder);
    stage.style.setProperty('--p-sel-ink', p.selInk);
    stage.style.setProperty('--p-row-radius', '2px');
    stage.style.setProperty('--p-stroke-radius', '0px');
    stage.style.setProperty('--p-tele-rule', p.teleRule);

    const gid = dark ? 'md' : 'ml';
    const svg =
      '<svg class="ag-st-art-svg" viewBox="0 0 320 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' +
      '<defs>' +
      '<linearGradient id="ag-' + gid + '-beam" x1="0.82" y1="0" x2="0.24" y2="1">' +
      '<stop offset="0%" stop-color="' + p.beam + '" stop-opacity="' + p.beamOp1 + '"/>' +
      '<stop offset="68%" stop-color="' + p.beam + '" stop-opacity="' + p.beamOp2 + '"/>' +
      '<stop offset="100%" stop-color="' + p.beam + '" stop-opacity="0"/>' +
      '</linearGradient>' +
      '</defs>' +
      // Ando concrete formwork panel seams
      '<g stroke="' + p.seam + '" stroke-opacity="' + p.seamOp + '" stroke-width="0.75">' +
      '<line x1="160" y1="0" x2="160" y2="200"/>' +
      '<line x1="240" y1="0" x2="240" y2="200"/>' +
      '<line x1="80" y1="66" x2="320" y2="66"/>' +
      '<line x1="80" y1="134" x2="320" y2="134"/>' +
      '</g>' +
      // Fair-faced concrete tie-rod cone-dot grid
      '<g fill="' + p.seam + '" fill-opacity="' + p.dotOp + '">' +
      '<circle cx="100" cy="20" r="1.4"/><circle cx="140" cy="20" r="1.4"/>' +
      '<circle cx="180" cy="20" r="1.4"/><circle cx="220" cy="20" r="1.4"/>' +
      '<circle cx="260" cy="20" r="1.4"/><circle cx="300" cy="20" r="1.4"/>' +
      '<circle cx="100" cy="100" r="1.4"/><circle cx="140" cy="100" r="1.4"/>' +
      '<circle cx="180" cy="100" r="1.4"/><circle cx="220" cy="100" r="1.4"/>' +
      '<circle cx="260" cy="100" r="1.4"/><circle cx="300" cy="100" r="1.4"/>' +
      '<circle cx="180" cy="166" r="1.4"/><circle cx="220" cy="166" r="1.4"/>' +
      '<circle cx="260" cy="166" r="1.4"/><circle cx="300" cy="166" r="1.4"/>' +
      '</g>' +
      // Clean diagonal gallery daylight shaft
      '<polygon points="214,0 296,0 176,200 92,200" fill="url(#ag-' + gid + '-beam)"/>' +
      '<line x1="214" y1="0" x2="92" y2="200" stroke="' + p.beam + '" stroke-opacity="' + (dark ? '0.13' : '0.44') + '" stroke-width="0.75"/>' +
      // Architectural registration crosshairs (+)
      '<g stroke="' + p.seam + '" stroke-opacity="' + p.crossOp + '" stroke-width="0.85">' +
      '<path d="M308 8 V16 M304 12 H312"/>' +
      '<path d="M308 184 V192 M304 188 H312"/>' +
      '</g>' +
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
    plaque.appendChild(createEl('span', 'ag-st-mono-index', '03'));
    plaque.appendChild(createEl('span', 'ag-st-mono-title', '清水'));
    plaque.appendChild(createEl('i', 'ag-st-mono-datum'));
    main.appendChild(plaque);

    const draft = createEl('div', 'ag-st-mono-draft');
    draft.appendChild(createEl('span'));
    draft.appendChild(createEl('i'));
    main.appendChild(draft);

    shell.appendChild(main);
    fg.appendChild(shell);
    fg.appendChild(buildTelemetryStrip(p.bars, [74, 92, 52, 66], '0px'));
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
      : ['#F2F3F5', '#FAFAFA', '#FFFFFF', '#2B7FFF'];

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
    stage.style.setProperty('--p-ink', lightCanvas ? '#14161A' : '#F2F4F8');
    stage.style.setProperty('--p-ink-muted', lightCanvas ? 'rgba(20, 22, 26, 0.28)' : 'rgba(242, 244, 248, 0.30)');
    stage.style.setProperty('--p-line', lightCanvas ? 'rgba(20, 22, 26, 0.09)' : 'rgba(255, 255, 255, 0.09)');
    stage.style.setProperty('--p-tele-rule', lightCanvas ? 'rgba(20, 22, 26, 0.13)' : 'rgba(255, 255, 255, 0.14)');
    stage.style.setProperty(
      '--p-sel-bg',
      lightCanvas ? 'rgba(20, 22, 26, 0.06)' : 'rgba(255, 255, 255, 0.085)'
    );
    stage.style.setProperty(
      '--p-sel-border',
      lightCanvas ? 'rgba(20, 22, 26, 0.13)' : 'rgba(255, 255, 255, 0.14)'
    );
    stage.style.setProperty('--p-sel-ink', lightCanvas ? '#14161A' : '#F4F6FA');
    stage.style.setProperty('--p-row-radius', '5px');
    stage.style.setProperty('--p-stroke-radius', '999px');
    stage.style.setProperty('--p-glow', lightCanvas ? 'rgba(43, 127, 255, 0.07)' : 'rgba(76, 141, 255, 0.11)');

    const bars = isClassic
      ? dark
        ? ['rgba(242, 244, 248, 0.28)', 'rgba(242, 244, 248, 0.46)', 'rgba(242, 244, 248, 0.72)', '#4C8DFF']
        : ['rgba(20, 22, 26, 0.20)', 'rgba(20, 22, 26, 0.36)', 'rgba(20, 22, 26, 0.60)', '#2B7FFF']
      : [accent, '#34D399', '#A78BFA', '#F59E0B'];

    const gridColor = lightCanvas ? '#14161A' : '#F2F4F8';
    stage.innerHTML =
      '<svg class="ag-st-art-svg" viewBox="0 0 320 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' +
      '<g stroke="' + gridColor + '" stroke-opacity="' + (lightCanvas ? '0.035' : '0.038') + '" stroke-width="0.65">' +
      '<line x1="80" y1="68" x2="320" y2="68"/>' +
      '<line x1="80" y1="136" x2="320" y2="136"/>' +
      '</g>' +
      '</svg>';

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

    const card = createEl('button', 'ag-st-card' + (active ? ' is-active' : ''));
    card.type = 'button';
    card.setAttribute('data-theme-id', id);
    card.setAttribute('data-active', active ? 'true' : 'false');
    card.setAttribute('aria-pressed', active ? 'true' : 'false');

    card.appendChild(renderArtworkStage(t));

    // Museum placard footer: 2–4 char theme name left + quiet closed active badge right
    const foot = createEl('div', 'ag-st-card-foot');
    foot.appendChild(createEl('span', 'ag-st-card-name', t.name || id));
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
    syncGalleryActiveState();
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
    if (st.activeTheme && !document.documentElement.getAttribute('data-ag-theme')) {
      document.documentElement.setAttribute('data-ag-theme', st.activeTheme);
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

  function loadSettings() {
    if (st.settingsInFlight) return Promise.resolve();
    st.settingsInFlight = true;
    return apiFetch('/api/settings', 'GET')
      .then((data) => {
        applySettingsData(data, false);
        if (!Array.isArray(st.themes) || st.themes.length === 0) {
          return apiFetch('/api/themes', 'GET')
            .then((td) => {
              if (td && Array.isArray(td.themes)) {
                st.themes = td.themes;
                if (!st.activeTheme && typeof td.active === 'string') st.activeTheme = td.active;
                renderGallery();
              }
            })
            .catch(() => {});
        }
      })
      .catch(() => {
        const grid = byId('ag-st-grid');
        if (grid && st.themes.length === 0) {
          grid.textContent = '';
          grid.appendChild(createEl('div', 'ag-st-empty', '未连接到本地服务'));
        }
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
      .catch(() => {
        st.doctor = { ok: false, summary: '本地服务连接中断' };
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
