  const StatsDashboard = (() => {
    const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    const SERIES_COLOR_VARS = [1, 2, 3, 4, 5, 6].map((n) => '--st-series-' + n);
    const COMP_TYPES = [
      { key: 'cached', label: '缓存读取', colorVar: '--st-tt-cache' },
      { key: 'fresh', label: '新增输入', colorVar: '--st-tt-fresh' },
      { key: 'think', label: '推理思考', colorVar: '--st-tt-think' },
      { key: 'resp', label: '正文输出', colorVar: '--st-tt-resp' }
    ];

    const LIVE_POLL_MS = 2500;

    const state = {
      mounted: false,
      loading: false,
      refreshing: false,
      manualRefreshing: false,
      queuedManual: false,
      error: '',
      data: null,
      cursor: '',
      reqSeq: 0,
      loadedAt: 0,
      pollTimer: 0,
      chartDragging: false,
      pendingRender: false,
      period: '30d',
      customStart: '',
      customEnd: '',
      metric: 'tokens',
      chartView: 'model',
      hiddenModels: Object.create(null),
      zoom: null,
      rangeOpen: false,
      retainedConfirm: false,
      retainedTimer: 0,
      themeRaf: 0,
      resizeObs: null,
      drawnChartSize: '',
      chartOverlay: null,
      chartCtx: null,
      chartDrag: null,
      chartHoverKey: '',
      chartHoverIdx: -1,
      activeTipModelId: '',
      activeTipHmIso: '',
      hmGridKey: ''
    };

    const ui = {
      errBanner: null,
      errText: null,
      periodSeg: null,
      rangeBtn: null,
      rangeLabel: null,
      rangePop: null,
      refreshBtn: null,
      refreshIco: null,
      skelBox: null,
      contentBox: null,
      kpiGrid: null,
      kpiCards: null,
      legendList: null,
      legendItems: Object.create(null),
      chartViewSeg: null,
      zoomResetBtn: null,
      chartAvg: null,
      chartAvgLbl: null,
      chartAvgVal: null,
      chartWrap: null,
      chartSvg: null,
      chartDefs: null,
      chartScene: null,
      chartEmptyEl: null,
      chartBound: false,
      modelAside: null,
      modelAsideText: null,
      modelList: null,
      modelEmptyEl: null,
      modelRowsById: Object.create(null),
      compBar: null,
      compList: null,
      compItems: null,
      compFigs: null,
      retainedBox: null,
      retainedText: null,
      retLeadEl: null,
      retValEl: null,
      retTailEl: null,
      retainedBtn: null,
      hmFigs: null,
      hmScroll: null,
      hmCells: null,
      chartTip: null,
      hmTip: null,
      modelTip: null
    };

    function setText(el, val) {
      if (!el) return;
      const s = String(val);
      if (el.textContent !== s) el.textContent = s;
    }

    function viewportSize() {
      const de = document.documentElement;
      return {
        vw: (de && de.clientWidth) || window.innerWidth || 960,
        vh: (de && de.clientHeight) || window.innerHeight || 720
      };
    }

    function hideFloatingTips() {
      state.chartHoverKey = '';
      state.chartHoverIdx = -1;
      state.activeTipModelId = '';
      state.activeTipHmIso = '';
      if (ui.chartTip) ui.chartTip.hidden = true;
      if (ui.hmTip) ui.hmTip.hidden = true;
      if (ui.modelTip) ui.modelTip.hidden = true;
      if (state.chartOverlay) clearChildren(state.chartOverlay);
    }

    function closeAllOverlays() {
      hideFloatingTips();
      if (state.rangeOpen) {
        state.rangeOpen = false;
        if (ui.rangePop) ui.rangePop.hidden = true;
      }
    }

    function positionRangePop() {
      const pop = ui.rangePop;
      if (!pop || pop.hidden) return;
      pop.style.left = '0px';
      pop.style.right = 'auto';
      const r = pop.getBoundingClientRect();
      const { vw } = viewportSize();
      if (r.right > vw - 12) {
        pop.style.left = -Math.round(r.right - (vw - 12)) + 'px';
      } else if (r.left < 12) {
        pop.style.left = Math.round(12 - r.left) + 'px';
      }
    }

    function svgEl(tag, attrs, text) {
      const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
      if (attrs) {
        for (const k in attrs) {
          if (Object.prototype.hasOwnProperty.call(attrs, k) && attrs[k] !== undefined && attrs[k] !== null) {
            el.setAttribute(k, String(attrs[k]));
          }
        }
      }
      if (text !== undefined && text !== null) el.textContent = String(text);
      return el;
    }

    function readCssVar(name, fallback) {
      try {
        const root = document.documentElement;
        if (root && typeof window.getComputedStyle === 'function') {
          const val = window.getComputedStyle(root).getPropertyValue(name).trim();
          if (val) return val;
        }
      } catch (e) {}
      return fallback || '#666';
    }

    function fmtTok(n) {
      const v = Number(n) || 0;
      if (v >= 1e9) return (v / 1e9).toFixed(2).replace(/\.00$/, '') + 'B';
      if (v >= 1e6) return (v / 1e6).toFixed(v >= 100e6 ? 1 : 2).replace(/\.00$/, '') + 'M';
      if (v >= 1e3) return (v / 1e3).toFixed(v >= 100e3 ? 0 : 1).replace(/\.0$/, '') + 'K';
      return String(Math.round(v));
    }

    function fmtExact(n) {
      return Math.round(Number(n) || 0).toLocaleString('en-US');
    }

    function fmtUsd(v) {
      const n = Number(v) || 0;
      if (n >= 1000) return '$' + Math.round(n).toLocaleString('en-US');
      if (n >= 100) return '$' + n.toFixed(1);
      if (n > 0 && n < 0.01) return '<$0.01';
      return '$' + n.toFixed(2);
    }

    function fmtMetric(v, metric) {
      if (metric === 'tokens') return fmtTok(v);
      if (metric === 'cache') return (Number(v) || 0).toFixed(1) + '%';
      return fmtUsd(v);
    }

    function parseIsoDate(iso) {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
      if (!m) return null;
      return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    }

    function toIsoDate(d) {
      return (
        d.getFullYear() +
        '-' +
        String(d.getMonth() + 1).padStart(2, '0') +
        '-' +
        String(d.getDate()).padStart(2, '0')
      );
    }

    function shiftIsoDay(iso, deltaDays) {
      const d = parseIsoDate(iso);
      if (!d) return iso;
      d.setDate(d.getDate() + deltaDays);
      return toIsoDate(d);
    }

    function fmtShortKey(key) {
      const s = String(key || '');
      if (s.length >= 13 && s[10] === 'T') return s.slice(11, 13) + ':00';
      const parts = s.split('-');
      if (parts.length === 3) return Number(parts[1]) + '/' + Number(parts[2]);
      return s;
    }

    function fmtPointLabel(key) {
      const s = String(key || '');
      if (s.length >= 13 && s[10] === 'T') {
        const parts = s.slice(0, 10).split('-');
        return Number(parts[1]) + '/' + Number(parts[2]) + ' ' + s.slice(11, 13) + ':00';
      }
      const d = parseIsoDate(s);
      if (d) {
        return Number(s.slice(5, 7)) + '/' + Number(s.slice(8, 10)) + ' ' + WEEKDAYS[d.getDay()];
      }
      return s;
    }

    function normalizePoint(raw) {
      const u = (raw && raw.usage) || {};
      const input = Number(u.inputTokens) || 0;
      const cached = Math.min(input, Number(u.cachedInputTokens) || 0);
      const output = Number(u.outputTokens) || 0;
      const think = Math.min(output, Number(u.reasoningOutputTokens) || 0);
      const total = Number(u.totalTokens) || input + output;
      const byModel = Object.create(null);
      const models = Array.isArray(raw && raw.models) ? raw.models : [];
      for (let i = 0; i < models.length; i++) {
        const m = models[i];
        if (!m || !m.id) continue;
        const mu = m.usage || {};
        const mIn = Number(mu.inputTokens) || 0;
        const mCached = Math.min(mIn, Number(mu.cachedInputTokens) || 0);
        const mOut = Number(mu.outputTokens) || 0;
        const mThink = Math.min(mOut, Number(mu.reasoningOutputTokens) || 0);
        const mTot = Number(mu.totalTokens) || mIn + mOut;
        byModel[m.id] = {
          id: m.id,
          name: m.name || m.id,
          input: mIn,
          cached: mCached,
          fresh: Math.max(0, mIn - mCached),
          output: mOut,
          think: mThink,
          resp: Math.max(0, mOut - mThink),
          total: mTot,
          calls: Number(m.calls) || 0,
          usd: Number(m.estimatedUsd) || 0
        };
      }
      return {
        key: String((raw && raw.key) || ''),
        input,
        cached,
        fresh: Math.max(0, input - cached),
        output,
        think,
        resp: Math.max(0, output - think),
        total,
        calls: Number(raw && raw.calls) || 0,
        sessions: Number(raw && raw.sessions) || 0,
        usd: Number(raw && raw.estimatedUsd) || 0,
        byModel
      };
    }

    function zeroPoint(key) {
      return {
        key,
        input: 0,
        cached: 0,
        fresh: 0,
        output: 0,
        think: 0,
        resp: 0,
        total: 0,
        calls: 0,
        sessions: 0,
        usd: 0,
        byModel: Object.create(null)
      };
    }

    function fillDailySeries(dailyMap, startIso, endIso) {
      const start = parseIsoDate(startIso);
      const end = parseIsoDate(endIso);
      if (!start || !end || start > end) return [];
      const out = [];
      const cur = new Date(start.getTime());
      let guard = 0;
      while (cur <= end && guard < 2000) {
        const key = toIsoDate(cur);
        out.push(dailyMap[key] || zeroPoint(key));
        cur.setDate(cur.getDate() + 1);
        guard++;
      }
      return out;
    }

    function buildHourlySeries(hourlyMap, dayIso, maxHour) {
      const endH = Math.max(0, Math.min(23, Number(maxHour) || 0));
      const out = [];
      for (let h = 0; h <= endH; h++) {
        const key = dayIso + 'T' + String(h).padStart(2, '0');
        out.push(hourlyMap[key] || zeroPoint(key));
      }
      return out;
    }

    function resolvePeriod(data) {
      const todayIso = (data && data.todayIso) || toIsoDate(new Date());
      const curHour = data && typeof data.currentHour === 'number' ? data.currentHour : new Date().getHours();
      const dailyList = Array.isArray(data && data.dailyTrends) ? data.dailyTrends : [];
      const dailyMap = Object.create(null);
      let firstDay = '';
      for (let i = 0; i < dailyList.length; i++) {
        const p = normalizePoint(dailyList[i]);
        dailyMap[p.key] = p;
        if (!firstDay || p.key < firstDay) firstDay = p.key;
      }

      const hourlyMap = Object.create(null);
      const recentList = Array.isArray(data && data.recentHourlyTrends) ? data.recentHourlyTrends : [];
      for (let i = 0; i < recentList.length; i++) {
        const p = normalizePoint(recentList[i]);
        hourlyMap[p.key] = p;
      }
      const todayList = Array.isArray(data && data.todayHourlyTrends) ? data.todayHourlyTrends : [];
      for (let i = 0; i < todayList.length; i++) {
        const p = normalizePoint(todayList[i]);
        hourlyMap[p.key] = p;
      }

      if (state.period === 'today') {
        const yIso = shiftIsoDay(todayIso, -1);
        return {
          series: buildHourlySeries(hourlyMap, todayIso, curHour),
          prev: buildHourlySeries(hourlyMap, yIso, curHour),
          hourly: true,
          compare: '昨日同时段',
          dailyMap,
          todayIso
        };
      }
      if (state.period === '7d') {
        return {
          series: fillDailySeries(dailyMap, shiftIsoDay(todayIso, -6), todayIso),
          prev: fillDailySeries(dailyMap, shiftIsoDay(todayIso, -13), shiftIsoDay(todayIso, -7)),
          hourly: false,
          compare: '前 7 天',
          dailyMap,
          todayIso
        };
      }
      if (state.period === '30d') {
        return {
          series: fillDailySeries(dailyMap, shiftIsoDay(todayIso, -29), todayIso),
          prev: fillDailySeries(dailyMap, shiftIsoDay(todayIso, -59), shiftIsoDay(todayIso, -30)),
          hourly: false,
          compare: '前 30 天',
          dailyMap,
          todayIso
        };
      }
      if (state.period === 'custom' && state.customStart && state.customEnd) {
        const s = fillDailySeries(dailyMap, state.customStart, state.customEnd);
        const span = s.length;
        return {
          series: s,
          prev: span > 0 ? fillDailySeries(dailyMap, shiftIsoDay(state.customStart, -span), shiftIsoDay(state.customStart, -1)) : null,
          hourly: false,
          compare: span > 0 ? '前 ' + span + ' 天' : null,
          dailyMap,
          todayIso
        };
      }
      const startAll = firstDay || todayIso;
      return {
        series: firstDay ? fillDailySeries(dailyMap, startAll, todayIso) : [],
        prev: null,
        hourly: false,
        compare: null,
        dailyMap,
        todayIso
      };
    }

    function summarizeSeries(series, exactSessions) {
      const totals = {
        input: 0,
        cached: 0,
        fresh: 0,
        output: 0,
        think: 0,
        resp: 0,
        total: 0,
        calls: 0,
        sessions: 0,
        usd: 0,
        cacheRate: 0
      };
      const modelMap = Object.create(null);

      for (let i = 0; i < series.length; i++) {
        const pt = series[i];
        totals.sessions += pt.sessions;
        for (const id in pt.byModel) {
          if (!Object.prototype.hasOwnProperty.call(pt.byModel, id)) continue;
          const bm = pt.byModel[id];
          let acc = modelMap[id];
          if (!acc) {
            acc = {
              id: bm.id,
              name: bm.name,
              input: 0,
              cached: 0,
              fresh: 0,
              output: 0,
              think: 0,
              resp: 0,
              total: 0,
              calls: 0,
              usd: 0
            };
            modelMap[id] = acc;
          }
          acc.input += bm.input;
          acc.cached += bm.cached;
          acc.fresh += bm.fresh;
          acc.output += bm.output;
          acc.think += bm.think;
          acc.resp += bm.resp;
          acc.total += bm.total;
          acc.calls += bm.calls;
          acc.usd += bm.usd;

          totals.input += bm.input;
          totals.cached += bm.cached;
          totals.fresh += bm.fresh;
          totals.output += bm.output;
          totals.think += bm.think;
          totals.resp += bm.resp;
          totals.total += bm.total;
          totals.calls += bm.calls;
          totals.usd += bm.usd;
        }
      }

      if (typeof exactSessions === 'number' && exactSessions >= 0) {
        totals.sessions = exactSessions;
      }
      totals.cacheRate = totals.input > 0 ? (totals.cached / totals.input) * 100 : 0;

      const byUsd = state.metric === 'usd';
      const models = [];
      for (const id in modelMap) {
        if (!Object.prototype.hasOwnProperty.call(modelMap, id)) continue;
        const acc = modelMap[id];
        if (acc.total > 0) models.push(acc);
      }
      models.sort((a, b) => {
        const diff = byUsd ? b.usd - a.usd : b.total - a.total;
        if (diff !== 0) return diff;
        if (b.total !== a.total) return b.total - a.total;
        return a.name.localeCompare(b.name);
      });
      for (let i = 0; i < models.length; i++) {
        models[i].colorVar = SERIES_COLOR_VARS[i] || '--st-ink-3';
      }
      return { totals, models };
    }

    function monotonePath(pts) {
      const n = pts.length;
      if (n === 0) return '';
      if (n === 1) return 'M' + pts[0].x.toFixed(1) + ',' + pts[0].y.toFixed(1);
      const slopes = [];
      for (let i = 0; i < n - 1; i++) {
        const dx = pts[i + 1].x - pts[i].x || 1;
        slopes.push((pts[i + 1].y - pts[i].y) / dx);
      }
      const tan = [slopes[0]];
      for (let i = 1; i < n - 1; i++) {
        tan.push(slopes[i - 1] * slopes[i] <= 0 ? 0 : (slopes[i - 1] + slopes[i]) / 2);
      }
      tan.push(slopes[n - 2]);
      for (let i = 0; i < n - 1; i++) {
        if (slopes[i] === 0) {
          tan[i] = 0;
          tan[i + 1] = 0;
          continue;
        }
        const a = tan[i] / slopes[i];
        const b = tan[i + 1] / slopes[i];
        const s = a * a + b * b;
        if (s > 9) {
          const k = 3 / Math.sqrt(s);
          tan[i] = k * a * slopes[i];
          tan[i + 1] = k * b * slopes[i];
        }
      }
      let d = 'M' + pts[0].x.toFixed(1) + ',' + pts[0].y.toFixed(1);
      for (let i = 0; i < n - 1; i++) {
        const p0 = pts[i];
        const p1 = pts[i + 1];
        const h = (p1.x - p0.x) / 3;
        d +=
          'C' +
          (p0.x + h).toFixed(1) +
          ',' +
          (p0.y + tan[i] * h).toFixed(1) +
          ' ' +
          (p1.x - h).toFixed(1) +
          ',' +
          (p1.y - tan[i + 1] * h).toFixed(1) +
          ' ' +
          p1.x.toFixed(1) +
          ',' +
          p1.y.toFixed(1);
      }
      return d;
    }

    function niceStep(maxVal) {
      if (maxVal <= 0) return 1;
      const raw = maxVal / 4;
      const pow = Math.pow(10, Math.floor(Math.log10(raw)));
      const f = raw / pow;
      const nice = f <= 1 ? 1 : f <= 1.5 ? 1.5 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 3 ? 3 : f <= 5 ? 5 : f <= 7.5 ? 7.5 : 10;
      return nice * pow;
    }

    function metricValOf(src, metric) {
      if (!src) return metric === 'cache' ? null : 0;
      if (metric === 'usd') return src.usd;
      if (metric === 'cache') return src.input > 0 ? (src.cached / src.input) * 100 : null;
      return src.total;
    }

    function isDataStale(maxAgeMs) {
      if (!state.data) return true;
      const now = new Date();
      if (toIsoDate(now) !== state.data.todayIso) return true;
      if (typeof state.data.currentHour === 'number' && now.getHours() !== state.data.currentHour) return true;
      return Date.now() - state.loadedAt >= maxAgeMs;
    }

    function setPeriod(nextPeriod) {
      state.period = nextPeriod;
      if (nextPeriod !== 'custom') {
        state.customStart = '';
        state.customEnd = '';
      }
      state.zoom = null;
      state.rangeOpen = false;
      if (ui.rangePop) ui.rangePop.hidden = true;
      syncPeriodUi();
      render();
      if (mcpConnected && state.data && isDataStale(2000)) {
        loadStats(true);
      }
    }

    function syncPeriodUi() {
      if (ui.periodSeg) {
        const btns = ui.periodSeg.querySelectorAll('button[data-p]');
        for (let i = 0; i < btns.length; i++) {
          const on = btns[i].getAttribute('data-p') === state.period;
          btns[i].classList.toggle('is-on', on);
          btns[i].setAttribute('aria-selected', on ? 'true' : 'false');
        }
      }
      if (ui.rangeBtn && ui.rangeLabel) {
        const isCustom = state.period === 'custom' && state.customStart && state.customEnd;
        ui.rangeBtn.classList.toggle('is-accent', isCustom);
        ui.rangeLabel.textContent = isCustom
          ? fmtShortKey(state.customStart) + ' – ' + fmtShortKey(state.customEnd)
          : '自定义';
      }
    }

    function applyCustomRange(startIso, endIso) {
      if (!startIso || !endIso) return;
      const from = startIso <= endIso ? startIso : endIso;
      const to = startIso <= endIso ? endIso : startIso;
      state.period = 'custom';
      state.customStart = from;
      state.customEnd = to;
      state.zoom = null;
      state.rangeOpen = false;
      if (ui.rangePop) ui.rangePop.hidden = true;
      syncPeriodUi();
      render();
      if (mcpConnected && state.data && isDataStale(2000)) {
        loadStats(true);
      }
    }

    function renderKPIs(totals, prevTotals, compare) {
      const avgPerM = totals.total > 0 && totals.usd > 0 ? '均价 ' + fmtUsd((totals.usd / totals.total) * 1e6) + '/M' : '按模型费率估算';
      const items = [
        {
          key: 'tokens',
          label: '消耗总量',
          val: totals.total,
          prev: prevTotals ? prevTotals.total : null,
          sub: '输入 ' + fmtTok(totals.input) + ' · 输出 ' + fmtTok(totals.output)
        },
        {
          key: 'usd',
          label: '折合费用',
          val: totals.usd,
          prev: prevTotals ? prevTotals.usd : null,
          sub: avgPerM
        },
        {
          key: 'cache',
          label: '缓存命中率',
          val: totals.cacheRate,
          prev: prevTotals ? prevTotals.cacheRate : null,
          sub: fmtTok(totals.cached) + ' / ' + fmtTok(totals.input)
        }
      ];

      if (!ui.kpiCards) {
        clearChildren(ui.kpiGrid);
        ui.kpiCards = [];
        for (let i = 0; i < items.length; i++) {
          const key = items[i].key;
          const btn = createEl('button', 'ag-st-kpi');
          btn.type = 'button';
          btn.setAttribute('role', 'tab');
          const labelEl = createEl('span', 'ag-st-kpi-label', '');
          const line = createEl('span', 'ag-st-kpi-line');
          const valEl = createEl('span', 'ag-st-kpi-val', '');
          const deltaEl = createEl('span', 'ag-st-kpi-delta', '');
          deltaEl.hidden = true;
          line.appendChild(valEl);
          line.appendChild(deltaEl);
          const subEl = createEl('span', 'ag-st-kpi-sub', '');
          btn.appendChild(labelEl);
          btn.appendChild(line);
          btn.appendChild(subEl);
          btn.addEventListener('click', () => {
            state.metric = key;
            render();
          });
          ui.kpiGrid.appendChild(btn);
          ui.kpiCards.push({ btn, labelEl, valEl, deltaEl, subEl });
        }
      }

      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const card = ui.kpiCards[i];
        const active = state.metric === it.key;
        card.btn.classList.toggle('is-active', active);
        card.btn.setAttribute('aria-selected', active ? 'true' : 'false');
        setText(card.labelEl, it.label);
        setText(card.valEl, fmtMetric(it.val, it.key));
        setText(card.subEl, it.sub);

        let deltaText = '';
        let up = true;
        if (it.prev !== null && prevTotals && prevTotals.total > 0) {
          if (it.key === 'cache') {
            const diff = it.val - it.prev;
            up = diff >= 0;
            deltaText = (up ? '↗ ' : '↘ ') + Math.abs(diff).toFixed(1) + ' pt';
          } else if (it.prev > 0) {
            const pct = ((it.val - it.prev) / it.prev) * 100;
            up = pct >= 0;
            const abs = Math.abs(pct);
            deltaText = (up ? '↗ ' : '↘ ') + (abs >= 999 ? '>999%' : abs.toFixed(abs < 10 ? 1 : 0) + '%');
          }
        }
        if (deltaText) {
          const good = up && it.key === 'cache';
          card.deltaEl.hidden = false;
          card.deltaEl.className = 'ag-st-kpi-delta' + (good ? ' is-good' : '');
          setText(card.deltaEl, deltaText);
          card.deltaEl.title = compare ? '对比' + compare : '';
        } else {
          card.deltaEl.hidden = true;
          card.deltaEl.removeAttribute('title');
        }
      }
    }

    function setChartAvg(label, val) {
      if (!ui.chartAvg) return;
      if (!ui.chartAvgLbl || !ui.chartAvgVal) {
        clearChildren(ui.chartAvg);
        ui.chartAvgLbl = createEl('span', '', '');
        ui.chartAvgVal = createEl('b', '', '');
        ui.chartAvg.appendChild(ui.chartAvgLbl);
        ui.chartAvg.appendChild(ui.chartAvgVal);
      }
      ui.chartAvgLbl.hidden = !label;
      ui.chartAvgVal.hidden = !val;
      setText(ui.chartAvgLbl, label);
      setText(ui.chartAvgVal, val);
    }

    function syncLegendItems(specs) {
      const keep = Object.create(null);
      for (let i = 0; i < specs.length; i++) {
        const sp = specs[i];
        keep[sp.key] = true;
        let rec = ui.legendItems[sp.key];
        if (!rec || rec.interactive !== sp.interactive) {
          if (rec && rec.el.parentNode) rec.el.parentNode.removeChild(rec.el);
          const el = sp.interactive
            ? createButton('textButton', 'legend', 'ag-st-legend-btn')
            : createEl('span', 'ag-st-legend-btn');
          const sw = createEl('span', 'ag-st-swatch');
          const lbl = createEl('span', sp.interactive ? 'ag-st-legend-name' : '', '');
          el.appendChild(sw);
          el.appendChild(lbl);
          rec = { el, sw, lbl, interactive: sp.interactive, modelId: sp.modelId || '', entryIds: null };
          if (sp.interactive) {
            el.addEventListener('click', () => {
              const id = rec.modelId;
              const ids = rec.entryIds || [];
              if (state.hiddenModels[id]) {
                delete state.hiddenModels[id];
              } else if (ids.filter((x) => !state.hiddenModels[x]).length > 1) {
                state.hiddenModels[id] = true;
              }
              render();
            });
          }
          ui.legendItems[sp.key] = rec;
        }
        rec.modelId = sp.modelId || '';
        rec.entryIds = sp.entryIds || null;
        rec.sw.style.background = sp.color;
        setText(rec.lbl, sp.label);
        if (sp.interactive) {
          rec.el.title = sp.label;
          rec.el.classList.toggle('is-dim', Boolean(sp.hidden));
          rec.el.setAttribute('aria-pressed', sp.hidden ? 'false' : 'true');
        }
        if (ui.legendList.children[i] !== rec.el) {
          ui.legendList.insertBefore(rec.el, ui.legendList.children[i] || null);
        }
      }
      for (const k in ui.legendItems) {
        if (!keep[k]) {
          const old = ui.legendItems[k];
          if (old && old.el.parentNode) old.el.parentNode.removeChild(old.el);
          delete ui.legendItems[k];
        }
      }
    }

    function paintChartHover(idx) {
      const ctx = state.chartCtx;
      const overlay = state.chartOverlay;
      if (!ctx || !overlay || idx < 0 || idx >= ctx.count) return;
      const pt = ctx.visible[idx];
      const hx = ctx.xAt(idx);
      state.chartHoverIdx = idx;
      state.chartHoverKey = pt.key;
      clearChildren(overlay);
      overlay.appendChild(
        svgEl('line', {
          x1: hx,
          x2: hx,
          y1: ctx.PAD.top,
          y2: ctx.baseY,
          stroke: 'var(--st-ink-3)',
          'stroke-opacity': '0.52'
        })
      );

      const tt = ui.chartTip;
      if (!tt) return;
      clearChildren(tt);
      tt.appendChild(createEl('div', 'ag-st-tt-head', fmtPointLabel(pt.key)));

      if (ctx.isCache) {
        const rv = ctx.rates[idx];
        if (rv !== null) {
          overlay.appendChild(
            svgEl('circle', {
              cx: hx,
              cy: ctx.yAt(rv),
              r: '3.8',
              fill: 'var(--st-elevated)',
              stroke: 'var(--st-accent)',
              'stroke-width': '2'
            })
          );
          const r1 = createEl('div', 'ag-st-tt-row');
          const n1 = createEl('span', 'ag-st-tt-name');
          const sw = createEl('span', 'ag-st-swatch');
          sw.style.background = readCssVar('--st-accent', '#1A6AE8');
          n1.appendChild(sw);
          n1.appendChild(createEl('span', '', '命中率'));
          r1.appendChild(n1);
          r1.appendChild(createEl('b', '', rv.toFixed(1) + '%'));
          tt.appendChild(r1);

          const r2 = createEl('div', 'ag-st-tt-row');
          r2.style.color = 'var(--st-ink-3)';
          r2.appendChild(createEl('span', '', '缓存 / 输入'));
          r2.appendChild(createEl('span', '', fmtTok(pt.cached) + ' / ' + fmtTok(pt.input)));
          tt.appendChild(r2);
        } else {
          const emptyRow = createEl('div', '', '该时段无调用记录');
          emptyRow.style.color = 'var(--st-ink-3)';
          tt.appendChild(emptyRow);
        }
      } else {
        for (let j = ctx.layers.length - 1; j >= 0; j--) {
          const l = ctx.layers[j];
          const v = l.values[idx] || 0;
          if (v <= 0) continue;
          overlay.appendChild(
            svgEl('circle', {
              cx: hx,
              cy: ctx.yAt(l.tops[idx]),
              r: '3.4',
              fill: 'var(--st-elevated)',
              stroke: l.color,
              'stroke-width': '2'
            })
          );
          const row = createEl('div', 'ag-st-tt-row');
          const nameWrap = createEl('span', 'ag-st-tt-name');
          const sw = createEl('span', 'ag-st-swatch');
          sw.style.background = l.color;
          nameWrap.appendChild(sw);
          nameWrap.appendChild(createEl('span', '', l.label));
          row.appendChild(nameWrap);
          row.appendChild(createEl('b', '', fmtMetric(v, state.metric)));
          tt.appendChild(row);
        }
        const sumBox = createEl('div', 'ag-st-tt-sum');
        const s1 = createEl('div', 'ag-st-tt-row');
        s1.appendChild(createEl('span', '', '合计'));
        s1.appendChild(createEl('b', '', fmtMetric(ctx.totals[idx] || 0, state.metric)));
        sumBox.appendChild(s1);

        const s2 = createEl('div', 'ag-st-tt-row');
        s2.style.fontSize = '11px';
        s2.style.color = 'var(--st-ink-3)';
        if (state.metric === 'tokens') {
          s2.appendChild(createEl('span', '', '折合费用'));
          s2.appendChild(createEl('span', '', fmtUsd(pt.usd)));
        } else {
          s2.appendChild(createEl('span', '', 'Tokens'));
          s2.appendChild(createEl('span', '', fmtTok(pt.total)));
        }
        sumBox.appendChild(s2);
        tt.appendChild(sumBox);
      }

      tt.style.left = '0px';
      tt.style.top = '0px';
      tt.hidden = false;
      const wrapRect = ui.chartWrap.getBoundingClientRect();
      const { vw, vh } = viewportSize();
      const tipW = tt.offsetWidth || 228;
      const tipH = tt.offsetHeight || 120;
      const cursorX = wrapRect.left + hx;
      const rawLeft = cursorX + 14 + tipW > vw - 12 ? cursorX - tipW - 14 : cursorX + 14;
      const left = Math.max(12, Math.min(Math.max(12, vw - tipW - 12), rawLeft));
      const top = Math.max(12, Math.min(Math.max(12, vh - tipH - 12), wrapRect.top + 8));
      tt.style.left = Math.round(left) + 'px';
      tt.style.top = Math.round(top) + 'px';
    }

    function ensureChartDom() {
      if (!ui.chartEmptyEl) {
        ui.chartEmptyEl = createEl('div', 'ag-st-chart-empty', '当前周期暂无用量记录');
        ui.chartEmptyEl.hidden = true;
        ui.chartWrap.appendChild(ui.chartEmptyEl);
      }
      if (!ui.chartSvg) {
        const svg = svgEl('svg', { 'aria-hidden': 'true' });
        const defs = svgEl('defs');
        const scene = svgEl('g');
        const overlay = svgEl('g');
        svg.appendChild(defs);
        svg.appendChild(scene);
        svg.appendChild(overlay);
        ui.chartWrap.appendChild(svg);
        ui.chartSvg = svg;
        ui.chartDefs = defs;
        ui.chartScene = scene;
        state.chartOverlay = overlay;
      }
      if (ui.chartBound) return;
      ui.chartBound = true;

      const idxFromEvent = (e) => {
        const ctx = state.chartCtx;
        if (!ctx || ctx.count <= 1) return 0;
        const r = ui.chartWrap.getBoundingClientRect();
        const ratio = (e.clientX - r.left - ctx.PAD.left) / ctx.iW;
        return Math.max(0, Math.min(ctx.count - 1, Math.round(ratio * (ctx.count - 1))));
      };

      ui.chartWrap.addEventListener('pointerdown', (e) => {
        const ctx = state.chartCtx;
        if (!ctx || e.pointerType === 'touch' || e.button !== 0 || ctx.count < 4) return;
        const idx = idxFromEvent(e);
        state.chartDrag = { from: idx, to: idx };
        state.chartDragging = true;
        if (typeof ui.chartWrap.setPointerCapture === 'function') {
          try { ui.chartWrap.setPointerCapture(e.pointerId); } catch (err) {}
        }
      });

      ui.chartWrap.addEventListener('pointermove', (e) => {
        const ctx = state.chartCtx;
        if (!ctx || !state.chartOverlay) return;
        const idx = idxFromEvent(e);
        if (state.chartDrag) {
          state.chartDrag.to = idx;
          if (ui.chartTip) ui.chartTip.hidden = true;
          clearChildren(state.chartOverlay);
          const x1 = ctx.xAt(Math.min(state.chartDrag.from, state.chartDrag.to));
          const x2 = ctx.xAt(Math.max(state.chartDrag.from, state.chartDrag.to));
          state.chartOverlay.appendChild(
            svgEl('rect', {
              x: x1,
              y: ctx.PAD.top,
              width: Math.max(2, x2 - x1),
              height: ctx.iH,
              rx: '3',
              fill: 'var(--st-accent)',
              'fill-opacity': '0.14'
            })
          );
          return;
        }
        paintChartHover(idx);
      });

      const finishDrag = (applyZoom) => {
        const drag = state.chartDrag;
        if (!drag) return;
        const ctx = state.chartCtx;
        const s = Math.min(drag.from, drag.to);
        const eIdx = Math.max(drag.from, drag.to);
        state.chartDrag = null;
        state.chartDragging = false;
        if (applyZoom && ctx && eIdx - s >= 2) {
          const base = ctx.zoomStart || 0;
          state.zoom = { key: ctx.periodKey, start: base + s, end: base + eIdx };
          state.pendingRender = false;
          render();
        } else if (state.pendingRender) {
          state.pendingRender = false;
          render({ silent: true });
        } else if (state.chartOverlay) {
          clearChildren(state.chartOverlay);
        }
      };

      ui.chartWrap.addEventListener('pointerup', () => finishDrag(true));
      ui.chartWrap.addEventListener('pointercancel', () => finishDrag(false));

      ui.chartWrap.addEventListener('pointerleave', () => {
        if (!state.chartDrag) {
          state.chartHoverKey = '';
          state.chartHoverIdx = -1;
          if (state.chartOverlay) clearChildren(state.chartOverlay);
          if (ui.chartTip) ui.chartTip.hidden = true;
        }
      });

      ui.chartWrap.addEventListener('dblclick', () => {
        if (state.zoom) {
          state.zoom = null;
          render();
        }
      });
    }

    function renderTrendChart(series, models, hourly, periodKey, silent) {
      const activeZoom =
        state.zoom &&
        state.zoom.key === periodKey &&
        state.zoom.start >= 0 &&
        state.zoom.start <= state.zoom.end &&
        state.zoom.end < series.length
          ? state.zoom
          : null;
      const visible = activeZoom ? series.slice(activeZoom.start, activeZoom.end + 1) : series;

      const isCache = state.metric === 'cache';
      if (state.metric !== 'tokens' && state.chartView === 'type') {
        state.chartView = 'model';
      }
      const isType = !isCache && state.chartView === 'type';

      ui.chartViewSeg.hidden = state.metric !== 'tokens';
      const vBtns = ui.chartViewSeg.querySelectorAll('button[data-v]');
      for (let i = 0; i < vBtns.length; i++) {
        vBtns[i].classList.toggle('is-on', vBtns[i].getAttribute('data-v') === state.chartView);
      }

      if (activeZoom) {
        ui.zoomResetBtn.hidden = false;
        setText(ui.zoomResetBtn, '已放大 ' + visible.length + ' ' + (hourly ? '时' : '天') + ' ×');
      } else {
        ui.zoomResetBtn.hidden = true;
      }

      const legendSpecs = [];
      let layers = [];

      if (isCache) {
        legendSpecs.push({
          key: 'cache',
          label: '缓存命中率',
          color: readCssVar('--st-accent', '#1A6AE8'),
          interactive: false
        });
      } else if (isType) {
        for (let i = 0; i < COMP_TYPES.length; i++) {
          const t = COMP_TYPES[i];
          const col = readCssVar(t.colorVar, '#666');
          const vals = [];
          for (let j = 0; j < visible.length; j++) {
            vals.push(visible[j][t.key] || 0);
          }
          layers.push({ key: t.key, label: t.label, color: col, values: vals });
          legendSpecs.push({
            key: 'type:' + t.key,
            label: t.label,
            color: col,
            interactive: false
          });
        }
      } else {
        const entries = models.slice(0, SERIES_COLOR_VARS.length).map((m) => ({ id: m.id, name: m.name, colorVar: m.colorVar, ids: [m.id] }));
        const rest = models.slice(SERIES_COLOR_VARS.length);
        if (rest.length > 0) {
          entries.push({ id: '*', name: '其他 ' + rest.length + ' 个', colorVar: '--st-ink-3', ids: rest.map((m) => m.id) });
        }
        const entryIds = entries.map((x) => x.id);
        for (let i = 0; i < entries.length; i++) {
          const m = entries[i];
          const col = readCssVar(m.colorVar, '#666');
          const hidden = Boolean(state.hiddenModels[m.id]);
          legendSpecs.push({
            key: 'model:' + m.id,
            modelId: m.id,
            entryIds,
            label: m.name,
            color: hidden ? 'var(--st-track)' : col,
            hidden,
            interactive: true
          });
          if (!hidden) {
            const vals = visible.map((pt) => m.ids.reduce((sum, id) => sum + (metricValOf(pt.byModel[id], state.metric) || 0), 0));
            layers.push({ key: m.id, label: m.name, color: col, values: vals });
          }
        }
      }
      syncLegendItems(legendSpecs);
      ensureChartDom();

      if (visible.length === 0) {
        state.drawnChartSize = '';
        state.chartCtx = null;
        state.chartHoverKey = '';
        state.chartHoverIdx = -1;
        if (state.chartOverlay) clearChildren(state.chartOverlay);
        if (ui.chartTip) ui.chartTip.hidden = true;
        if (ui.chartSvg) ui.chartSvg.style.display = 'none';
        if (ui.chartEmptyEl) ui.chartEmptyEl.hidden = false;
        setChartAvg('', '');
        return;
      }

      if (ui.chartEmptyEl) ui.chartEmptyEl.hidden = true;
      if (ui.chartSvg) ui.chartSvg.style.display = '';

      const rectW = ui.chartWrap.clientWidth;
      const rectH = ui.chartWrap.clientHeight;
      const W = Math.round(rectW);
      const H = Math.round(rectH);
      if (W < 40 || H < 40) {
        // Skip hidden/collapsed frames (< 40px) so viewBox never locks a distorted aspect ratio before ResizeObserver fires.
        state.drawnChartSize = '';
        return;
      }
      state.drawnChartSize = W + 'x' + H;
      const PAD = { left: 2, right: 48, top: 24, bottom: 24 };
      const iW = Math.max(1, W - PAD.left - PAD.right);
      const iH = Math.max(1, H - PAD.top - PAD.bottom);
      const baseY = PAD.top + iH;
      const count = visible.length;
      const xAt = (idx) => PAD.left + (count <= 1 ? iW / 2 : (idx * iW) / (count - 1));

      ui.chartSvg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
      const defs = ui.chartDefs;
      const scene = ui.chartScene;
      clearChildren(defs);
      clearChildren(scene);

      const gAccent = svgEl('linearGradient', { id: 'ag-stats-grad-accent', x1: '0', y1: '0', x2: '0', y2: '1' });
      gAccent.appendChild(svgEl('stop', { offset: '0%', 'stop-color': 'var(--st-accent)', 'stop-opacity': '0.20' }));
      gAccent.appendChild(svgEl('stop', { offset: '100%', 'stop-color': 'var(--st-accent)', 'stop-opacity': '0' }));
      defs.appendChild(gAccent);

      let yAt;
      let totals = [];
      let rates = [];
      let peakIdx = -1;

      if (isCache) {
        const present = [];
        const activePts = [];
        for (let i = 0; i < count; i++) {
          const r = metricValOf(visible[i], 'cache');
          rates.push(r);
          if (r !== null) {
            present.push(r);
            activePts.push({ idx: i, rate: r });
          }
        }
        const floor = present.length ? Math.max(0, Math.floor((Math.min.apply(null, present) - 4) / 5) * 5) : 0;
        yAt = (val) => baseY - ((val - floor) / (100 - floor || 1)) * iH;

        for (let i = 0; i <= 4; i++) {
          const tv = floor + ((100 - floor) * i) / 4;
          const y = yAt(tv);
          scene.appendChild(svgEl('line', { x1: PAD.left, x2: W - PAD.right, y1: y, y2: y, stroke: 'var(--st-hairline)' }));
          scene.appendChild(svgEl('text', { x: W - PAD.right + 8, y: y + 3.5, class: 'ag-st-axis-lbl' }, Math.round(tv) + '%'));
        }

        for (let i = 0; i < activePts.length; i++) {
          activePts[i].x = xAt(activePts[i].idx);
          activePts[i].y = yAt(activePts[i].rate);
        }

        const accentCol = readCssVar('--st-accent', '#1A6AE8');
        if (activePts.length >= 2) {
          const fullLine = monotonePath(activePts);
          scene.appendChild(
            svgEl('path', {
              d:
                fullLine +
                'L' +
                activePts[activePts.length - 1].x.toFixed(1) +
                ',' +
                baseY.toFixed(1) +
                'L' +
                activePts[0].x.toFixed(1) +
                ',' +
                baseY.toFixed(1) +
                'Z',
              fill: 'url(#ag-stats-grad-accent)',
              opacity: '0.68'
            })
          );
        }

        // Bridge idle hours/days with dashed segments so zero-input periods are not rendered as 0% cache hit rate.
        const runs = [];
        for (let i = 0; i < activePts.length; i++) {
          const p = activePts[i];
          if (runs.length === 0 || p.idx !== runs[runs.length - 1][runs[runs.length - 1].length - 1].idx + 1) {
            if (runs.length > 0) {
              const prevEnd = runs[runs.length - 1][runs[runs.length - 1].length - 1];
              scene.appendChild(
                svgEl('line', {
                  x1: prevEnd.x,
                  y1: prevEnd.y,
                  x2: p.x,
                  y2: p.y,
                  stroke: accentCol,
                  'stroke-width': '1.6',
                  'stroke-dasharray': '4 4',
                  'stroke-opacity': '0.52',
                  'stroke-linecap': 'round'
                })
              );
            }
            runs.push([p]);
          } else {
            runs[runs.length - 1].push(p);
          }
        }

        for (let r = 0; r < runs.length; r++) {
          const run = runs[r];
          if (run.length >= 2) {
            scene.appendChild(
              svgEl('path', {
                d: monotonePath(run),
                fill: 'none',
                stroke: accentCol,
                'stroke-width': '2',
                'stroke-linecap': 'round'
              })
            );
          }
        }

        const showAllDots = activePts.length <= 32;
        for (let r = 0; r < runs.length; r++) {
          const run = runs[r];
          if (run.length === 1 || showAllDots) {
            for (let k = 0; k < run.length; k++) {
              scene.appendChild(
                svgEl('circle', {
                  cx: run[k].x,
                  cy: run[k].y,
                  r: run.length === 1 ? '3.6' : '2.6',
                  fill: 'var(--st-card-bg)',
                  stroke: accentCol,
                  'stroke-width': '1.8'
                })
              );
            }
          }
        }
        const avgRate = present.length ? present.reduce((a, b) => a + b, 0) / present.length : 0;
        if (avgRate > 0) {
          scene.appendChild(
            svgEl('line', {
              x1: PAD.left,
              x2: W - PAD.right,
              y1: yAt(avgRate),
              y2: yAt(avgRate),
              stroke: 'var(--st-ink-3)',
              'stroke-opacity': '0.42',
              'stroke-dasharray': '3 4'
            })
          );
        }
        setChartAvg('区间均值 ', avgRate.toFixed(1) + '%');
      } else {
        let maxVal = 0;
        let sumVal = 0;
        totals = new Array(count).fill(0);
        for (let j = 0; j < layers.length; j++) {
          layers[j].floor = totals;
          layers[j].tops = totals = totals.map((v, i) => v + (layers[j].values[i] || 0));
        }
        for (let i = 0; i < count; i++) {
          sumVal += totals[i];
          if (totals[i] > maxVal) {
            maxVal = totals[i];
            peakIdx = i;
          }
        }
        const step = niceStep(maxVal);
        yAt = (val) => baseY - (val / (step * 4)) * iH;

        for (let i = 0; i <= 4; i++) {
          const tv = step * i;
          const y = yAt(tv);
          const lbl = tv === 0 ? '0' : state.metric === 'tokens' ? fmtTok(tv) : fmtUsd(tv);
          scene.appendChild(svgEl('line', { x1: PAD.left, x2: W - PAD.right, y1: y, y2: y, stroke: 'var(--st-hairline)' }));
          scene.appendChild(svgEl('text', { x: W - PAD.right + 8, y: y + 3.5, class: 'ag-st-axis-lbl' }, lbl));
        }

        // The outline of the pile is the total. Layers go in from the top, so a lower edge covers the empty ones resting on it.
        const edge = (vals) => vals.map((v, i) => ({ x: xAt(i), y: yAt(v) }));
        for (let j = layers.length - 1; j >= 0; j--) {
          const l = layers[j];
          if (count === 1) {
            const h = yAt(l.floor[0]) - yAt(l.tops[0]);
            if (h > 0) {
              scene.appendChild(svgEl('rect', { x: xAt(0) - 22, y: yAt(l.tops[0]), width: 44, height: Math.max(1, h - 2), rx: 3, fill: l.color }));
            }
            continue;
          }
          const grad = svgEl('linearGradient', { id: 'ag-stats-layer-' + j, gradientUnits: 'userSpaceOnUse', x1: 0, y1: PAD.top, x2: 0, y2: baseY });
          grad.appendChild(svgEl('stop', { offset: '0%', 'stop-color': l.color, 'stop-opacity': '0.42' }));
          grad.appendChild(svgEl('stop', { offset: '100%', 'stop-color': l.color, 'stop-opacity': '0.14' }));
          defs.appendChild(grad);
          const line = monotonePath(edge(l.tops));
          scene.appendChild(
            svgEl('path', { d: line + 'L' + monotonePath(edge(l.floor).reverse()).slice(1) + 'Z', fill: 'url(#ag-stats-layer-' + j + ')' })
          );
          scene.appendChild(
            svgEl('path', { d: line, fill: 'none', stroke: l.color, 'stroke-width': '1.75', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
          );
        }

        const avgVal = count > 0 ? sumVal / count : 0;
        if (avgVal > 0) {
          scene.appendChild(
            svgEl('line', {
              x1: PAD.left,
              x2: W - PAD.right,
              y1: yAt(avgVal),
              y2: yAt(avgVal),
              stroke: 'var(--st-ink-3)',
              'stroke-opacity': '0.42',
              'stroke-dasharray': '3 4'
            })
          );
        }

        if (maxVal > 0 && peakIdx >= 0) {
          const px = xAt(peakIdx);
          const py = yAt(maxVal);
          const anchor = px > W - PAD.right - 72 ? 'end' : px < 72 ? 'start' : 'middle';
          scene.appendChild(
            svgEl('circle', { cx: px, cy: py, r: '3.6', fill: 'var(--st-elevated)', stroke: 'var(--st-ink)', 'stroke-width': '1.8' })
          );
          const mark = svgEl('text', { x: px, y: py - 11, 'text-anchor': anchor, class: 'ag-st-peak-lbl' });
          mark.appendChild(svgEl('tspan', { class: 'ag-st-axis-lbl' }, fmtPointLabel(visible[peakIdx].key) + '  '));
          mark.appendChild(svgEl('tspan', {}, fmtMetric(maxVal, state.metric)));
          scene.appendChild(mark);
        }

        setChartAvg(hourly ? '时均 ' : '日均 ', fmtMetric(avgVal, state.metric));
      }

      const tickCount = Math.min(count, Math.max(2, Math.floor(iW / 86)));
      const usedTick = Object.create(null);
      for (let t = 0; t < tickCount; t++) {
        const idx = tickCount === 1 ? 0 : Math.round((t * (count - 1)) / (tickCount - 1));
        if (usedTick[idx]) continue;
        usedTick[idx] = true;
        const anchor = count === 1 ? 'middle' : idx === 0 ? 'start' : idx === count - 1 ? 'end' : 'middle';
        scene.appendChild(
          svgEl('text', { x: xAt(idx), y: H - 5, 'text-anchor': anchor, class: 'ag-st-axis-lbl' }, fmtShortKey(visible[idx].key))
        );
      }

      state.chartCtx = {
        visible,
        count,
        PAD,
        iW,
        iH,
        baseY,
        xAt,
        yAt,
        isCache,
        rates,
        layers,
        totals,
        periodKey,
        zoomStart: activeZoom ? activeZoom.start : 0
      };

      if (silent && !state.chartDrag && ui.chartTip && !ui.chartTip.hidden) {
        let nextIdx = -1;
        if (state.chartHoverKey) {
          for (let i = 0; i < count; i++) {
            if (visible[i].key === state.chartHoverKey) {
              nextIdx = i;
              break;
            }
          }
        }
        if (nextIdx < 0 && state.chartHoverIdx >= 0) {
          nextIdx = Math.min(count - 1, state.chartHoverIdx);
        }
        if (nextIdx >= 0) {
          paintChartHover(nextIdx);
          return;
        }
      }
      if (!state.chartDrag) {
        if (state.chartOverlay) clearChildren(state.chartOverlay);
        if (ui.chartTip) ui.chartTip.hidden = true;
      }
    }

    function renderModels(models, silent) {
      if (!ui.modelAsideText) {
        clearChildren(ui.modelAside);
        ui.modelAsideText = createEl('span', '', '');
        ui.modelAside.appendChild(ui.modelAsideText);
      }
      setText(ui.modelAsideText, models.length + ' 个');

      if (models.length === 0) {
        for (const id in ui.modelRowsById) {
          const old = ui.modelRowsById[id];
          if (old && old.li.parentNode) old.li.parentNode.removeChild(old.li);
          delete ui.modelRowsById[id];
        }
        state.activeTipModelId = '';
        if (ui.modelTip) ui.modelTip.hidden = true;
        if (!ui.modelEmptyEl) {
          ui.modelEmptyEl = createEl('div', 'ag-st-empty-row', '当前周期暂无模型消耗');
        }
        if (!ui.modelEmptyEl.parentNode) {
          ui.modelList.appendChild(ui.modelEmptyEl);
        }
        return;
      }

      if (ui.modelEmptyEl && ui.modelEmptyEl.parentNode) {
        ui.modelEmptyEl.parentNode.removeChild(ui.modelEmptyEl);
      }

      const prevScrollTop = ui.modelList.scrollTop;
      const byUsd = state.metric === 'usd';
      const valOf = (m) => (byUsd ? m.usd : m.total);
      const grand = models.reduce((sum, m) => sum + valOf(m), 0) || 1;
      const maxV = valOf(models[0]) || 1;
      const keep = Object.create(null);

      for (let i = 0; i < models.length; i++) {
        const m = models[i];
        keep[m.id] = true;
        const col = readCssVar(m.colorVar, '#666');
        const hit = m.input > 0 ? Math.round((m.cached / m.input) * 100) : 0;
        const share = (valOf(m) / grand) * 100;

        let rec = ui.modelRowsById[m.id];
        if (!rec) {
          const li = createEl('li', 'ag-st-model-item');
          const rowEl = createEl('div', 'ag-st-model-row');
          rowEl.tabIndex = 0;

          const head = createEl('div', 'ag-st-model-line');
          const sw = createEl('span', 'ag-st-swatch');
          const nameEl = createEl('span', 'ag-st-model-name', '');
          const hitEl = createEl('span', 'ag-st-model-hit', '');
          const headValEl = createEl('b', 'ag-st-model-val', '');
          head.appendChild(sw);
          head.appendChild(nameEl);
          head.appendChild(hitEl);
          head.appendChild(headValEl);
          rowEl.appendChild(head);

          const track = createEl('div', 'ag-st-model-track');
          const fillEl = createEl('div', 'ag-st-model-fill');
          track.appendChild(fillEl);
          rowEl.appendChild(track);

          const foot = createEl('div', 'ag-st-model-line is-sub');
          const subLeftEl = createEl('span', '', '');
          const subValEl = createEl('span', 'ag-st-model-val', '');
          foot.appendChild(subLeftEl);
          foot.appendChild(subValEl);
          rowEl.appendChild(foot);

          rec = { li, rowEl, sw, nameEl, hitEl, headValEl, fillEl, subLeftEl, subValEl, model: m, col };
          const openTip = () => {
            state.activeTipModelId = rec.model.id;
            showModelTip(rec.model, rec.col, rec.rowEl);
          };
          const closeTip = () => {
            if (state.activeTipModelId === rec.model.id) state.activeTipModelId = '';
            if (ui.modelTip) ui.modelTip.hidden = true;
          };
          rowEl.addEventListener('mouseenter', openTip);
          rowEl.addEventListener('mouseleave', closeTip);
          rowEl.addEventListener('focus', openTip);
          rowEl.addEventListener('blur', closeTip);

          li.appendChild(rowEl);
          ui.modelRowsById[m.id] = rec;
        }

        rec.model = m;
        rec.col = col;
        rec.sw.style.background = col;
        setText(rec.nameEl, m.name);
        setText(rec.hitEl, '命中 ' + hit + '%');
        setText(rec.headValEl, byUsd ? fmtUsd(m.usd) : fmtTok(m.total));
        rec.fillEl.style.width = Math.max(2, (valOf(m) / maxV) * 100).toFixed(1) + '%';
        rec.fillEl.style.background = col;
        const perM = m.total > 0 && m.usd > 0 ? ' · ' + fmtUsd((m.usd / m.total) * 1e6) + '/M' : '';
        setText(rec.subLeftEl, (byUsd ? fmtTok(m.total) : fmtUsd(m.usd)) + perM);
        setText(rec.subValEl, (share > 0 && share < 1 ? '<1' : Math.round(share)) + '%');

        if (ui.modelList.children[i] !== rec.li) {
          ui.modelList.insertBefore(rec.li, ui.modelList.children[i] || null);
        }
      }

      for (const id in ui.modelRowsById) {
        if (!keep[id]) {
          const old = ui.modelRowsById[id];
          if (old && old.li.parentNode) old.li.parentNode.removeChild(old.li);
          delete ui.modelRowsById[id];
          if (state.activeTipModelId === id) {
            state.activeTipModelId = '';
            if (ui.modelTip) ui.modelTip.hidden = true;
          }
        }
      }

      if (ui.modelList.scrollTop !== prevScrollTop) {
        ui.modelList.scrollTop = prevScrollTop;
      }

      if (silent && ui.modelTip && !ui.modelTip.hidden && state.activeTipModelId) {
        const activeRec = ui.modelRowsById[state.activeTipModelId];
        if (activeRec) showModelTip(activeRec.model, activeRec.col, activeRec.rowEl);
        else ui.modelTip.hidden = true;
      } else if (!silent && ui.modelTip) {
        ui.modelTip.hidden = true;
      }
    }

    // A row of plain figures: [label, value, unit]
    function renderFigs(box, figs) {
      let slots = box.__agFigSlots;
      if (!slots || slots.length !== figs.length) {
        clearChildren(box);
        slots = [];
        for (let i = 0; i < figs.length; i++) {
          const fig = createEl('div', 'ag-st-fig');
          const labelEl = createEl('span', 'ag-st-fig-label', '');
          const valEl = createEl('span', 'ag-st-fig-val');
          const numNode = document.createTextNode('');
          const unitEl = createEl('small', '', '');
          unitEl.hidden = true;
          valEl.appendChild(numNode);
          valEl.appendChild(unitEl);
          fig.appendChild(labelEl);
          fig.appendChild(valEl);
          box.appendChild(fig);
          slots.push({ labelEl, numNode, unitEl });
        }
        box.__agFigSlots = slots;
      }
      for (let i = 0; i < figs.length; i++) {
        const s = slots[i];
        setText(s.labelEl, figs[i][0]);
        const vStr = String(figs[i][1]);
        if (s.numNode.nodeValue !== vStr) s.numNode.nodeValue = vStr;
        const unit = figs[i][2] ? String(figs[i][2]) : '';
        s.unitEl.hidden = !unit;
        if (unit) setText(s.unitEl, unit);
      }
    }

    function renderComposition(totals, retained) {
      if (!ui.compItems) {
        clearChildren(ui.compBar);
        clearChildren(ui.compList);
        ui.compItems = [];
        for (let i = 0; i < COMP_TYPES.length; i++) {
          const t = COMP_TYPES[i];
          const seg = createEl('div', 'ag-st-comp-seg');
          ui.compBar.appendChild(seg);

          const row = createEl('div', 'ag-st-comp-row');
          const sw = createEl('span', 'ag-st-swatch');
          const lblEl = createEl('span', '', t.label);
          const valEl = createEl('b', '', '');
          const pctEl = createEl('span', 'ag-st-comp-pct', '');
          row.appendChild(sw);
          row.appendChild(lblEl);
          row.appendChild(valEl);
          row.appendChild(pctEl);
          ui.compList.appendChild(row);
          ui.compItems.push({ seg, row, sw, valEl, pctEl });
        }
      }

      const tot = totals.total || 1;
      for (let i = 0; i < COMP_TYPES.length; i++) {
        const t = COMP_TYPES[i];
        const item = ui.compItems[i];
        const val = totals[t.key] || 0;
        const pct = (val / tot) * 100;
        const col = readCssVar(t.colorVar, '#666');

        if (val > 0) {
          item.seg.hidden = false;
          item.seg.style.width = Math.max(1.5, pct).toFixed(2) + '%';
          item.seg.style.background = col;
          item.seg.title = t.label + ' ' + fmtExact(val) + ' (' + pct.toFixed(1) + '%)';
        } else {
          item.seg.hidden = true;
        }

        item.row.title = fmtExact(val) + ' tokens';
        item.sw.style.background = col;
        setText(item.valEl, fmtTok(val));
        setText(item.pctEl, pct.toFixed(1) + '%');
      }

      renderFigs(ui.compFigs, [
        ['活跃对话', fmtExact(totals.sessions)],
        ['模型调用', fmtExact(totals.calls)],
        ['均次消耗', fmtTok(totals.calls > 0 ? totals.total / totals.calls : 0)]
      ]);

      if (retained && retained.totalTokens > 0) {
        ui.retainedBox.hidden = false;
        if (!ui.retValEl) {
          clearChildren(ui.retainedText);
          ui.retLeadEl = createEl('span', '', '含 ');
          ui.retValEl = createEl('b', '', '');
          ui.retTailEl = createEl('span', '', ' 已删对话');
          ui.retainedText.appendChild(ui.retLeadEl);
          ui.retainedText.appendChild(ui.retValEl);
          ui.retainedText.appendChild(ui.retTailEl);
        }
        setText(ui.retValEl, fmtTok(retained.totalTokens));
        setText(ui.retainedBtn, state.retainedConfirm ? '确认清除' : '清除');
        ui.retainedBtn.className = 'ag-st-stats-btn' + (state.retainedConfirm ? ' is-danger' : '');
      } else {
        ui.retainedBox.hidden = true;
      }
    }

    function renderHeatmap(dailyMap, todayIso, silent) {
      const byUsd = state.metric === 'usd';

      const days = [];
      const startIso = shiftIsoDay(todayIso, -364);
      const startD = parseIsoDate(startIso);
      const endD = parseIsoDate(todayIso);
      if (!startD || !endD) return;
      const cur = new Date(startD.getTime());
      while (cur <= endD) {
        const iso = toIsoDate(cur);
        const pt = dailyMap[iso] || zeroPoint(iso);
        days.push({ iso, dow: cur.getDay(), pt });
        cur.setDate(cur.getDate() + 1);
      }

      const nonZero = [];
      let activeDays = 0;
      let bestStreak = 0;
      let run = 0;
      let yearTok = 0;
      const dowTotals = [0, 0, 0, 0, 0, 0, 0];
      for (let i = 0; i < days.length; i++) {
        const p = days[i].pt;
        yearTok += p.total;
        dowTotals[days[i].dow] += byUsd ? p.usd : p.total;
        const v = byUsd ? p.usd : p.total;
        if (v > 0) nonZero.push(v);
        if (p.total > 0) {
          activeDays++;
          run++;
          if (run > bestStreak) bestStreak = run;
        } else {
          run = 0;
        }
      }
      let curStreak = 0;
      for (let i = days.length - 1; i >= 0 && days[i].pt.total > 0; i--) curStreak++;
      let busiestDow = -1;
      let busiestVal = 0;
      for (let i = 0; i < 7; i++) {
        if (dowTotals[i] > busiestVal) {
          busiestVal = dowTotals[i];
          busiestDow = i;
        }
      }

      nonZero.sort((a, b) => a - b);
      const q = (p) => (nonZero.length ? nonZero[Math.min(nonZero.length - 1, Math.floor(nonZero.length * p))] : 0);
      const t1 = q(0.25);
      const t2 = q(0.55);
      const t3 = q(0.82);

      renderFigs(ui.hmFigs, [
        ['近一年', fmtTok(yearTok)],
        ['活跃', String(activeDays), '天'],
        ['当前连续', String(curStreak), '天'],
        ['最长连续', String(bestStreak), '天'],
        ['最常用', busiestDow >= 0 ? WEEKDAYS[busiestDow] : '–']
      ]);

      const leadEmpty = days[0].dow;
      const numW = Math.ceil((leadEmpty + days.length) / 7);
      const gridKey = todayIso + ':' + numW + ':' + leadEmpty;
      const customActive = state.period === 'custom' && state.customStart && state.customEnd;

      if (state.hmGridKey !== gridKey || !ui.hmCells || ui.hmCells.length !== days.length) {
        clearChildren(ui.hmScroll);
        const padded = [];
        for (let i = 0; i < leadEmpty; i++) padded.push(null);
        for (let i = 0; i < days.length; i++) padded.push({ dayIdx: i, item: days[i] });
        const weeks = [];
        for (let i = 0; i < padded.length; i += 7) weeks.push(padded.slice(i, i + 7));

        const wrap = createEl('div', 'ag-st-hm-wrap');
        const monthsRow = createEl('div', 'ag-st-hm-months');
        let lastM = -1;
        let lastWi = -99;
        for (let wi = 0; wi < weeks.length; wi++) {
          const firstEntry = weeks[wi].find(Boolean);
          if (!firstEntry) continue;
          const m = Number(firstEntry.item.iso.slice(5, 7));
          if (m !== lastM) {
            // A month that ends right away gives its place to the next one.
            if (wi - lastWi < 3 && monthsRow.lastChild) monthsRow.lastChild.remove();
            const sp = createEl('span', '', m + '月');
            if (wi >= weeks.length - 2) sp.style.right = '0';
            else sp.style.left = ((wi / weeks.length) * 100).toFixed(2) + '%';
            monthsRow.appendChild(sp);
            lastWi = wi;
            lastM = m;
          }
        }
        wrap.appendChild(monthsRow);

        const grid = createEl('div', 'ag-st-hm-grid');
        grid.style.gridTemplateColumns = 'repeat(' + weeks.length + ', minmax(0, 1fr))';
        const cells = new Array(days.length);

        for (let r = 0; r < 7; r++) {
          for (let wi = 0; wi < weeks.length; wi++) {
            const entry = weeks[wi][r];
            if (!entry) {
              grid.appendChild(createEl('div'));
              continue;
            }
            const cell = createEl('div', 'ag-st-hm-cell');
            const rec = { cell, item: entry.item, byUsd };
            cell.addEventListener('mouseenter', () => {
              state.activeTipHmIso = rec.item.iso;
              showHeatmapTip(rec.item, rec.byUsd, rec.cell);
            });
            cell.addEventListener('mouseleave', () => {
              if (state.activeTipHmIso === rec.item.iso) state.activeTipHmIso = '';
              if (ui.hmTip) ui.hmTip.hidden = true;
            });
            cells[entry.dayIdx] = rec;
            grid.appendChild(cell);
          }
        }
        wrap.appendChild(grid);
        ui.hmScroll.appendChild(wrap);
        ui.hmCells = cells;
        state.hmGridKey = gridKey;
        const rawW = ui.hmScroll.clientWidth;
        if (rawW > 0 && rawW < 560) {
          ui.hmScroll.scrollLeft = Math.max(0, 560 - rawW);
        }
      }

      for (let i = 0; i < days.length; i++) {
        const rec = ui.hmCells[i];
        const item = days[i];
        rec.item = item;
        rec.byUsd = byUsd;
        const v = byUsd ? item.pt.usd : item.pt.total;
        const lv = String(v <= 0 ? 0 : v <= t1 ? 1 : v <= t2 ? 2 : v <= t3 ? 3 : 4);
        if (rec.cell.getAttribute('data-level') !== lv) {
          rec.cell.setAttribute('data-level', lv);
        }
        const op = !customActive || (item.iso >= state.customStart && item.iso <= state.customEnd) ? '1' : '0.24';
        if (rec.cell.style.opacity !== op) {
          rec.cell.style.opacity = op;
        }
      }

      if (silent && ui.hmTip && !ui.hmTip.hidden && state.activeTipHmIso) {
        let activeCell = null;
        for (let i = 0; i < ui.hmCells.length; i++) {
          if (ui.hmCells[i].item.iso === state.activeTipHmIso) {
            activeCell = ui.hmCells[i];
            break;
          }
        }
        if (activeCell) showHeatmapTip(activeCell.item, activeCell.byUsd, activeCell.cell);
        else ui.hmTip.hidden = true;
      } else if (!silent && ui.hmTip) {
        ui.hmTip.hidden = true;
      }
    }

    function showHeatmapTip(item, byUsd, cellEl) {
      const tip = ui.hmTip;
      if (!tip || !item || !cellEl) return;
      clearChildren(tip);
      tip.appendChild(createEl('div', 'ag-st-tt-head', item.iso + ' (' + WEEKDAYS[item.dow] + ')'));

      const topRow = createEl('div', 'ag-st-tt-row');
      topRow.appendChild(createEl('b', '', fmtTok(item.pt.total) + ' tokens'));
      const usdEl = createEl('span', '', fmtUsd(item.pt.usd));
      usdEl.style.color = 'var(--st-ink-3)';
      topRow.appendChild(usdEl);
      tip.appendChild(topRow);

      const list = [];
      for (const id in item.pt.byModel) {
        if (Object.prototype.hasOwnProperty.call(item.pt.byModel, id)) {
          list.push(item.pt.byModel[id]);
        }
      }
      list.sort((a, b) => (byUsd ? b.usd - a.usd : b.total - a.total));
      if (list.length > 0) {
        const box = createEl('div');
        box.style.marginTop = '6px';
        const show = list.slice(0, 5);
        for (let i = 0; i < show.length; i++) {
          const m = show[i];
          const row = createEl('div', 'ag-st-tt-row');
          const nameWrap = createEl('span', 'ag-st-tt-name');
          nameWrap.appendChild(createEl('span', '', m.name));
          row.appendChild(nameWrap);
          const val = createEl('span', '', byUsd ? fmtUsd(m.usd) : fmtTok(m.total));
          val.style.color = 'var(--st-ink-3)';
          row.appendChild(val);
          box.appendChild(row);
        }
        if (list.length > 5) {
          const extra = createEl('div', '', '+' + (list.length - 5) + ' 个模型');
          extra.style.fontSize = '11px';
          extra.style.color = 'var(--st-ink-3)';
          extra.style.marginTop = '2px';
          box.appendChild(extra);
        }
        tip.appendChild(box);
      } else {
        const none = createEl('div', '', '当日无消耗记录');
        none.style.marginTop = '4px';
        none.style.color = 'var(--st-ink-3)';
        tip.appendChild(none);
      }

      tip.style.left = '0px';
      tip.style.top = '0px';
      tip.hidden = false;
      const rect = cellEl.getBoundingClientRect();
      const { vw, vh } = viewportSize();
      const tipW = tip.offsetWidth || 236;
      const tipH = tip.offsetHeight || 110;
      const left = Math.max(12, Math.min(Math.max(12, vw - tipW - 12), rect.left + rect.width / 2 - tipW / 2));
      const rawTop = rect.top > tipH + 16 ? rect.top - tipH - 8 : rect.bottom + 8;
      const top = Math.max(12, Math.min(Math.max(12, vh - tipH - 12), rawTop));
      tip.style.left = Math.round(left) + 'px';
      tip.style.top = Math.round(top) + 'px';
    }

    function showModelTip(m, modelCol, rowEl) {
      const tip = ui.modelTip;
      if (!tip || !m || !rowEl) return;
      clearChildren(tip);

      const head = createEl('div', 'ag-st-model-tip-head');
      const titleWrap = createEl('span', 'ag-st-model-tip-title');
      const mSw = createEl('span', 'ag-st-swatch');
      mSw.style.background = modelCol;
      titleWrap.appendChild(mSw);
      titleWrap.appendChild(createEl('span', '', m.name));
      head.appendChild(titleWrap);
      head.appendChild(createEl('b', '', fmtTok(m.total)));
      tip.appendChild(head);

      const tot = m.total || 1;
      const bar = createEl('div', 'ag-st-model-tip-bar');
      for (let i = 0; i < COMP_TYPES.length; i++) {
        const t = COMP_TYPES[i];
        const val = m[t.key] || 0;
        if (val > 0) {
          const pct = (val / tot) * 100;
          const seg = createEl('div', 'ag-st-comp-seg');
          seg.style.width = Math.max(1.5, pct).toFixed(2) + '%';
          seg.style.background = readCssVar(t.colorVar, '#666');
          bar.appendChild(seg);
        }
      }
      tip.appendChild(bar);

      const hit = m.input > 0 ? ((m.cached / m.input) * 100).toFixed(1) + '%' : '0.0%';
      for (let i = 0; i < COMP_TYPES.length; i++) {
        const t = COMP_TYPES[i];
        const val = m[t.key] || 0;
        const pct = ((val / tot) * 100).toFixed(1) + '%';
        const row = createEl('div', 'ag-st-tt-row');
        const nameWrap = createEl('span', 'ag-st-tt-name');
        const sw = createEl('span', 'ag-st-swatch');
        sw.style.background = readCssVar(t.colorVar, '#666');
        nameWrap.appendChild(sw);
        nameWrap.appendChild(createEl('span', '', t.label));
        row.appendChild(nameWrap);

        const valWrap = createEl('span', 'ag-st-model-tip-val');
        valWrap.appendChild(createEl('b', '', fmtTok(val)));
        valWrap.appendChild(createEl('span', 'ag-st-model-tip-pct', pct));
        row.appendChild(valWrap);
        tip.appendChild(row);
      }

      const sumBox = createEl('div', 'ag-st-tt-sum');
      const perM = m.total > 0 && m.usd > 0 ? ' · ' + fmtUsd((m.usd / m.total) * 1e6) + '/M' : '';
      const s1 = createEl('div', 'ag-st-tt-row');
      s1.appendChild(createEl('span', '', '折合费用'));
      s1.appendChild(createEl('b', '', fmtUsd(m.usd) + perM));
      sumBox.appendChild(s1);

      const s2 = createEl('div', 'ag-st-tt-row');
      s2.style.color = 'var(--st-ink-3)';
      s2.appendChild(createEl('span', '', '缓存命中率'));
      s2.appendChild(createEl('span', '', hit));
      sumBox.appendChild(s2);

      const avgCall = m.calls > 0 ? m.total / m.calls : 0;
      const s3 = createEl('div', 'ag-st-tt-row');
      s3.style.color = 'var(--st-ink-3)';
      s3.appendChild(createEl('span', '', '模型调用'));
      s3.appendChild(createEl('span', '', fmtExact(m.calls) + ' 次 · 均次 ' + fmtTok(avgCall)));
      sumBox.appendChild(s3);
      tip.appendChild(sumBox);

      tip.style.left = '0px';
      tip.style.top = '0px';
      tip.hidden = false;
      const rect = rowEl.getBoundingClientRect();
      const { vw, vh } = viewportSize();
      const tipW = tip.offsetWidth || 278;
      const tipH = tip.offsetHeight || 204;
      const maxLeft = Math.max(12, vw - tipW - 12);
      const maxTop = Math.max(12, vh - tipH - 12);

      let left;
      let top;
      if (rect.left > tipW + 20) {
        // Anchor left of the model card on wide viewports so hovering never obscures adjacent rows.
        left = Math.min(maxLeft, rect.left - tipW - 12);
        top = Math.max(12, Math.min(maxTop, rect.top + rect.height / 2 - tipH / 2));
      } else {
        left = Math.max(12, Math.min(maxLeft, rect.left + rect.width / 2 - tipW / 2));
        const rawTop = rect.bottom + 8 + tipH <= vh - 12 ? rect.bottom + 8 : rect.top - tipH - 8;
        top = Math.max(12, Math.min(maxTop, rawTop));
      }
      tip.style.left = Math.round(left) + 'px';
      tip.style.top = Math.round(top) + 'px';
    }

    function syncRefreshControls() {
      if (!state.mounted) return;
      const catWarn = state.data && state.data.catalog && state.data.catalog.warning ? state.data.catalog.warning : '';
      const noticeMsg = state.error || catWarn;
      if (ui.errBanner && ui.errText) {
        if (noticeMsg) {
          ui.errBanner.hidden = false;
          ui.errText.textContent = noticeMsg;
        } else {
          ui.errBanner.hidden = true;
        }
      }
      ui.skelBox.hidden = !state.loading || Boolean(state.data);
      const busyVisible = state.loading || state.manualRefreshing;
      if (ui.refreshIco) {
        ui.refreshIco.classList.toggle('is-spin', busyVisible);
      }
      if (ui.refreshBtn) {
        ui.refreshBtn.disabled = busyVisible;
      }
    }

    function render(opts) {
      if (!state.mounted) return;
      const silent = Boolean(opts && opts.silent);
      state.pendingRender = false;
      if (!silent) {
        state.chartDragging = false;
        state.chartDrag = null;
        hideFloatingTips();
      }
      const hasData = Boolean(state.data);
      ui.contentBox.hidden = !hasData;
      syncRefreshControls();

      if (!hasData) return;

      const resolved = resolvePeriod(state.data);
      const periodKey = state.period + '|' + state.customStart + '|' + state.customEnd;
      const activeZoom =
        state.zoom &&
        state.zoom.key === periodKey &&
        state.zoom.start >= 0 &&
        state.zoom.start <= state.zoom.end &&
        state.zoom.end < resolved.series.length
          ? state.zoom
          : null;
      const visible = activeZoom ? resolved.series.slice(activeZoom.start, activeZoom.end + 1) : resolved.series;

      const winSessions = state.data.windowSessions || {};
      const exactSess = !activeZoom && state.period !== 'custom' && typeof winSessions[state.period] === 'number'
        ? winSessions[state.period]
        : null;

      const mainSum = summarizeSeries(visible, exactSess);
      const prevSum = resolved.prev && !activeZoom ? summarizeSeries(resolved.prev, null).totals : null;

      // Populate the other cards first so chartWrap measures its settled post-layout height.
      renderKPIs(mainSum.totals, prevSum, resolved.compare);
      renderComposition(mainSum.totals, state.data.retained);
      renderModels(mainSum.models, silent);
      renderHeatmap(resolved.dailyMap, resolved.todayIso, silent);
      renderTrendChart(resolved.series, mainSum.models, resolved.hourly, periodKey, silent);
    }

    function startLivePoll() {
      if (state.pollTimer || st.disposed || !state.mounted || st.tab !== 'stats' || document.hidden) return;
      state.pollTimer = setInterval(() => {
        if (st.disposed || !state.mounted || st.tab !== 'stats' || document.hidden) {
          stopLivePoll();
          return;
        }
        if (mcpConnected) {
          loadStats(true);
        }
      }, LIVE_POLL_MS);
    }

    function stopLivePoll() {
      if (state.pollTimer) {
        clearInterval(state.pollTimer);
        state.pollTimer = 0;
      }
    }

    function loadStats(silent) {
      if (st.disposed || !mcpConnected) return;
      if (state.refreshing) {
        if (!silent) {
          state.queuedManual = true;
          state.manualRefreshing = true;
          state.error = '';
          syncRefreshControls();
        }
        return;
      }
      const initial = !state.data;
      // After a failed first load the poll tries again behind the message.
      const isSilent = Boolean(silent) && (!initial || Boolean(state.error));
      if (initial && !isSilent) state.loading = true;
      state.refreshing = true;
      if (!isSilent) {
        state.manualRefreshing = true;
        state.error = '';
      }
      if (initial) {
        render();
      } else if (!isSilent) {
        syncRefreshControls();
      }

      const args = { mode: 'incremental' };
      if (isSilent && state.cursor) {
        args.cursor = state.cursor;
      }
      const seq = ++state.reqSeq;

      callBackend('studio_token_stats', args)
        .then((res) => {
          if (st.disposed || seq !== state.reqSeq) return;
          state.loadedAt = Date.now();
          const prevErr = state.error;
          state.error = '';
          if (res && res.unchanged === true) {
            if (typeof res.cursor === 'string' && res.cursor) {
              state.cursor = res.cursor;
            }
            if (prevErr) syncRefreshControls();
            return;
          }
          if (res && typeof res === 'object') {
            state.data = res;
            state.cursor = typeof res.cursor === 'string' ? res.cursor : '';
          }
          if (!isSilent && !initial) {
            showToast('统计已刷新', false);
          }
          if (isSilent && state.chartDragging) {
            state.pendingRender = true;
          } else {
            render({ silent: isSilent && !initial });
          }
        })
        .catch((err) => {
          if (st.disposed || seq !== state.reqSeq) return;
          const msg = (err && err.message) || '加载统计数据失败';
          if (!isSilent || !state.data) {
            state.error = msg;
          }
          if (!isSilent) showToast(msg, true);
          if (initial || !isSilent) {
            render();
          } else {
            syncRefreshControls();
          }
        })
        .finally(() => {
          state.loading = false;
          state.refreshing = false;
          state.manualRefreshing = false;
          syncRefreshControls();
          if (state.queuedManual && !st.disposed && mcpConnected) {
            state.queuedManual = false;
            loadStats(false);
          }
        });
    }

    function onDocClick(e) {
      if (!state.rangeOpen) return;
      const t = e && e.target;
      if (ui.rangePop && ui.rangePop.contains(t)) return;
      if (ui.rangeBtn && ui.rangeBtn.contains(t)) return;
      state.rangeOpen = false;
      if (ui.rangePop) ui.rangePop.hidden = true;
    }

    function onDocKeyDown(e) {
      if (!e || e.key !== 'Escape') return;
      closeAllOverlays();
    }

    function onAnyScroll() {
      hideFloatingTips();
    }

    function createStatsBone(mod, width, height, radius) {
      const b = createEl('span', 'ag-st-stats-bone' + (mod ? ' ' + mod : ''));
      if (width) b.style.width = width;
      if (height) b.style.height = height;
      if (radius) b.style.borderRadius = radius;
      return b;
    }

    function buildStatsSkeleton() {
      const skel = createEl('div', 'ag-st-stats-skel ag-st-bento');
      skel.setAttribute('aria-hidden', 'true');
      let cards = 0;
      const card = (cls) => {
        const el = createEl('section', 'ag-st-card-panel ' + cls);
        el.style.setProperty('--st-skel-delay', cards++ * 110 + 'ms');
        skel.appendChild(el);
        return el;
      };
      const box = (parent, cls, bones) => {
        const el = createEl('div', cls);
        for (let i = 0; i < bones.length; i++) el.appendChild(createStatsBone(bones[i][0], bones[i][1], bones[i][2] || '10px', bones[i][3]));
        parent.appendChild(el);
        return el;
      };
      const figs = (parent, count) => {
        const el = createEl('div', 'ag-st-figs');
        for (let i = 0; i < count; i++) box(el, 'ag-st-fig', [['is-soft is-pill', '46px', '9px'], ['', '38px', '14px', '4px']]);
        parent.appendChild(el);
      };

      const chartCard = card('ag-st-sec-chart');
      const kpiGrid = createEl('div', 'ag-st-kpi-grid');
      for (let i = 0; i < 3; i++) {
        box(kpiGrid, 'ag-st-kpi', [['is-soft is-pill', '52px'], [i ? '' : 'is-strong', i ? '84px' : '108px', '26px', '6px'], ['is-soft is-pill', '96px', '9px']]);
      }
      chartCard.appendChild(kpiGrid);
      box(chartCard, 'ag-st-legend-row', [['is-soft is-pill', '210px'], ['is-soft', '118px', '30px', 'var(--st-radius-seg)']]);
      const chartWrap = createEl('div', 'ag-st-chart-wrap');
      const curve = 'M0,76 C70,74 115,62 175,64 C235,66 285,82 350,74 C415,66 465,18 525,22 C560,24 582,42 600,48';
      const svg = svgEl('svg', { viewBox: '0 0 600 90', preserveAspectRatio: 'none' });
      svg.appendChild(svgEl('path', { d: curve + ' L600,90 L0,90 Z', fill: 'var(--st-stats-bone-soft)' }));
      svg.appendChild(
        svgEl('path', { d: curve, fill: 'none', stroke: 'var(--st-stats-bone-strong)', 'stroke-width': '2', 'vector-effect': 'non-scaling-stroke' })
      );
      chartWrap.appendChild(svg);
      chartCard.appendChild(chartWrap);

      const sumCard = card('ag-st-sec-summary');
      box(sumCard, 'ag-st-card-head', [['is-strong is-pill', '40px', '12px']]);
      box(sumCard, 'ag-st-comp-bar', [['is-strong', '56%'], ['', '34%'], ['is-soft', '4%'], ['is-soft', '6%']]);
      const compList = createEl('div', 'ag-st-comp-list');
      for (let i = 0; i < COMP_TYPES.length; i++) box(compList, 'ag-st-comp-row', [['', '8px', '8px', '2.5px'], ['is-soft is-pill', '56px'], ['', '50px'], ['is-soft is-pill', '36px']]);
      sumCard.appendChild(compList);
      figs(sumCard, 3);

      const modCard = card('ag-st-sec-models');
      box(modCard, 'ag-st-card-head', [['is-strong is-pill', '40px', '12px']]);
      const modList = createEl('div', 'ag-st-model-list');
      const widths = ['100%', '58%', '34%'];
      for (let i = 0; i < widths.length; i++) {
        const row = createEl('div', 'ag-st-model-row');
        box(row, 'ag-st-model-line', [['', '112px', '11px'], ['', '50px', '11px']]);
        box(row, 'ag-st-model-track', [['', widths[i], '100%', '999px']]);
        box(row, 'ag-st-model-line is-sub', [['is-soft is-pill', '88px', '8px'], ['is-soft is-pill', '26px', '8px']]);
        modList.appendChild(row);
      }
      modCard.appendChild(modList);

      const hmCard = card('ag-st-sec-heatmap');
      box(hmCard, 'ag-st-card-head', [['is-strong is-pill', '58px', '12px']]);
      const hmBody = createEl('div', 'ag-st-hm-body');
      figs(hmBody, 5);
      const hmGrid = createEl('div', 'ag-st-hm-grid');
      hmGrid.style.gridTemplateColumns = 'repeat(53, minmax(0, 1fr))';
      for (let i = 0; i < 53 * 7; i++) hmGrid.appendChild(createEl('div', 'ag-st-hm-cell'));
      const hmWrap = createEl('div', 'ag-st-hm-wrap');
      hmWrap.appendChild(createEl('div', 'ag-st-hm-months'));
      hmWrap.appendChild(hmGrid);
      const hmScroll = createEl('div', 'ag-st-hm-scroll');
      hmScroll.appendChild(hmWrap);
      hmBody.appendChild(hmScroll);
      hmCard.appendChild(hmBody);
      return skel;
    }

    function mount(panelEl) {
      if (!panelEl || state.mounted) return;
      state.mounted = true;

      const root = createEl('div', 'ag-st-stats-stack');

      const errBanner = createEl('div', 'ag-st-notice is-err');
      errBanner.hidden = true;
      const errText = createEl('span', '', '');
      const retryBtn = createButton('textButton', 'retry', 'ag-st-text-btn', '重试');
      retryBtn.addEventListener('click', () => loadStats(false));
      errBanner.appendChild(errText);
      errBanner.appendChild(retryBtn);
      root.appendChild(errBanner);
      ui.errBanner = errBanner;
      ui.errText = errText;

      const bar = createEl('div', 'ag-st-stats-bar');
      const leftGrp = createEl('div', 'ag-st-stats-bar-group');

      const periodSeg = createSegment('statsPeriod', 'is-stats-seg', 'data-p', [
        { val: 'today', label: '今日' },
        { val: '7d', label: '7 天' },
        { val: '30d', label: '30 天' },
        { val: 'all', label: '全部' }
      ]);
      periodSeg.setAttribute('role', 'tablist');
      periodSeg.setAttribute('aria-label', '统计周期');
      periodSeg.querySelectorAll('button').forEach((b) => {
        b.addEventListener('click', () => setPeriod(b.getAttribute('data-p')));
      });
      leftGrp.appendChild(periodSeg);
      ui.periodSeg = periodSeg;

      const rangeBtn = createButton('button', 'statsRange', 'ag-st-stats-btn');
      const calIco = svgEl('svg', { width: '13', height: '13', viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' });
      calIco.appendChild(svgEl('rect', { x: '2', y: '3', width: '12', height: '11', rx: '2.5', stroke: 'currentColor', 'stroke-width': '1.3' }));
      calIco.appendChild(svgEl('path', { d: 'M5 1.8V4.2M11 1.8V4.2M2 6.5H14', stroke: 'currentColor', 'stroke-width': '1.3', 'stroke-linecap': 'round' }));
      rangeBtn.appendChild(calIco);
      const rangeLabel = createEl('span', '', '自定义');
      rangeBtn.appendChild(rangeLabel);
      leftGrp.appendChild(rangeBtn);
      ui.rangeBtn = rangeBtn;
      ui.rangeLabel = rangeLabel;

      const rangePop = createEl('div', 'ag-st-range-pop');
      rangePop.hidden = true;
      const presetsBox = createEl('div', 'ag-st-range-presets');
      const presetDefs = [
        {
          label: '近 14 天',
          fn: (today) => [shiftIsoDay(today, -13), today]
        },
        {
          label: '本月',
          fn: (today) => [today.slice(0, 8) + '01', today]
        },
        {
          label: '上月',
          fn: (today) => {
            const d = parseIsoDate(today) || new Date();
            const firstPrev = new Date(d.getFullYear(), d.getMonth() - 1, 1);
            const lastPrev = new Date(d.getFullYear(), d.getMonth(), 0);
            return [toIsoDate(firstPrev), toIsoDate(lastPrev)];
          }
        },
        {
          label: '近 90 天',
          fn: (today) => [shiftIsoDay(today, -89), today]
        }
      ];
      for (let i = 0; i < presetDefs.length; i++) {
        const pd = presetDefs[i];
        const pb = createButton('button', 'rangePreset', 'ag-st-range-preset', pd.label);
        pb.addEventListener('click', () => {
          const today = (state.data && state.data.todayIso) || toIsoDate(new Date());
          const pair = pd.fn(today);
          applyCustomRange(pair[0], pair[1]);
        });
        presetsBox.appendChild(pb);
      }
      rangePop.appendChild(presetsBox);

      const inputsBox = createEl('div', 'ag-st-range-inputs');
      const f1 = createEl('label', 'ag-st-range-field');
      f1.appendChild(createEl('span', '', '开始日期'));
      const inStart = createEl('input');
      inStart.type = 'date';
      f1.appendChild(inStart);
      const f2 = createEl('label', 'ag-st-range-field');
      f2.appendChild(createEl('span', '', '结束日期'));
      const inEnd = createEl('input');
      inEnd.type = 'date';
      f2.appendChild(inEnd);
      inputsBox.appendChild(f1);
      inputsBox.appendChild(f2);
      rangePop.appendChild(inputsBox);

      const rangeFoot = createEl('div', 'ag-st-range-foot');
      const rangeCancel = createButton('button', 'rangeReset', 'ag-st-stats-btn', '重置');
      rangeCancel.addEventListener('click', () => setPeriod('30d'));
      const rangeApply = createButton('button', 'rangeApply', 'ag-st-stats-btn is-primary', '应用');
      rangeApply.addEventListener('click', () => {
        if (!inStart.value || !inEnd.value) {
          showToast('请选择开始与结束日期', true);
          return;
        }
        applyCustomRange(inStart.value, inEnd.value);
      });
      rangeFoot.appendChild(rangeCancel);
      rangeFoot.appendChild(rangeApply);
      rangePop.appendChild(rangeFoot);
      leftGrp.appendChild(rangePop);
      ui.rangePop = rangePop;

      rangeBtn.addEventListener('click', () => {
        state.rangeOpen = !state.rangeOpen;
        rangePop.hidden = !state.rangeOpen;
        if (state.rangeOpen) {
          const today = (state.data && state.data.todayIso) || toIsoDate(new Date());
          inStart.max = today;
          inEnd.max = today;
          inStart.value = state.customStart || shiftIsoDay(today, -13);
          inEnd.value = state.customEnd || today;
          positionRangePop();
        }
      });

      const rightGrp = createEl('div', 'ag-st-stats-bar-group');
      const retBox = createEl('div', 'ag-st-retained');
      retBox.hidden = true;
      const retText = createEl('span');
      const retBtn = createButton('button', 'clearRetained', 'ag-st-stats-btn', '清除');
      retBtn.style.height = '22px';
      retBtn.style.padding = '0 8px';
      retBtn.style.fontSize = '11px';
      retBtn.addEventListener('click', () => {
        if (!state.retainedConfirm) {
          state.retainedConfirm = true;
          render();
          if (state.retainedTimer) clearTimeout(state.retainedTimer);
          state.retainedTimer = setTimeout(() => {
            state.retainedConfirm = false;
            state.retainedTimer = 0;
            render();
          }, 3500);
          return;
        }
        state.retainedConfirm = false;
        if (state.retainedTimer) {
          clearTimeout(state.retainedTimer);
          state.retainedTimer = 0;
        }
        callBackend('studio_token_clear_retained', {})
          .then((res) => {
            if (st.disposed) return;
            state.reqSeq++;
            state.data = res;
            state.cursor = (res && typeof res.cursor === 'string' && res.cursor) || '';
            state.loadedAt = Date.now();
            showToast('已清除已删除对话的保留记录', false);
            render();
          })
          .catch((err) => {
            if (st.disposed) return;
            showToast((err && err.message) || '清除失败', true);
          });
      });
      retBox.appendChild(retText);
      retBox.appendChild(retBtn);
      rightGrp.appendChild(retBox);
      ui.retainedBox = retBox;
      ui.retainedText = retText;
      ui.retainedBtn = retBtn;

      const refreshBtn = createButton('button', 'statsRefresh', 'ag-st-stats-btn');
      const rIco = svgEl('svg', { width: '13', height: '13', viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' });
      rIco.appendChild(
        svgEl('path', {
          d: 'M13.2 8A5.2 5.2 0 1 1 11.7 4.3M13.2 2.4V5.2H10.4',
          stroke: 'currentColor',
          'stroke-width': '1.35',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round'
        })
      );
      refreshBtn.appendChild(rIco);
      refreshBtn.appendChild(createEl('span', '', '刷新'));
      refreshBtn.addEventListener('click', () => loadStats(false));
      rightGrp.appendChild(refreshBtn);
      ui.refreshBtn = refreshBtn;
      ui.refreshIco = rIco;

      bar.appendChild(leftGrp);
      bar.appendChild(rightGrp);
      root.appendChild(bar);

      const skel = buildStatsSkeleton();
      skel.hidden = true;
      root.appendChild(skel);
      ui.skelBox = skel;

      const content = createEl('div', 'ag-st-bento');
      content.hidden = true;
      ui.contentBox = content;

      // The figures pick what the chart under them draws
      const chartCard = createEl('section', 'ag-st-card-panel ag-st-sec-chart');
      const kpiGrid = createEl('div', 'ag-st-kpi-grid');
      kpiGrid.setAttribute('role', 'tablist');
      kpiGrid.setAttribute('aria-label', '统计指标');
      chartCard.appendChild(kpiGrid);
      ui.kpiGrid = kpiGrid;

      const legRow = createEl('div', 'ag-st-legend-row');
      const legList = createEl('div', 'ag-st-legend-list');
      const chartMeta = createEl('div', 'ag-st-card-meta');

      const viewSeg = createSegment('statsView', 'is-stats-seg', 'data-v', [
        { val: 'model', label: '按模型' },
        { val: 'type', label: '按构成' }
      ]);
      viewSeg.firstChild.className = 'is-on';
      viewSeg.querySelectorAll('button').forEach((b) => {
        b.addEventListener('click', () => {
          state.chartView = b.getAttribute('data-v');
          render();
        });
      });
      const chartAvg = createEl('span');
      chartMeta.appendChild(chartAvg);
      ui.chartAvg = chartAvg;

      const zoomResetBtn = createButton('button', 'zoomReset', 'ag-st-stats-btn is-accent', '');
      zoomResetBtn.hidden = true;
      zoomResetBtn.addEventListener('click', () => { state.zoom = null; render(); });
      chartMeta.appendChild(zoomResetBtn);
      ui.zoomResetBtn = zoomResetBtn;

      chartMeta.appendChild(viewSeg);
      ui.chartViewSeg = viewSeg;

      legRow.appendChild(legList);
      legRow.appendChild(chartMeta);
      chartCard.appendChild(legRow);
      ui.legendList = legList;

      const chartWrap = createEl('div', 'ag-st-chart-wrap');
      chartCard.appendChild(chartWrap);
      ui.chartWrap = chartWrap;

      content.appendChild(chartCard);

      const summaryCard = createEl('section', 'ag-st-card-panel ag-st-sec-summary');
      const sHead = createEl('div', 'ag-st-card-head');
      sHead.appendChild(createEl('h2', 'ag-st-card-title', '构成'));
      summaryCard.appendChild(sHead);
      ui.compBar = createEl('div', 'ag-st-comp-bar');
      ui.compList = createEl('div', 'ag-st-comp-list');
      ui.compFigs = createEl('div', 'ag-st-figs');
      summaryCard.appendChild(ui.compBar);
      summaryCard.appendChild(ui.compList);
      summaryCard.appendChild(ui.compFigs);
      content.appendChild(summaryCard);

      const modelCard = createEl('section', 'ag-st-card-panel ag-st-sec-models');
      const mHead = createEl('div', 'ag-st-card-head');
      mHead.appendChild(createEl('h2', 'ag-st-card-title', '模型'));
      const mAside = createEl('div', 'ag-st-card-meta');
      mHead.appendChild(mAside);
      modelCard.appendChild(mHead);
      const mList = createEl('ol', 'ag-st-model-list');
      modelCard.appendChild(mList);
      ui.modelAside = mAside;
      ui.modelList = mList;
      content.appendChild(modelCard);

      const hmCard = createEl('section', 'ag-st-card-panel ag-st-sec-heatmap');
      const hmHead = createEl('div', 'ag-st-card-head');
      hmHead.appendChild(createEl('h2', 'ag-st-card-title', '活跃日历'));
      const hmLegend = createEl('span', 'ag-st-hm-legend');
      hmLegend.appendChild(createEl('span', '', '少'));
      for (let lv = 0; lv <= 4; lv++) {
        const sw = createEl('span', 'ag-st-hm-swatch');
        sw.setAttribute('data-level', String(lv));
        hmLegend.appendChild(sw);
      }
      hmLegend.appendChild(createEl('span', '', '多'));
      hmHead.appendChild(hmLegend);
      hmCard.appendChild(hmHead);
      const hmBody = createEl('div', 'ag-st-hm-body');
      ui.hmFigs = createEl('div', 'ag-st-figs');
      ui.hmScroll = createEl('div', 'ag-st-hm-scroll');
      hmBody.appendChild(ui.hmFigs);
      hmBody.appendChild(ui.hmScroll);
      hmCard.appendChild(hmBody);
      content.appendChild(hmCard);

      root.appendChild(content);
      panelEl.appendChild(root);

      const chartTip = createEl('div', 'ag-st-chart-tt');
      chartTip.hidden = true;
      document.body.appendChild(chartTip);
      ui.chartTip = chartTip;

      const hmTip = createEl('div', 'ag-st-hm-tip');
      hmTip.hidden = true;
      document.body.appendChild(hmTip);
      ui.hmTip = hmTip;

      const modelTip = createEl('div', 'ag-st-model-tip');
      modelTip.hidden = true;
      document.body.appendChild(modelTip);
      ui.modelTip = modelTip;

      document.addEventListener('click', onDocClick);
      document.addEventListener('keydown', onDocKeyDown);
      document.addEventListener('visibilitychange', onVisChange);
      document.addEventListener('scroll', onAnyScroll, { capture: true, passive: true });
      if (typeof ResizeObserver === 'function') {
        try {
          state.resizeObs = new ResizeObserver((entries) => {
            for (let i = 0; i < entries.length; i++) {
              const cr = entries[i] && entries[i].contentRect;
              const w = cr ? Math.round(cr.width) : 0;
              const h = cr ? Math.round(cr.height) : 0;
              if (w >= 40 && h >= 40 && w + 'x' + h !== state.drawnChartSize) {
                scheduleRepaint();
              }
            }
          });
          state.resizeObs.observe(chartWrap);
        } catch (e) {}
      }
      syncPeriodUi();
    }

    function activateStatsView(forceCheck) {
      if (!state.mounted || st.disposed) return;
      if (!document.hidden && st.tab === 'stats') {
        startLivePoll();
      }
      if (!state.data) {
        if (mcpConnected) loadStats(true);
      } else {
        scheduleRepaint();
        if (mcpConnected && (forceCheck || isDataStale(1500))) {
          loadStats(true);
        }
      }
    }

    function onVisChange() {
      if (document.hidden) {
        stopLivePoll();
        closeAllOverlays();
      } else if (st.tab === 'stats') {
        activateStatsView(true);
      } else {
        scheduleRepaint();
      }
    }

    function scheduleRepaint() {
      if (!state.mounted || !state.data || st.tab !== 'stats') return;
      if (state.themeRaf) return;
      if (typeof requestAnimationFrame === 'function') {
        state.themeRaf = requestAnimationFrame(() => {
          state.themeRaf = 0;
          render();
        });
      } else {
        render();
      }
    }

    return {
      mount,
      onTabActive() {
        activateStatsView(false);
      },
      onTabInactive() {
        stopLivePoll();
        closeAllOverlays();
      },
      onThemeChanged: scheduleRepaint,
      onResize() {
        hideFloatingTips();
        if (state.rangeOpen) positionRangePop();
        scheduleRepaint();
      },
      onFocus() {
        if (st.tab === 'stats' && !document.hidden) {
          startLivePoll();
          if (state.data && isDataStale(1500)) {
            loadStats(true);
          }
        }
      },
      dispose() {
        stopLivePoll();
        closeAllOverlays();
        if (state.retainedTimer) clearTimeout(state.retainedTimer);
        if (state.themeRaf && typeof cancelAnimationFrame === 'function') {
          try { cancelAnimationFrame(state.themeRaf); } catch (e) {}
          state.themeRaf = 0;
        }
        if (state.resizeObs) {
          try { state.resizeObs.disconnect(); } catch (e) {}
          state.resizeObs = null;
        }
        if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
          try { document.removeEventListener('click', onDocClick); } catch (e) {}
          try { document.removeEventListener('keydown', onDocKeyDown); } catch (e) {}
          try { document.removeEventListener('visibilitychange', onVisChange); } catch (e) {}
          try { document.removeEventListener('scroll', onAnyScroll, { capture: true }); } catch (e) {}
        }
        const tips = [ui.chartTip, ui.hmTip, ui.modelTip];
        for (let i = 0; i < tips.length; i++) {
          if (tips[i] && tips[i].parentNode) {
            try { tips[i].parentNode.removeChild(tips[i]); } catch (e) {}
          }
        }
      }
    };
  })();
