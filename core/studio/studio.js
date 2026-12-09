  // AgyTheme Studio — Wide Editorial Exhibition Gallery & Control Panel (Official MCP App)
  // Real WebGL2/Canvas2D scene rendering via a single shared offscreen WebGL2 context.

  const st = {
    tab: 'gallery',
    mode: 'light',
    cardModes: Object.create(null),
    activeTheme: '',
    committedTheme: '',
    themes: [],
    themesSig: '',
    galleryLoading: false,
    galleryDirty: false,
    settings: null,
    settingsLoaded: false,
    settingsSaveSeq: 0,
    settingsSaveQueue: Promise.resolve(),
    doctor: null,
    themeReqSeq: 0,
    themeCssCache: Object.create(null),
    themeCssReqSeq: 0,
    themeCssPendingId: '',
    settingsInFlight: false,
    doctorInFlight: false,
    applyingUpdate: false,
    checkingUpdate: false,
    rollingBack: false,
    lastSettingsAt: 0,
    lastDoctorAt: 0,
    accentRaf: 0,
    pollInFlight: false,
    pollErrCount: 0,
    userCheckedUpdate: false,
    userCheckedDoctor: false,
    doctorCheckNoticeTimer: 0,
    reloadSettingsTimer: 0,
    pollTimer: 0,
    rollbackConfirm: false,
    rollbackTimer: 0,
    toastTimer: 0,
    resResizeTimer: 0,
    creatingLauncher: false,
    launcherGuideOpen: false,
    launcherJustCreated: false,
    launcherError: '',
    flagCopied: false,
    copyFlagTimer: 0
  };

  const CDP_LAUNCH_FLAG = '--remote-debugging-port=0';

  const SCENE_RES_TIERS = [
    { val: 'low', name: '低', scale: 0.5 },
    { val: 'medium', name: '中', scale: 2 / 3 },
    { val: 'high', name: '高', scale: 5 / 6 },
    { val: 'native', name: '原生', scale: 1 }
  ];

  const SCENE_QUALITY_ITEMS = [
    { val: 'low', label: '低', note: '轻量静态烘焙 · 低帧率省电' },
    { val: 'medium', label: '中', note: '均衡实时动态 · 适中纹理预算' },
    { val: 'high', label: '高', note: '高精实时动态 · 纹理清晰流畅（推荐）' },
    { val: 'ultra', label: '极致', note: '全特效高帧率 · 满额纹理与实时星光' }
  ];

  const FALLBACK_SCENE_RES_SCALES = {
    low: 0.5,
    medium: 2 / 3,
    high: 5 / 6,
    native: 1
  };

  const FALLBACK_SCENE_QUALITY_PROFILES = {
    low: { level: 0, texScale: 0.72, texMaxPx: 1600000 },
    medium: { level: 1, texScale: 0.86, texMaxPx: 3200000 },
    high: { level: 2, texScale: 1.0, texMaxPx: 6400000 },
    ultra: { level: 3, texScale: 1.0, texMaxPx: 10000000 }
  };

  function normalizeSceneResolution(raw) {
    const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    return v === 'low' || v === 'medium' || v === 'high' || v === 'native' ? v : 'native';
  }

  function normalizeSceneQuality(raw) {
    const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    return v === 'low' || v === 'medium' || v === 'high' || v === 'ultra' ? v : 'high';
  }

  function formatShortResLabel(w, h) {
    const longEdge = Math.max(w, h);
    const shortEdge = Math.min(w, h);
    if (longEdge >= 5800 && shortEdge >= 3200) return '6K';
    if (longEdge >= 4900 && shortEdge >= 2700) return '5K';
    if (longEdge >= 3700 && shortEdge >= 2050) return '4K';
    if (longEdge >= 2950 && shortEdge >= 1650) return '3K';
    if (longEdge >= 2450 && shortEdge >= 1380) return '2K';
    return Math.round(shortEdge / 10) * 10 + 'p';
  }

  function hasDuplicateStrings(list) {
    const seen = Object.create(null);
    for (let i = 0; i < list.length; i++) {
      if (seen[list[i]]) return true;
      seen[list[i]] = true;
    }
    return false;
  }

  function computeMonitorResModel() {
    const rawDpr = Number(window.devicePixelRatio);
    const dpr = Math.min(3, Math.max(1, rawDpr > 0 ? rawDpr : 1));
    const scrW = window.screen ? Number(window.screen.width) : 0;
    const scrH = window.screen ? Number(window.screen.height) : 0;
    const winW = Number(window.innerWidth);
    const winH = Number(window.innerHeight);
    const rawW = (scrW > 0 ? scrW : 0) || (winW > 0 ? winW : 0) || 1920;
    const rawH = (scrH > 0 ? scrH : 0) || (winH > 0 ? winH : 0) || 1080;
    const physW = Math.max(640, Math.round(rawW * dpr));
    const physH = Math.max(400, Math.round(rawH * dpr));

    const tiers = [];
    for (let i = 0; i < SCENE_RES_TIERS.length; i++) {
      const t = SCENE_RES_TIERS[i];
      const w = Math.max(1, Math.round(physW * t.scale));
      const h = Math.max(1, Math.round(physH * t.scale));
      tiers.push({
        val: t.val,
        name: t.name,
        scale: t.scale,
        w,
        h,
        label: formatShortResLabel(w, h)
      });
    }

    let labels = tiers.map((t) => t.label);
    if (hasDuplicateStrings(labels)) {
      labels = tiers.map((t) => Math.round(Math.min(t.w, t.h) / 10) * 10 + 'p');
    }
    if (hasDuplicateStrings(labels)) {
      labels = tiers.map((t) => Math.min(t.w, t.h) + 'p');
    }
    if (hasDuplicateStrings(labels)) {
      labels = tiers.map((t) => Math.round(t.scale * 100) + '%');
    }
    for (let i = 0; i < tiers.length; i++) {
      tiers[i].label = labels[i];
    }
    return { physW, physH, dpr, tiers };
  }

  const MODULE_ITEMS = [
    { key: 'theme', feature: 'theme', label: '主题外观' },
    { key: 'i18n', feature: 'i18n', label: '中文界面' },
    { key: 'metrics', feature: 'metrics', label: '实时用量' },
    { key: 'zoomShortcuts', feature: 'fixes', label: '快捷键缩放' },
    { key: 'customCss', feature: '', label: '自定义样式' },
    { key: 'customJs', feature: '', label: '自定义脚本', hint: '加载 user/custom.js 自定义脚本。' }
  ];

  const THEME_FALLBACK_NAMES = {
    washi: '宣墨',
    eclipse: '星空',
    monolith: '印象厚涂',
    classic: '原生纯净'
  };

  const THEME_SCENE_SUBTITLES = {
    washi: {
      light: '穿云水墨 · 御窑宣纸',
      dark: '古卷泼墨 · 松烟流金'
    },
    eclipse: {
      light: '镜湖破晓 · 乌尤尼观星',
      dark: '暗蚀深空 · 卡西尼日冕'
    },
    monolith: {
      light: '日光花园 · 暖亚麻画布',
      dark: '七彩夜画 · 托斯卡纳橄榄墨'
    },
    classic: {
      light: '浅色纯净 · 单层输入岛',
      dark: '暗夜纯净 · 克制层级'
    }
  };

  const THEME_STAGE_FALLBACKS = {
    washi: {
      light: 'linear-gradient(145deg, #F5EFE3 0%, #FAF7F0 52%, #EAE2D1 100%)',
      dark: 'linear-gradient(145deg, #101013 0%, #17161B 52%, #0D0C0F 100%)'
    },
    eclipse: {
      light: 'linear-gradient(180deg, #7E8DC6 0%, #D8CCE4 48%, #F8E2CE 74%, #9598C4 100%)',
      dark: 'linear-gradient(145deg, #030406 0%, #090B10 58%, #040507 100%)'
    },
    monolith: {
      light: 'linear-gradient(145deg, #DCECD8 0%, #F8F5EE 50%, #F4E4C8 100%)',
      dark: 'linear-gradient(145deg, #13221C 0%, #121713 52%, #241928 100%)'
    },
    classic: {
      light: 'linear-gradient(145deg, #ECEEF2 0%, #F9FAFB 100%)',
      dark: 'linear-gradient(145deg, #0E0F12 0%, #17191E 100%)'
    }
  };

  const mcpSdk =
    typeof window !== 'undefined' &&
    window.__AG_MCP_APP_SDK__ &&
    typeof window.__AG_MCP_APP_SDK__.App === 'function'
      ? window.__AG_MCP_APP_SDK__
      : null;
  let mcpApp = null;
  let mcpConnectPromise = null;
  let mcpConnected = false;
  let mcpHydrated = false;
  let mcpFallbackTimer = 0;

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

  function parseToolResultText(res) {
    if (!res || !Array.isArray(res.content)) return null;
    for (let i = 0; i < res.content.length; i++) {
      const item = res.content[i];
      if (item && item.type === 'text' && typeof item.text === 'string') {
        const raw = item.text.trim();
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') return parsed;
        } catch (e) {}
        return { _rawText: raw };
      }
    }
    return null;
  }

  function extractToolResultData(res) {
    if (res && res.structuredContent && typeof res.structuredContent === 'object') {
      return res.structuredContent;
    }
    return parseToolResultText(res) || {};
  }

  async function callBackend(toolName, args) {
    if (mcpConnectPromise) {
      await mcpConnectPromise;
    }
    if (!mcpApp || !mcpConnected) {
      throw new Error('本地服务未连接');
    }
    const res = await mcpApp.callServerTool({
      name: toolName,
      arguments: args && typeof args === 'object' ? args : {}
    });
    const data = extractToolResultData(res);
    const dataErr = data && typeof data.error === 'string' ? data.error.trim() : '';
    let rawText = data && typeof data._rawText === 'string' ? data._rawText.trim() : '';
    if (res && res.isError && !dataErr && !rawText) {
      const txt = parseToolResultText(res);
      if (txt && typeof txt.error === 'string' && txt.error.trim()) rawText = txt.error.trim();
      else if (txt && typeof txt._rawText === 'string' && txt._rawText.trim()) rawText = txt._rawText.trim();
    }
    const isUpdaterStatus =
      data &&
      typeof data.phase === 'string' &&
      (toolName === 'studio_update_status' ||
        toolName === 'studio_update_check' ||
        toolName === 'studio_update_apply');
    if ((res && res.isError) || (dataErr && !isUpdaterStatus)) {
      const err = new Error(dataErr || rawText || '请求失败');
      err.data = data;
      throw err;
    }
    return data;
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
    themeNotice: null,
    themeNoticeText: null,
    galleryPanel: null,
    settingsPanel: null,
    secDisplay: null,
    secMods: null,
    scroller: null,
    grid: null,
    segRows: [],
    modSwByKey: Object.create(null),
    modTagByKey: Object.create(null),
    dynSw: null,
    resRow: null,
    resSeg: null,
    resNote: null,
    qualityRow: null,
    qualitySeg: null,
    qualityNote: null,
    autoSw: null,
    masterSw: null,
    autoRelaunchRow: null,
    autoRelaunchSw: null,
    launcherRow: null,
    launcherBadge: null,
    launcherGuideBtn: null,
    launcherRevealBtn: null,
    launcherCreateBtn: null,
    launcherGuide: null,
    guideIcon: null,
    guideTitle: null,
    guideSub: null,
    guideCloseBtn: null,
    guideArtifact: null,
    guidePlatTag: null,
    guidePath: null,
    guideRevealBtn: null,
    guideSteps: null,
    guideStatus: null,
    guideStatusDot: null,
    guideStatusText: null,
    guideCopyBtn: null,
    guideCopyLabel: null,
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
    toastEl: null,
    hintEntries: []
  };

  function relativeLuminance(rgb) {
    let lum = 0;
    const weights = [0.2126, 0.7152, 0.0722];
    for (let i = 0; i < 3; i++) {
      const c = rgb[i] / 255;
      lum += weights[i] * (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    }
    return lum;
  }

  function syncContrastToken(root, cs, bgVar, fgVar, darkHex, darkLum) {
    const raw = cs.getPropertyValue(bgVar).trim();
    const rgb = parseColorRgb(raw);
    if (!rgb) {
      if (root.style && typeof root.style.removeProperty === 'function') {
        root.style.removeProperty(fgVar);
      }
      return;
    }
    const lum = relativeLuminance(rgb);
    const darkContrast = (lum + 0.05) / (darkLum + 0.05);
    const lightContrast = 1.05 / (lum + 0.05);
    const fg = darkContrast > lightContrast ? darkHex : '#FFFFFF';
    const curFg = typeof root.style.getPropertyValue === 'function' ? root.style.getPropertyValue(fgVar) : '';
    if (curFg !== fg && typeof root.style.setProperty === 'function') {
      root.style.setProperty(fgVar, fg);
    }
  }

  function syncAccentContrast() {
    try {
      const root = document.documentElement;
      if (!root || typeof window.getComputedStyle !== 'function') return;
      const cs = window.getComputedStyle(root);
      const explicitFgRaw = cs.getPropertyValue('--ag-studio-accent-fg').trim();
      const bgRaw = cs.getPropertyValue('--st-accent').trim();
      const explicitRgb = parseColorRgb(explicitFgRaw);
      const bgRgb = parseColorRgb(bgRaw);
      if (explicitRgb && bgRgb) {
        const l1 = relativeLuminance(explicitRgb);
        const l2 = relativeLuminance(bgRgb);
        const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        if (ratio >= 4.5) {
          if (root.style && typeof root.style.removeProperty === 'function') {
            root.style.removeProperty('--st-accent-fg');
          }
          return;
        }
      }
      syncContrastToken(root, cs, '--st-accent', '--st-accent-fg', '#110D06', 0.0044);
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

  // ============================================================
  // Shared Single-Context Scene Scheduler (reuses runtime/24-live-scene.js AG_SCENE_GL)
  // ============================================================

  const StudioSceneEngine = (() => {
    const RENDER_W = 960;
    const RENDER_H = 600;
    const THUMB_W = 320;
    const THUMB_H = 200;
    const glCore =
      typeof window !== 'undefined' && window.__AG_LIVE_SCENE_CORE__
        ? window.__AG_LIVE_SCENE_CORE__
        : null;
    const kit = glCore && typeof glCore.createKit === 'function' ? glCore.createKit(document) : null;
    const qualityProfiles = (glCore && glCore.SCENE_QUALITY_PROFILES) || FALLBACK_SCENE_QUALITY_PROFILES;
    const resScales = (glCore && glCore.SCENE_RES_SCALES) || FALLBACK_SCENE_RES_SCALES;
    let qualityKey = 'high';
    let resKey = 'native';
    let qualityLevel = 2;

    function syncKitQuality() {
      const profile = qualityProfiles[qualityKey] || FALLBACK_SCENE_QUALITY_PROFILES.high;
      qualityLevel = typeof profile.level === 'number' ? profile.level : 2;
      if (!kit) return;
      kit.quality = qualityLevel;
      kit.qualityName = qualityKey;
      kit.resolution = resKey;
      kit.resScale = resScales[resKey] || resScales.native || 1;
      kit.texScale = typeof profile.texScale === 'number' ? profile.texScale : 1.0;
      kit.texMaxPixels = typeof profile.texMaxPx === 'number' ? profile.texMaxPx : 6400000;
    }
    syncKitQuality();

    let glCanvas = null;
    let gl = null;
    let glFailed = false;
    let vao = null;
    let vbo = null;
    let parallelExt = null;
    let staticFloatOk = false;
    const packHolder = { entry: null };
    const programs = Object.create(null);
    const programBySrc = Object.create(null);
    const staticPrograms = Object.create(null);
    const staticProgramBySrc = Object.create(null);
    const staticCache = Object.create(null);
    const specs = Object.create(null);
    const buildCache = Object.create(null);
    const bitmapCache = Object.create(null);
    const surfaceCache = Object.create(null);
    const bitmapTier = Object.create(null);
    const subscribers = Object.create(null);
    const canvasSubKey = typeof WeakMap === 'function' ? new WeakMap() : null;
    const highQueue = [];
    const lowQueue = [];
    const queuedJobs = Object.create(null);
    let jobTimeout = 0;
    let jobRaf = 0;
    let disposed = false;

    // Live hover state (at most one card stage animates at 30fps while pointer is inside)
    let hover = null;
    let hoverRaf = 0;
    let hoverTexturesKey = '';
    let hoverTextures = [];

    function reducedMotion() {
      try {
        return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      } catch (e) {
        return false;
      }
    }

    function cancelScheduledJob() {
      if (jobTimeout) {
        try { clearTimeout(jobTimeout); } catch (e) {}
        jobTimeout = 0;
      }
      if (jobRaf) {
        try { if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(jobRaf); } catch (e) {}
        jobRaf = 0;
      }
    }

    function handleContextLost() {
      glFailed = true;
      stopHover();
      for (const pk in programs) delete programs[pk];
      for (const srcK in programBySrc) delete programBySrc[srcK];
      for (const sk in staticPrograms) delete staticPrograms[sk];
      for (const ssk in staticProgramBySrc) delete staticProgramBySrc[ssk];
      for (const ck in staticCache) delete staticCache[ck];
      packHolder.entry = null;
      vao = null;
      vbo = null;
      gl = null;
      glCanvas = null;
    }

    function ensureGl() {
      if (gl) {
        if (typeof gl.isContextLost === 'function' && gl.isContextLost()) {
          handleContextLost();
          return null;
        }
        return gl;
      }
      if (glFailed || disposed || !glCore) return null;
      try {
        glCanvas = document.createElement('canvas');
        if (!glCanvas || typeof glCanvas.getContext !== 'function') {
          glFailed = true;
          return null;
        }
        glCanvas.width = RENDER_W;
        glCanvas.height = RENDER_H;
        if (typeof glCanvas.addEventListener === 'function') {
          glCanvas.addEventListener(
            'webglcontextlost',
            (e) => {
              if (e && typeof e.preventDefault === 'function') e.preventDefault();
              handleContextLost();
            },
            false
          );
        }
        gl = glCanvas.getContext('webgl2', {
          alpha: false,
          antialias: false,
          depth: false,
          stencil: false,
          preserveDrawingBuffer: true,
          powerPreference: 'low-power'
        });
        if (!gl) {
          glFailed = true;
          return null;
        }
        try {
          parallelExt = typeof gl.getExtension === 'function' ? gl.getExtension('KHR_parallel_shader_compile') : null;
        } catch (e) {
          parallelExt = null;
        }
        staticFloatOk = glCore.supportsStaticFloat(gl);
        vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        vbo = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        return gl;
      } catch (e) {
        glFailed = true;
        gl = null;
        return null;
      }
    }

    function programReady(g, entry) {
      if (!entry || entry.failed) return false;
      try {
        return glCore.programReady(g, entry, parallelExt);
      } catch (e) {
        entry.failed = true;
        return false;
      }
    }

    function uniformLoc(g, entry, name) {
      return glCore.uniformLoc(g, entry, name);
    }

    function uploadTexture(g, src, premul) {
      return glCore.uploadTo(g, vao, packHolder, src, premul);
    }

    function getSpec(themeId) {
      if (Object.prototype.hasOwnProperty.call(specs, themeId)) return specs[themeId];
      const hooks = typeof window !== 'undefined' && window.__AG_STUDIO_SCENE_HOOKS__;
      const fn = hooks && typeof hooks[themeId] === 'function' ? hooks[themeId] : null;
      if (!fn) {
        specs[themeId] = null;
        return null;
      }
      let captured = null;
      const hookApi = {
        isMounted: () => !disposed,
        requestSync: () => {
          // Called when Washi's embedded Zhi Mang Xing WOFF2 calligraphy font finishes loading.
          if (!disposed) {
            const wantFull = bitmapTier[themeId + ':light'] !== 'thumb';
            enqueue(themeId, 'light', true, true, wantFull, true);
          }
        },
        mount() {},
        unmount() {},
        setMode() {},
        sync() {}
      };
      try {
        fn({
          root: document.documentElement,
          mode: 'light',
          isPluginFrame: true,
          blobUrl: (u) => u,
          createLiveScene: (_c, spec) => {
            captured = spec || null;
            return hookApi;
          }
        });
        if (captured && typeof captured.onMode === 'function') {
          try { captured.onMode('light', hookApi); } catch (e) {}
        }
      } catch (e) {
        captured = null;
      }
      specs[themeId] = captured;
      return captured;
    }

    function getBuilt(themeId, mode, spec, w, h) {
      const rw = w || RENDER_W;
      const rh = h || RENDER_H;
      const key = themeId + ':' + mode;
      const existing = buildCache[key];
      if (existing && existing.w === rw && existing.h === rh && existing.q === qualityLevel) return existing.data;
      const out = typeof spec.build === 'function' ? spec.build(rw, rh, 1, mode, kit) || {} : {};
      buildCache[key] = { w: rw, h: rh, q: qualityLevel, data: out };
      return out;
    }

    function usesSplitPass(spec, mode) {
      if (!staticFloatOk || !spec) return false;
      if (typeof spec.staticFragment !== 'function' || typeof spec.liveFragment !== 'function') return false;
      return Boolean(spec.staticFragment(mode, qualityLevel) && spec.liveFragment(mode, qualityLevel));
    }

    function getStaticProgram(g, themeId, mode, spec) {
      const key = themeId + ':' + mode + ':q' + qualityLevel;
      if (!staticPrograms[key]) {
        const frag = typeof spec.staticFragment === 'function' ? spec.staticFragment(mode, qualityLevel) : '';
        if (!frag) return null;
        let entry = staticProgramBySrc[frag];
        if (!entry) {
          entry = glCore.linkProgram(g, frag);
          if (entry) staticProgramBySrc[frag] = entry;
        }
        staticPrograms[key] = entry;
      }
      return staticPrograms[key];
    }

    function extractFragmentSamplers(frag) {
      const out = [];
      if (typeof frag !== 'string' || !frag) return out;
      const re = /uniform\s+sampler2D\s+([A-Za-z_]\w*)/g;
      let m;
      while ((m = re.exec(frag)) !== null) {
        if (m[1] !== 'uStatic' && out.indexOf(m[1]) < 0) out.push(m[1]);
      }
      return out;
    }

    function programUsesPrepass(spec, mode, split, entry, built) {
      if (!spec || typeof spec.prepass !== 'function' || !entry || !entry.samplers || entry.samplers.length === 0) {
        return false;
      }
      if (built) {
        const srcTex = built.tex || {};
        for (let i = 0; i < entry.samplers.length; i++) {
          if (!Object.prototype.hasOwnProperty.call(srcTex, entry.samplers[i])) return true;
        }
        return false;
      }
      if (!split && typeof spec.liveFragment === 'function') {
        const liveSamplers = extractFragmentSamplers(spec.liveFragment(mode, qualityLevel));
        let hasSplitOnlySampler = false;
        for (let i = 0; i < liveSamplers.length; i++) {
          if (entry.samplers.indexOf(liveSamplers[i]) < 0) {
            hasSplitOnlySampler = true;
            break;
          }
        }
        if (hasSplitOnlySampler && entry.samplers.length <= 1) return false;
      }
      return true;
    }

    function getProgram(g, themeId, mode, spec, split) {
      const key = themeId + ':' + mode + ':q' + qualityLevel + (split ? ':live' : '');
      if (!programs[key]) {
        const frag = split
          ? typeof spec.liveFragment === 'function'
            ? spec.liveFragment(mode, qualityLevel)
            : ''
          : typeof spec.fragment === 'function'
            ? spec.fragment(mode, qualityLevel)
            : '';
        if (!frag) return null;
        let entry = programBySrc[frag];
        if (!entry) {
          entry = glCore.linkProgram(g, frag);
          if (entry) {
            entry.samplers = extractFragmentSamplers(frag);
            programBySrc[frag] = entry;
          }
        }
        programs[key] = entry;
      }
      return programs[key];
    }

    function freeStaticKey(g, key) {
      const item = staticCache[key];
      if (!item) return;
      delete staticCache[key];
      if (g) {
        try { if (item.fbo) g.deleteFramebuffer(item.fbo); } catch (e) {}
        try { if (item.tex) g.deleteTexture(item.tex); } catch (e) {}
      }
    }

    function ensureStaticBake(g, themeId, mode, spec, staticEntry, built, boundTex, rw, rh) {
      const w = rw || RENDER_W;
      const h = rh || RENDER_H;
      const key = themeId + ':' + mode;
      if (
        staticCache[key] &&
        staticCache[key].tex &&
        staticCache[key].w === w &&
        staticCache[key].h === h &&
        staticCache[key].q === qualityLevel
      ) {
        return staticCache[key].tex;
      }
      freeStaticKey(g, key);
      const tex = g.createTexture();
      g.bindTexture(g.TEXTURE_2D, tex);
      g.texImage2D(g.TEXTURE_2D, 0, g.RGBA16F, w, h, 0, g.RGBA, g.HALF_FLOAT, null);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
      const fbo = g.createFramebuffer();
      g.bindFramebuffer(g.FRAMEBUFFER, fbo);
      g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, tex, 0);
      if (typeof g.checkFramebufferStatus === 'function' && g.checkFramebufferStatus(g.FRAMEBUFFER) !== g.FRAMEBUFFER_COMPLETE) {
        g.bindFramebuffer(g.FRAMEBUFFER, null);
        try { g.deleteFramebuffer(fbo); } catch (e) {}
        try { g.deleteTexture(tex); } catch (e) {}
        staticFloatOk = false;
        return null;
      }
      const staticTime = typeof spec.artTime === 'number' ? spec.artTime : spec.timeOffset || 0;
      g.viewport(0, 0, w, h);
      g.useProgram(staticEntry.p);
      g.bindVertexArray(vao);
      if (typeof g.uniform4f === 'function') g.uniform4f(uniformLoc(g, staticEntry, 'uView'), 0, 0, 1, 1);
      g.uniform2f(uniformLoc(g, staticEntry, 'uRes'), w, h);
      g.uniform1f(uniformLoc(g, staticEntry, 'uTime'), staticTime);
      g.uniform1f(uniformLoc(g, staticEntry, 'uDpr'), 1);
      g.uniform2f(uniformLoc(g, staticEntry, 'uMouse'), 0.5, 0.5);
      g.uniform1f(uniformLoc(g, staticEntry, 'uAct'), 0);
      g.uniform1f(uniformLoc(g, staticEntry, 'uDark'), mode === 'dark' ? 1 : 0);
      g.uniform1f(uniformLoc(g, staticEntry, 'uQuality'), qualityLevel);
      const uni = built.uni || {};
      for (const uk in uni) {
        if (Object.prototype.hasOwnProperty.call(uni, uk)) {
          g.uniform1f(uniformLoc(g, staticEntry, uk), uni[uk]);
        }
      }
      let unit = 0;
      for (let i = 0; i < boundTex.length; i++) {
        g.activeTexture(g.TEXTURE0 + unit);
        g.bindTexture(g.TEXTURE_2D, boundTex[i][1]);
        g.uniform1i(uniformLoc(g, staticEntry, boundTex[i][0]), unit);
        unit++;
      }
      g.drawArrays(g.TRIANGLES, 0, 3);
      g.bindFramebuffer(g.FRAMEBUFFER, null);
      g.activeTexture(g.TEXTURE0);
      staticCache[key] = { fbo, tex, w, h, q: qualityLevel };
      return tex;
    }

    function drawRoundedRect(ctx, x, y, w, h, r) {
      const rr = Math.min(r, w * 0.5, h * 0.5);
      ctx.beginPath();
      ctx.moveTo(x + rr, y);
      ctx.arcTo(x + w, y, x + w, y + h, rr);
      ctx.arcTo(x + w, y + h, x, y + h, rr);
      ctx.arcTo(x, y + h, x, y, rr);
      ctx.arcTo(x, y, x + w, y, rr);
      ctx.closePath();
    }

    // Architectural Canvas2D render for Classic thumbnails (bottom-anchored composer) and clean background surface
    function renderArchitecturalCanvas(themeObj, mode, bgOnly) {
      const c = document.createElement('canvas');
      if (!c || typeof c.getContext !== 'function') return null;
      c.width = RENDER_W;
      c.height = RENDER_H;
      const ctx = c.getContext('2d');
      if (!ctx) return null;

      const dark = mode === 'dark';
      const isClassic = !themeObj || themeObj.id === 'classic';
      const rawSw =
        themeObj && themeObj.swatches && Array.isArray(themeObj.swatches[mode]) ? themeObj.swatches[mode] : [];
      const fallback = dark
        ? ['#0E0F12', '#15161A', '#1E2026', '#4C8DFF']
        : ['#EBECEF', '#F9FAFB', '#FFFFFF', '#1A6AE8'];

      const shell = isClassic ? fallback[0] : rawSw[0] || fallback[0];
      const canvasBg = isClassic ? fallback[1] : rawSw[1] || fallback[1];
      const composer = isClassic ? fallback[2] : rawSw[2] || fallback[2];
      const accent = isClassic
        ? fallback[3]
        : (themeObj && themeObj.accent && themeObj.accent[mode]) || rawSw[3] || fallback[3];
      const lightCanvas = isLightColor(canvasBg);

      // Base surface
      ctx.fillStyle = canvasBg;
      ctx.fillRect(0, 0, RENDER_W, RENDER_H);

      // Subtle architectural ambient luminance across main stage
      const mainX = Math.round(RENDER_W * 0.215);
      const mainW = RENDER_W - mainX;
      const glow = ctx.createRadialGradient(
        mainX + mainW * 0.5,
        RENDER_H * 0.36,
        24,
        mainX + mainW * 0.5,
        RENDER_H * 0.36,
        mainW * 0.64
      );
      if (isClassic) {
        glow.addColorStop(0, lightCanvas ? 'rgba(255,255,255,0.92)' : 'rgba(42,46,58,0.40)');
        glow.addColorStop(1, 'rgba(0,0,0,0)');
      } else {
        const rgb = parseColorRgb(accent) || [76, 141, 255];
        glow.addColorStop(0, 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + (lightCanvas ? '0.11' : '0.16') + ')');
        glow.addColorStop(1, 'rgba(0,0,0,0)');
      }
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, RENDER_W, RENDER_H);

      // Feather-light architectural dot matrix
      ctx.fillStyle = lightCanvas ? 'rgba(17,19,24,0.042)' : 'rgba(255,255,255,0.038)';
      for (let gx = mainX + 24; gx < RENDER_W - 12; gx += 30) {
        for (let gy = 24; gy < RENDER_H - 12; gy += 30) {
          ctx.beginPath();
          ctx.arc(gx, gy, 1.0, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (bgOnly) return c;

      // Recessed left shell rail (for thumbnail view without HTML overlay)
      ctx.fillStyle = shell;
      ctx.fillRect(0, 0, mainX, RENDER_H);
      ctx.fillStyle = lightCanvas ? 'rgba(17,19,24,0.075)' : 'rgba(255,255,255,0.075)';
      ctx.fillRect(mainX, 0, 1.5, RENDER_H);

      const railPad = 18;
      const rowW = mainX - railPad * 2;
      drawRoundedRect(ctx, railPad - 4, 28, rowW + 8, 26, 7);
      ctx.fillStyle = lightCanvas ? 'rgba(255,255,255,0.82)' : 'rgba(255,255,255,0.08)';
      ctx.fill();
      drawRoundedRect(ctx, railPad + 6, 38, rowW * 0.56, 5, 2.5);
      ctx.fillStyle = lightCanvas ? 'rgba(17,19,24,0.58)' : 'rgba(245,246,249,0.68)';
      ctx.fill();

      const rows = [
        { y: 78, w: 0.62, sel: false },
        { y: 108, w: 0.52, sel: false },
        { y: 138, w: 0.72, sel: true },
        { y: 184, w: 0.66, sel: false },
        { y: 214, w: 0.48, sel: false },
        { y: 244, w: 0.74, sel: false }
      ];
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        if (r.sel) {
          drawRoundedRect(ctx, railPad - 6, r.y - 10, rowW + 12, 26, 7);
          ctx.fillStyle = lightCanvas ? 'rgba(17,19,24,0.07)' : 'rgba(255,255,255,0.09)';
          ctx.fill();
        }
        drawRoundedRect(ctx, railPad + 4, r.y + 1, (rowW - 8) * r.w, 4.5, 2.25);
        ctx.fillStyle = r.sel
          ? lightCanvas ? 'rgba(17,19,24,0.74)' : 'rgba(245,246,249,0.84)'
          : lightCanvas ? 'rgba(90,96,108,0.28)' : 'rgba(153,158,169,0.34)';
        ctx.fill();
      }

      // Centered quiet greeting bar in upper-middle clearing
      const greetW = Math.round(mainW * 0.34);
      drawRoundedRect(ctx, Math.round(mainX + (mainW - greetW) * 0.5), Math.round(RENDER_H * 0.36), greetW, 8, 4);
      ctx.fillStyle = lightCanvas ? 'rgba(17,19,24,0.22)' : 'rgba(245,246,249,0.26)';
      ctx.fill();

      // Bottom-anchored floating composer card (matching Antigravity's real home screen)
      const islandW = Math.round(mainW * 0.56);
      const islandH = 92;
      const islandX = Math.round(mainX + (mainW - islandW) * 0.5);
      const islandY = RENDER_H - islandH - 22;

      ctx.save();
      ctx.shadowColor = lightCanvas ? 'rgba(17,19,24,0.12)' : 'rgba(0,0,0,0.58)';
      ctx.shadowBlur = lightCanvas ? 28 : 36;
      ctx.shadowOffsetY = 8;
      drawRoundedRect(ctx, islandX, islandY, islandW, islandH, 16);
      ctx.fillStyle = composer;
      ctx.fill();
      ctx.restore();

      drawRoundedRect(ctx, islandX + 0.5, islandY + 0.5, islandW - 1, islandH - 1, 16);
      ctx.strokeStyle = lightCanvas ? 'rgba(17,19,24,0.09)' : 'rgba(255,255,255,0.10)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Top context chips + input line + bottom toolbar inside bottom composer
      drawRoundedRect(ctx, islandX + 18, islandY + 14, 42, 6, 3);
      drawRoundedRect(ctx, islandX + 68, islandY + 14, 54, 6, 3);
      ctx.fillStyle = lightCanvas ? 'rgba(90,96,108,0.18)' : 'rgba(153,158,169,0.22)';
      ctx.fill();

      drawRoundedRect(ctx, islandX + 18, islandY + 34, islandW * 0.52, 6, 3);
      ctx.fillStyle = lightCanvas ? 'rgba(90,96,108,0.26)' : 'rgba(153,158,169,0.32)';
      ctx.fill();

      drawRoundedRect(ctx, islandX + 18, islandY + 60, 68, 16, 8);
      ctx.fillStyle = lightCanvas ? 'rgba(17,19,24,0.055)' : 'rgba(255,255,255,0.07)';
      ctx.fill();

      // Signature send button
      const sendS = 26;
      const sendX = islandX + islandW - 16 - sendS;
      const sendY = islandY + islandH - 14 - sendS;
      drawRoundedRect(ctx, sendX, sendY, sendS, sendS, 8);
      ctx.fillStyle = accent;
      ctx.fill();

      ctx.strokeStyle = isLightColor(accent) ? '#111318' : '#FFFFFF';
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const acx = sendX + sendS * 0.5;
      const acy = sendY + sendS * 0.5;
      ctx.beginPath();
      ctx.moveTo(acx, acy + 5);
      ctx.lineTo(acx, acy - 5);
      ctx.moveTo(acx - 4.2, acy - 1);
      ctx.lineTo(acx, acy - 5.2);
      ctx.lineTo(acx + 4.2, acy - 1);
      ctx.stroke();

      return c;
    }

    function blitToCanvas(targetCanvas, sourceCanvas) {
      if (!targetCanvas || !sourceCanvas || typeof targetCanvas.getContext !== 'function') return;
      const ctx = targetCanvas.getContext('2d');
      if (!ctx || typeof ctx.drawImage !== 'function') return;
      ctx.drawImage(sourceCanvas, 0, 0, targetCanvas.width, targetCanvas.height);
      targetCanvas.classList.add('is-ready');
      if (targetCanvas.parentElement && targetCanvas.parentElement.classList) {
        targetCanvas.parentElement.classList.remove('is-loading-art');
      }
    }

    function clearPendingArt(key) {
      const list = subscribers[key];
      if (!list) return;
      for (let i = 0; i < list.length; i++) {
        const cv = list[i] && list[i].canvas;
        if (cv && cv.parentElement && cv.parentElement.classList) {
          cv.parentElement.classList.remove('is-loading-art');
        }
      }
    }

    function notifySubscribers(key) {
      const bmp = bitmapCache[key];
      const surf = surfaceCache[key];
      const list = subscribers[key];
      if (!list) return;
      for (let i = list.length - 1; i >= 0; i--) {
        const sub = list[i];
        const cv = sub && sub.canvas;
        if (!cv || (cv.isConnected === false && typeof cv.isConnected === 'boolean')) {
          list.splice(i, 1);
          continue;
        }
        const src = sub.bgOnly && surf ? surf : bmp;
        if (src) blitToCanvas(cv, src);
      }
    }

    function prewarmList(g, list) {
      if (!g || !list || list.length === 0) return;
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        const sp = getSpec(item.themeId);
        if (!sp) continue;
        // Static card snapshots use single-pass fragment shaders to halve compile cost and avoid RGBA16F FBO bakes.
        const entry = getProgram(g, item.themeId, item.mode, sp, false);
        const cachedRec = buildCache[item.themeId + ':' + item.mode];
        const cachedBuilt = cachedRec && cachedRec.q === qualityLevel ? cachedRec.data : null;
        if (typeof sp.warmup === 'function' && programUsesPrepass(sp, item.mode, false, entry, cachedBuilt)) {
          try { sp.warmup(g, item.mode, qualityLevel); } catch (e) {}
        }
      }
    }

    function renderWebGLOnce(g, themeId, mode, spec, timeVal, mouseX, mouseY, actVal, stillFlag, reusableTex, targetW, targetH) {
      const rw = targetW || RENDER_W;
      const rh = targetH || RENDER_H;
      const split = !stillFlag && usesSplitPass(spec, mode);
      let staticEntry = null;
      if (split) {
        staticEntry = getStaticProgram(g, themeId, mode, spec);
        if (!staticEntry || staticEntry.failed) {
          staticFloatOk = false;
          return 'pending';
        }
      }
      const entry = getProgram(g, themeId, mode, spec, split);
      if (!entry || entry.failed) return 'failed';
      const cachedRec = buildCache[themeId + ':' + mode];
      const cachedBuilt = cachedRec && cachedRec.w === rw && cachedRec.h === rh && cachedRec.q === qualityLevel ? cachedRec.data : null;
      if (typeof spec.warmup === 'function' && programUsesPrepass(spec, mode, split, entry, cachedBuilt)) {
        try { spec.warmup(g, mode, qualityLevel); } catch (e) {}
      }
      if (split && !programReady(g, staticEntry)) return 'pending';
      if (!programReady(g, entry)) return 'pending';

      const built = getBuilt(themeId, mode, spec, rw, rh);
      let extra = null;
      if (programUsesPrepass(spec, mode, split, entry, built)) {
        extra = spec.prepass(g, {
          mode,
          w: rw,
          h: rh,
          dpr: 1,
          time: timeVal,
          mouse: { x: mouseX, y: mouseY },
          act: actVal,
          still: Boolean(stillFlag),
          offscreen: split ? false : stillFlag,
          quality: qualityLevel
        });
        if (extra === false) return 'pending';
        if (extra) g.bindFramebuffer(g.FRAMEBUFFER, null);
      }

      const premul = Boolean(spec.premultiplyAlpha);
      let boundTex = reusableTex;
      let ownTex = false;
      if (!boundTex) {
        boundTex = [];
        ownTex = true;
        const srcTex = built.tex || {};
        for (const k in srcTex) {
          if (Object.prototype.hasOwnProperty.call(srcTex, k)) {
            boundTex.push([k, uploadTexture(g, srcTex[k], premul)]);
          }
        }
      }

      let staticTex = null;
      if (split) {
        staticTex = ensureStaticBake(g, themeId, mode, spec, staticEntry, built, boundTex, rw, rh);
        if (!staticTex) {
          if (ownTex) {
            for (let i = 0; i < boundTex.length; i++) {
              try { g.deleteTexture(boundTex[i][1]); } catch (e) {}
            }
          }
          return 'pending';
        }
      }

      if (glCanvas.width !== rw || glCanvas.height !== rh) {
        glCanvas.width = rw;
        glCanvas.height = rh;
      }
      g.viewport(0, 0, rw, rh);
      g.useProgram(entry.p);
      g.bindVertexArray(vao);
      if (typeof g.uniform4f === 'function') g.uniform4f(uniformLoc(g, entry, 'uView'), 0, 0, 1, 1);
      g.uniform2f(uniformLoc(g, entry, 'uRes'), rw, rh);
      g.uniform1f(uniformLoc(g, entry, 'uTime'), timeVal);
      g.uniform1f(uniformLoc(g, entry, 'uDpr'), 1);
      g.uniform2f(uniformLoc(g, entry, 'uMouse'), mouseX, mouseY);
      g.uniform1f(uniformLoc(g, entry, 'uAct'), actVal);
      g.uniform1f(uniformLoc(g, entry, 'uDark'), mode === 'dark' ? 1 : 0);
      g.uniform1f(uniformLoc(g, entry, 'uQuality'), qualityLevel);
      const uni = built.uni || {};
      for (const uk in uni) {
        if (Object.prototype.hasOwnProperty.call(uni, uk)) {
          g.uniform1f(uniformLoc(g, entry, uk), uni[uk]);
        }
      }

      let unit = 0;
      if (staticTex) {
        g.activeTexture(g.TEXTURE0 + unit);
        g.bindTexture(g.TEXTURE_2D, staticTex);
        g.uniform1i(uniformLoc(g, entry, 'uStatic'), unit);
        unit++;
      }
      for (let i = 0; i < boundTex.length; i++) {
        g.activeTexture(g.TEXTURE0 + unit);
        g.bindTexture(g.TEXTURE_2D, boundTex[i][1]);
        g.uniform1i(uniformLoc(g, entry, boundTex[i][0]), unit);
        unit++;
      }
      if (extra) {
        for (const ek in extra) {
          if (Object.prototype.hasOwnProperty.call(extra, ek)) {
            g.activeTexture(g.TEXTURE0 + unit);
            g.bindTexture(g.TEXTURE_2D, extra[ek]);
            g.uniform1i(uniformLoc(g, entry, ek), unit);
            unit++;
          }
        }
      }

      g.drawArrays(g.TRIANGLES, 0, 3);
      g.activeTexture(g.TEXTURE0);

      if (ownTex) {
        for (let i = 0; i < boundTex.length; i++) {
          try { g.deleteTexture(boundTex[i][1]); } catch (e) {}
        }
      }
      return 'done';
    }

    function scheduleNextJob(delayMs) {
      if (disposed || jobTimeout || jobRaf) return;
      if (delayMs > 0) {
        jobTimeout = setTimeout(() => {
          jobTimeout = 0;
          processQueue();
        }, delayMs);
      } else if (typeof requestAnimationFrame === 'function') {
        jobRaf = requestAnimationFrame(() => {
          jobRaf = 0;
          processQueue();
        });
      } else {
        jobTimeout = setTimeout(() => {
          jobTimeout = 0;
          processQueue();
        }, 0);
      }
    }

    function findThemeObj(themeId) {
      for (let i = 0; i < st.themes.length; i++) {
        if (st.themes[i] && st.themes[i].id === themeId) return st.themes[i];
      }
      return { id: themeId };
    }

    function runFallback2d(job, key) {
      const themeObj = findThemeObj(job.themeId);
      const bmp = renderArchitecturalCanvas(themeObj, job.mode, false);
      const surf = renderArchitecturalCanvas(themeObj, job.mode, true);
      if (bmp) bitmapCache[key] = bmp;
      if (surf) surfaceCache[key] = surf;
      if (bmp || surf) {
        bitmapTier[key] = job.fullRes ? 'stage' : 'thumb';
        notifySubscribers(key);
      } else {
        clearPendingArt(key);
      }
    }

    function tryRunQueue(list) {
      let sawPending = false;
      let prewarmed = false;
      for (let i = 0; i < list.length; i++) {
        const job = list[i];
        const key = job.themeId + ':' + job.mode;
        const spec = getSpec(job.themeId);
        const g = spec ? ensureGl() : null;
        if (g && !prewarmed) {
          prewarmed = true;
          prewarmList(g, list);
        }

        if (!spec || !g) {
          list.splice(i, 1);
          delete queuedJobs[key];
          runFallback2d(job, key);
          return 'done';
        }

        const rw = job.fullRes ? RENDER_W : THUMB_W;
        const rh = job.fullRes ? RENDER_H : THUMB_H;
        try {
          const artT = typeof spec.artTime === 'number' ? spec.artTime : 24 + (spec.timeOffset || 0);
          const res = renderWebGLOnce(g, job.themeId, job.mode, spec, artT, 0.5, 0.5, 0, true, null, rw, rh);
          if (res === 'pending') {
            job.retries = (job.retries || 0) + 1;
            if (job.retries < 420) {
              sawPending = true;
              continue;
            }
          }
          list.splice(i, 1);
          delete queuedJobs[key];
          if (res === 'done') {
            const snap = document.createElement('canvas');
            snap.width = rw;
            snap.height = rh;
            const sctx = snap.getContext('2d');
            if (sctx) {
              sctx.drawImage(glCanvas, 0, 0, rw, rh);
              bitmapCache[key] = snap;
              surfaceCache[key] = snap;
              bitmapTier[key] = job.fullRes ? 'stage' : 'thumb';
              notifySubscribers(key);
            } else {
              clearPendingArt(key);
            }
          } else {
            runFallback2d(job, key);
          }
          return 'done';
        } catch (e) {
          list.splice(i, 1);
          delete queuedJobs[key];
          runFallback2d(job, key);
          return 'done';
        }
      }
      return sawPending ? 'pending' : 'empty';
    }

    function processQueue() {
      if (disposed || st.tab !== 'gallery') return;
      if (highQueue.length === 0 && lowQueue.length === 0) return;

      // Prewarm visible high-priority stages before opposite-mode thumbnails so GPU shader threads are not starved.
      let status = highQueue.length > 0 ? tryRunQueue(highQueue) : 'empty';
      if (status === 'empty' && lowQueue.length > 0) {
        status = tryRunQueue(lowQueue);
      }

      if (highQueue.length > 0 || lowQueue.length > 0) {
        scheduleNextJob(status === 'pending' ? 24 : 0);
      }
    }

    function enqueue(themeId, mode, highPriority, forceRedraw, fullRes, urgent) {
      if (disposed || !themeId) return;
      const m = mode === 'dark' ? 'dark' : 'light';
      const key = themeId + ':' + m;
      const wantFull = fullRes !== false;
      const hasFull = bitmapTier[key] === 'stage';
      // Preserve cached paper textures & static FBO on font-load sync; re-running renderWebGLOnce
      // refreshes prepass overlays (e.g. Washi calligraphy atlas) without rebuilding CPU fibers.
      if (!forceRedraw && bitmapCache[key] && (!wantFull || hasFull)) {
        notifySubscribers(key);
        return;
      }
      const existing = queuedJobs[key];
      if (existing) {
        if (wantFull) existing.fullRes = true;
        if (highPriority && !existing.highPriority) {
          const idx = lowQueue.indexOf(existing);
          if (idx >= 0) lowQueue.splice(idx, 1);
          existing.highPriority = true;
          if (urgent) highQueue.unshift(existing);
          else highQueue.push(existing);
        } else if (urgent && existing.highPriority) {
          const idx = highQueue.indexOf(existing);
          if (idx > 0) {
            highQueue.splice(idx, 1);
            highQueue.unshift(existing);
          }
        }
        if (st.tab === 'gallery') scheduleNextJob(0);
        return;
      }
      const item = { themeId, mode: m, retries: 0, fullRes: wantFull, highPriority: Boolean(highPriority) };
      queuedJobs[key] = item;
      if (highPriority) {
        if (urgent) highQueue.unshift(item);
        else highQueue.push(item);
      } else {
        lowQueue.push(item);
      }
      if (st.tab === 'gallery') scheduleNextJob(0);
    }

    function resumeQueue() {
      if (!disposed && st.tab === 'gallery' && (highQueue.length > 0 || lowQueue.length > 0)) {
        scheduleNextJob(0);
      }
    }

    function detachCanvas(canvasEl) {
      if (!canvasEl) return;
      const prevKey = canvasSubKey ? canvasSubKey.get(canvasEl) : canvasEl.__agSubKey;
      if (!prevKey) return;
      if (canvasSubKey) canvasSubKey.delete(canvasEl);
      else delete canvasEl.__agSubKey;
      const list = subscribers[prevKey];
      if (!list) return;
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i] && list[i].canvas === canvasEl) {
          list.splice(i, 1);
        }
      }
      if (list.length === 0) delete subscribers[prevKey];
    }

    function resetSubscribers() {
      cancelScheduledJob();
      highQueue.length = 0;
      lowQueue.length = 0;
      for (const qk in queuedJobs) delete queuedJobs[qk];
      for (const k in subscribers) {
        const list = subscribers[k];
        if (list) {
          for (let i = 0; i < list.length; i++) {
            const cv = list[i] && list[i].canvas;
            if (cv) {
              if (canvasSubKey) canvasSubKey.delete(cv);
              else delete cv.__agSubKey;
            }
          }
        }
        delete subscribers[k];
      }
    }

    function attach(canvasEl, themeId, mode, highPriority, bgOnly, fullRes, urgent) {
      if (!canvasEl || !themeId) return;
      const m = mode === 'dark' ? 'dark' : 'light';
      const key = themeId + ':' + m;
      const wantFull = fullRes !== false;
      const prevKey = canvasSubKey ? canvasSubKey.get(canvasEl) : canvasEl.__agSubKey;
      if (prevKey && prevKey !== key) {
        detachCanvas(canvasEl);
      }
      if (canvasSubKey) canvasSubKey.set(canvasEl, key);
      else canvasEl.__agSubKey = key;
      if (!subscribers[key]) subscribers[key] = [];
      let found = false;
      for (let i = 0; i < subscribers[key].length; i++) {
        if (subscribers[key][i].canvas === canvasEl) {
          subscribers[key][i].bgOnly = Boolean(bgOnly);
          found = true;
          break;
        }
      }
      if (!found) {
        subscribers[key].push({ canvas: canvasEl, bgOnly: Boolean(bgOnly) });
      }
      const cached = bgOnly ? surfaceCache[key] || bitmapCache[key] : bitmapCache[key];
      if (cached) {
        blitToCanvas(canvasEl, cached);
        if (wantFull && bitmapTier[key] !== 'stage') {
          enqueue(themeId, m, Boolean(highPriority), true, true, Boolean(urgent));
        }
      } else {
        if (
          canvasEl.parentElement &&
          canvasEl.parentElement.classList &&
          !(canvasEl.classList && canvasEl.classList.contains('is-ready'))
        ) {
          canvasEl.parentElement.classList.add('is-loading-art');
        }
        enqueue(themeId, m, Boolean(highPriority), false, wantFull, Boolean(urgent));
      }
    }

    function clearHoverTextures() {
      if (gl && hoverTextures.length > 0) {
        for (let i = 0; i < hoverTextures.length; i++) {
          try { gl.deleteTexture(hoverTextures[i][1]); } catch (e) {}
        }
      }
      hoverTextures = [];
      hoverTexturesKey = '';
    }

    function stopHover() {
      hover = null;
      if (hoverRaf && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(hoverRaf);
      }
      hoverRaf = 0;
      clearHoverTextures();
    }

    function tickHover(now) {
      hoverRaf = 0;
      if (!hover || disposed || document.hidden) {
        stopHover();
        return;
      }
      const h = hover;
      if (!h.canvas || (typeof h.canvas.isConnected === 'boolean' && !h.canvas.isConnected)) {
        stopHover();
        return;
      }
      const g = ensureGl();
      const spec = getSpec(h.themeId);
      if (!g || !spec) {
        stopHover();
        return;
      }
      if (now - h.lastDraw < 32) {
        hoverRaf = requestAnimationFrame(tickHover);
        return;
      }
      const dt = h.lastDraw ? Math.min(0.1, (now - h.lastDraw) / 1000) : 0.033;
      h.lastDraw = now;
      const targetAct = h.active ? 1 : 0;
      h.act += (targetAct - h.act) * (1 - Math.exp(-6 * dt));
      h.mx += (h.tx - h.mx) * (1 - Math.exp(-7.5 * dt));
      h.my += (h.ty - h.my) * (1 - Math.exp(-7.5 * dt));

      const key = h.themeId + ':' + h.mode;
      if (hoverTexturesKey !== key) {
        clearHoverTextures();
        const built = getBuilt(h.themeId, h.mode, spec, RENDER_W, RENDER_H);
        const premul = Boolean(spec.premultiplyAlpha);
        const srcTex = built.tex || {};
        for (const k in srcTex) {
          if (Object.prototype.hasOwnProperty.call(srcTex, k)) {
            hoverTextures.push([k, uploadTexture(g, srcTex[k], premul)]);
          }
        }
        hoverTexturesKey = key;
      }

      const baseT = typeof spec.artTime === 'number' ? spec.artTime : 24 + (spec.timeOffset || 0);
      const t = baseT + (now - h.t0) / 1000;
      try {
        const res = renderWebGLOnce(g, h.themeId, h.mode, spec, t, h.mx, h.my, h.act, false, hoverTextures, RENDER_W, RENDER_H);
        if (res === 'failed') {
          stopHover();
          return;
        }
        if (res === 'done') {
          blitToCanvas(h.canvas, glCanvas);
        }
      } catch (e) {
        stopHover();
        return;
      }

      if (!h.active && h.act < 0.015) {
        // Restore crisp neutral still frame on settle and release temporary GPU textures
        if (bitmapCache[key]) blitToCanvas(h.canvas, bitmapCache[key]);
        stopHover();
        return;
      }
      hoverRaf = requestAnimationFrame(tickHover);
    }

    function bindStageHover(stageEl, canvasEl, themeId, getMode) {
      if (!stageEl || !canvasEl || typeof requestAnimationFrame !== 'function') return;
      stageEl.addEventListener('pointerenter', () => {
        if (disposed || reducedMotion() || !getSpec(themeId)) return;
        const mode = getMode();
        if (!bitmapCache[themeId + ':' + mode]) return;
        hover = {
          themeId,
          mode,
          canvas: canvasEl,
          active: true,
          tx: 0.5,
          ty: 0.5,
          mx: 0.5,
          my: 0.5,
          act: 0,
          t0: performance && typeof performance.now === 'function' ? performance.now() : Date.now(),
          lastDraw: 0
        };
        if (!hoverRaf) hoverRaf = requestAnimationFrame(tickHover);
      });
      stageEl.addEventListener('pointermove', (e) => {
        if (!hover || hover.canvas !== canvasEl) return;
        if (typeof stageEl.getBoundingClientRect !== 'function') return;
        const r = stageEl.getBoundingClientRect();
        if (!r || r.width <= 0 || r.height <= 0) return;
        hover.mode = getMode();
        hover.tx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
        hover.ty = Math.max(0, Math.min(1, 1 - (e.clientY - r.top) / r.height));
      });
      stageEl.addEventListener('pointerleave', () => {
        if (hover && hover.canvas === canvasEl) {
          hover.active = false;
          hover.tx = 0.5;
          hover.ty = 0.5;
        }
      });
    }

    function setScenePrefs(nextQuality, nextRes) {
      const normQ = nextQuality !== undefined ? normalizeSceneQuality(nextQuality) : qualityKey;
      const normR = nextRes !== undefined ? normalizeSceneResolution(nextRes) : resKey;
      const qualityChanged = normQ !== qualityKey;
      qualityKey = normQ;
      resKey = normR;
      syncKitQuality();
      if (!qualityChanged) return false;
      stopHover();
      cancelScheduledJob();
      highQueue.length = 0;
      lowQueue.length = 0;
      for (const qk in queuedJobs) delete queuedJobs[qk];
      for (const bk in bitmapCache) delete bitmapCache[bk];
      for (const sk in surfaceCache) delete surfaceCache[sk];
      for (const tk in bitmapTier) delete bitmapTier[tk];
      for (const ck in buildCache) delete buildCache[ck];
      for (const sck in staticCache) freeStaticKey(gl, sck);
      return true;
    }

    function dispose() {
      disposed = true;
      stopHover();
      cancelScheduledJob();
      resetSubscribers();
      for (const bk in bitmapCache) delete bitmapCache[bk];
      for (const sk in surfaceCache) delete surfaceCache[sk];
      for (const tk in bitmapTier) delete bitmapTier[tk];
      for (const ck in buildCache) delete buildCache[ck];
      if (gl) {
        for (const id in specs) {
          const sp = specs[id];
          if (sp && typeof sp.release === 'function') {
            try { sp.release(gl); } catch (e) {}
          }
        }
        const seenProgs = new Set();
        for (const pk in programs) {
          const entry = programs[pk];
          if (entry && !seenProgs.has(entry)) {
            seenProgs.add(entry);
            glCore.deleteEntry(gl, entry);
          }
          delete programs[pk];
        }
        for (const srcK in programBySrc) delete programBySrc[srcK];
        const seenStaticProgs = new Set();
        for (const sk in staticPrograms) {
          const entry = staticPrograms[sk];
          if (entry && !seenStaticProgs.has(entry)) {
            seenStaticProgs.add(entry);
            glCore.deleteEntry(gl, entry);
          }
          delete staticPrograms[sk];
        }
        for (const ssrcK in staticProgramBySrc) delete staticProgramBySrc[ssrcK];
        for (const ck in staticCache) {
          freeStaticKey(gl, ck);
        }
        if (packHolder.entry) {
          glCore.deleteEntry(gl, packHolder.entry);
          packHolder.entry = null;
        }
        try { if (vbo) gl.deleteBuffer(vbo); } catch (e) {}
        try { if (vao) gl.deleteVertexArray(vao); } catch (e) {}
        try {
          const ext = typeof gl.getExtension === 'function' ? gl.getExtension('WEBGL_lose_context') : null;
          if (ext) ext.loseContext();
        } catch (e) {}
      }
      vbo = null;
      vao = null;
      gl = null;
      glCanvas = null;
    }

    return { RENDER_W, RENDER_H, attach, bindStageHover, stopHover, resetSubscribers, resumeQueue, setScenePrefs, dispose };
  })();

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
    if (changed) {
      // Sync per-card default preview mode to new host light/dark mode
      st.cardModes = Object.create(null);
      if (st.themes.length > 0) {
        st.themesSig = '';
        if (document.hidden || st.tab !== 'gallery') {
          st.galleryDirty = true;
        } else {
          st.galleryDirty = false;
          renderGallery();
        }
      }
    }
  }

  function applyMcpHostContext(ctx) {
    if (!ctx || typeof ctx !== 'object') return;
    if (ctx.theme === 'dark' || ctx.theme === 'light') {
      if (mcpSdk && typeof mcpSdk.applyDocumentTheme === 'function') {
        try {
          mcpSdk.applyDocumentTheme(ctx.theme);
        } catch (e) {}
      }
      setMode(ctx.theme);
    }
    if (ctx.styles && ctx.styles.variables && typeof ctx.styles.variables === 'object') {
      if (mcpSdk && typeof mcpSdk.applyHostStyleVariables === 'function') {
        try {
          mcpSdk.applyHostStyleVariables(ctx.styles.variables);
        } catch (e) {}
      }
    }
    scheduleAccentContrast();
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

  function isHostCraftCss(css) {
    return typeof css === 'string' && /\.surface-composer|\[data-ag-icon|\[data-testid="conversation-row-sidebar"/.test(css);
  }

  function cacheAndApplyThemeCss(themeId, css) {
    const id = typeof themeId === 'string' ? themeId.trim() : '';
    const safeCss = typeof css === 'string' && !isHostCraftCss(css) ? css : '';
    if (!id || !safeCss.trim()) return false;
    st.themeCssCache[id] = safeCss;
    if (st.activeTheme === id) {
      st.themeCssReqSeq++;
      st.themeCssPendingId = '';
      setThemePackStyle(safeCss);
      scheduleAccentContrast();
    }
    return true;
  }

  function fetchStudioThemeCss(themeId, fallbackCss) {
    const id = typeof themeId === 'string' ? themeId.trim() : '';
    const safeFallback = typeof fallbackCss === 'string' && !isHostCraftCss(fallbackCss) ? fallbackCss : '';
    if (!id) {
      st.themeCssReqSeq++;
      st.themeCssPendingId = '';
      if (safeFallback || fallbackCss === '') setThemePackStyle(safeFallback);
      scheduleAccentContrast();
      return;
    }
    if (Object.prototype.hasOwnProperty.call(st.themeCssCache, id)) {
      st.themeCssReqSeq++;
      st.themeCssPendingId = '';
      setThemePackStyle(st.themeCssCache[id]);
      scheduleAccentContrast();
      return;
    }
    if (st.themeCssPendingId === id) {
      scheduleAccentContrast();
      return;
    }
    if (safeFallback) {
      setThemePackStyle(safeFallback);
      scheduleAccentContrast();
    }
    const seq = ++st.themeCssReqSeq;
    st.themeCssPendingId = id;
    callBackend('studio_get_theme_css', { theme: id })
      .then((res) => {
        const css = res && typeof res.css === 'string' ? res.css : typeof res === 'string' ? res : '';
        if (typeof css === 'string' && css.trim() && !isHostCraftCss(css)) {
          st.themeCssCache[id] = css;
          if (seq !== st.themeCssReqSeq || st.activeTheme !== id) return;
          setThemePackStyle(css);
          scheduleAccentContrast();
        } else if (seq === st.themeCssReqSeq && st.activeTheme === id && safeFallback) {
          setThemePackStyle(safeFallback);
          scheduleAccentContrast();
        }
      })
      .catch(() => {
        if (seq !== st.themeCssReqSeq || st.activeTheme !== id) return;
        if (safeFallback) {
          setThemePackStyle(safeFallback);
        }
        scheduleAccentContrast();
      })
      .finally(() => {
        if (st.themeCssPendingId === id) st.themeCssPendingId = '';
      });
  }

  function clearConfirmTimers() {
    st.rollbackConfirm = false;
    if (st.rollbackTimer) {
      clearTimeout(st.rollbackTimer);
      st.rollbackTimer = 0;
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

  function setTab(nextTab, skipRefresh) {
    const tab = nextTab === 'settings' ? 'settings' : 'gallery';
    st.tab = tab;
    if (tab !== 'gallery') StudioSceneEngine.stopHover();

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

    if (onGallery && !document.hidden) {
      if (st.galleryDirty) {
        st.galleryDirty = false;
        try {
          renderGallery();
        } catch (e) {}
      } else {
        StudioSceneEngine.resumeQueue();
      }
    }
    if (onSettings) {
      clearConfirmTimers();
      try {
        renderSettings();
      } catch (e) {}
      if (!skipRefresh) {
        scheduleSafeRefresh();
      }
    }
  }

  function setInlineNote(el, text, tone) {
    if (!el) return;
    const msg = String(text || '').trim();
    el.textContent = msg;
    el.title = msg;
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

  function syncThemeNotice() {
    const notice = dom.themeNotice || byId('ag-st-theme-notice');
    if (notice) {
      const s = st.settings;
      const masterOff = Boolean(s && s.config && s.config.enabled === false);
      const themeOff = st.settingsLoaded && !isStudioThemeEnabled();
      const cdpDisconnected = Boolean(st.doctor && st.doctor.cdpReachable === false);
      if (dom.themeNoticeText) {
        if (masterOff) {
          dom.themeNoticeText.textContent = 'AgyTheme 当前已关闭，开启后主题样式即刻生效';
        } else if (themeOff) {
          dom.themeNoticeText.textContent = '「主题外观」模块当前已关闭，开启后主题样式即刻生效';
        } else if (cdpDisconnected) {
          dom.themeNoticeText.textContent = '当前窗口未以调试参数启动，请用带参数快捷方式打开或在设置中开启自动重启';
        }
      }
      notice.hidden = !(themeOff || (st.settingsLoaded && cdpDisconnected));
    }
  }

  function normalizeStudioPlatform(raw) {
    const p = String(raw || '').trim().toLowerCase();
    if (p === 'darwin' || p === 'macos') return 'darwin';
    if (p === 'windows' || p === 'win32') return 'windows';
    return 'linux';
  }

  function getLauncherPlatformCopy(rawPlatform) {
    const plat = normalizeStudioPlatform(rawPlatform);
    if (plat === 'darwin') {
      return {
        plat,
        shortReveal: '在访达中显示',
        fullReveal: '在访达中显示',
        revealToast: '已在访达中定位启动器',
        platTag: 'macOS 启动器',
        steps: [
          {
            title: '找到启动器',
            desc: '已在 ~/Applications 生成「Antigravity (AgyTheme).app」，原应用不变。'
          },
          {
            title: '拖入程序坞',
            desc: '拖入 Dock 或用聚焦搜索打开，平时启动免重启。'
          },
          {
            title: '退出后重开',
            desc: '按 ⌘Q 退出当前窗口后从它启动；可同开「自动重启」做更新兜底。'
          }
        ],
        manualSteps: [
          {
            title: '复制调试参数',
            desc: '点击下方按钮复制 --remote-debugging-port=0。'
          },
          {
            title: '附带参数启动',
            desc: '运行 open -a "Antigravity" --args --remote-debugging-port=0，或开启「自动重启」。'
          }
        ]
      };
    }
    if (plat === 'windows') {
      return {
        plat,
        shortReveal: '打开位置',
        fullReveal: '在资源管理器中定位',
        revealToast: '已在资源管理器中定位快捷方式',
        platTag: 'Windows 快捷方式',
        steps: [
          {
            title: '找到图标',
            desc: '桌面已生成「Antigravity (AgyTheme)」，原快捷方式完整保留。'
          },
          {
            title: '固定常用',
            desc: '右键可「固定到任务栏」或开始菜单，以后启动免重启。'
          },
          {
            title: '退出后重开',
            desc: '退出当前窗口后双击它打开；可同开「自动重启」做更新兜底。'
          }
        ],
        manualSteps: [
          {
            title: '复制调试参数',
            desc: '点击下方按钮复制 --remote-debugging-port=0。'
          },
          {
            title: '加到快捷方式',
            desc: '右键快捷方式 → 属性 → 在「目标」末尾空一格粘贴，或开启「自动重启」。'
          }
        ]
      };
    }
    return {
      plat,
      shortReveal: '打开目录',
      fullReveal: '打开所在目录',
      revealToast: '已打开启动器目录',
      platTag: 'Linux 应用入口',
      steps: [
        {
          title: '找到入口',
          desc: '已在 ~/.local/share/applications 生成独立入口，原入口不变。'
        },
        {
          title: '固定收藏',
          desc: '在应用菜单搜索「Antigravity (AgyTheme)」并固定，启动免重启。'
        },
        {
          title: '退出后重开',
          desc: '退出当前窗口后从新入口打开；可同开「自动重启」做更新兜底。'
        }
      ],
      manualSteps: [
        {
          title: '复制调试参数',
          desc: '点击下方按钮复制 --remote-debugging-port=0。'
        },
        {
          title: '加到启动命令',
          desc: '在启动命令或 .desktop 的 Exec 行附加该参数，或开启「自动重启」。'
        }
      ]
    };
  }

  function buildHintControl(opts) {
    const anchor = createEl('span', 'ag-st-hint-anchor');
    const btn = createEl('button', 'ag-st-hint-btn');
    if (opts.btnId) btn.id = opts.btnId;
    btn.type = 'button';
    btn.setAttribute('aria-label', opts.ariaLabel || '查看说明');
    if (opts.tipId) btn.setAttribute('aria-describedby', opts.tipId);
    const svg = createSvgEl('svg', { width: '13', height: '13', viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' });
    if (svg) {
      svg.appendChild(createSvgEl('circle', { cx: '8', cy: '8', r: '6.2', stroke: 'currentColor', 'stroke-width': '1.25' }));
      svg.appendChild(createSvgEl('path', { d: 'M8 7.3V11', stroke: 'currentColor', 'stroke-width': '1.3', 'stroke-linecap': 'round' }));
      svg.appendChild(createSvgEl('circle', { cx: '8', cy: '5.1', r: '0.8', fill: 'currentColor' }));
      btn.appendChild(svg);
    } else {
      btn.textContent = 'i';
    }
    const tip = createEl('div', 'ag-st-tip' + (opts.up ? ' is-up' : ''));
    if (opts.tipId) tip.id = opts.tipId;
    tip.setAttribute('role', 'tooltip');
    if (Array.isArray(opts.nodes)) {
      for (let i = 0; i < opts.nodes.length; i++) {
        tip.appendChild(opts.nodes[i]);
      }
    } else if (opts.text) {
      tip.textContent = String(opts.text);
    }
    anchor.appendChild(btn);
    anchor.appendChild(tip);
    const entry = {
      anchor,
      btn,
      tip,
      row: opts.row || null,
      sec: opts.sec || null,
      pinned: false
    };
    dom.hintEntries.push(entry);
    return anchor;
  }

  function setHintOpen(entry, open) {
    if (!entry) return;
    entry.anchor.classList.toggle('is-open', open);
    entry.tip.classList.toggle('is-show', open);
    if (entry.row) entry.row.classList.toggle('is-tip-open', open);
    if (entry.sec) {
      if (open) {
        entry.sec.classList.add('is-tip-open');
      } else {
        let anyInSec = false;
        for (let i = 0; i < dom.hintEntries.length; i++) {
          const other = dom.hintEntries[i];
          if (other.sec === entry.sec && other.tip.classList.contains('is-show')) {
            anyInSec = true;
            break;
          }
        }
        entry.sec.classList.toggle('is-tip-open', anyInSec);
      }
    }
  }

  function closeAllHints(except) {
    for (let i = 0; i < dom.hintEntries.length; i++) {
      const entry = dom.hintEntries[i];
      if (entry === except) continue;
      entry.pinned = false;
      setHintOpen(entry, false);
    }
  }

  function onDocPointerDownHints(e) {
    const target = e && e.target;
    for (let i = 0; i < dom.hintEntries.length; i++) {
      const entry = dom.hintEntries[i];
      if (!entry.tip.classList.contains('is-show')) continue;
      if (target && typeof entry.anchor.contains === 'function' && entry.anchor.contains(target)) {
        return;
      }
    }
    closeAllHints(null);
  }

  function onDocKeyDownHints(e) {
    if (e && e.key === 'Escape') {
      closeAllHints(null);
    }
  }

  function clearChildren(el) {
    if (!el) return;
    el.textContent = '';
  }

  function setGuideEmblemIcon(iconEl, isWarn) {
    if (!iconEl) return;
    clearChildren(iconEl);
    const svg = createSvgEl('svg', { width: '14', height: '14', viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' });
    if (svg) {
      if (isWarn) {
        svg.appendChild(createSvgEl('path', { d: 'M8 4.2V8.8', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round' }));
        svg.appendChild(createSvgEl('circle', { cx: '8', cy: '11.6', r: '0.95', fill: 'currentColor' }));
      } else {
        svg.appendChild(createSvgEl('path', { d: 'M3.5 8.3L6.6 11.4L12.6 5.2', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
      }
      iconEl.appendChild(svg);
    } else {
      iconEl.textContent = isWarn ? '!' : '✓';
    }
  }

  function buildDom() {
    const app = createEl('div');
    app.id = 'ag-studio-app';

    // Quiet 52px top bar: segmented tabs left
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

    topInner.appendChild(tabs);
    topbar.appendChild(topInner);

    const scroller = createEl('div', 'ag-st-scroll');
    scroller.id = 'ag-st-scroll';

    const main = createEl('main', 'ag-st-main');

    // Panel 1: Wide Vertical Editorial Theme Exhibition Gallery
    const galleryPanel = createEl('section', 'ag-st-panel');
    galleryPanel.id = 'ag-st-panel-gallery';
    galleryPanel.setAttribute('role', 'tabpanel');
    galleryPanel.setAttribute('aria-label', '主题');

    const themeNotice = createEl('div', 'ag-st-notice');
    themeNotice.id = 'ag-st-theme-notice';
    themeNotice.hidden = true;
    const themeNoticeText = createEl('span', '', '「主题外观」模块当前已关闭，开启后主题样式即刻生效');
    themeNotice.appendChild(themeNoticeText);
    const noticeBtn = createEl('button', 'ag-st-text-btn', '前往设置');
    noticeBtn.id = 'ag-st-notice-settings-btn';
    noticeBtn.type = 'button';
    themeNotice.appendChild(noticeBtn);
    galleryPanel.appendChild(themeNotice);

    const grid = createEl('div', 'ag-st-grid');
    grid.id = 'ag-st-grid';
    renderGalleryLoading(grid);
    galleryPanel.appendChild(grid);

    // Panel 2: Control Panel Settings
    const settingsPanel = createEl('section', 'ag-st-panel');
    settingsPanel.id = 'ag-st-panel-settings';
    settingsPanel.setAttribute('role', 'tabpanel');
    settingsPanel.setAttribute('aria-label', '设置');

    const setGrid = createEl('div', 'ag-st-settings-grid');

    dom.hintEntries = [];

    // Top full-width section: independent master toggle, cold-start auto-relaunch, and on-demand CDP shortcut + guide
    const secMaster = createEl('section', 'ag-st-sec ag-st-sec-master');
    secMaster.appendChild(createEl('h2', 'ag-st-sec-title', '启动与开关'));

    // Row 1: 插件总开关
    const masterRow = createEl('div', 'ag-st-row');
    masterRow.id = 'ag-st-master-row';
    const masterInfo = createEl('div', 'ag-st-row-info');
    const masterLabel = createEl('div', 'ag-st-row-label');
    masterLabel.appendChild(createEl('span', '', '启用 AgyTheme'));
    masterLabel.appendChild(
      buildHintControl({
        btnId: 'ag-st-master-hint-btn',
        tipId: 'ag-st-master-hint-tip',
        ariaLabel: '启用 AgyTheme 说明',
        text: '插件总开关，关闭后立即恢复原界面并保留侧边栏入口。',
        row: masterRow,
        sec: secMaster
      })
    );
    masterInfo.appendChild(masterLabel);
    const masterCtrl = createEl('div', 'ag-st-row-ctrl');
    const masterSw = createSwitch('启用 AgyTheme', 'ag-st-master-sw', '');
    masterCtrl.appendChild(masterSw);
    masterRow.appendChild(masterInfo);
    masterRow.appendChild(masterCtrl);
    secMaster.appendChild(masterRow);

    // Row 2: 是否自动重启（默认关闭）
    const autoRelaunchRow = createEl('div', 'ag-st-row');
    autoRelaunchRow.id = 'ag-st-autorelaunch-row';
    const autoRelaunchInfo = createEl('div', 'ag-st-row-info');
    const autoRelaunchLabel = createEl('div', 'ag-st-row-label');
    autoRelaunchLabel.appendChild(createEl('span', '', '自动重启'));
    autoRelaunchLabel.appendChild(
      buildHintControl({
        btnId: 'ag-st-autorelaunch-hint-btn',
        tipId: 'ag-st-autorelaunch-hint-tip',
        ariaLabel: '自动重启说明',
        nodes: [
          createEl('span', '', '需以调试参数'),
          createEl('code', 'ag-st-code-chip', CDP_LAUNCH_FLAG),
          createEl('span', '', '启动才能运行；开启后缺参数时自动重开一次，可与快捷方式共存。')
        ],
        row: autoRelaunchRow,
        sec: secMaster
      })
    );
    autoRelaunchInfo.appendChild(autoRelaunchLabel);
    const autoRelaunchCtrl = createEl('div', 'ag-st-row-ctrl');
    const autoRelaunchSw = createSwitch('自动重启', 'ag-st-autorelaunch-sw', '');
    autoRelaunchCtrl.appendChild(autoRelaunchSw);
    autoRelaunchRow.appendChild(autoRelaunchInfo);
    autoRelaunchRow.appendChild(autoRelaunchCtrl);
    secMaster.appendChild(autoRelaunchRow);

    // Row 3: 带参数快捷方式（点击后创建 + 交互引导）
    const launcherRow = createEl('div', 'ag-st-row is-launcher-row');
    launcherRow.id = 'ag-st-launcher-row';
    const launcherInfo = createEl('div', 'ag-st-row-info');
    const launcherLabel = createEl('div', 'ag-st-row-label');
    launcherLabel.appendChild(createEl('span', '', '带参数快捷方式'));
    launcherLabel.appendChild(
      buildHintControl({
        btnId: 'ag-st-launcher-hint-btn',
        tipId: 'ag-st-launcher-hint-tip',
        ariaLabel: '带参数快捷方式说明',
        text: '创建独立「Antigravity (AgyTheme)」快捷方式，启动免重启，原图标保留且可与自动重启共存。',
        row: launcherRow,
        sec: secMaster
      })
    );
    const launcherBadge = createEl('span', 'ag-st-status-pill', '已创建');
    launcherBadge.id = 'ag-st-launcher-badge';
    launcherBadge.hidden = true;
    launcherLabel.appendChild(launcherBadge);
    launcherInfo.appendChild(launcherLabel);

    const launcherCtrl = createEl('div', 'ag-st-row-ctrl');
    const launcherGuideBtn = createEl('button', 'ag-st-text-btn', '使用引导');
    launcherGuideBtn.id = 'ag-st-launcher-guide-btn';
    launcherGuideBtn.type = 'button';
    launcherGuideBtn.style.display = 'none';
    const launcherRevealBtn = createEl('button', 'ag-st-text-btn', '打开位置');
    launcherRevealBtn.id = 'ag-st-launcher-reveal-btn';
    launcherRevealBtn.type = 'button';
    launcherRevealBtn.style.display = 'none';
    const launcherCreateBtn = createEl('button', 'ag-st-btn is-primary', '创建快捷方式');
    launcherCreateBtn.id = 'ag-st-launcher-create-btn';
    launcherCreateBtn.type = 'button';
    launcherCtrl.appendChild(launcherGuideBtn);
    launcherCtrl.appendChild(launcherRevealBtn);
    launcherCtrl.appendChild(launcherCreateBtn);

    // Inline Interactive User Guidance Panel (shown after clicking Create or toggling Guide)
    const launcherGuide = createEl('div', 'ag-st-guide');
    launcherGuide.id = 'ag-st-launcher-guide';
    launcherGuide.hidden = true;
    launcherGuide.setAttribute('role', 'region');
    launcherGuide.setAttribute('aria-label', '带参数快捷方式使用引导');

    const guideHead = createEl('div', 'ag-st-guide-head');
    const guideLead = createEl('div', 'ag-st-guide-lead');
    const guideIcon = createEl('span', 'ag-st-guide-icon');
    setGuideEmblemIcon(guideIcon, false);
    const guideTitles = createEl('div', 'ag-st-guide-titles');
    const guideTitle = createEl('div', 'ag-st-guide-title', '带参数快捷方式使用引导');
    guideTitle.id = 'ag-st-guide-title';
    const guideSub = createEl('div', 'ag-st-guide-sub', '');
    guideSub.id = 'ag-st-guide-sub';
    guideTitles.appendChild(guideTitle);
    guideTitles.appendChild(guideSub);
    guideLead.appendChild(guideIcon);
    guideLead.appendChild(guideTitles);
    const guideCloseBtn = createEl('button', 'ag-st-text-btn', '收起');
    guideCloseBtn.id = 'ag-st-launcher-guide-close';
    guideCloseBtn.type = 'button';
    guideHead.appendChild(guideLead);
    guideHead.appendChild(guideCloseBtn);
    launcherGuide.appendChild(guideHead);

    const guideArtifact = createEl('div', 'ag-st-guide-artifact');
    guideArtifact.id = 'ag-st-guide-artifact';
    const guideArtifactMeta = createEl('div', 'ag-st-guide-artifact-meta');
    const guidePlatTag = createEl('span', 'ag-st-guide-plat-tag', '');
    guidePlatTag.id = 'ag-st-guide-plat-tag';
    const guidePath = createEl('div', 'ag-st-guide-path', '');
    guidePath.id = 'ag-st-guide-path';
    guideArtifactMeta.appendChild(guidePlatTag);
    guideArtifactMeta.appendChild(guidePath);
    const guideRevealBtn = createEl('button', 'ag-st-btn is-primary', '在资源管理器中定位');
    guideRevealBtn.id = 'ag-st-guide-reveal-btn';
    guideRevealBtn.type = 'button';
    guideArtifact.appendChild(guideArtifactMeta);
    guideArtifact.appendChild(guideRevealBtn);
    launcherGuide.appendChild(guideArtifact);

    const guideSteps = createEl('div', 'ag-st-guide-steps');
    guideSteps.id = 'ag-st-guide-steps';
    launcherGuide.appendChild(guideSteps);

    const guideFoot = createEl('div', 'ag-st-guide-foot');
    const guideStatus = createEl('div', 'ag-st-guide-status');
    guideStatus.id = 'ag-st-guide-status';
    const guideStatusDot = createEl('i', 'ag-st-dot is-idle');
    guideStatusDot.id = 'ag-st-guide-status-dot';
    const guideStatusText = createEl('span', '', '');
    guideStatusText.id = 'ag-st-guide-status-text';
    guideStatus.appendChild(guideStatusDot);
    guideStatus.appendChild(guideStatusText);

    const guideFlagWrap = createEl('div', 'ag-st-guide-flag-wrap');
    guideFlagWrap.appendChild(createEl('span', 'ag-st-guide-flag-label', '启动参数'));
    const guideCopyBtn = createEl('button', 'ag-st-guide-copy');
    guideCopyBtn.id = 'ag-st-guide-copy-flag';
    guideCopyBtn.type = 'button';
    guideCopyBtn.setAttribute('aria-label', '复制启动参数 --remote-debugging-port=0');
    const copySvg = createSvgEl('svg', { width: '12', height: '12', viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' });
    if (copySvg) {
      copySvg.appendChild(createSvgEl('rect', { x: '5.5', y: '5.5', width: '8', height: '8', rx: '1.6', stroke: 'currentColor', 'stroke-width': '1.3' }));
      copySvg.appendChild(createSvgEl('path', { d: 'M10.5 5.5V3.9C10.5 3.12 9.88 2.5 9.1 2.5H3.9C3.12 2.5 2.5 3.12 2.5 3.9V9.1C2.5 9.88 3.12 10.5 3.9 10.5H5.5', stroke: 'currentColor', 'stroke-width': '1.3', 'stroke-linecap': 'round' }));
      guideCopyBtn.appendChild(copySvg);
    }
    const guideCopyLabel = createEl('span', '', CDP_LAUNCH_FLAG);
    guideCopyBtn.appendChild(guideCopyLabel);
    guideFlagWrap.appendChild(guideCopyBtn);
    guideFoot.appendChild(guideStatus);
    guideFoot.appendChild(guideFlagWrap);
    launcherGuide.appendChild(guideFoot);

    launcherRow.appendChild(launcherInfo);
    launcherRow.appendChild(launcherCtrl);
    launcherRow.appendChild(launcherGuide);
    secMaster.appendChild(launcherRow);

    setGrid.appendChild(secMaster);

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
        { val: 'step', label: '单步' },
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

    const resRow = createEl('div', 'ag-st-row is-scene-row');
    resRow.id = 'ag-st-res-row';
    const resInfo = createEl('div', 'ag-st-row-info');
    const resLabel = createEl('div', 'ag-st-row-label');
    resLabel.appendChild(createEl('span', '', '分辨率'));
    const resNote = createEl('div', 'ag-st-inline-note');
    resNote.id = 'ag-st-res-note';
    resLabel.appendChild(
      buildHintControl({
        btnId: 'ag-st-res-hint-btn',
        tipId: 'ag-st-res-hint-tip',
        ariaLabel: '分辨率说明',
        nodes: [resNote],
        row: resRow,
        sec: secDisplay,
        up: true
      })
    );
    resInfo.appendChild(resLabel);
    const resCtrl = createEl('div', 'ag-st-row-ctrl');
    const resSeg = createEl('div', 'ag-st-seg is-quad');
    resSeg.setAttribute('data-set-seg', 'sceneResolution');
    for (let i = 0; i < SCENE_RES_TIERS.length; i++) {
      const tier = SCENE_RES_TIERS[i];
      const b = createEl('button', '', tier.name);
      b.type = 'button';
      b.setAttribute('data-val', tier.val);
      resSeg.appendChild(b);
    }
    resCtrl.appendChild(resSeg);
    resRow.appendChild(resInfo);
    resRow.appendChild(resCtrl);
    secDisplay.appendChild(resRow);

    const qualityRow = createEl('div', 'ag-st-row is-scene-row');
    qualityRow.id = 'ag-st-quality-row';
    const qualityInfo = createEl('div', 'ag-st-row-info');
    const qualityLabel = createEl('div', 'ag-st-row-label');
    qualityLabel.appendChild(createEl('span', '', '画质'));
    const qualityNote = createEl('div', 'ag-st-inline-note');
    qualityNote.id = 'ag-st-quality-note';
    qualityLabel.appendChild(
      buildHintControl({
        btnId: 'ag-st-quality-hint-btn',
        tipId: 'ag-st-quality-hint-tip',
        ariaLabel: '画质说明',
        nodes: [qualityNote],
        row: qualityRow,
        sec: secDisplay,
        up: true
      })
    );
    qualityInfo.appendChild(qualityLabel);
    const qualityCtrl = createEl('div', 'ag-st-row-ctrl');
    const qualitySeg = createEl('div', 'ag-st-seg is-quad');
    qualitySeg.setAttribute('data-set-seg', 'sceneQuality');
    for (let i = 0; i < SCENE_QUALITY_ITEMS.length; i++) {
      const item = SCENE_QUALITY_ITEMS[i];
      const b = createEl('button', '', item.label);
      b.type = 'button';
      b.setAttribute('data-val', item.val);
      const tip = item.label + ' · ' + item.note;
      b.title = tip;
      b.setAttribute('aria-label', tip);
      qualitySeg.appendChild(b);
    }
    qualityCtrl.appendChild(qualitySeg);
    qualityRow.appendChild(qualityInfo);
    qualityRow.appendChild(qualityCtrl);
    secDisplay.appendChild(qualityRow);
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
      if (m.hint) {
        lbl.appendChild(
          buildHintControl({
            btnId: 'ag-st-mod-' + m.key + '-hint-btn',
            tipId: 'ag-st-mod-' + m.key + '-hint-tip',
            ariaLabel: m.label + '说明',
            text: m.hint,
            row,
            sec: secMods,
            up: i >= MODULE_ITEMS.length - 2
          })
        );
      }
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

    const autoRow = createEl('div', 'ag-st-row');
    const autoInfo = createEl('div', 'ag-st-row-info');
    autoInfo.appendChild(createEl('div', 'ag-st-row-label', '静默更新'));
    const autoCtrl = createEl('div', 'ag-st-row-ctrl');
    autoCtrl.appendChild(createSwitch('静默更新', 'ag-st-autoupd-sw', ''));
    autoRow.appendChild(autoInfo);
    autoRow.appendChild(autoCtrl);
    secSys.appendChild(autoRow);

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
    docCtrl.appendChild(docBtn);
    docRow.appendChild(docInfo);
    docRow.appendChild(docCtrl);
    secSys.appendChild(docRow);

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
    dom.themeNotice = themeNotice;
    dom.themeNoticeText = themeNoticeText;
    dom.galleryPanel = galleryPanel;
    dom.settingsPanel = settingsPanel;
    dom.secDisplay = secDisplay;
    dom.secMods = secMods;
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
    dom.resRow = resRow;
    dom.resSeg = resSeg;
    dom.resNote = resNote;
    dom.qualityRow = qualityRow;
    dom.qualitySeg = qualitySeg;
    dom.qualityNote = qualityNote;
    dom.autoSw = byId('ag-st-autoupd-sw');
    dom.masterSw = masterSw;
    dom.autoRelaunchRow = autoRelaunchRow;
    dom.autoRelaunchSw = autoRelaunchSw;
    dom.launcherRow = launcherRow;
    dom.launcherBadge = launcherBadge;
    dom.launcherGuideBtn = launcherGuideBtn;
    dom.launcherRevealBtn = launcherRevealBtn;
    dom.launcherCreateBtn = launcherCreateBtn;
    dom.launcherGuide = launcherGuide;
    dom.guideIcon = guideIcon;
    dom.guideTitle = guideTitle;
    dom.guideSub = guideSub;
    dom.guideCloseBtn = guideCloseBtn;
    dom.guideArtifact = guideArtifact;
    dom.guidePlatTag = guidePlatTag;
    dom.guidePath = guidePath;
    dom.guideRevealBtn = guideRevealBtn;
    dom.guideSteps = guideSteps;
    dom.guideStatus = guideStatus;
    dom.guideStatusDot = guideStatusDot;
    dom.guideStatusText = guideStatusText;
    dom.guideCopyBtn = guideCopyBtn;
    dom.guideCopyLabel = guideCopyLabel;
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
    dom.toastEl = toast;

    bindEvents();
    renderSettings();
  }

  // ============================================================
  // Wide Editorial Theme Cards (Left Real Canvas + Right Monograph)
  // ============================================================

  function resolveCardSubtitle(t, modeKey) {
    const id = String((t && t.id) || '');
    const map = THEME_SCENE_SUBTITLES[id];
    if (map && map[modeKey]) return map[modeKey];
    if (t && typeof t.subtitle === 'string' && t.subtitle.trim()) return t.subtitle.trim();
    return '';
  }

  function resolveStageBackdrop(t, modeKey) {
    const id = String((t && t.id) || '');
    const map = THEME_STAGE_FALLBACKS[id];
    if (map && map[modeKey]) return map[modeKey];
    const sw = t && t.swatches && Array.isArray(t.swatches[modeKey]) ? t.swatches[modeKey] : [];
    if (sw.length >= 2) return 'linear-gradient(145deg, ' + sw[0] + ' 0%, ' + sw[1] + ' 100%)';
    return modeKey === 'dark' ? '#15161A' : '#F4F5F7';
  }

  function createSvgEl(tag, attrs) {
    if (typeof document.createElementNS !== 'function') return null;
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    if (attrs) {
      for (const k in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, k)) {
          el.setAttribute(k, String(attrs[k]));
        }
      }
    }
    return el;
  }

  function applyCustomStageFallbackVars(stageEl, themeObj, mode) {
    if (!stageEl || !themeObj || !stageEl.style || typeof stageEl.style.setProperty !== 'function') return;
    const builtIn =
      themeObj.id === 'washi' ||
      themeObj.id === 'eclipse' ||
      themeObj.id === 'monolith' ||
      themeObj.id === 'classic';
    if (builtIn) return;
    const sw = themeObj.swatches && Array.isArray(themeObj.swatches[mode]) ? themeObj.swatches[mode] : [];
    const accent = (themeObj.accent && themeObj.accent[mode]) || sw[3] || '';
    if (sw[0]) stageEl.style.setProperty('--sk-shell', sw[0]);
    if (sw[1]) stageEl.style.setProperty('--sk-bg', sw[1]);
    if (sw[2]) stageEl.style.setProperty('--sk-composer', sw[2]);
    if (accent) {
      stageEl.style.setProperty('--sk-accent', accent);
      stageEl.style.setProperty('--sk-send-bg', accent);
      stageEl.style.setProperty('--sk-send-fg', isLightColor(accent) ? '#111318' : '#FFFFFF');
    }
  }

  // Authentic Antigravity Home UI skeleton overlaid cleanly on top of the live WebGL2 canvas:
  // frosted left sidebar + quiet upper-middle greeting + bottom-anchored composer island.
  function buildStageSkeleton(themeId) {
    const skel = createEl('div', 'ag-st-skel');
    skel.setAttribute('aria-hidden', 'true');

    const sb = createEl('aside', 'ag-st-skel-sb');
    const sbTop = createEl('div', 'ag-st-skel-sb-top');
    sbTop.appendChild(createEl('i', 'ag-st-skel-brand'));
    sbTop.appendChild(createEl('i', 'ag-st-skel-tool'));
    sbTop.appendChild(createEl('i', 'ag-st-skel-tool'));
    sb.appendChild(sbTop);

    const newBtn = createEl('div', 'ag-st-skel-new');
    newBtn.appendChild(createEl('i', 'ag-st-skel-plus'));
    const newLbl = createEl('span', 'ag-st-skel-bar');
    newLbl.style.width = '54%';
    newBtn.appendChild(newLbl);
    sb.appendChild(newBtn);

    const nav = createEl('div', 'ag-st-skel-nav');
    const navSpecs = [
      { w: '56%', on: false },
      { w: '46%', on: false },
      { w: '62%', on: true }
    ];
    for (let i = 0; i < navSpecs.length; i++) {
      const nr = createEl('div', 'ag-st-skel-nav-row' + (navSpecs[i].on ? ' is-on' : ''));
      nr.appendChild(createEl('i', 'ag-st-skel-ico'));
      const nb = createEl('span', 'ag-st-skel-bar');
      nb.style.width = navSpecs[i].w;
      nr.appendChild(nb);
      nav.appendChild(nr);
    }
    sb.appendChild(nav);

    sb.appendChild(createEl('div', 'ag-st-skel-sep'));

    const list = createEl('div', 'ag-st-skel-list');
    const rowWidths = ['76%', '58%', '84%', '48%', '68%', '54%'];
    for (let i = 0; i < rowWidths.length; i++) {
      const r = createEl('span', 'ag-st-skel-row');
      r.style.width = rowWidths[i];
      list.appendChild(r);
    }
    sb.appendChild(list);

    const foot = createEl('div', 'ag-st-skel-sb-foot');
    foot.appendChild(createEl('i', 'ag-st-skel-ico'));
    const fb = createEl('span', 'ag-st-skel-bar');
    fb.style.width = '44%';
    foot.appendChild(fb);
    sb.appendChild(foot);

    const main = createEl('div', 'ag-st-skel-main');

    const greet = createEl('div', 'ag-st-skel-greet');
    greet.appendChild(createEl('span', 'ag-st-skel-greet-text', '接下来做什么？'));
    if (themeId === 'washi') {
      greet.appendChild(createEl('i', 'ag-st-skel-seal'));
    }
    main.appendChild(greet);

    const composer = createEl('div', 'ag-st-skel-composer');
    if (themeId === 'washi') {
      const sprig = createSvgEl('svg', {
        class: 'ag-st-skel-plum',
        viewBox: '0 0 42 16',
        fill: 'none'
      });
      if (sprig) {
        const branch = createSvgEl('path', {
          d: 'M3 13 C12 12 22 9 39 5 M19 10 C23 6 27 4 32 3',
          stroke: 'currentColor',
          'stroke-width': '1.05',
          'stroke-linecap': 'round',
          opacity: '0.72'
        });
        const buds = [
          { cx: 14, cy: 10.6, r: 1.55 },
          { cx: 24, cy: 6.4, r: 1.8 },
          { cx: 31.5, cy: 3.3, r: 1.35 },
          { cx: 36, cy: 5.5, r: 1.45 }
        ];
        if (branch) sprig.appendChild(branch);
        for (let b = 0; b < buds.length; b++) {
          const dot = createSvgEl('circle', {
            cx: buds[b].cx,
            cy: buds[b].cy,
            r: buds[b].r,
            fill: 'var(--sk-accent)'
          });
          if (dot) sprig.appendChild(dot);
        }
        composer.appendChild(sprig);
      }
    } else if (themeId === 'monolith') {
      composer.appendChild(createEl('div', 'ag-st-skel-crest'));
    }

    const cMeta = createEl('div', 'ag-st-skel-c-meta');
    const chipWidths = ['20px', '28px', '18px'];
    for (let i = 0; i < chipWidths.length; i++) {
      const ch = createEl('span', 'ag-st-skel-chip');
      ch.style.width = chipWidths[i];
      cMeta.appendChild(ch);
    }
    composer.appendChild(cMeta);

    composer.appendChild(createEl('div', 'ag-st-skel-c-input'));

    const cFoot = createEl('div', 'ag-st-skel-c-foot');
    const cLeft = createEl('div', 'ag-st-skel-c-left');
    cLeft.appendChild(createEl('i', 'ag-st-skel-c-dot'));
    cLeft.appendChild(createEl('span', 'ag-st-skel-c-model'));
    cFoot.appendChild(cLeft);

    const cRight = createEl('div', 'ag-st-skel-c-right');
    cRight.appendChild(createEl('span', 'ag-st-skel-c-auto'));
    const send = createEl('span', 'ag-st-skel-send');
    const arrow = createSvgEl('svg', {
      viewBox: '0 0 12 12',
      fill: 'none',
      width: '8',
      height: '8'
    });
    if (arrow) {
      const p = createSvgEl('path', {
        d: 'M6 9.5V2.8M3.2 5.4L6 2.5L8.8 5.4',
        stroke: 'currentColor',
        'stroke-width': '1.65',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round'
      });
      if (p) arrow.appendChild(p);
      send.appendChild(arrow);
    }
    cRight.appendChild(send);
    cFoot.appendChild(cRight);
    composer.appendChild(cFoot);

    main.appendChild(composer);
    skel.appendChild(sb);
    skel.appendChild(main);
    return skel;
  }

  function renderThemeCard(t, index) {
    const id = String(t.id || '');
    const active = id !== '' && id === st.activeTheme;
    const cardMode = st.cardModes[id] === 'dark' || st.cardModes[id] === 'light' ? st.cardModes[id] : st.mode;
    st.cardModes[id] = cardMode;

    const displayName = (t && typeof t.name === 'string' && t.name.trim()) || THEME_FALLBACK_NAMES[id] || id;
    const desc = (t && typeof t.description === 'string' && t.description.trim()) || '';

    const card = createEl('article', 'ag-st-card' + (active ? ' is-active' : ''));
    card.setAttribute('role', 'button');
    card.tabIndex = 0;
    card.setAttribute('data-theme-id', id);
    card.setAttribute('data-active', active ? 'true' : 'false');
    card.setAttribute('aria-pressed', active ? 'true' : 'false');
    card.setAttribute('aria-label', displayName);

    // Left: 16:10 live WebGL2 artwork canvas + authentic Antigravity Home UI skeleton
    const stage = createEl('div', 'ag-st-stage');
    stage.setAttribute('data-scene-theme', id);
    stage.setAttribute('data-scene-mode', cardMode);
    stage.style.setProperty('--st-stage-fallback', resolveStageBackdrop(t, cardMode));
    applyCustomStageFallbackVars(stage, t, cardMode);

    const mainCanvas = createEl('canvas', 'ag-st-stage-canvas');
    mainCanvas.width = StudioSceneEngine.RENDER_W;
    mainCanvas.height = StudioSceneEngine.RENDER_H;
    mainCanvas.setAttribute('aria-hidden', 'true');
    stage.appendChild(mainCanvas);
    stage.appendChild(buildStageSkeleton(id));

    // Right: Monograph editorial metadata + Light/Dark live thumbnail switchers
    const body = createEl('div', 'ag-st-card-body');

    const top = createEl('div', 'ag-st-card-top');
    const idxLabel = (index + 1 < 10 ? '0' : '') + (index + 1);
    top.appendChild(createEl('span', 'ag-st-card-idx', idxLabel));

    const stateSlot = createEl('div', 'ag-st-card-state');
    const activeBadge = createEl('span', 'ag-st-card-active');
    activeBadge.appendChild(createEl('i'));
    activeBadge.appendChild(createEl('span', '', '使用中'));
    stateSlot.appendChild(activeBadge);
    stateSlot.appendChild(createEl('span', 'ag-st-card-apply', '切换'));
    top.appendChild(stateSlot);
    body.appendChild(top);

    const copy = createEl('div', 'ag-st-card-copy');
    copy.appendChild(createEl('h2', 'ag-st-card-name', displayName));
    const subEl = createEl('div', 'ag-st-card-sub', resolveCardSubtitle(t, cardMode));
    copy.appendChild(subEl);
    if (desc) {
      copy.appendChild(createEl('p', 'ag-st-card-desc', desc));
    }
    body.appendChild(copy);

    // Bottom: Real-rendered Light & Dark side-by-side preview thumbnails
    const thumbs = createEl('div', 'ag-st-thumbs');
    const thumbBtns = [];

    function setCardPreview(nextMode) {
      const m = nextMode === 'dark' ? 'dark' : 'light';
      if (st.cardModes[id] === m) return;
      st.cardModes[id] = m;
      StudioSceneEngine.stopHover();
      stage.setAttribute('data-scene-mode', m);
      stage.style.setProperty('--st-stage-fallback', resolveStageBackdrop(t, m));
      applyCustomStageFallbackVars(stage, t, m);
      subEl.textContent = resolveCardSubtitle(t, m);
      for (let k = 0; k < thumbBtns.length; k++) {
        const on = thumbBtns[k].getAttribute('data-thumb-mode') === m;
        thumbBtns[k].classList.toggle('is-selected', on);
        thumbBtns[k].setAttribute('aria-pressed', on ? 'true' : 'false');
      }
      StudioSceneEngine.attach(mainCanvas, id, m, true, true, true, true);
    }

    const modeSpecs = [
      { key: 'light', label: '浅色' },
      { key: 'dark', label: '深色' }
    ];
    for (let mIdx = 0; mIdx < modeSpecs.length; mIdx++) {
      const ms = modeSpecs[mIdx];
      const on = cardMode === ms.key;
      const tb = createEl('button', 'ag-st-thumb' + (on ? ' is-selected' : ''));
      tb.type = 'button';
      tb.setAttribute('data-thumb-mode', ms.key);
      tb.setAttribute('aria-pressed', on ? 'true' : 'false');
      tb.setAttribute('aria-label', displayName + ' ' + ms.label + '预览');
      tb.style.setProperty('--st-thumb-bg', resolveStageBackdrop(t, ms.key));

      const tcv = createEl('canvas', 'ag-st-thumb-canvas');
      tcv.width = 288;
      tcv.height = 180;
      tcv.setAttribute('aria-hidden', 'true');
      tb.appendChild(tcv);
      tb.appendChild(createEl('span', 'ag-st-thumb-tag', ms.label));

      tb.addEventListener('click', (e) => {
        if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
        setCardPreview(ms.key);
      });

      thumbBtns.push(tb);
      thumbs.appendChild(tb);
      StudioSceneEngine.attach(tcv, id, ms.key, ms.key === cardMode, false, ms.key === cardMode, false);
    }

    body.appendChild(thumbs);
    card.appendChild(stage);
    card.appendChild(body);

    // Mount real canvas artwork onto main stage (bgOnly=true avoids duplicate 2D chrome on Classic)
    StudioSceneEngine.attach(mainCanvas, id, cardMode, true, true, true, false);
    StudioSceneEngine.bindStageHover(stage, mainCanvas, id, () => st.cardModes[id] || st.mode);

    card.addEventListener('click', () => selectTheme(id));
    card.addEventListener('keydown', (e) => {
      if (!e || (e.key !== 'Enter' && e.key !== ' ')) return;
      if (e.target && e.target !== card) return;
      e.preventDefault();
      selectTheme(id);
    });
    return card;
  }

  function createLoadingCard(delayMs) {
    const card = createEl('div', 'ag-st-loading-card');
    if (card.style && typeof card.style.setProperty === 'function') {
      card.style.setProperty('--st-loading-delay', delayMs + 'ms');
    }

    card.appendChild(createEl('div', 'ag-st-loading-stage ag-st-shimmer'));

    const body = createEl('div', 'ag-st-loading-body');

    const top = createEl('div', 'ag-st-loading-top');
    top.appendChild(createEl('span', 'ag-st-loading-line is-idx ag-st-shimmer'));
    top.appendChild(createEl('span', 'ag-st-loading-line is-pill ag-st-shimmer'));
    body.appendChild(top);

    const copy = createEl('div', 'ag-st-loading-copy');
    copy.appendChild(createEl('span', 'ag-st-loading-line is-title ag-st-shimmer'));
    copy.appendChild(createEl('span', 'ag-st-loading-line is-sub ag-st-shimmer'));
    copy.appendChild(createEl('span', 'ag-st-loading-line is-desc ag-st-shimmer'));
    copy.appendChild(createEl('span', 'ag-st-loading-line is-desc is-short ag-st-shimmer'));
    body.appendChild(copy);

    const thumbs = createEl('div', 'ag-st-loading-thumbs');
    thumbs.appendChild(createEl('div', 'ag-st-loading-thumb ag-st-shimmer'));
    thumbs.appendChild(createEl('div', 'ag-st-loading-thumb ag-st-shimmer'));
    body.appendChild(thumbs);

    card.appendChild(body);
    return card;
  }

  function renderGalleryLoading(targetGrid) {
    const grid = targetGrid || dom.grid || byId('ag-st-grid');
    if (!grid) return;
    st.galleryLoading = true;
    grid.setAttribute('aria-busy', 'true');
    grid.textContent = '';

    const wrap = createEl('div', 'ag-st-loading');
    wrap.setAttribute('role', 'status');
    wrap.setAttribute('aria-live', 'polite');

    const bar = createEl('div', 'ag-st-loading-bar');
    const spinner = createEl('span', 'ag-st-spinner');
    spinner.setAttribute('aria-hidden', 'true');
    bar.appendChild(spinner);
    bar.appendChild(createEl('span', 'ag-st-loading-label', '正在加载主题列表…'));
    wrap.appendChild(bar);

    const cards = createEl('div', 'ag-st-loading-cards');
    cards.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 3; i++) {
      cards.appendChild(createLoadingCard(i * 140));
    }
    wrap.appendChild(cards);
    grid.appendChild(wrap);
  }

  function renderGalleryEmpty(msg, targetGrid) {
    const grid = targetGrid || dom.grid || byId('ag-st-grid');
    if (!grid) return;
    st.galleryLoading = false;
    grid.removeAttribute('aria-busy');
    grid.textContent = '';
    grid.appendChild(createEl('div', 'ag-st-empty', msg));
  }

  function renderGallery() {
    const grid = dom.grid || byId('ag-st-grid');
    if (!grid) return;
    StudioSceneEngine.stopHover();
    StudioSceneEngine.resetSubscribers();
    st.galleryLoading = false;
    grid.removeAttribute('aria-busy');
    grid.textContent = '';
    if (!Array.isArray(st.themes) || st.themes.length === 0) {
      st.themesSig = '';
      grid.appendChild(createEl('div', 'ag-st-empty', '暂无主题'));
      syncThemeNotice();
      return;
    }
    st.themesSig = themesSignature(st.themes);
    const sorted = st.themes.slice().sort((a, b) => (Number(a.order) || 99) - (Number(b.order) || 99));
    if (typeof document.createDocumentFragment === 'function') {
      const frag = document.createDocumentFragment();
      for (let i = 0; i < sorted.length; i++) {
        frag.appendChild(renderThemeCard(sorted[i], i));
      }
      grid.appendChild(frag);
    } else {
      for (let i = 0; i < sorted.length; i++) {
        grid.appendChild(renderThemeCard(sorted[i], i));
      }
    }
    syncThemeNotice();
  }

  function syncGalleryActiveState() {
    const grid = dom.grid || byId('ag-st-grid');
    const cards = grid ? grid.children : document.querySelectorAll('.ag-st-card[data-theme-id]');
    for (let i = 0; i < cards.length; i++) {
      const card = cards[i];
      const themeId = typeof card.getAttribute === 'function' ? card.getAttribute('data-theme-id') : null;
      if (!themeId) continue;
      const on = themeId === st.activeTheme;
      card.classList.toggle('is-active', on);
      card.setAttribute('data-active', on ? 'true' : 'false');
      card.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    syncThemeNotice();
  }

  function isStudioThemeEnabled(data) {
    const s = data && typeof data === 'object' ? data : st.settings;
    return (
      !(s && s.config && s.config.enabled === false) &&
      !(s && s.config && s.config.modules && s.config.modules.theme === false) &&
      !(s && s.installedFeatures && s.installedFeatures.theme === false)
    );
  }

  function selectTheme(id) {
    if (!id) return;
    const prevTheme = st.committedTheme || st.activeTheme || '';
    const prevActiveTheme = st.activeTheme || '';
    const styleEl = document.getElementById('ag-theme-pack');
    const prevCss = styleEl && typeof styleEl.textContent === 'string' ? styleEl.textContent : '';
    const canApplyVisual = isStudioThemeEnabled();
    if (canApplyVisual) {
      st.activeTheme = id;
      syncGalleryActiveState();
      if (Object.prototype.hasOwnProperty.call(st.themeCssCache, id)) {
        if (document.documentElement) {
          document.documentElement.setAttribute('data-ag-theme', id);
        }
        fetchStudioThemeCss(id, '');
      }
    }

    const seq = ++st.themeReqSeq;
    const saveSeq = ++st.settingsSaveSeq;
    const run = () => {
      if (seq !== st.themeReqSeq) return;
      return callBackend('studio_save_settings', { theme: id })
        .then((data) => {
          const resolvedTheme =
            (data && data.config && typeof data.config.theme === 'string' && data.config.theme.trim()) || id;
          st.committedTheme = resolvedTheme;
          st.lastSettingsAt = Date.now();
          if (data && typeof data === 'object') {
            st.settings = data;
            st.settingsLoaded = true;
            if (typeof data.themeCss === 'string' && data.themeCss.trim() && !isHostCraftCss(data.themeCss)) {
              st.themeCssCache[resolvedTheme] = data.themeCss;
            }
          }
          if (seq !== st.themeReqSeq) return;
          if (saveSeq === st.settingsSaveSeq) {
            applySettingsData(data, true);
          } else if (
            isStudioThemeEnabled(data) &&
            st.activeTheme === resolvedTheme &&
            data &&
            typeof data.themeCss === 'string' &&
            data.themeCss.trim()
          ) {
            if (document.documentElement) {
              document.documentElement.setAttribute('data-ag-theme', resolvedTheme);
            }
            cacheAndApplyThemeCss(resolvedTheme, data.themeCss);
          }
        })
        .catch((err) => {
          if (seq !== st.themeReqSeq) return;
          if (canApplyVisual && isStudioThemeEnabled()) {
            const rollbackTheme = st.committedTheme || prevTheme;
            const rollbackCss = rollbackTheme && rollbackTheme === prevActiveTheme ? prevCss : '';
            st.activeTheme = rollbackTheme;
            if (document.documentElement) {
              if (rollbackTheme) document.documentElement.setAttribute('data-ag-theme', rollbackTheme);
              else document.documentElement.removeAttribute('data-ag-theme');
            }
            syncGalleryActiveState();
            if (rollbackTheme) {
              fetchStudioThemeCss(rollbackTheme, rollbackCss);
            } else {
              st.themeCssReqSeq++;
              st.themeCssPendingId = '';
              setThemePackStyle(rollbackCss);
              scheduleAccentContrast();
            }
          }
          showToast((err && err.message) || '保存失败', true);
        });
    };
    st.settingsSaveQueue = st.settingsSaveQueue.then(run, run);
  }

  // ============================================================
  // Settings Rendering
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

    if (st.applyingUpdate) {
      if (verDot) verDot.style.display = 'inline-block';
      verEl.textContent = avail ? cur + ' → ' + latest : cur;
      setInlineNote(noteEl, u.message || '正在启动更新…', '');
      btn.className = 'ag-st-btn is-primary';
      btn.disabled = true;
      btn.textContent = '更新中…';
      return;
    }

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
      btn.disabled = st.rollingBack;
      btn.textContent = '立即更新';
      return;
    }

    const checking = st.checkingUpdate || phase === 'checking';
    if (verDot) verDot.style.display = 'none';
    verEl.textContent = cur;
    btn.className = 'ag-st-btn';
    btn.disabled = checking || st.rollingBack;
    btn.textContent = checking ? '检查中…' : '检查更新';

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

  function currentUiSceneResolution() {
    const seg = dom.resSeg || document.querySelector('[data-set-seg="sceneResolution"]');
    if (seg) {
      const onBtn = seg.querySelector('button.is-on[data-val]');
      if (onBtn) return normalizeSceneResolution(onBtn.getAttribute('data-val'));
    }
    return normalizeSceneResolution(st.settings && st.settings.config && st.settings.config.sceneResolution);
  }

  function syncSceneResolutionUi(activeVal) {
    const model = computeMonitorResModel();
    const active = normalizeSceneResolution(activeVal);
    const seg = dom.resSeg || document.querySelector('[data-set-seg="sceneResolution"]');
    let activeTier = model.tiers[3];
    if (seg) {
      const btns = seg.querySelectorAll('button[data-val]');
      for (let i = 0; i < btns.length; i++) {
        const b = btns[i];
        const val = b.getAttribute('data-val');
        let tier = null;
        for (let j = 0; j < model.tiers.length; j++) {
          if (model.tiers[j].val === val) {
            tier = model.tiers[j];
            break;
          }
        }
        if (!tier) continue;
        if (tier.val === active) activeTier = tier;
        b.textContent = tier.label;
        const tip = tier.name + ' · ' + tier.w + '×' + tier.h;
        b.title = tip;
        b.setAttribute('aria-label', tip);
      }
    } else {
      for (let j = 0; j < model.tiers.length; j++) {
        if (model.tiers[j].val === active) {
          activeTier = model.tiers[j];
          break;
        }
      }
    }
    const noteEl = dom.resNote || byId('ag-st-res-note');
    if (noteEl && activeTier) {
      const suffix = active === 'native' ? '（原生 · 默认）' : '';
      const text = '显示器 ' + model.physW + '×' + model.physH + ' · 渲染 ' + activeTier.w + '×' + activeTier.h + suffix;
      setInlineNote(noteEl, text, '');
    }
  }

  function syncSceneQualityUi(activeVal) {
    const active = normalizeSceneQuality(activeVal);
    let item = SCENE_QUALITY_ITEMS[2];
    for (let i = 0; i < SCENE_QUALITY_ITEMS.length; i++) {
      if (SCENE_QUALITY_ITEMS[i].val === active) {
        item = SCENE_QUALITY_ITEMS[i];
        break;
      }
    }
    const noteEl = dom.qualityNote || byId('ag-st-quality-note');
    if (noteEl && item) {
      setInlineNote(noteEl, item.note, '');
    }
  }

  function syncSceneRowsMuted(dynOn) {
    const muted = !dynOn;
    if (dom.resRow) dom.resRow.classList.toggle('is-muted', muted);
    if (dom.qualityRow) dom.qualityRow.classList.toggle('is-muted', muted);
  }

  function refreshGalleryForSceneChange() {
    if (!Array.isArray(st.themes) || st.themes.length === 0) return;
    if (document.hidden || st.tab !== 'gallery') {
      st.galleryDirty = true;
    } else {
      st.galleryDirty = false;
      renderGallery();
    }
  }

  function renderLauncherGuide() {
    const guide = dom.launcherGuide || byId('ag-st-launcher-guide');
    if (!guide) return;
    const s = st.settings || {};
    const launcherPath = typeof s.launcherPath === 'string' ? s.launcherPath.trim() : '';
    const hasErr = Boolean(st.launcherError);
    const shouldShow = Boolean(st.launcherGuideOpen && (launcherPath || hasErr));
    guide.hidden = !shouldShow;
    if (!shouldShow) return;

    const copy = getLauncherPlatformCopy(s.platform);
    guide.classList.toggle('is-warn', hasErr);
    setGuideEmblemIcon(dom.guideIcon, hasErr);

    if (dom.guideTitle) {
      dom.guideTitle.textContent = hasErr
        ? '未检测到 Antigravity 安装位置'
        : st.launcherJustCreated
          ? '快捷方式已创建'
          : '快捷方式使用引导';
    }
    if (dom.guideSub) {
      dom.guideSub.textContent = hasErr
        ? st.launcherError + '；可手动附带启动参数或开启「自动重启」。'
        : '原图标完整保留；用新快捷方式启动免重启，可与「自动重启」共存。';
    }

    if (dom.guideArtifact) {
      dom.guideArtifact.hidden = hasErr || !launcherPath;
    }
    if (dom.guidePlatTag) {
      dom.guidePlatTag.textContent = copy.platTag;
    }
    if (dom.guidePath) {
      dom.guidePath.textContent = launcherPath;
      dom.guidePath.title = launcherPath;
    }
    if (dom.guideRevealBtn) {
      dom.guideRevealBtn.textContent = copy.fullReveal;
      dom.guideRevealBtn.classList.toggle('is-primary', Boolean(st.launcherJustCreated && !hasErr));
    }

    const stepsContainer = dom.guideSteps || byId('ag-st-guide-steps');
    if (stepsContainer) {
      clearChildren(stepsContainer);
      const list = hasErr ? copy.manualSteps : copy.steps;
      stepsContainer.classList.toggle('is-two-col', list.length === 2);
      for (let i = 0; i < list.length; i++) {
        const step = list[i];
        const card = createEl('div', 'ag-st-guide-step');
        const head = createEl('div', 'ag-st-guide-step-head');
        head.appendChild(createEl('span', 'ag-st-guide-num', String(i + 1)));
        head.appendChild(createEl('span', 'ag-st-guide-step-title', step.title));
        card.appendChild(head);
        card.appendChild(createEl('div', 'ag-st-guide-step-desc', step.desc));
        stepsContainer.appendChild(card);
      }
    }

    const doc = st.doctor;
    const disconnected = Boolean(doc && doc.cdpReachable === false);
    const connected = Boolean(doc && doc.cdpReachable === true);
    if (dom.guideStatus && dom.guideStatusDot && dom.guideStatusText) {
      dom.guideStatus.classList.toggle('is-warn', disconnected);
      if (disconnected) {
        dom.guideStatusDot.className = 'ag-st-dot is-warn';
        dom.guideStatusText.textContent = '当前窗口未带调试参数，退出后用新快捷方式打开即生效';
      } else if (connected) {
        dom.guideStatusDot.className = 'ag-st-dot';
        dom.guideStatusText.textContent = '当前窗口已生效，下次起用新快捷方式启动即可免重启';
      } else {
        dom.guideStatusDot.className = 'ag-st-dot is-idle';
        dom.guideStatusText.textContent = '原图标仍可随时用于打开原版界面';
      }
    }

    if (dom.guideCopyBtn && dom.guideCopyLabel) {
      dom.guideCopyBtn.classList.toggle('is-primary', hasErr && !st.flagCopied);
      dom.guideCopyBtn.classList.toggle('is-copied', Boolean(st.flagCopied));
      dom.guideCopyLabel.textContent = st.flagCopied ? '已复制 ' + CDP_LAUNCH_FLAG : CDP_LAUNCH_FLAG;
    }
  }

  function renderSettings() {
    renderUpdateSection();
    const s = st.settings;
    if (s && st.settingsLoaded) {
      const cfg = s.config || {};
      const feats = s.installedFeatures || {};

      const masterEnabled = cfg.enabled !== false;
      const autoRelaunchOn = Boolean(cfg.autoRelaunch);
      const launcherPath = typeof s.launcherPath === 'string' ? s.launcherPath.trim() : '';
      const platCopy = getLauncherPlatformCopy(s.platform);
      const effectiveSceneRes = normalizeSceneResolution(cfg.sceneResolution);
      const effectiveSceneQuality = normalizeSceneQuality(cfg.sceneQuality);

      for (let i = 0; i < dom.segRows.length; i++) {
        const seg = dom.segRows[i];
        const cur =
          seg.key === 'sceneResolution'
            ? effectiveSceneRes
            : seg.key === 'sceneQuality'
              ? effectiveSceneQuality
              : cfg[seg.key];
        for (let j = 0; j < seg.buttons.length; j++) {
          const b = seg.buttons[j];
          const on = b.getAttribute('data-val') === cur;
          b.disabled = false;
          b.classList.toggle('is-on', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        }
      }

      syncSceneResolutionUi(effectiveSceneRes);
      syncSceneQualityUi(effectiveSceneQuality);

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

      const dynOn = cfg.dynamicBackground !== false;
      const dynSw = dom.dynSw || byId('ag-st-dynbg-sw');
      if (dynSw) {
        dynSw.disabled = false;
        dynSw.classList.toggle('is-on', dynOn);
        dynSw.setAttribute('aria-checked', dynOn ? 'true' : 'false');
      }
      syncSceneRowsMuted(dynOn);

      const autoSw = dom.autoSw || byId('ag-st-autoupd-sw');
      if (autoSw) {
        const on = Boolean(cfg.autoUpdate);
        autoSw.disabled = false;
        autoSw.classList.toggle('is-on', on);
        autoSw.setAttribute('aria-checked', on ? 'true' : 'false');
      }

      const masterSw = dom.masterSw || byId('ag-st-master-sw');
      if (masterSw) {
        masterSw.disabled = false;
        masterSw.classList.toggle('is-on', masterEnabled);
        masterSw.setAttribute('aria-checked', masterEnabled ? 'true' : 'false');
      }
      const autoRelaunchSw = dom.autoRelaunchSw || byId('ag-st-autorelaunch-sw');
      if (autoRelaunchSw) {
        autoRelaunchSw.disabled = false;
        autoRelaunchSw.classList.toggle('is-on', autoRelaunchOn);
        autoRelaunchSw.setAttribute('aria-checked', autoRelaunchOn ? 'true' : 'false');
      }
      if (dom.autoRelaunchRow) dom.autoRelaunchRow.classList.toggle('is-muted', !masterEnabled);
      if (dom.launcherRow) dom.launcherRow.classList.toggle('is-muted', !masterEnabled);

      const launcherBadge = dom.launcherBadge || byId('ag-st-launcher-badge');
      if (launcherBadge) {
        launcherBadge.hidden = !launcherPath;
      }
      const launcherGuideBtn = dom.launcherGuideBtn || byId('ag-st-launcher-guide-btn');
      if (launcherGuideBtn) {
        const showGuideToggle = Boolean(launcherPath || st.launcherGuideOpen);
        launcherGuideBtn.style.display = showGuideToggle ? 'inline-flex' : 'none';
        launcherGuideBtn.textContent = st.launcherGuideOpen ? '收起引导' : '使用引导';
      }
      const launcherRevealBtn = dom.launcherRevealBtn || byId('ag-st-launcher-reveal-btn');
      if (launcherRevealBtn) {
        launcherRevealBtn.style.display = launcherPath ? 'inline-flex' : 'none';
        launcherRevealBtn.textContent = platCopy.shortReveal;
      }
      const launcherCreateBtn = dom.launcherCreateBtn || byId('ag-st-launcher-create-btn');
      if (launcherCreateBtn) {
        launcherCreateBtn.disabled = st.creatingLauncher;
        launcherCreateBtn.classList.toggle('is-primary', !launcherPath);
        launcherCreateBtn.textContent = st.creatingLauncher
          ? '创建中…'
          : launcherPath
            ? '重新创建'
            : '创建快捷方式';
      }

      if (dom.secDisplay) dom.secDisplay.classList.toggle('is-master-off', !masterEnabled);
      if (dom.secMods) dom.secMods.classList.toggle('is-master-off', !masterEnabled);

      const rbBtn = dom.rbBtn || byId('ag-st-rb-btn');
      if (rbBtn) {
        const show = Boolean(s.rollbackAvailable || st.rollingBack);
        rbBtn.style.display = show ? 'inline-flex' : 'none';
        rbBtn.classList.toggle('is-confirm', !st.rollingBack && st.rollbackConfirm);
        rbBtn.disabled = st.rollingBack || st.applyingUpdate;
        rbBtn.textContent = st.rollingBack ? '回滚中…' : st.rollbackConfirm ? '确认回滚？' : '回滚';
      }
    } else {
      for (let i = 0; i < dom.segRows.length; i++) {
        const seg = dom.segRows[i];
        for (let j = 0; j < seg.buttons.length; j++) {
          seg.buttons[j].disabled = true;
        }
      }
      for (let i = 0; i < MODULE_ITEMS.length; i++) {
        const sw = dom.modSwByKey[MODULE_ITEMS[i].key];
        if (sw) sw.disabled = true;
      }
      const dynSw = dom.dynSw || byId('ag-st-dynbg-sw');
      if (dynSw) dynSw.disabled = true;
      const autoSw = dom.autoSw || byId('ag-st-autoupd-sw');
      if (autoSw) autoSw.disabled = true;
      const masterSw = dom.masterSw || byId('ag-st-master-sw');
      if (masterSw) masterSw.disabled = true;
      const autoRelaunchSw = dom.autoRelaunchSw || byId('ag-st-autorelaunch-sw');
      if (autoRelaunchSw) autoRelaunchSw.disabled = true;
      const launcherCreateBtn = dom.launcherCreateBtn || byId('ag-st-launcher-create-btn');
      if (launcherCreateBtn) launcherCreateBtn.disabled = true;
      syncSceneResolutionUi('native');
      syncSceneQualityUi('high');
      syncSceneRowsMuted(true);
    }

    const docDot = dom.docDot || byId('ag-st-doc-dot');
    const docNote = dom.docNote || byId('ag-st-doc-note');
    if (docDot && docNote) {
      const doc = st.doctor;
      const disconnected = Boolean(doc && doc.cdpReachable === false);
      if (!doc) {
        docDot.className = 'ag-st-dot is-idle';
        setInlineNote(docNote, st.userCheckedDoctor ? '检测中…' : '', '');
      } else if (disconnected) {
        docDot.className = 'ag-st-dot is-warn';
        setInlineNote(docNote, '调试端口未连接，请用带参数快捷方式打开或开启上方「自动重启」后重开', 'warn');
      } else if (doc.ok) {
        docDot.className = 'ag-st-dot';
        setInlineNote(docNote, st.userCheckedDoctor ? '已连接' : '', '');
      } else {
        docDot.className = 'ag-st-dot is-err';
        const rawSummary = String(doc.summary || '').trim();
        const cleanSummary = !rawSummary || /\bCDP\b/i.test(rawSummary) ? '连接异常' : rawSummary;
        setInlineNote(docNote, cleanSummary, 'err');
      }
    }
    renderLauncherGuide();
    syncThemeNotice();
  }

  function themesSignature(list) {
    if (!Array.isArray(list) || list.length === 0) return '';
    return st.mode + '|' + list.map((t) => [t.id, t.name, t.subtitle || '', t.order].join(':')).join(';');
  }

  function applySettingsData(data, keepActiveTheme, extraThemeCss) {
    if (!data || typeof data !== 'object') return;
    st.settings = data;
    st.settingsLoaded = true;
    if (Array.isArray(data.themes)) {
      st.themes = data.themes;
    }
    const cfgTheme = data.config && typeof data.config.theme === 'string' ? data.config.theme.trim() : '';
    if (cfgTheme) st.committedTheme = cfgTheme;
    const incomingCss =
      typeof extraThemeCss === 'string' && extraThemeCss.trim()
        ? extraThemeCss
        : typeof data.themeCss === 'string' && data.themeCss.trim()
          ? data.themeCss
          : '';
    const themeEnabled = isStudioThemeEnabled(data);
    if (!themeEnabled) {
      st.activeTheme = '';
      if (document.documentElement) {
        document.documentElement.removeAttribute('data-ag-theme');
      }
      st.themeCssReqSeq++;
      st.themeCssPendingId = '';
      setThemePackStyle('');
      syncGalleryActiveState();
      scheduleAccentContrast();
    } else {
      if (!st.activeTheme) {
        st.activeTheme = cfgTheme || (st.themes[0] ? String(st.themes[0].id || '') : '');
      } else if (!keepActiveTheme && cfgTheme) {
        st.activeTheme = cfgTheme;
      }
      if (st.activeTheme) {
        if (document.documentElement) {
          document.documentElement.setAttribute('data-ag-theme', st.activeTheme);
        }
        if (incomingCss && (!cfgTheme || cfgTheme === st.activeTheme)) {
          cacheAndApplyThemeCss(st.activeTheme, incomingCss);
        } else {
          fetchStudioThemeCss(st.activeTheme, '');
        }
      }
    }
    const cfgQuality = normalizeSceneQuality(data.config && data.config.sceneQuality);
    const cfgRes = normalizeSceneResolution(data.config && data.config.sceneResolution);
    const qualityChanged = StudioSceneEngine.setScenePrefs(cfgQuality, cfgRes);
    const nextSig = themesSignature(st.themes);
    if (nextSig !== st.themesSig || st.galleryLoading) {
      st.themesSig = nextSig;
      renderGallery();
    } else if (qualityChanged) {
      refreshGalleryForSceneChange();
      syncGalleryActiveState();
    } else {
      syncGalleryActiveState();
    }
    renderSettings();
    const phase = data.update && data.update.phase;
    if (phase === 'downloading' || phase === 'verifying' || phase === 'installing' || phase === 'restarting') {
      startUpdatePoll();
    }
  }

  function hydrateFromToolResult(payload) {
    if (!payload || typeof payload !== 'object') return;
    mcpHydrated = true;
    if (mcpFallbackTimer) {
      clearTimeout(mcpFallbackTimer);
      mcpFallbackTimer = 0;
    }
    if (payload.doctor && typeof payload.doctor === 'object') {
      st.doctor = payload.doctor;
      st.lastDoctorAt = Date.now();
    }
    const extractedThemes = Array.isArray(payload.themes)
      ? payload.themes
      : payload.themes && Array.isArray(payload.themes.themes)
        ? payload.themes.themes
        : [];
    const incomingCss =
      typeof payload.themeCss === 'string' && payload.themeCss.trim()
        ? payload.themeCss
        : payload.settings && typeof payload.settings.themeCss === 'string'
          ? payload.settings.themeCss
          : '';
    if (payload.settings && typeof payload.settings === 'object') {
      const settingsObj =
        (!Array.isArray(payload.settings.themes) || payload.settings.themes.length === 0) && extractedThemes.length > 0
          ? Object.assign({}, payload.settings, { themes: extractedThemes })
          : payload.settings;
      st.lastSettingsAt = Date.now();
      applySettingsData(settingsObj, false, incomingCss);
    } else if (extractedThemes.length > 0) {
      st.themes = extractedThemes;
      const active =
        (payload.themes && typeof payload.themes.active === 'string' && payload.themes.active.trim()) ||
        st.activeTheme ||
        (extractedThemes[0] ? String(extractedThemes[0].id || '') : '');
      if (active && isStudioThemeEnabled()) {
        st.activeTheme = active;
        if (!st.committedTheme) st.committedTheme = active;
        if (document.documentElement) {
          document.documentElement.setAttribute('data-ag-theme', active);
        }
        if (incomingCss) {
          cacheAndApplyThemeCss(active, incomingCss);
        } else {
          fetchStudioThemeCss(active, '');
        }
      }
      st.themesSig = themesSignature(st.themes);
      renderGallery();
      renderSettings();
    } else if (payload.doctor) {
      renderSettings();
    }
    if (payload.tab === 'gallery' || payload.tab === 'settings') {
      setTab(payload.tab, true);
    }
    if (mcpConnected) {
      if (!st.settingsLoaded) loadSettings();
      if (!st.doctor && st.tab === 'settings') loadDoctor(false);
    }
  }

  function loadSettings() {
    if (st.settingsInFlight) return Promise.resolve();
    st.settingsInFlight = true;
    if (st.themes.length === 0 && !st.galleryLoading) {
      renderGalleryLoading();
    }
    const saveSeqAtStart = st.settingsSaveSeq;
    return callBackend('studio_get_settings', {})
      .then((data) => {
        st.lastSettingsAt = Date.now();
        if (st.settingsSaveSeq === saveSeqAtStart) {
          applySettingsData(data, false);
        }
      })
      .catch(() => {
        if (st.themes.length === 0) {
          renderGalleryEmpty('未连接到本地服务');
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
    return callBackend('studio_doctor', {})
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
        const summary =
          err && err.message ? err.message : '本地服务连接中断';
        st.doctor = { ok: false, summary };
        renderSettings();
      })
      .finally(() => {
        st.doctorInFlight = false;
      });
  }

  function saveSettingsPatch(patch) {
    if (!st.settingsLoaded) return Promise.resolve();
    const seq = ++st.settingsSaveSeq;
    const run = () =>
      callBackend('studio_save_settings', patch)
        .then((data) => {
          st.lastSettingsAt = Date.now();
          if (data && typeof data === 'object') {
            st.settings = data;
            st.settingsLoaded = true;
            const cfgTheme =
              data.config && typeof data.config.theme === 'string' ? data.config.theme.trim() : '';
            if (cfgTheme) st.committedTheme = cfgTheme;
          }
          if (seq !== st.settingsSaveSeq) return;
          applySettingsData(data, true);
          if (patch && typeof patch.enabled === 'boolean') {
            showToast(patch.enabled ? '已启用 AgyTheme' : '已关闭，保留侧边栏入口', false);
          } else if (patch && typeof patch.autoRelaunch === 'boolean') {
            showToast(
              patch.autoRelaunch ? '已开启自动重启 · 缺少调试参数时将自动补全' : '已关闭自动重启',
              false
            );
          }
        })
        .catch((err) => {
          showToast((err && err.message) || '保存失败', true);
          if (seq !== st.settingsSaveSeq) return;
          if (patch && (typeof patch.sceneQuality === 'string' || typeof patch.sceneResolution === 'string')) {
            const cfg = (st.settings && st.settings.config) || {};
            if (StudioSceneEngine.setScenePrefs(cfg.sceneQuality, cfg.sceneResolution)) {
              refreshGalleryForSceneChange();
            }
          }
          renderSettings();
        });
    st.settingsSaveQueue = st.settingsSaveQueue.then(run, run);
    return st.settingsSaveQueue;
  }

  function scheduleReloadSettings(delayMs) {
    if (st.reloadSettingsTimer) {
      clearTimeout(st.reloadSettingsTimer);
      st.reloadSettingsTimer = 0;
    }
    st.reloadSettingsTimer = setTimeout(() => {
      st.reloadSettingsTimer = 0;
      loadSettings();
    }, delayMs);
  }

  function stopUpdatePoll() {
    if (st.pollTimer) {
      clearInterval(st.pollTimer);
      st.pollTimer = 0;
    }
    st.pollInFlight = false;
    st.pollErrCount = 0;
  }

  function startUpdatePoll() {
    if (st.pollTimer) return;
    st.pollErrCount = 0;
    const applyUpdateTick = (u) => {
      if (!u || typeof u !== 'object') return;
      st.pollErrCount = 0;
      if (!st.settings) st.settings = {};
      st.settings.update = u;
      if (u.currentVersion) st.settings.version = u.currentVersion;
      renderUpdateSection();
      if (u.phase === 'done' || u.phase === 'error' || u.phase === 'idle') {
        stopUpdatePoll();
        if (u.phase === 'done') scheduleReloadSettings(2200);
      }
    };
    st.pollTimer = setInterval(() => {
      if (st.pollInFlight) return;
      st.pollInFlight = true;
      callBackend('studio_update_status', {})
        .then(applyUpdateTick)
        .catch((err) => {
          if (err && err.data && typeof err.data.phase === 'string') {
            applyUpdateTick(err.data);
            return;
          }
          st.pollErrCount++;
          if (st.pollErrCount >= 5) {
            stopUpdatePoll();
            if (!st.settings) st.settings = {};
            st.settings.update = Object.assign({}, st.settings.update, {
              phase: 'error',
              error: (err && err.message) || '获取更新状态失败'
            });
            renderUpdateSection();
          }
        })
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

  function bindEvents() {
    const tabBtns = dom.tabBtns.length ? dom.tabBtns : document.querySelectorAll('.ag-st-tab[data-tab]');
    for (let i = 0; i < tabBtns.length; i++) {
      tabBtns[i].addEventListener('click', (e) => {
        const target =
          (e.currentTarget && e.currentTarget.getAttribute && e.currentTarget) ||
          (e.target && e.target.closest ? e.target.closest('.ag-st-tab[data-tab]') : null);
        if (!target) return;
        setTab(target.getAttribute('data-tab'));
      });
    }

    const noticeSettingsBtn = byId('ag-st-notice-settings-btn');
    if (noticeSettingsBtn) {
      noticeSettingsBtn.addEventListener('click', () => setTab('settings'));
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

    document.querySelectorAll('[data-set-seg]').forEach((seg) => {
      const key = seg.getAttribute('data-set-seg');
      seg.addEventListener('click', (e) => {
        if (!st.settingsLoaded) return;
        const b = e.target && e.target.closest ? e.target.closest('button[data-val]') : null;
        if (!b || b.disabled) return;
        const val = b.getAttribute('data-val');
        const siblings = seg.querySelectorAll('button[data-val]');
        for (let i = 0; i < siblings.length; i++) {
          const on = siblings[i] === b;
          siblings[i].classList.toggle('is-on', on);
          siblings[i].setAttribute('aria-pressed', on ? 'true' : 'false');
        }
        const patch = {};
        patch[key] = val;
        if (key === 'sceneResolution') {
          syncSceneResolutionUi(val);
          StudioSceneEngine.setScenePrefs(undefined, val);
        } else if (key === 'sceneQuality') {
          syncSceneQualityUi(val);
          if (StudioSceneEngine.setScenePrefs(val, undefined)) {
            refreshGalleryForSceneChange();
          }
        }
        saveSettingsPatch(patch);
      });
    });

    document.querySelectorAll('[data-set-mod]').forEach((sw) => {
      sw.addEventListener('click', () => {
        if (!st.settingsLoaded || sw.disabled) return;
        const key = sw.getAttribute('data-set-mod');
        const next = !sw.classList.contains('is-on');
        sw.classList.toggle('is-on', next);
        sw.setAttribute('aria-checked', next ? 'true' : 'false');
        const modules = {};
        modules[key] = next;
        saveSettingsPatch({ modules });
      });
    });

    const dynSw = byId('ag-st-dynbg-sw');
    if (dynSw) {
      dynSw.addEventListener('click', () => {
        if (!st.settingsLoaded || dynSw.disabled) return;
        const next = !dynSw.classList.contains('is-on');
        dynSw.classList.toggle('is-on', next);
        dynSw.setAttribute('aria-checked', next ? 'true' : 'false');
        syncSceneRowsMuted(next);
        saveSettingsPatch({ dynamicBackground: next });
      });
    }

    const autoSw = byId('ag-st-autoupd-sw');
    if (autoSw) {
      autoSw.addEventListener('click', () => {
        if (!st.settingsLoaded || autoSw.disabled) return;
        const next = !autoSw.classList.contains('is-on');
        autoSw.classList.toggle('is-on', next);
        autoSw.setAttribute('aria-checked', next ? 'true' : 'false');
        saveSettingsPatch({ autoUpdate: next });
      });
    }

    const updBtn = byId('ag-st-upd-btn');
    if (updBtn) {
      updBtn.addEventListener('click', () => {
        if (st.applyingUpdate || st.checkingUpdate || st.rollingBack || updBtn.disabled) return;
        st.userCheckedUpdate = true;
        const u = (st.settings && st.settings.update) || {};
        if (u.updateAvailable && u.latestVersion) {
          st.applyingUpdate = true;
          renderSettings();
          callBackend('studio_update_apply', {})
            .then((next) => {
              st.applyingUpdate = false;
              if (!st.settings) st.settings = {};
              st.settings.update = next;
              renderSettings();
              const phase = next && next.phase;
              if (phase === 'downloading' || phase === 'verifying' || phase === 'installing' || phase === 'restarting') {
                startUpdatePoll();
              } else if (phase === 'done') {
                scheduleReloadSettings(2200);
              }
            })
            .catch((err) => {
              st.applyingUpdate = false;
              if (!st.settings) st.settings = {};
              st.settings.update = Object.assign({}, u, { phase: 'error', error: (err && err.message) || '更新失败' });
              renderSettings();
            });
          return;
        }
        st.checkingUpdate = true;
        if (!st.settings) st.settings = {};
        st.settings.update = Object.assign({}, u, { phase: 'checking', error: '' });
        renderUpdateSection();
        callBackend('studio_update_check', {})
          .then((next) => {
            st.checkingUpdate = false;
            st.settings.update = next;
            renderUpdateSection();
            const phase = next && next.phase;
            if (phase === 'downloading' || phase === 'verifying' || phase === 'installing' || phase === 'restarting') {
              startUpdatePoll();
            }
          })
          .catch((err) => {
            st.checkingUpdate = false;
            st.settings.update = Object.assign({}, u, { phase: 'idle', error: (err && err.message) || '检查更新失败' });
            renderUpdateSection();
          });
      });
    }

    const rbBtn = byId('ag-st-rb-btn');
    if (rbBtn) {
      rbBtn.addEventListener('click', () => {
        if (st.rollingBack || st.applyingUpdate || rbBtn.disabled) return;
        if (!st.rollbackConfirm) {
          st.rollbackConfirm = true;
          renderSettings();
          st.rollbackTimer = setTimeout(() => resetRollbackConfirm(), 3500);
          return;
        }
        st.rollingBack = true;
        resetRollbackConfirm();
        callBackend('studio_rollback', {})
          .then((res) => {
            st.rollingBack = false;
            if (!st.settings) st.settings = {};
            const nextVer =
              res && typeof res.version === 'string' && res.version.trim()
                ? res.version.trim()
                : st.settings.version || '';
            if (nextVer) st.settings.version = nextVer;
            st.settings.rollbackAvailable = false;
            st.settings.update = Object.assign({}, st.settings.update, {
              phase: 'done',
              updateAvailable: false,
              currentVersion: nextVer || (st.settings.update && st.settings.update.currentVersion) || '',
              error: '',
              message: '已回滚'
            });
            renderSettings();
            scheduleReloadSettings(2000);
          })
          .catch((err) => {
            st.rollingBack = false;
            showToast((err && err.message) || '回滚失败', true);
            renderSettings();
          });
      });
    }

    const docBtn = byId('ag-st-doc-btn');
    if (docBtn) {
      docBtn.addEventListener('click', () => loadDoctor(true));
    }

    const dirBtn = byId('ag-st-dir-btn');
    if (dirBtn) {
      dirBtn.addEventListener('click', () => {
        callBackend('studio_open_dir', {})
          .then(() => showToast('已打开目录', false))
          .catch((err) => showToast((err && err.message) || '打开失败', true));
      });
    }

    const masterSw = dom.masterSw || byId('ag-st-master-sw');
    if (masterSw) {
      masterSw.addEventListener('click', () => {
        if (!st.settingsLoaded || masterSw.disabled) return;
        const next = !masterSw.classList.contains('is-on');
        masterSw.classList.toggle('is-on', next);
        masterSw.setAttribute('aria-checked', next ? 'true' : 'false');
        saveSettingsPatch({ enabled: next });
      });
    }

    const autoRelaunchSw = dom.autoRelaunchSw || byId('ag-st-autorelaunch-sw');
    if (autoRelaunchSw) {
      autoRelaunchSw.addEventListener('click', () => {
        if (!st.settingsLoaded || autoRelaunchSw.disabled) return;
        const next = !autoRelaunchSw.classList.contains('is-on');
        autoRelaunchSw.classList.toggle('is-on', next);
        autoRelaunchSw.setAttribute('aria-checked', next ? 'true' : 'false');
        saveSettingsPatch({ autoRelaunch: next });
      });
    }

    function revealLauncherShortcut() {
      callBackend('studio_reveal_launcher', {})
        .then(() => {
          const copy = getLauncherPlatformCopy(st.settings && st.settings.platform);
          showToast(copy.revealToast, false);
        })
        .catch((err) => showToast((err && err.message) || '定位失败', true));
    }

    const launcherCreateBtn = dom.launcherCreateBtn || byId('ag-st-launcher-create-btn');
    if (launcherCreateBtn) {
      launcherCreateBtn.addEventListener('click', () => {
        if (!st.settingsLoaded || st.creatingLauncher || launcherCreateBtn.disabled) return;
        st.creatingLauncher = true;
        st.launcherError = '';
        renderSettings();
        callBackend('studio_create_launcher', {})
          .then((res) => {
            st.creatingLauncher = false;
            const createdPath = res && typeof res.path === 'string' ? res.path.trim() : '';
            if (!st.settings) st.settings = {};
            if (createdPath) st.settings.launcherPath = createdPath;
            st.launcherError = '';
            st.launcherJustCreated = true;
            st.launcherGuideOpen = true;
            renderSettings();
            showToast('已创建带参数快捷方式，请查看下方引导', false);
          })
          .catch((err) => {
            st.creatingLauncher = false;
            st.launcherJustCreated = false;
            st.launcherError = (err && err.message) || '未能自动创建快捷方式';
            st.launcherGuideOpen = true;
            renderSettings();
            showToast(st.launcherError, true);
          });
      });
    }

    const launcherGuideBtn = dom.launcherGuideBtn || byId('ag-st-launcher-guide-btn');
    if (launcherGuideBtn) {
      launcherGuideBtn.addEventListener('click', () => {
        st.launcherGuideOpen = !st.launcherGuideOpen;
        if (!st.launcherGuideOpen) {
          st.launcherJustCreated = false;
          st.launcherError = '';
        }
        renderSettings();
      });
    }

    const guideCloseBtn = dom.guideCloseBtn || byId('ag-st-launcher-guide-close');
    if (guideCloseBtn) {
      guideCloseBtn.addEventListener('click', () => {
        st.launcherGuideOpen = false;
        st.launcherJustCreated = false;
        st.launcherError = '';
        renderSettings();
      });
    }

    const launcherRevealBtn = dom.launcherRevealBtn || byId('ag-st-launcher-reveal-btn');
    if (launcherRevealBtn) {
      launcherRevealBtn.addEventListener('click', revealLauncherShortcut);
    }

    const guideRevealBtn = dom.guideRevealBtn || byId('ag-st-guide-reveal-btn');
    if (guideRevealBtn) {
      guideRevealBtn.addEventListener('click', revealLauncherShortcut);
    }

    const guideCopyBtn = dom.guideCopyBtn || byId('ag-st-guide-copy-flag');
    if (guideCopyBtn) {
      guideCopyBtn.addEventListener('click', () => {
        const markCopied = () => {
          st.flagCopied = true;
          renderLauncherGuide();
          showToast('已复制启动参数 ' + CDP_LAUNCH_FLAG, false);
          if (st.copyFlagTimer) clearTimeout(st.copyFlagTimer);
          st.copyFlagTimer = setTimeout(() => {
            st.copyFlagTimer = 0;
            st.flagCopied = false;
            renderLauncherGuide();
          }, 1800);
        };
        const fallbackCopy = () => {
          try {
            const ta = document.createElement('textarea');
            ta.value = CDP_LAUNCH_FLAG;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            if (typeof ta.select === 'function') ta.select();
            const ok = typeof document.execCommand === 'function' && document.execCommand('copy');
            if (ta.parentNode) ta.parentNode.removeChild(ta);
            return Boolean(ok);
          } catch (e) {
            return false;
          }
        };
        if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          navigator.clipboard
            .writeText(CDP_LAUNCH_FLAG)
            .then(markCopied)
            .catch(() => {
              if (fallbackCopy()) markCopied();
              else showToast('复制失败，请手动复制 ' + CDP_LAUNCH_FLAG, true);
            });
        } else if (fallbackCopy()) {
          markCopied();
        } else {
          showToast('请手动复制 ' + CDP_LAUNCH_FLAG, false);
        }
      });
    }
    for (let i = 0; i < dom.hintEntries.length; i++) {
      const entry = dom.hintEntries[i];
      entry.btn.addEventListener('mouseenter', () => {
        closeAllHints(entry);
        setHintOpen(entry, true);
      });
      entry.btn.addEventListener('mouseleave', () => {
        if (!entry.pinned) setHintOpen(entry, false);
      });
      entry.btn.addEventListener('focus', () => {
        closeAllHints(entry);
        setHintOpen(entry, true);
      });
      entry.btn.addEventListener('blur', () => {
        if (!entry.pinned) setHintOpen(entry, false);
      });
      entry.btn.addEventListener('click', (e) => {
        if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
        const nextPin = !entry.pinned;
        closeAllHints(nextPin ? entry : null);
        entry.pinned = nextPin;
        setHintOpen(entry, nextPin);
      });
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('click', onDocPointerDownHints);
      document.addEventListener('keydown', onDocKeyDownHints);
    }
  }

  function onWindowResize() {
    if (st.resResizeTimer) {
      clearTimeout(st.resResizeTimer);
      st.resResizeTimer = 0;
    }
    st.resResizeTimer = setTimeout(() => {
      st.resResizeTimer = 0;
      syncSceneResolutionUi(currentUiSceneResolution());
    }, 120);
  }

  function cleanupStudio() {
    stopUpdatePoll();
    if (st.accentRaf && typeof cancelAnimationFrame === 'function') {
      try { cancelAnimationFrame(st.accentRaf); } catch (e) {}
      st.accentRaf = 0;
    }
    if (st.toastTimer) {
      clearTimeout(st.toastTimer);
      st.toastTimer = 0;
    }
    if (st.copyFlagTimer) {
      clearTimeout(st.copyFlagTimer);
      st.copyFlagTimer = 0;
    }
    if (st.resResizeTimer) {
      clearTimeout(st.resResizeTimer);
      st.resResizeTimer = 0;
    }
    if (st.rollbackTimer) {
      clearTimeout(st.rollbackTimer);
      st.rollbackTimer = 0;
    }
    if (st.doctorCheckNoticeTimer) {
      clearTimeout(st.doctorCheckNoticeTimer);
      st.doctorCheckNoticeTimer = 0;
    }
    if (st.reloadSettingsTimer) {
      clearTimeout(st.reloadSettingsTimer);
      st.reloadSettingsTimer = 0;
    }
    if (mcpFallbackTimer) {
      clearTimeout(mcpFallbackTimer);
      mcpFallbackTimer = 0;
    }
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      try { document.removeEventListener('click', onDocPointerDownHints); } catch (e) {}
      try { document.removeEventListener('keydown', onDocKeyDownHints); } catch (e) {}
    }
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      try { window.removeEventListener('resize', onWindowResize); } catch (e) {}
    }
    StudioSceneEngine.dispose();
  }
  window.addEventListener('resize', onWindowResize);
  window.addEventListener('pagehide', cleanupStudio);
  window.addEventListener('beforeunload', cleanupStudio);
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        StudioSceneEngine.stopHover();
      } else if (st.galleryDirty && st.tab === 'gallery') {
        st.galleryDirty = false;
        try { renderGallery(); } catch (e) {}
      }
    });
  }

  async function initMcpApp() {
    if (!mcpSdk) {
      if (st.themes.length === 0) {
        renderGalleryEmpty('未检测到 MCP App 运行环境');
      }
      return;
    }
    const versionMeta =
      typeof document !== 'undefined' && typeof document.querySelector === 'function'
        ? document.querySelector('meta[name="ag-version"]')
        : null;
    const studioVersion =
      (versionMeta &&
        typeof versionMeta.getAttribute === 'function' &&
        String(versionMeta.getAttribute('content') || '').trim()) ||
      '0.3.2';
    const app = new mcpSdk.App({ name: 'AgyTheme Studio', version: studioVersion }, {}, { autoResize: false });
    mcpApp = app;

    // Register handlers before connect() per SEP-1865 so initial tool notifications are never missed.
    app.onteardown = async () => {
      cleanupStudio();
      return {};
    };
    app.ontoolinput = (params) => {
      const args = params && params.arguments;
      if (args && args.tab) setTab(args.tab, true);
    };
    app.ontoolresult = (result) => {
      if (result && result.isError) {
        const errData = extractToolResultData(result);
        const msg =
          (errData && typeof errData.error === 'string' && errData.error.trim()) ||
          (errData && typeof errData._rawText === 'string' && errData._rawText.trim()) ||
          '载入失败';
        showToast(msg, true);
        return;
      }
      const payload =
        result && result.structuredContent && typeof result.structuredContent === 'object'
          ? result.structuredContent
          : parseToolResultText(result);
      hydrateFromToolResult(payload);
    };
    app.onhostcontextchanged = (ctx) => {
      applyMcpHostContext(ctx);
    };

    const connectTask = (async () => {
      await app.connect();
      mcpConnected = true;
      const ctx = typeof app.getHostContext === 'function' ? app.getHostContext() : null;
      applyMcpHostContext(ctx);
    })();
    mcpConnectPromise = connectTask;

    try {
      await connectTask;
    } catch (err) {
      mcpConnected = false;
      if (st.themes.length === 0) {
        renderGalleryEmpty('未连接到本地服务');
      } else {
        showToast('未连接到本地服务', true);
      }
      return;
    }

    if (!mcpHydrated) {
      mcpFallbackTimer = setTimeout(() => {
        mcpFallbackTimer = 0;
        if (!st.settingsLoaded) loadSettings();
        if (!st.doctor && st.tab === 'settings') loadDoctor(false);
      }, 120);
    } else {
      if (!st.settingsLoaded) loadSettings();
      if (!st.doctor && st.tab === 'settings') loadDoctor(false);
    }
  }

  function hydrateInitialBoot() {
    if (!mcpSdk || typeof window === 'undefined') return;
    const boot = window.__AG_STUDIO_BOOT__;
    if (!boot || typeof boot !== 'object') return;
    try {
      delete window.__AG_STUDIO_BOOT__;
    } catch (e) {
      window.__AG_STUDIO_BOOT__ = null;
    }
    if (boot.settings && typeof boot.settings === 'object') {
      st.lastSettingsAt = Date.now();
      applySettingsData(boot.settings, false, typeof boot.themeCss === 'string' ? boot.themeCss : '');
    }
  }

  const presetAttrMode =
    document.documentElement && document.documentElement.getAttribute
      ? document.documentElement.getAttribute('data-ag-theme-mode')
      : '';
  const initialMode =
    presetAttrMode === 'dark' || presetAttrMode === 'light'
      ? presetAttrMode
      : window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
  const initialTheme = (
    (document.documentElement && document.documentElement.getAttribute
      ? document.documentElement.getAttribute('data-ag-theme')
      : '') || ''
  ).trim();
  if (initialTheme) {
    st.activeTheme = initialTheme;
    st.committedTheme = initialTheme;
    document.documentElement.setAttribute('data-ag-theme', initialTheme);
  }
  setMode(initialMode);
  buildDom();
  setTab('gallery', true);
  hydrateInitialBoot();
  initMcpApp();
