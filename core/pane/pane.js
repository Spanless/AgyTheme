  // Host postMessage contract (window.parent only):
  // in: agytheme:state, agytheme:focus, agytheme:theme, theme-change
  // out: agytheme:ready, agytheme:hb, agytheme:prefs, agytheme:toggle
  const TL_MIN_SLOT = 8;

  const st = {
    cid: '',
    payload: null,
    view: null,
    turns: null,
    snap: null,
    barMode: 'dur',
    distScope: 'session',
    ctxExpanded: '',
    prefsSeen: false,
    pinnedIdx: -1,
    hoverIdx: -1,
    chartMeta: null,
    chartRaf: 0,
    themePaintRaf: 0,
    moveRaf: 0,
    pendingMove: null,
    lastHoverSig: '',
    // Distance from right edge keeps scrolled-back views anchored while auto-following at the tail.
    tlFromRight: 0,
    chartRo: null,
    activeTheme: '',
    themeTokens: null,
    themeCssCache: Object.create(null),
    themeCssReqSeq: 0,
    themeCssPendingId: '',
    metricsEs: null,
    metricsStreamCid: '',
    bootThemeTimer: 0,
    lastChartKey: ''
  };

  const urlParams = (() => {
    try {
      return new URLSearchParams(window.location.search || '');
    } catch (e) {
      return new URLSearchParams();
    }
  })();
  const urlToken = urlParams.get('token') || '';
  const initialCid = urlParams.get('conversationId') || '';
  if (urlToken && typeof window.history !== 'undefined' && typeof window.history.replaceState === 'function') {
    try {
      const clean = new URL(window.location.href);
      clean.searchParams.delete('token');
      window.history.replaceState(null, '', clean.pathname + clean.search + clean.hash);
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

  const byId = (id) => document.getElementById(id);

  function postToHost(msg) {
    try {
      if (window.parent && window.parent !== window) window.parent.postMessage(msg, '*');
    } catch (e) {}
  }

  function payloadView(m) {
    return m && m.hasData && m.view && typeof m.view === 'object' ? m.view : null;
  }

  function setTheme(mode) {
    const want = mode === 'dark' ? 'dark' : 'light';
    const root = document.documentElement;
    if (root.getAttribute('data-ag-theme-mode') !== want) root.setAttribute('data-ag-theme-mode', want);
    if (root.getAttribute('data-ag-page-type') !== 'plugin') root.setAttribute('data-ag-page-type', 'plugin');
    if (root.style.colorScheme !== want) root.style.colorScheme = want;
    if (document.body) document.body.classList.toggle('dark', want === 'dark');
  }

  function readThemeTokens() {
    const dock = byId('ag-telemetry-dock') || document.documentElement;
    if (!dock || typeof window.getComputedStyle !== 'function') return null;
    try {
      const cs = window.getComputedStyle(dock);
      const val = (name) => String(cs.getPropertyValue(name) || '').trim();
      const rawRadius = val('--ag-dk-bar-radius') || val('--ag-theme-bar-radius');
      const parsedRadius = rawRadius !== '' ? parseFloat(rawRadius) : NaN;
      const tokens = {
        cache: val('--ag-c-cache'),
        fresh: val('--ag-c-fresh'),
        think: val('--ag-c-think'),
        resp: val('--ag-c-resp'),
        wait: val('--ag-c-wait'),
        curve: val('--ag-c-curve'),
        barRadius: Number.isFinite(parsedRadius) ? Math.max(0, Math.min(8, parsedRadius)) : null
      };
      st.themeTokens = tokens;
      return tokens;
    } catch (e) {
      return null;
    }
  }

  function applyChartThemeStyles(root) {
    const dock = root || byId('ag-telemetry-dock');
    if (!dock) return;
    const tokens = st.themeTokens || readThemeTokens();
    if (!tokens) return;
    const barRx = tokens.barRadius !== null ? String(tokens.barRadius) : '';
    if (barRx !== '') {
      const rects = dock.querySelectorAll('.ag-u-bar rect:not(.ag-u-hit), .ag-dk-fempty');
      for (let i = 0; i < rects.length; i++) {
        if (rects[i].getAttribute('rx') !== barRx) rects[i].setAttribute('rx', barRx);
        if (rects[i].getAttribute('ry') !== barRx) rects[i].setAttribute('ry', barRx);
      }
    }
    const uSvg = dock.querySelector('svg[data-ag-unified]');
    if (uSvg) {
      const lvl = uSvg.getAttribute('data-level') || '';
      if (!lvl && tokens.curve) {
        if (uSvg.style.getPropertyValue('--ag-ctx-col') !== tokens.curve) {
          uSvg.style.setProperty('--ag-ctx-col', tokens.curve);
        }
      } else if (uSvg.style.getPropertyValue('--ag-ctx-col')) {
        uSvg.style.removeProperty('--ag-ctx-col');
      }
    }
  }

  function repaintChartsForTheme() {
    const run = () => {
      st.themePaintRaf = 0;
      readThemeTokens();
      const box = byId('ag-dock-chart-box');
      if (box) box.__agRawSvg = '';
      paintChart();
      applyChartThemeStyles();
    };
    if (typeof requestAnimationFrame === 'function') {
      if (st.themePaintRaf) return;
      st.themePaintRaf = requestAnimationFrame(run);
    } else {
      run();
    }
  }

  function setThemePackStyle(css) {
    if (typeof css !== 'string') return;
    const root = document.documentElement;
    let el = document.getElementById('ag-theme-pack');
    if (!el && css) {
      el = document.createElement('style');
      el.id = 'ag-theme-pack';
      (document.head || root).appendChild(el);
    }
    if (el && el.textContent !== css) {
      el.textContent = css;
    }
  }

  function fetchThemeCss(themeId, fallbackCss) {
    const id = typeof themeId === 'string' ? themeId.trim() : '';
    const cacheKey = id || '__active__';
    if (Object.prototype.hasOwnProperty.call(st.themeCssCache, cacheKey)) {
      setThemePackStyle(st.themeCssCache[cacheKey]);
      repaintChartsForTheme();
      return;
    }
    if (typeof fallbackCss === 'string' && fallbackCss) {
      setThemePackStyle(fallbackCss);
    }
    if (typeof fetch !== 'function') {
      repaintChartsForTheme();
      return;
    }
    if (st.themeCssPendingId === cacheKey) {
      repaintChartsForTheme();
      return;
    }
    const seq = ++st.themeCssReqSeq;
    st.themeCssPendingId = cacheKey;
    const headers = { 'X-AgyTheme-UI': '1' };
    if (urlToken) {
      headers['x-sidecar-token'] = urlToken;
    }
    const q = id ? 'theme=' + encodeURIComponent(id) + '&scope=pane' : 'scope=pane';
    fetch('/api/themes/css?' + q, { method: 'GET', credentials: 'same-origin', headers })
      .then((res) => {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.text();
      })
      .then((css) => {
        if (typeof css === 'string' && css.trim()) {
          st.themeCssCache[cacheKey] = css;
          if (seq !== st.themeCssReqSeq) return;
          if (id && st.activeTheme && st.activeTheme !== id) return;
          setThemePackStyle(css);
          repaintChartsForTheme();
        } else if (seq === st.themeCssReqSeq && typeof fallbackCss === 'string' && fallbackCss) {
          setThemePackStyle(fallbackCss);
          repaintChartsForTheme();
        }
      })
      .catch(() => {
        if (seq !== st.themeCssReqSeq) return;
        if (typeof fallbackCss === 'string' && fallbackCss) {
          setThemePackStyle(fallbackCss);
        }
        repaintChartsForTheme();
      })
      .finally(() => {
        if (st.themeCssPendingId === cacheKey) st.themeCssPendingId = '';
      });
  }

  function bootInitialTheme() {
    if (typeof fetch !== 'function') return;
    apiFetch('/api/settings', 'GET', undefined, 5000)
      .then((data) => {
        if (st.activeTheme) return;
        const cfgTheme = data && data.config && typeof data.config.theme === 'string' ? data.config.theme.trim() : '';
        if (!cfgTheme) return;
        const root = document.documentElement;
        st.activeTheme = cfgTheme;
        if (root.getAttribute('data-ag-theme') !== cfgTheme) root.setAttribute('data-ag-theme', cfgTheme);
        fetchThemeCss(cfgTheme, '');
      })
      .catch(() => {});
  }

  function cancelBootInitialTheme() {
    if (st.bootThemeTimer) {
      clearTimeout(st.bootThemeTimer);
      st.bootThemeTimer = 0;
    }
  }

  function applyThemePack(d) {
    if (!d || typeof d !== 'object') return;
    cancelBootInitialTheme();
    const root = document.documentElement;
    if (root.getAttribute('data-ag-page-type') !== 'plugin') root.setAttribute('data-ag-page-type', 'plugin');
    if (d.mode === 'dark' || d.mode === 'light') {
      setTheme(d.mode);
    }
    let nextTheme = st.activeTheme;
    if (typeof d.theme === 'string') {
      nextTheme = d.theme.trim();
      st.activeTheme = nextTheme;
      if (nextTheme) {
        if (root.getAttribute('data-ag-theme') !== nextTheme) root.setAttribute('data-ag-theme', nextTheme);
      } else {
        root.removeAttribute('data-ag-theme');
      }
    }
    const fallbackCss = typeof d.css === 'string' ? d.css : '';
    if (nextTheme) {
      fetchThemeCss(nextTheme, fallbackCss);
    } else if (typeof d.css === 'string') {
      setThemePackStyle(d.css);
      repaintChartsForTheme();
    } else {
      repaintChartsForTheme();
    }
  }

  function buildDom() {
    const dock = document.createElement('div');
    dock.id = 'ag-telemetry-dock';
    dock.setAttribute('role', 'main');
    dock.setAttribute('aria-label', '用量统计');
    dock.innerHTML =
      '<div class="ag-dk-header" id="ag-dock-header" hidden>' +
      '<div class="ag-dk-alert ag-tt-wait-note" id="ag-dock-alert"></div>' +
      '</div>' +
      '<div class="ag-dk-body" id="ag-dock-body"></div>';
    document.body.appendChild(dock);

    const hc = document.createElement('div');
    hc.id = 'ag-telemetry-hover';
    hc.className = 'ag-dk-hover';
    document.body.appendChild(hc);

    const body = byId('ag-dock-body');
    body.addEventListener('click', onBodyClick);
    body.addEventListener('mousemove', onBodyMove);
    body.addEventListener('mouseleave', onBodyLeave);
  }

  function showHover(html, anchor, compact) {
    const hc = byId('ag-telemetry-hover');
    if (!hc || !html) return;
    const nextCls = 'ag-dk-hover is-visible' + (compact ? ' is-compact' : '');
    const clsChanged = hc.className !== nextCls;
    if (clsChanged) hc.className = nextCls;
    const htmlChanged = hc.__agRaw !== html;
    if (htmlChanged) {
      hc.__agRaw = html;
      hc.innerHTML = html;
    }
    const vw = document.documentElement.clientWidth || window.innerWidth || 320;
    const vh = document.documentElement.clientHeight || window.innerHeight || 600;
    if (htmlChanged || clsChanged || !hc.__agW || !hc.__agH) {
      hc.__agW = hc.offsetWidth || 244;
      hc.__agH = hc.offsetHeight || 160;
    }
    const cw = hc.__agW;
    const ch = hc.__agH;
    const x = typeof anchor.x === 'number' ? anchor.x : vw / 2;
    const left = Math.max(8, Math.min(Math.round(x - cw / 2), vw - cw - 8));
    const below = Math.round(anchor.bottom + 8);
    const above = Math.round(anchor.top - ch - 8);
    const top = below + ch <= vh - 8 ? below : above >= 8 ? above : Math.max(8, vh - ch - 8);
    const tf = 'translate3d(' + left + 'px,' + top + 'px,0)';
    if (hc.style.transform !== tf) hc.style.transform = tf;
  }

  function chartAnchor(idx) {
    const box = byId('ag-dock-chart-box');
    const scroller = byId('ag-dock-tl-scroll');
    const meta = st.chartMeta;
    if (!box) return null;
    const r = (scroller || box).getBoundingClientRect();
    const br = box.getBoundingClientRect();
    let x = r.left + r.width / 2;
    if (meta && meta.slot > 0 && idx >= 0 && br.width > 0) {
      x = br.left + ((meta.x0 + idx * meta.slot + meta.bw / 2) / meta.W) * br.width;
      x = Math.max(r.left, Math.min(r.right, x));
    }
    return { top: r.top, bottom: r.bottom, x };
  }

  function hideHover(force) {
    const hc = byId('ag-telemetry-hover');
    if (!hc) return;
    if (!force && st.pinnedIdx >= 0 && st.view) {
      const pinSig = 'pin:' + st.pinnedIdx;
      if (st.lastHoverSig === pinSig && hc.classList.contains('is-visible')) {
        return;
      }
      const html = renderDockStepHover(st.view, st.pinnedIdx, true);
      const anchor = chartAnchor(st.pinnedIdx);
      if (html && anchor) {
        st.lastHoverSig = pinSig;
        showHover(html, anchor, false);
        return;
      }
    }
    st.lastHoverSig = '';
    hc.classList.remove('is-visible');
  }

  function paintChart() {
    const box = byId('ag-dock-chart-box');
    const view = st.view;
    if (!box || !view) return;
    const scroller = byId('ag-dock-tl-scroll');
    const taxis = byId('ag-dock-turn-axis');
    const bar = byId('ag-dock-tl-bar');
    const n = Array.isArray(view.history) ? view.history.length : 0;
    const viewW = Math.round(scroller ? scroller.clientWidth : box.clientWidth || box.getBoundingClientRect().width || 0);
    if (viewW < 40) return;
    const width = Math.max(viewW, n * TL_MIN_SLOT);
    const showBar = width - viewW > 0.5;
    // Toggle scrollbar visibility before reading box.clientHeight so flex height settles once (no double SVG render).
    if (bar && bar.hidden === showBar) bar.hidden = !showBar;
    const height = Math.round(box.clientHeight || box.getBoundingClientRect().height || 0);
    if (height < 24) return;
    const wpx = width + 'px';
    if (box.style.width !== wpx) box.style.width = wpx;
    if (taxis && taxis.style.width !== wpx) taxis.style.width = wpx;

    const tokens = st.themeTokens || readThemeTokens();
    const res = renderDockUnifiedChart(view, {
      width,
      height,
      barMode: st.barMode,
      hoverIdx: st.hoverIdx,
      pinnedIdx: st.pinnedIdx,
      barRadius: tokens && tokens.barRadius !== null ? tokens.barRadius : undefined
    });
    st.chartMeta = res.meta;
    let svgChanged = false;
    if (box.__agRawSvg !== res.html) {
      box.__agRawSvg = res.html;
      box.innerHTML = res.html;
      svgChanged = true;
    }
    if (svgChanged && tokens && tokens.curve) {
      const uSvg = box.querySelector('svg[data-ag-unified]');
      if (uSvg && !uSvg.getAttribute('data-level')) {
        uSvg.style.setProperty('--ag-ctx-col', tokens.curve);
      }
    }
    if (taxis) {
      const axisHtml = renderDockTurnAxis(view, res.meta);
      if (taxis.__agRawAxis !== axisHtml) {
        taxis.__agRawAxis = axisHtml;
        taxis.innerHTML = axisHtml;
      }
    }
    let nextScrollLeft = 0;
    if (scroller) {
      const maxLeft = Math.max(0, width - viewW);
      scroller.classList.toggle('is-scrollable', maxLeft > 0);
      nextScrollLeft = Math.max(0, maxLeft - Math.max(0, st.tlFromRight || 0));
      if (Math.abs(scroller.scrollLeft - nextScrollLeft) > 0.5) scroller.scrollLeft = nextScrollLeft;
    }
    syncTimelineBar(width, viewW, nextScrollLeft);
  }

  function syncTimelineBar(preSw, preCw, preScrollLeft) {
    const scroller = byId('ag-dock-tl-scroll');
    const bar = byId('ag-dock-tl-bar');
    if (!scroller) return;
    const sw = typeof preSw === 'number' ? preSw : scroller.scrollWidth;
    const cw = typeof preCw === 'number' ? preCw : scroller.clientWidth;
    const curScrollLeft = typeof preScrollLeft === 'number' ? preScrollLeft : scroller.scrollLeft;
    const taxisWrap = byId('ag-dock-taxis-wrap');
    const needAxisSync = taxisWrap && Math.abs(taxisWrap.scrollLeft - curScrollLeft) > 0.5;
    if (!bar) {
      if (needAxisSync) taxisWrap.scrollLeft = curScrollLeft;
      return;
    }
    const maxLeft = Math.max(0, sw - cw);
    const show = maxLeft > 0.5;
    if (needAxisSync) taxisWrap.scrollLeft = curScrollLeft;
    if (bar.hidden === show) bar.hidden = !show;
    if (!show) return;
    const thumb = bar.querySelector('.ag-dk-tlthumb');
    const trackW = bar.clientWidth;
    if (!thumb || trackW <= 0) return;
    const thumbW = Math.max(24, Math.round((cw / sw) * trackW));
    const left = (curScrollLeft / maxLeft) * (trackW - thumbW);
    const wpx = thumbW + 'px';
    if (thumb.style.width !== wpx) thumb.style.width = wpx;
    const tf = 'translate3d(' + left.toFixed(1) + 'px,0,0)';
    if (thumb.style.transform !== tf) thumb.style.transform = tf;
  }

  function bindTimelineBar() {
    const bar = byId('ag-dock-tl-bar');
    if (!bar || bar.__agTlBound) return;
    bar.__agTlBound = true;
    bar.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const scroller = byId('ag-dock-tl-scroll');
      const thumb = bar.querySelector('.ag-dk-tlthumb');
      if (!scroller || !thumb) return;
      const maxLeft = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
      if (maxLeft <= 0) return;
      e.preventDefault();
      const thumbW = thumb.offsetWidth;
      const travel = Math.max(1, bar.clientWidth - thumbW);
      const r = bar.getBoundingClientRect();
      const thumbL = (scroller.scrollLeft / maxLeft) * travel;
      const x = e.clientX - r.left;
      if (x < thumbL || x > thumbL + thumbW) {
        scroller.scrollLeft = ((x - thumbW / 2) / travel) * maxLeft;
      }
      const startX = e.clientX;
      const startLeft = scroller.scrollLeft;
      bar.classList.add('is-dragging');
      try { bar.setPointerCapture(e.pointerId); } catch (err) {}
      const move = (ev) => {
        scroller.scrollLeft = startLeft + ((ev.clientX - startX) / travel) * maxLeft;
      };
      const up = () => {
        bar.classList.remove('is-dragging');
        bar.removeEventListener('pointermove', move);
        bar.removeEventListener('pointerup', up);
        bar.removeEventListener('pointercancel', up);
      };
      bar.addEventListener('pointermove', move);
      bar.addEventListener('pointerup', up);
      bar.addEventListener('pointercancel', up);
    });
  }

  function revealTimelineIdx(idx) {
    const scroller = byId('ag-dock-tl-scroll');
    const meta = st.chartMeta;
    if (!scroller || !meta || !(meta.slot > 0) || idx < 0) return;
    const left = meta.x0 + idx * meta.slot;
    const right = left + meta.slot;
    const pad = meta.slot * 2;
    let next = scroller.scrollLeft;
    if (left - pad < next) next = left - pad;
    else if (right + pad > next + scroller.clientWidth) next = right + pad - scroller.clientWidth;
    const maxLeft = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
    next = Math.max(0, Math.min(maxLeft, next));
    st.tlFromRight = maxLeft - next;
    if (Math.abs(scroller.scrollLeft - next) > 0.5) scroller.scrollLeft = next;
  }

  function scheduleChartPaint() {
    if (st.chartRaf) return;
    st.chartRaf = requestAnimationFrame(() => {
      st.chartRaf = 0;
      paintChart();
      if (st.pinnedIdx >= 0) hideHover(false);
    });
  }

  function bindTurnAxisWheel() {
    const scroller = byId('ag-dock-tl-scroll');
    const taxisWrap = byId('ag-dock-taxis-wrap');
    if (taxisWrap && scroller && !taxisWrap.__agTlBound) {
      taxisWrap.__agTlBound = true;
      taxisWrap.addEventListener('wheel', (e) => {
        if (scroller.scrollWidth <= scroller.clientWidth + 1) return;
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? scroller.clientWidth : 1;
        const d = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * unit;
        if (!d) return;
        e.preventDefault();
        scroller.scrollLeft += d;
      }, { passive: false });
    }
  }

  function attachChartObserver() {
    if (st.chartRo) {
      try { st.chartRo.disconnect(); } catch (e) {}
      st.chartRo = null;
    }
    const scroller = byId('ag-dock-tl-scroll');
    if (scroller && !scroller.__agTlBound) {
      scroller.__agTlBound = true;
      scroller.addEventListener('scroll', () => {
        st.tlFromRight = Math.max(0, scroller.scrollWidth - scroller.clientWidth - scroller.scrollLeft);
        syncTimelineBar();
        if (st.hoverIdx >= 0) {
          st.hoverIdx = -1;
          highlightBar(st.pinnedIdx);
          hideHover(false);
        }
      }, { passive: true });
      scroller.addEventListener('wheel', (e) => {
        if (scroller.scrollWidth <= scroller.clientWidth + 1) return;
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? scroller.clientWidth : 1;
        const d = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * unit;
        if (!d) return;
        e.preventDefault();
        scroller.scrollLeft += d;
      }, { passive: false });
    }
    bindTurnAxisWheel();
    bindTimelineBar();
    const target = scroller || byId('ag-dock-chart-box');
    if (!target || typeof ResizeObserver === 'undefined') return;
    st.chartRo = new ResizeObserver(() => scheduleChartPaint());
    try { st.chartRo.observe(target); } catch (e) {}
  }

  function highlightBar(idx) {
    const box = byId('ag-dock-chart-box');
    const view = st.view;
    const meta = st.chartMeta;
    if (!box || !view || !meta) return;
    const svg = box.querySelector('svg[data-ag-unified]');
    if (!svg) return;
    const hist = Array.isArray(view.history) ? view.history : [];
    const active = idx >= 0 && idx < hist.length;
    svg.classList.toggle('is-active', active);
    if (svg.__agHlBar) {
      svg.__agHlBar.classList.remove('is-hl');
      svg.__agHlBar = null;
    } else {
      const prev = svg.querySelector('.ag-u-bar.is-hl');
      if (prev) prev.classList.remove('is-hl');
    }
    if (!active) return;
    const bar = svg.querySelector('.ag-u-bar[data-i="' + idx + '"]');
    if (bar) {
      bar.classList.add('is-hl');
      svg.__agHlBar = bar;
    }
    const cx = (meta.x0 + idx * meta.slot + meta.bw / 2).toFixed(1);
    const cy = (meta.top + (meta.H - meta.top - 2) * (1 - tmClamp(tmNum(hist[idx].ctx) / meta.limit, 0, 1))).toFixed(1);
    const guide = svg.__agGuide || (svg.__agGuide = svg.querySelector('.ag-u-guide'));
    const dot = svg.__agDot || (svg.__agDot = svg.querySelector('.ag-u-dot'));
    if (guide) {
      guide.setAttribute('x1', cx);
      guide.setAttribute('x2', cx);
    }
    if (dot) {
      dot.setAttribute('cx', cx);
      dot.setAttribute('cy', cy);
    }
  }

  function setFlowFocus(flow, key) {
    if (!flow) return;
    if (key) {
      if (flow.getAttribute('data-focus-key') !== key) flow.setAttribute('data-focus-key', key);
    } else if (flow.hasAttribute('data-focus-key')) {
      flow.removeAttribute('data-focus-key');
    }
  }

  function setCtxFocus(bwrap, key) {
    if (!bwrap) return;
    if (key) {
      if (bwrap.getAttribute('data-ctx-focus') !== key) bwrap.setAttribute('data-ctx-focus', key);
    } else if (bwrap.hasAttribute('data-ctx-focus')) {
      bwrap.removeAttribute('data-ctx-focus');
    }
  }

  function savePrefs() {
    postToHost({ type: 'agytheme:prefs', barMode: st.barMode, distScope: st.distScope });
  }

  function patchPinChip() {
    const body = byId('ag-dock-body');
    if (!body || !st.view) return false;
    const tlSec = body.querySelector('.ag-dk-sec-tl');
    const wrap = tlSec ? tlSec.querySelector('.ag-dk-twrap') : null;
    if (!wrap) return false;
    const chipHtml = renderDockPinChip(st.view, st.pinnedIdx);
    if (tlSec.__agPinHtml !== chipHtml) {
      const existing = wrap.querySelector('.ag-dk-pin');
      if (existing) existing.remove();
      if (chipHtml) wrap.insertAdjacentHTML('beforeend', chipHtml);
      tlSec.__agPinHtml = chipHtml;
    }
    return true;
  }

  function patchBarModeUi() {
    const body = byId('ag-dock-body');
    if (!body || !st.view) return false;
    const tlSec = body.querySelector('.ag-dk-sec-tl');
    const pills = tlSec ? tlSec.querySelector('[data-ag-barmode]') : null;
    if (!pills) return false;
    const btns = pills.querySelectorAll('button[data-mode]');
    for (let i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('is-active', btns[i].getAttribute('data-mode') === st.barMode);
    }
    tlSec.__agBarMode = st.barMode;
    st.lastChartKey = '';
    paintChart();
    return true;
  }

  function patchDistSection() {
    const body = byId('ag-dock-body');
    if (!body || !st.view) return false;
    const sec = body.querySelector('.ag-dk-sec-dist');
    if (!sec) return false;
    const tokens = st.themeTokens || readThemeTokens();
    const html = renderDockDistSectionInner(
      st.view,
      st.distScope,
      tokens && tokens.barRadius !== null ? tokens.barRadius : undefined
    );
    if (sec.__agRaw !== html) {
      sec.__agRaw = html;
      sec.innerHTML = html;
    }
    return true;
  }

  function patchCtxSection() {
    const body = byId('ag-dock-body');
    if (!body || !st.view) return false;
    const sec = body.querySelector('.ag-dk-sec-ctx');
    if (!sec) return false;
    const level = tmLevel((st.view && st.view.ctx) || {});
    if (sec.getAttribute('data-level') !== level) sec.setAttribute('data-level', level);
    const html = renderDockCtxSectionInner(st.view, st.ctxExpanded);
    if (sec.__agRaw !== html) {
      const prevSub = sec.querySelector('.ag-dk-csub');
      const prevSubKey = prevSub ? prevSub.getAttribute('data-ag-ctx-sub') : '';
      const prevSubTop = prevSub ? prevSub.scrollTop : 0;
      sec.__agRaw = html;
      sec.innerHTML = html;
      if (prevSubKey && prevSubTop > 0) {
        const nextSub = sec.querySelector('.ag-dk-csub[data-ag-ctx-sub="' + prevSubKey + '"]');
        if (nextSub) nextSub.scrollTop = prevSubTop;
      }
    }
    return true;
  }

  function toggleCtxBreakdown(key) {
    if (!key) return;
    const list = st.view && st.view.ctx && Array.isArray(st.view.ctx.breakdown) ? st.view.ctx.breakdown : [];
    const grp = list.find((g) => g && g.key === key && g.expandable && Array.isArray(g.items) && g.items.length > 0);
    if (!grp) return;
    st.ctxExpanded = st.ctxExpanded === key ? '' : key;
    if (!patchCtxSection()) render(true);
    hideHover(true);
  }

  function onBodyClick(e) {
    const t = e.target && e.target.closest ? e.target : null;
    if (!t) return;
    const ctxBtn = t.closest('[data-ag-ctx-toggle]');
    if (ctxBtn) {
      toggleCtxBreakdown(ctxBtn.getAttribute('data-ag-ctx-toggle') || '');
      return;
    }
    const ctxSeg = t.closest('[data-ag-ctx-seg]');
    if (ctxSeg) {
      toggleCtxBreakdown(ctxSeg.getAttribute('data-ag-ctx-seg') || '');
      return;
    }
    const modeBtn = t.closest('[data-ag-barmode] button[data-mode]');
    if (modeBtn) {
      const next = modeBtn.getAttribute('data-mode');
      if (next === 'dur' || next === 'hit' || next === 'out') {
        if (st.barMode !== next) {
          st.barMode = next;
          savePrefs();
          if (!patchBarModeUi()) render(true);
        }
      }
      return;
    }
    const scopeBtn = t.closest('[data-ag-distscope] button[data-scope]');
    if (scopeBtn) {
      const next = scopeBtn.getAttribute('data-scope');
      if (next === 'turn' || next === 'session') {
        if (st.distScope !== next) {
          st.distScope = next;
          savePrefs();
          if (!patchDistSection()) render(true);
          hideHover(true);
        }
      }
      return;
    }
    if (t.closest('[data-ag-unpin]')) {
      st.pinnedIdx = -1;
      st.lastHoverSig = '';
      if (patchPinChip()) {
        highlightBar(st.hoverIdx);
      } else {
        render(true);
      }
      hideHover(true);
      return;
    }
    if (t.closest('svg[data-ag-unified]') && st.hoverIdx >= 0) {
      st.pinnedIdx = st.pinnedIdx === st.hoverIdx ? -1 : st.hoverIdx;
      st.lastHoverSig = '';
      if (patchPinChip()) {
        highlightBar(st.hoverIdx >= 0 ? st.hoverIdx : st.pinnedIdx);
        if (st.pinnedIdx >= 0) {
          const html = renderDockStepHover(st.view, st.pinnedIdx, true);
          const anchor = chartAnchor(st.pinnedIdx);
          if (html && anchor) {
            st.lastHoverSig = 'bar:' + st.pinnedIdx + ':1';
            showHover(html, anchor, false);
          }
        } else {
          hideHover(true);
        }
      } else {
        render(true);
        if (st.pinnedIdx < 0) hideHover(true);
      }
    }
  }

  function clearBarHover() {
    if (st.hoverIdx === -1) return;
    st.hoverIdx = -1;
    highlightBar(st.pinnedIdx);
  }

  function processBodyMove(ev) {
    const view = st.view;
    const target = ev && ev.target && ev.target.closest ? ev.target : null;
    if (!view || !target) return;
    const body = byId('ag-dock-body');
    const flowEl = () => body.querySelector('.ag-dk-flow[data-ag-flow-scope]');
    const ctxBarWrap = () => body.querySelector('.ag-dk-sec-ctx .ag-dk-bwrap');

    const ctxKeyEl = target.closest('[data-ag-ctx-key], [data-ag-ctx-seg]');
    const ctxFocusKey = ctxKeyEl
      ? ctxKeyEl.getAttribute('data-ag-ctx-key') || ctxKeyEl.getAttribute('data-ag-ctx-seg') || ''
      : '';
    setCtxFocus(ctxBarWrap(), ctxFocusKey);

    const chartSvg = target.closest('svg[data-ag-unified]');
    if (chartSvg && st.chartMeta) {
      const hist = Array.isArray(view.history) ? view.history : [];
      const rect = chartSvg.getBoundingClientRect();
      const meta = st.chartMeta;
      if (!rect.width || !meta.slot || hist.length === 0) return;
      const x = ((ev.clientX - rect.left) / rect.width) * meta.W;
      if (x < meta.x0 - meta.slot / 2) {
        if (st.hoverIdx !== -1) {
          clearBarHover();
          hideHover(false);
        }
        return;
      }
      const idx = Math.max(0, Math.min(hist.length - 1, Math.floor((x - meta.x0) / meta.slot)));
      const sig = 'bar:' + idx + ':' + (st.pinnedIdx === idx ? '1' : '0');
      if (st.hoverIdx === idx && st.lastHoverSig === sig) return;
      st.hoverIdx = idx;
      st.lastHoverSig = sig;
      highlightBar(idx);
      const html = renderDockStepHover(view, idx, st.pinnedIdx === idx);
      const anchor = chartAnchor(idx);
      if (html && anchor) showHover(html, anchor, false);
      return;
    }
    clearBarHover();

    const tseg = target.closest('.ag-dk-tseg[data-ag-turn]');
    if (tseg) {
      const turnNum = Number(tseg.getAttribute('data-ag-turn')) || 0;
      const sig = 'turn:' + turnNum;
      if (st.lastHoverSig === sig) return;
      const html = renderDockTurnHover(view, st.turns, turnNum);
      if (html) {
        st.lastHoverSig = sig;
        const r = tseg.getBoundingClientRect();
        showHover(html, { top: r.top, bottom: r.bottom, x: r.left + r.width / 2 }, false);
      }
      return;
    }

    const flow = target.closest('.ag-dk-flow[data-ag-flow-scope]');
    if (flow) {
      const scope = flow.getAttribute('data-ag-flow-scope') || 'session';
      const keyEl = target.closest('[data-ag-fkey]');
      const focusKey = keyEl ? keyEl.getAttribute('data-ag-fkey') || '' : '';
      setFlowFocus(flow, focusKey);
      const sig = 'flow:' + scope + ':' + focusKey;
      const html = st.lastHoverSig === sig ? (byId('ag-telemetry-hover') && byId('ag-telemetry-hover').__agRaw) : renderDockFlowHover(view, scope, focusKey);
      if (html) {
        st.lastHoverSig = sig;
        const r = flow.getBoundingClientRect();
        const y = Math.max(r.top, Math.min(r.bottom, ev.clientY));
        showHover(html, { top: y - 14, bottom: y + 14 }, false);
      }
      return;
    }

    const tipEl = target.closest('[data-ag-tip]');
    if (tipEl) {
      setFlowFocus(flowEl(), '');
      const tipKey = tipEl.getAttribute('data-ag-tip') || '';
      const sig = 'tip:' + tipKey;
      if (st.lastHoverSig === sig) return;
      const html = renderDockContextHover(view, tipKey);
      if (html) {
        st.lastHoverSig = sig;
        const r = tipEl.getBoundingClientRect();
        showHover(html, { top: r.top, bottom: r.bottom, x: r.left + r.width / 2 }, true);
      }
      return;
    }

    setFlowFocus(flowEl(), '');
    hideHover(false);
  }

  function onBodyMove(e) {
    if (!st.view || !e) return;
    st.pendingMove = { target: e.target, clientX: e.clientX, clientY: e.clientY };
    if (typeof requestAnimationFrame === 'function') {
      if (st.moveRaf) return;
      st.moveRaf = requestAnimationFrame(() => {
        st.moveRaf = 0;
        const ev = st.pendingMove;
        st.pendingMove = null;
        if (ev) processBodyMove(ev);
      });
    } else {
      const ev = st.pendingMove;
      st.pendingMove = null;
      processBodyMove(ev);
    }
  }

  function onBodyLeave() {
    if (st.moveRaf && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(st.moveRaf);
      st.moveRaf = 0;
    }
    st.pendingMove = null;
    clearBarHover();
    const body = byId('ag-dock-body');
    if (body) {
      setFlowFocus(body.querySelector('.ag-dk-flow[data-ag-flow-scope]'), '');
      setCtxFocus(body.querySelector('.ag-dk-sec-ctx .ag-dk-bwrap'), '');
    }
    hideHover(false);
  }

  function onKeyDown(e) {
    if (e.altKey && e.shiftKey && String(e.key || '').toLowerCase() === 'm') {
      e.preventDefault();
      postToHost({ type: 'agytheme:toggle' });
      return;
    }
    if (st.pinnedIdx < 0 || !st.view) return;
    const hist = Array.isArray(st.view.history) ? st.view.history : [];
    if (e.key === 'Escape') {
      st.pinnedIdx = -1;
      st.lastHoverSig = '';
      if (patchPinChip()) {
        highlightBar(st.hoverIdx);
      } else {
        render(true);
      }
      hideHover(true);
    } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && hist.length > 0) {
      e.preventDefault();
      const step = e.key === 'ArrowLeft' ? -1 : 1;
      const nextIdx = Math.max(0, Math.min(hist.length - 1, st.pinnedIdx + step));
      if (nextIdx === st.pinnedIdx) return;
      st.pinnedIdx = nextIdx;
      st.lastHoverSig = '';
      if (patchPinChip()) {
        revealTimelineIdx(st.pinnedIdx);
        highlightBar(st.pinnedIdx);
        hideHover(false);
      } else {
        render(true);
        revealTimelineIdx(st.pinnedIdx);
      }
    }
  }

  function flashSection(sec) {
    if (!sec) return;
    const el = document.querySelector('#ag-telemetry-dock [data-ag-sec="' + String(sec).replace(/[^\w-]/g, '') + '"]');
    if (!el) return;
    el.classList.add('is-flash');
    setTimeout(() => el.classList.remove('is-flash'), 650);
  }

  function syncHeader() {
    const snap = st.snap;
    const headerEl = byId('ag-dock-header');
    const alertEl = byId('ag-dock-alert');
    if (alertEl) {
      const noteHtml = snap && typeof snap.noteHtml === 'string' ? snap.noteHtml.trim() : '';
      const hasAlert = Boolean(noteHtml);
      const cls = 'ag-dk-alert ag-tt-wait-note' + (snap && snap.noteClass ? ' ' + snap.noteClass : '');
      if (alertEl.className !== cls) alertEl.className = cls;
      if (headerEl && headerEl.hidden !== !hasAlert) {
        headerEl.hidden = !hasAlert;
        scheduleChartPaint();
      }
      if (alertEl.getAttribute('data-ag-note-html') !== noteHtml) {
        alertEl.setAttribute('data-ag-note-html', noteHtml);
        alertEl.innerHTML = noteHtml;
        scheduleChartPaint();
      }
    }
  }

  function render(force) {
    syncHeader();
    const body = byId('ag-dock-body');
    if (!body) return;
    if (!st.view) {
      const msg = st.cid ? '等待首次模型调用数据…' : '打开一个对话后显示用量统计';
      const emptyHtml = '<div class="ag-dk-empty-state">' + msg + '</div>';
      if (body.__agMounted || body.__agRaw !== emptyHtml) {
        if (st.chartRo) {
          try { st.chartRo.disconnect(); } catch (e) {}
          st.chartRo = null;
        }
        body.__agMounted = false;
        body.__agRaw = emptyHtml;
        body.innerHTML = emptyHtml;
        st.chartMeta = null;
        st.lastChartKey = '';
      }
      hideHover(true);
      return;
    }
    const hist = Array.isArray(st.view.history) ? st.view.history : [];
    const histLen = hist.length;
    if (st.pinnedIdx >= histLen) st.pinnedIdx = -1;
    const tokens = st.themeTokens || readThemeTokens();
    const barRadius = tokens && tokens.barRadius !== null ? tokens.barRadius : undefined;
    const turnSegs = tmTurnSegmentsFromHistory(hist, tmNum(st.view.turn && st.view.turn.index));
    const hasTurnAxis = turnSegs.length > 0 && turnSegs.some((s) => s.turn > 0);
    const chartKey =
      (st.payload && typeof st.payload.sig === 'string' && st.payload.sig
        ? st.payload.sig
        : String(histLen) + ':' + tmNum(st.view.ctx && st.view.ctx.used)) +
      '|' +
      st.barMode +
      '|' +
      st.pinnedIdx +
      '|' +
      (barRadius !== undefined ? barRadius : '');

    if (!body.__agMounted) {
      const html = renderDockBody(st.view, {
        barMode: st.barMode,
        distScope: st.distScope,
        pinnedIdx: st.pinnedIdx,
        ctxExpanded: st.ctxExpanded,
        barRadius
      });
      body.__agMounted = true;
      body.__agRaw = '';
      body.innerHTML = html;
      const ctxSec = body.querySelector('.ag-dk-sec-ctx');
      const tlSec = body.querySelector('.ag-dk-sec-tl');
      const distSec = body.querySelector('.ag-dk-sec-dist');
      if (ctxSec) ctxSec.__agRaw = renderDockCtxSectionInner(st.view, st.ctxExpanded);
      if (tlSec) {
        tlSec.__agPinHtml = renderDockPinChip(st.view, st.pinnedIdx);
        tlSec.__agBarMode = st.barMode;
      }
      if (distSec) distSec.__agRaw = renderDockDistSectionInner(st.view, st.distScope, barRadius);
      st.lastHoverSig = '';
      st.lastChartKey = chartKey;
      attachChartObserver();
      paintChart();
      if (st.pinnedIdx >= 0) hideHover(false);
      return;
    }

    // Incremental section-level patch keeps #ag-dock-tl-scroll, ResizeObserver, and scroll/wheel bindings alive.
    let anyChanged = false;
    const ctxSec = body.querySelector('.ag-dk-sec-ctx');
    if (ctxSec) {
      const level = tmLevel((st.view && st.view.ctx) || {});
      if (ctxSec.getAttribute('data-level') !== level) ctxSec.setAttribute('data-level', level);
      const ctxHtml = renderDockCtxSectionInner(st.view, st.ctxExpanded);
      if (force || ctxSec.__agRaw !== ctxHtml) {
        const prevSub = ctxSec.querySelector('.ag-dk-csub');
        const prevSubKey = prevSub ? prevSub.getAttribute('data-ag-ctx-sub') : '';
        const prevSubTop = prevSub ? prevSub.scrollTop : 0;
        ctxSec.__agRaw = ctxHtml;
        ctxSec.innerHTML = ctxHtml;
        if (prevSubKey && prevSubTop > 0) {
          const nextSub = ctxSec.querySelector('.ag-dk-csub[data-ag-ctx-sub="' + prevSubKey + '"]');
          if (nextSub) nextSub.scrollTop = prevSubTop;
        }
        anyChanged = true;
      }
    }

    const tlSec = body.querySelector('.ag-dk-sec-tl');
    if (tlSec) {
      const chipHtml = renderDockPinChip(st.view, st.pinnedIdx);
      if (force || tlSec.__agPinHtml !== chipHtml) {
        const wrap = tlSec.querySelector('.ag-dk-twrap');
        if (wrap) {
          const existing = wrap.querySelector('.ag-dk-pin');
          if (existing) existing.remove();
          if (chipHtml) wrap.insertAdjacentHTML('beforeend', chipHtml);
        }
        tlSec.__agPinHtml = chipHtml;
        anyChanged = true;
      }
      if (force || tlSec.__agBarMode !== st.barMode) {
        const pills = tlSec.querySelector('[data-ag-barmode]');
        if (pills) {
          const btns = pills.querySelectorAll('button[data-mode]');
          for (let i = 0; i < btns.length; i++) {
            btns[i].classList.toggle('is-active', btns[i].getAttribute('data-mode') === st.barMode);
          }
        }
        tlSec.__agBarMode = st.barMode;
        anyChanged = true;
      }
      const existingAxisWrap = byId('ag-dock-taxis-wrap');
      if (hasTurnAxis && !existingAxisWrap) {
        tlSec.insertAdjacentHTML(
          'beforeend',
          '<div class="ag-dk-taxis-wrap" id="ag-dock-taxis-wrap"><div class="ag-dk-taxis" id="ag-dock-turn-axis" data-ag-taxis="1"></div></div>'
        );
        bindTurnAxisWheel();
        anyChanged = true;
      } else if (!hasTurnAxis && existingAxisWrap) {
        existingAxisWrap.remove();
        anyChanged = true;
      }
    }

    const distSec = body.querySelector('.ag-dk-sec-dist');
    if (distSec) {
      const distHtml = renderDockDistSectionInner(st.view, st.distScope, barRadius);
      if (force || distSec.__agRaw !== distHtml) {
        distSec.__agRaw = distHtml;
        distSec.innerHTML = distHtml;
        anyChanged = true;
      }
    }

    const chartChanged = force || st.lastChartKey !== chartKey;
    if (chartChanged) {
      st.lastChartKey = chartKey;
      st.lastHoverSig = '';
      paintChart();
      if (st.pinnedIdx >= 0) hideHover(false);
    } else if (anyChanged && st.pinnedIdx >= 0) {
      st.lastHoverSig = '';
      hideHover(false);
    }
  }

  function applyPayload(p) {
    st.payload = p && typeof p === 'object' ? p : null;
    st.view = payloadView(st.payload);
    st.turns = st.payload && Array.isArray(st.payload.turns) ? st.payload.turns : null;
    render(false);
  }

  function fetchMetricsOnce(cid) {
    if (!cid) return;
    apiFetch('/api/metrics?cid=' + encodeURIComponent(cid), 'GET')
      .then((res) => {
        if (st.cid !== cid) return;
        if (res && res.ready && res.payload) applyPayload(res.payload);
      })
      .catch(() => {});
  }

  function closeMetricsStream() {
    if (st.metricsEs) {
      try {
        st.metricsEs.close();
      } catch (e) {}
      st.metricsEs = null;
    }
    st.metricsStreamCid = '';
  }

  function isPaneVisible() {
    if (typeof document === 'undefined') return true;
    if (document.hidden) return false;
    const w = document.documentElement ? document.documentElement.clientWidth : 1;
    const h = document.documentElement ? document.documentElement.clientHeight : 1;
    return w > 0 && h > 0;
  }

  function connectMetricsStream(cid) {
    if (!cid) {
      closeMetricsStream();
      return;
    }
    if (!isPaneVisible()) {
      closeMetricsStream();
      return;
    }
    if (st.metricsEs && st.metricsStreamCid === cid) return;
    closeMetricsStream();
    st.metricsStreamCid = cid;
    if (typeof EventSource !== 'function') {
      fetchMetricsOnce(cid);
      return;
    }
    let url = '/api/metrics/stream?cid=' + encodeURIComponent(cid);
    if (urlToken) url += '&token=' + encodeURIComponent(urlToken);
    try {
      const es = new EventSource(url);
      st.metricsEs = es;
      es.addEventListener('metrics', (ev) => {
        if (st.cid !== cid) return;
        try {
          applyPayload(JSON.parse(ev.data));
        } catch (e) {}
      });
      es.addEventListener('ping', () => {
        postToHost({ type: 'agytheme:hb' });
      });
      es.addEventListener('replaced', () => {
        // Server evicted this older SSE stream to keep HTTP/1.1 connection slots free; wait until pane is active again.
        if (st.metricsEs === es) closeMetricsStream();
      });
      es.onerror = () => {
        if (!isPaneVisible()) {
          if (st.metricsEs === es) closeMetricsStream();
          return;
        }
        fetchMetricsOnce(cid);
      };
    } catch (e) {
      fetchMetricsOnce(cid);
    }
  }

  function ensureMetricsStream() {
    if (!st.cid) return;
    if (!isPaneVisible()) {
      closeMetricsStream();
      return;
    }
    if (!st.metricsEs || st.metricsStreamCid !== st.cid) {
      connectMetricsStream(st.cid);
    }
  }

  function applyState(d) {
    const cid = typeof d.cid === 'string' ? d.cid : '';
    if (cid !== st.cid) {
      st.cid = cid;
      st.payload = null;
      st.view = null;
      st.turns = null;
      st.pinnedIdx = -1;
      st.hoverIdx = -1;
      st.ctxExpanded = '';
      st.tlFromRight = 0;
      hideHover(true);
      connectMetricsStream(cid);
      render(false);
    }
    let prefsChanged = false;
    if (!st.prefsSeen && d.prefs && typeof d.prefs === 'object') {
      st.prefsSeen = true;
      if ((d.prefs.barMode === 'dur' || d.prefs.barMode === 'hit' || d.prefs.barMode === 'out') && d.prefs.barMode !== st.barMode) {
        st.barMode = d.prefs.barMode;
        prefsChanged = true;
      }
      if ((d.prefs.distScope === 'turn' || d.prefs.distScope === 'session') && d.prefs.distScope !== st.distScope) {
        st.distScope = d.prefs.distScope;
        prefsChanged = true;
      }
    }
    if (d.theme) setTheme(d.theme);
    st.snap = d.snap && typeof d.snap === 'object' ? d.snap : null;
    if (Object.prototype.hasOwnProperty.call(d, 'payload') && d.payload) {
      applyPayload(d.payload);
      return;
    }
    if (prefsChanged && st.view) {
      render(false);
      return;
    }
    syncHeader();
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window.parent || e.source === window) return;
    const d = e.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'agytheme:state') {
      applyState(d);
    } else if (d.type === 'agytheme:theme') {
      applyThemePack(d);
    } else if (d.type === 'agytheme:focus') {
      setTimeout(() => flashSection(d.sec), 45);
    } else if (d.type === 'theme-change') {
      const p = d.payload && typeof d.payload === 'object' ? d.payload : d;
      const name = String(p.themeType || p.theme || '');
      if (name) {
        setTheme(/dark/i.test(name) ? 'dark' : 'light');
        repaintChartsForTheme();
      }
    }
  });
  window.addEventListener('keydown', onKeyDown);

  setTheme(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  buildDom();
  if (document.body) {
    document.body.classList.toggle('dark', document.documentElement.getAttribute('data-ag-theme-mode') === 'dark');
  }
  if (initialCid) {
    st.cid = initialCid;
    connectMetricsStream(initialCid);
  }
  render(true);
  postToHost({ type: 'agytheme:ready' });
  st.bootThemeTimer = setTimeout(() => {
    st.bootThemeTimer = 0;
    if (!st.activeTheme) bootInitialTheme();
  }, 150);
  window.addEventListener('beforeunload', closeMetricsStream);
  window.addEventListener('pagehide', closeMetricsStream);
  document.addEventListener('visibilitychange', ensureMetricsStream);
  window.addEventListener('focus', ensureMetricsStream);
  document.addEventListener('pointerenter', ensureMetricsStream);
  if (typeof ResizeObserver === 'function' && document.documentElement) {
    try {
      new ResizeObserver((entries) => {
        const cr = entries && entries[0] && entries[0].contentRect;
        if (cr) {
          if (cr.width <= 0 || cr.height <= 0) {
            closeMetricsStream();
            return;
          }
          if (!document.hidden && st.cid && (!st.metricsEs || st.metricsStreamCid !== st.cid)) {
            connectMetricsStream(st.cid);
          }
          return;
        }
        ensureMetricsStream();
      }).observe(document.documentElement);
    } catch (e) {}
  }
