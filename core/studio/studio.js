  // AgyTheme Studio — Theme Gallery & Plugin Settings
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
    { key: 'theme', feature: 'theme', label: '主题外观', desc: '启用独立主题体系与侧栏主题画廊' },
    { key: 'i18n', feature: 'i18n', label: '中文界面', desc: '将客户端菜单与提示本地化为中文' },
    { key: 'metrics', feature: 'metrics', label: '实时用量', desc: '显示底部用量状态栏与右侧统计面板' },
    { key: 'zoomShortcuts', feature: 'fixes', label: '快捷键缩放', desc: '启用界面缩放快捷键支持' },
    { key: 'deadlockHealer', feature: 'fixes', label: '卡死恢复', desc: '自动检测并恢复界面短暂无响应' },
    { key: 'customCss', feature: '', label: '自定义样式', desc: '加载配置目录中的个人样式覆盖' }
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
          const te = new Error('请求超时，请稍后重试');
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
    }, isErr ? 3600 : 2200);
  }

  function fmtVer(v) {
    const s = String(v || '').trim().replace(/^v/i, '');
    return s ? 'v' + s : 'v--';
  }

  function parseHexRgb(hex) {
    const raw = String(hex || '').trim().replace(/^#/, '');
    if (raw.length === 3) {
      const r = parseInt(raw[0] + raw[0], 16);
      const g = parseInt(raw[1] + raw[1], 16);
      const b = parseInt(raw[2] + raw[2], 16);
      return Number.isNaN(r) ? null : [r, g, b];
    }
    if (raw.length === 6) {
      const r = parseInt(raw.slice(0, 2), 16);
      const g = parseInt(raw.slice(2, 4), 16);
      const b = parseInt(raw.slice(4, 6), 16);
      return Number.isNaN(r) ? null : [r, g, b];
    }
    return null;
  }

  function isLightColor(hex) {
    const rgb = parseHexRgb(hex);
    if (!rgb) return st.mode !== 'dark';
    const lum = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
    return lum > 0.56;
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
    const modeLabel = byId('ag-st-mode-label');
    if (modeLabel) modeLabel.textContent = want === 'dark' ? '当前 · 深色' : '当前 · 浅色';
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
  }

  function setTab(nextTab) {
    const tab = nextTab === 'settings' ? 'settings' : 'gallery';
    st.tab = tab;
    document.querySelectorAll('.ag-st-tab[data-tab]').forEach((btn) => {
      const on = btn.getAttribute('data-tab') === tab;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    const galleryPanel = byId('ag-st-panel-gallery');
    const settingsPanel = byId('ag-st-panel-settings');
    if (galleryPanel) galleryPanel.hidden = tab !== 'gallery';
    if (settingsPanel) settingsPanel.hidden = tab !== 'settings';
    const scroller = byId('ag-st-scroll');
    if (scroller) scroller.scrollTop = 0;
    if (tab === 'settings') {
      resetRollbackConfirm();
      resetRelaunchConfirm();
      st.relaunchError = '';
      loadSettings();
      loadDoctor();
    }
  }

  function createEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }

  function buildDom() {
    const app = createEl('div');
    app.id = 'ag-studio-app';

    const topbar = createEl('header', 'ag-st-topbar');
    const topInner = createEl('div', 'ag-st-topbar-inner');

    const navLeft = createEl('div', 'ag-st-nav-left');
    const brand = createEl('div', 'ag-st-brand');
    const mark = createEl('span', 'ag-st-brand-mark');
    mark.setAttribute('aria-hidden', 'true');
    mark.innerHTML =
      '<svg width="15" height="15" viewBox="0 0 16 16" fill="none">' +
      '<circle cx="8" cy="8" r="6.25" stroke="currentColor" stroke-width="1.35"></circle>' +
      '<path d="M8 1.75A6.25 6.25 0 0 1 8 14.25Z" fill="currentColor"></path>' +
      '</svg>';
    brand.appendChild(mark);
    brand.appendChild(createEl('span', '', 'AgyTheme'));

    const vsep = createEl('span', 'ag-st-vsep');
    vsep.setAttribute('aria-hidden', 'true');

    const tabs = createEl('nav', 'ag-st-tabs');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'AgyTheme 导航');

    const tabGallery = createEl('button', 'ag-st-tab', '主题画廊');
    tabGallery.type = 'button';
    tabGallery.setAttribute('role', 'tab');
    tabGallery.setAttribute('data-tab', 'gallery');
    tabGallery.setAttribute('aria-controls', 'ag-st-panel-gallery');

    const tabSettings = createEl('button', 'ag-st-tab');
    tabSettings.type = 'button';
    tabSettings.setAttribute('role', 'tab');
    tabSettings.setAttribute('data-tab', 'settings');
    tabSettings.setAttribute('aria-controls', 'ag-st-panel-settings');
    tabSettings.appendChild(createEl('span', '', '插件设置'));
    const updDot = createEl('i', 'ag-st-tab-dot');
    updDot.id = 'ag-st-upd-dot';
    tabSettings.appendChild(updDot);

    tabs.appendChild(tabGallery);
    tabs.appendChild(tabSettings);

    navLeft.appendChild(brand);
    navLeft.appendChild(vsep);
    navLeft.appendChild(tabs);

    const backBtn = createEl('button', 'ag-st-back');
    backBtn.id = 'ag-st-back-btn';
    backBtn.type = 'button';
    backBtn.innerHTML =
      '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M9.75 3.5L5.25 8l4.5 4.5"></path>' +
      '</svg>' +
      '<span>返回对话</span>';
    if (window.parent === window) {
      backBtn.hidden = true;
    }

    topInner.appendChild(navLeft);
    topInner.appendChild(backBtn);
    topbar.appendChild(topInner);

    const scroller = createEl('div', 'ag-st-scroll');
    scroller.id = 'ag-st-scroll';

    const main = createEl('main', 'ag-st-main');

    // Panel 1: Theme Gallery
    const galleryPanel = createEl('section', 'ag-st-panel');
    galleryPanel.id = 'ag-st-panel-gallery';
    galleryPanel.setAttribute('role', 'tabpanel');
    galleryPanel.setAttribute('aria-label', '主题画廊');

    const galHead = createEl('div', 'ag-st-head');
    const galCopy = createEl('div', 'ag-st-head-copy');
    galCopy.appendChild(createEl('h1', 'ag-st-title', '主题画廊'));
    galCopy.appendChild(createEl('p', 'ag-st-subtitle', '选择一套视觉气质，主界面与统计面板将同步切换'));
    const modeLabel = createEl('div', 'ag-st-head-meta', st.mode === 'dark' ? '当前 · 深色' : '当前 · 浅色');
    modeLabel.id = 'ag-st-mode-label';
    galHead.appendChild(galCopy);
    galHead.appendChild(modeLabel);

    const grid = createEl('div', 'ag-st-grid');
    grid.id = 'ag-st-grid';
    grid.appendChild(createEl('div', 'ag-st-empty', '正在载入主题…'));

    galleryPanel.appendChild(galHead);
    galleryPanel.appendChild(grid);

    // Panel 2: Plugin Settings
    const settingsPanel = createEl('section', 'ag-st-panel');
    settingsPanel.id = 'ag-st-panel-settings';
    settingsPanel.setAttribute('role', 'tabpanel');
    settingsPanel.setAttribute('aria-label', '插件设置');

    const setHead = createEl('div', 'ag-st-head');
    const setCopy = createEl('div', 'ag-st-head-copy');
    setCopy.appendChild(createEl('h1', 'ag-st-title', '插件设置'));
    setCopy.appendChild(createEl('p', 'ag-st-subtitle', '界面显示、功能开关与运行状态管理'));
    const verMeta = createEl('div', 'ag-st-head-meta', 'v--');
    verMeta.id = 'ag-st-head-ver';
    setHead.appendChild(setCopy);
    setHead.appendChild(verMeta);

    const setWrap = createEl('div', 'ag-st-settings-wrap');

    // Section 1: 界面显示
    const secDisplay = createEl('div', 'ag-st-sec');
    secDisplay.appendChild(createEl('h2', 'ag-st-sec-title', '界面显示'));

    secDisplay.appendChild(
      buildSegmentRow('底部状态栏', '控制底部用量胶囊展示的信息密度', 'telemetryLayout', [
        { val: 'compact', label: '精简' },
        { val: 'detailed', label: '详细' }
      ])
    );
    secDisplay.appendChild(
      buildSegmentRow('缓存统计口径', '切换缓存命中率的汇总范围', 'telemetryCacheMode', [
        { val: 'step', label: '本轮' },
        { val: 'session', label: '整场' }
      ])
    );
    setWrap.appendChild(secDisplay);

    // Section 2: 功能模块
    const secMods = createEl('div', 'ag-st-sec');
    secMods.appendChild(createEl('h2', 'ag-st-sec-title', '功能模块'));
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
      info.appendChild(createEl('div', 'ag-st-row-desc', m.desc));

      const ctrl = createEl('div', 'ag-st-row-ctrl');
      const sw = createEl('button', 'ag-st-sw');
      sw.type = 'button';
      sw.setAttribute('role', 'switch');
      sw.setAttribute('aria-checked', 'false');
      sw.setAttribute('aria-label', m.label);
      sw.setAttribute('data-set-mod', m.key);
      ctrl.appendChild(sw);

      row.appendChild(info);
      row.appendChild(ctrl);
      secMods.appendChild(row);
    }
    setWrap.appendChild(secMods);

    // Section 3: 版本与更新
    const secUpd = createEl('div', 'ag-st-sec');
    secUpd.appendChild(createEl('h2', 'ag-st-sec-title', '版本与更新'));

    const verRow = createEl('div', 'ag-st-row');
    verRow.id = 'ag-st-upd-row';
    const verInfo = createEl('div', 'ag-st-row-info');
    const verLabel = createEl('div', 'ag-st-row-label');
    const updStateDot = createEl('i', 'ag-st-dot is-warn');
    updStateDot.id = 'ag-st-ver-dot';
    updStateDot.style.display = 'none';
    const verNum = createEl('span', 'ag-st-ver', 'v--');
    verNum.id = 'ag-st-ver';
    verLabel.appendChild(updStateDot);
    verLabel.appendChild(verNum);
    const updNote = createEl('div', 'ag-st-row-desc', '点击右侧按钮检查可用版本');
    updNote.id = 'ag-st-upd-note';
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
    secUpd.appendChild(verRow);

    const autoRow = createEl('div', 'ag-st-row');
    const autoInfo = createEl('div', 'ag-st-row-info');
    autoInfo.appendChild(createEl('div', 'ag-st-row-label', '后台静默更新'));
    autoInfo.appendChild(createEl('div', 'ag-st-row-desc', '检测到新版本时在后台自动完成更新'));
    const autoCtrl = createEl('div', 'ag-st-row-ctrl');
    const autoSw = createEl('button', 'ag-st-sw');
    autoSw.id = 'ag-st-autoupd-sw';
    autoSw.type = 'button';
    autoSw.setAttribute('role', 'switch');
    autoSw.setAttribute('aria-checked', 'false');
    autoSw.setAttribute('aria-label', '后台静默更新');
    autoCtrl.appendChild(autoSw);
    autoRow.appendChild(autoInfo);
    autoRow.appendChild(autoCtrl);
    secUpd.appendChild(autoRow);
    setWrap.appendChild(secUpd);

    // Section 4: 运行状态
    const secRun = createEl('div', 'ag-st-sec');
    secRun.appendChild(createEl('h2', 'ag-st-sec-title', '运行状态'));

    const docRow = createEl('div', 'ag-st-row');
    const docInfo = createEl('div', 'ag-st-row-info');
    const docLabel = createEl('div', 'ag-st-row-label');
    const docDot = createEl('i', 'ag-st-dot');
    docDot.id = 'ag-st-doc-dot';
    const docTitle = createEl('span', '', '连接状态');
    docTitle.id = 'ag-st-doc-title';
    docLabel.appendChild(docDot);
    docLabel.appendChild(docTitle);
    const docNote = createEl('div', 'ag-st-row-desc', '正在检查运行状态…');
    docNote.id = 'ag-st-doc-note';
    docInfo.appendChild(docLabel);
    docInfo.appendChild(docNote);

    const docCtrl = createEl('div', 'ag-st-row-ctrl');
    const docBtn = createEl('button', 'ag-st-text-btn', '重新检测');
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
    secRun.appendChild(docRow);

    const dirRow = createEl('div', 'ag-st-row');
    const dirInfo = createEl('div', 'ag-st-row-info');
    dirInfo.appendChild(createEl('div', 'ag-st-row-label', '配置目录'));
    dirInfo.appendChild(createEl('div', 'ag-st-row-desc', '打开本地配置与自定义样式所在文件夹'));
    const dirCtrl = createEl('div', 'ag-st-row-ctrl');
    const dirBtn = createEl('button', 'ag-st-btn', '打开目录');
    dirBtn.id = 'ag-st-dir-btn';
    dirBtn.type = 'button';
    dirCtrl.appendChild(dirBtn);
    dirRow.appendChild(dirInfo);
    dirRow.appendChild(dirCtrl);
    secRun.appendChild(dirRow);
    setWrap.appendChild(secRun);

    settingsPanel.appendChild(setHead);
    settingsPanel.appendChild(setWrap);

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

  function buildSegmentRow(label, desc, key, items) {
    const row = createEl('div', 'ag-st-row');
    const info = createEl('div', 'ag-st-row-info');
    info.appendChild(createEl('div', 'ag-st-row-label', label));
    info.appendChild(createEl('div', 'ag-st-row-desc', desc));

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

  function themePreviewConfig(t) {
    const mode = st.mode === 'dark' ? 'dark' : 'light';
    const rawSwatches = t && t.swatches && Array.isArray(t.swatches[mode]) ? t.swatches[mode] : [];
    const fallback =
      mode === 'dark'
        ? ['#141414', '#1B1B1B', '#232323', '#5B9BFF']
        : ['#EFEFEF', '#F7F7F7', '#FFFFFF', '#2B7FFF'];
    const c0 = rawSwatches[0] || fallback[0];
    const c1 = rawSwatches[1] || fallback[1];
    const c2 = rawSwatches[2] || fallback[2];
    const accent = (t && t.accent && t.accent[mode]) || rawSwatches[3] || fallback[3];
    const canvasLight = isLightColor(c1);
    const accentLight = isLightColor(accent);
    const id = String((t && t.id) || 'classic');

    const base = {
      shell: c0,
      canvas: c1,
      composer: c2,
      accent,
      accentFg: accentLight ? '#121212' : '#FAF8F5',
      ink: canvasLight ? '#181816' : '#F2F0EC',
      inkMuted: canvasLight ? 'rgba(24, 24, 22, 0.36)' : 'rgba(242, 240, 236, 0.34)',
      line: canvasLight ? 'rgba(24, 24, 22, 0.12)' : 'rgba(242, 240, 236, 0.14)',
      selBg: canvasLight ? 'rgba(24, 24, 22, 0.08)' : 'rgba(242, 240, 236, 0.10)',
      selFg: canvasLight ? '#181816' : '#F2F0EC',
      radius: '7px',
      btnRadius: '5px',
      displayFont: 'var(--st-font-sans)',
      displayWeight: '400',
      displayTrack: '0.04em',
      headline: (t && t.name) || id,
      seal: false,
      swatches: rawSwatches.length >= 4 ? rawSwatches.slice(0, 4) : [c0, c1, c2, accent]
    };

    if (id === 'washi') {
      base.radius = '6px';
      base.btnRadius = '5px';
      base.displayFont = "'Songti SC', 'STSong', 'Noto Serif SC', Georgia, serif";
      base.displayTrack = '0.08em';
      base.seal = true;
    } else if (id === 'monolith') {
      base.radius = '1px';
      base.btnRadius = '1px';
      base.displayWeight = '300';
      base.displayTrack = '0.02em';
      base.selBg = accent;
      base.selFg = base.accentFg;
    } else if (id === 'eclipse') {
      base.radius = '10px';
      base.btnRadius = '6px';
      base.displayWeight = '300';
      base.displayTrack = '0.03em';
    }
    return base;
  }

  function renderThemeCard(t) {
    const id = String(t.id || '');
    const active = id !== '' && id === st.activeTheme;
    const pv = themePreviewConfig(t);

    const card = createEl('button', 'ag-st-card' + (active ? ' is-active' : ''));
    card.type = 'button';
    card.setAttribute('data-theme-id', id);
    card.setAttribute('aria-pressed', active ? 'true' : 'false');

    const stage = createEl('div', 'ag-st-stage');
    stage.setAttribute('data-preview', id);
    stage.setAttribute('aria-hidden', 'true');
    stage.style.setProperty('--p-shell', pv.shell);
    stage.style.setProperty('--p-canvas', pv.canvas);
    stage.style.setProperty('--p-composer', pv.composer);
    stage.style.setProperty('--p-accent', pv.accent);
    stage.style.setProperty('--p-accent-fg', pv.accentFg);
    stage.style.setProperty('--p-ink', pv.ink);
    stage.style.setProperty('--p-ink-muted', pv.inkMuted);
    stage.style.setProperty('--p-line', pv.line);
    stage.style.setProperty('--p-sel-bg', pv.selBg);
    stage.style.setProperty('--p-sel-fg', pv.selFg);
    stage.style.setProperty('--p-radius', pv.radius);
    stage.style.setProperty('--p-btn-radius', pv.btnRadius);
    stage.style.setProperty('--p-display-font', pv.displayFont);
    stage.style.setProperty('--p-display-weight', pv.displayWeight);
    stage.style.setProperty('--p-display-track', pv.displayTrack);

    const side = createEl('div', 'ag-st-stage-side');
    const miniNew = createEl('div', 'ag-st-mini-new');
    miniNew.appendChild(createEl('i'));
    side.appendChild(miniNew);

    const rowWidths = [
      { w: '72%', sel: true },
      { w: '56%', sel: false },
      { sep: true },
      { w: '80%', sel: false },
      { w: '62%', sel: false }
    ];
    for (let i = 0; i < rowWidths.length; i++) {
      const r = rowWidths[i];
      if (r.sep) {
        side.appendChild(createEl('div', 'ag-st-mini-sep'));
      } else {
        const row = createEl('div', 'ag-st-mini-row' + (r.sel ? ' is-sel' : ''));
        const bar = createEl('i');
        bar.style.width = r.w;
        row.appendChild(bar);
        side.appendChild(row);
      }
    }

    const stageMain = createEl('div', 'ag-st-stage-main');
    const hero = createEl('div', 'ag-st-mini-hero');
    const hl = createEl('div', 'ag-st-mini-headline');
    hl.appendChild(createEl('span', '', pv.headline));
    if (pv.seal) {
      hl.appendChild(createEl('i', 'ag-st-mini-seal'));
    }
    hero.appendChild(hl);
    hero.appendChild(createEl('div', 'ag-st-mini-subline'));

    const composer = createEl('div', 'ag-st-mini-composer');
    composer.appendChild(createEl('div', 'ag-st-mini-input'));
    composer.appendChild(createEl('div', 'ag-st-mini-send'));

    stageMain.appendChild(hero);
    stageMain.appendChild(composer);

    stage.appendChild(side);
    stage.appendChild(stageMain);

    const meta = createEl('div', 'ag-st-card-meta');
    const top = createEl('div', 'ag-st-card-top');
    top.appendChild(createEl('span', 'ag-st-card-name', t.name || id));
    const status = createEl('span', 'ag-st-card-status');
    status.appendChild(createEl('i'));
    status.appendChild(createEl('span', '', '使用中'));
    top.appendChild(status);

    const subRow = createEl('div', 'ag-st-card-subrow');
    subRow.appendChild(createEl('span', 'ag-st-card-sub', t.subtitle || ''));
    const swatches = createEl('span', 'ag-st-swatches');
    swatches.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < pv.swatches.length; i++) {
      const sw = createEl('i', 'ag-st-swatch');
      sw.style.backgroundColor = pv.swatches[i];
      swatches.appendChild(sw);
    }
    subRow.appendChild(swatches);

    meta.appendChild(top);
    meta.appendChild(subRow);
    if (t.description) {
      meta.appendChild(createEl('p', 'ag-st-card-desc', t.description));
    }

    card.appendChild(stage);
    card.appendChild(meta);
    card.addEventListener('click', () => selectTheme(id));
    return card;
  }

  function renderGallery() {
    const grid = byId('ag-st-grid');
    if (!grid) return;
    grid.textContent = '';
    if (!Array.isArray(st.themes) || st.themes.length === 0) {
      grid.appendChild(createEl('div', 'ag-st-empty', '暂未发现可用主题'));
      return;
    }
    const sorted = st.themes.slice().sort((a, b) => (Number(a.order) || 99) - (Number(b.order) || 99));
    for (let i = 0; i < sorted.length; i++) {
      grid.appendChild(renderThemeCard(sorted[i]));
    }
  }

  function syncGalleryActiveState() {
    const cards = document.querySelectorAll('.ag-st-card[data-theme-id]');
    cards.forEach((card) => {
      const on = card.getAttribute('data-theme-id') === st.activeTheme;
      card.classList.toggle('is-active', on);
      card.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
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
        showToast((err && err.message) || '保存主题设置失败', true);
      });
  }

  function renderUpdateSection() {
    const s = st.settings;
    const u = (s && s.update) || {};
    const cur = fmtVer(u.currentVersion || (s && s.version) || '');
    const latest = fmtVer(u.latestVersion || '');
    const phase = u.phase || 'idle';
    const busy = phase === 'downloading' || phase === 'verifying' || phase === 'installing' || phase === 'restarting';
    const avail = Boolean(u.updateAvailable && u.latestVersion);

    const headVer = byId('ag-st-head-ver');
    if (headVer) headVer.textContent = cur;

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
      noteEl.className = 'ag-st-row-desc';
      noteEl.textContent = u.message || '正在获取并应用更新…';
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
      noteEl.className = 'ag-st-row-desc';
      noteEl.textContent = u.releaseNote || '发现新版本，可立即更新';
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
      noteEl.textContent = u.error;
      noteEl.className = 'ag-st-row-desc is-err';
    } else if (phase === 'done') {
      noteEl.textContent = u.message || '已更新并生效';
      noteEl.className = 'ag-st-row-desc';
    } else if (u.checkStatus === 'no_release') {
      noteEl.textContent = '暂无发布版本';
      noteEl.className = 'ag-st-row-desc';
    } else if (u.checkStatus === 'up_to_date') {
      noteEl.textContent = '当前已是最新版本';
      noteEl.className = 'ag-st-row-desc';
    } else {
      noteEl.textContent = '当前版本运行正常';
      noteEl.className = 'ag-st-row-desc';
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
        const modVal = cfg.modules && Object.prototype.hasOwnProperty.call(cfg.modules, item.key)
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
        if (st.rollbackConfirm) {
          rbBtn.textContent = '确认回滚？';
        } else {
          rbBtn.textContent = s.prevVersion ? '回滚至 ' + fmtVer(s.prevVersion) : '回滚版本';
        }
      }
    }

    const docDot = byId('ag-st-doc-dot');
    const docTitle = byId('ag-st-doc-title');
    const docNote = byId('ag-st-doc-note');
    const relaunchBtn = byId('ag-st-relaunch-btn');
    if (docDot && docTitle && docNote && relaunchBtn) {
      const doc = st.doctor;
      const disconnected = Boolean(doc && doc.cdpReachable === false);
      if (!doc) {
        docDot.className = 'ag-st-dot';
        docTitle.textContent = '连接状态';
        docNote.className = 'ag-st-row-desc';
        docNote.textContent = '正在检查运行状态…';
        relaunchBtn.style.display = 'none';
      } else if (disconnected) {
        docDot.className = 'ag-st-dot is-warn';
        relaunchBtn.style.display = 'inline-flex';
        if (st.relaunching) {
          docTitle.textContent = '正在重启客户端';
          docNote.className = 'ag-st-row-desc';
          docNote.textContent = '重启完成后将自动恢复主题与界面增强';
          relaunchBtn.textContent = '重启中…';
          relaunchBtn.className = 'ag-st-btn';
          relaunchBtn.disabled = true;
        } else if (st.relaunchConfirm) {
          docTitle.textContent = '检测到活跃对话';
          docNote.className = 'ag-st-row-desc';
          docNote.textContent = st.relaunchError || '当前有对话正在运行，再次点击将强制重启客户端';
          relaunchBtn.textContent = '确认重启？';
          relaunchBtn.className = 'ag-st-btn is-warn';
          relaunchBtn.disabled = false;
        } else if (doc.pendingRelaunch) {
          docTitle.textContent = '等待对话空闲后自动连接';
          docNote.className = 'ag-st-row-desc';
          docNote.textContent = st.relaunchError || '当前对话结束后将自动重启连接，也可立即重启';
          relaunchBtn.textContent = '立即重启';
          relaunchBtn.className = 'ag-st-btn is-primary';
          relaunchBtn.disabled = false;
        } else {
          docTitle.textContent = '客户端连接未就绪';
          docNote.className = st.relaunchError ? 'ag-st-row-desc is-err' : 'ag-st-row-desc';
          docNote.textContent = st.relaunchError || '重启客户端即可恢复主题外观、中文界面与底部状态栏';
          relaunchBtn.textContent = '重启连接';
          relaunchBtn.className = 'ag-st-btn is-primary';
          relaunchBtn.disabled = false;
        }
      } else {
        docDot.className = 'ag-st-dot' + (doc.ok ? '' : ' is-warn');
        docTitle.textContent = doc.ok ? '运行正常' : '状态异常';
        docNote.className = doc.ok ? 'ag-st-row-desc' : 'ag-st-row-desc is-err';
        const rawSummary = String(doc.summary || '').trim();
        const cleanSummary =
          !rawSummary || /\bCDP\b/i.test(rawSummary)
            ? doc.ok
              ? '客户端已连接，主题与统计服务运行正常'
              : '请尝试重新检测运行状态'
            : rawSummary;
        docNote.textContent = cleanSummary;
        relaunchBtn.style.display = 'none';
      }
    }
  }

  function themesSignature(list) {
    if (!Array.isArray(list) || list.length === 0) return '';
    return st.mode + '|' + list.map((t) => [t.id, t.name, t.subtitle, t.order, t.version].join(':')).join(';');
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
          grid.appendChild(createEl('div', 'ag-st-empty', '未能连接到本地服务'));
        }
      });
  }

  function loadDoctor() {
    const docNote = byId('ag-st-doc-note');
    if (docNote) docNote.textContent = '正在检查运行状态…';
    return apiFetch('/api/doctor', 'GET')
      .then((data) => {
        st.doctor = data;
        renderSettings();
      })
      .catch(() => {
        st.doctor = { ok: false, summary: '本地服务连接中断' };
        renderSettings();
      });
  }

  function saveSettingsPatch(patch) {
    return apiFetch('/api/settings', 'POST', patch)
      .then((data) => {
        applySettingsData(data, true);
      })
      .catch((err) => {
        showToast((err && err.message) || '保存设置失败', true);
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
    document.querySelectorAll('.ag-st-tab[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => setTab(btn.getAttribute('data-tab')));
    });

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
      docBtn.addEventListener('click', () => loadDoctor());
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
              loadDoctor();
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
          .then(() => showToast('已打开配置目录', false))
          .catch((err) => showToast((err && err.message) || '打开配置目录失败', true));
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
  loadDoctor();
