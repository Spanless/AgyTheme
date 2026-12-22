  const StatsDashboard = (() => {
    const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    const SERIES_COLOR_VARS = [
      '--st-accent',
      '--st-tt-cache',
      '--st-tt-think',
      '--st-tt-fresh',
      '--st-tt-extra',
      '--st-tt-resp'
    ];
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
      chartOverlay: null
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
      legendList: null,
      chartViewSeg: null,
      zoomResetBtn: null,
      chartAvg: null,
      chartPeak: null,
      chartWrap: null,
      insightsEl: null,
      modelAside: null,
      modelList: null,
      compBar: null,
      compTiles: null,
      retainedBox: null,
      retainedText: null,
      retainedBtn: null,
      hmStats: null,
      hmScroll: null,
      chartTip: null,
      hmTip: null,
      modelTip: null
    };

    function viewportSize() {
      const de = document.documentElement;
      return {
        vw: (de && de.clientWidth) || window.innerWidth || 960,
        vh: (de && de.clientHeight) || window.innerHeight || 720
      };
    }

    function hideFloatingTips() {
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
              usd: 0,
              spark: []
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
        if (acc.total <= 0) continue;
        const spark = [];
        for (let i = 0; i < series.length; i++) {
          const bm = series[i].byModel[id];
          spark.push(bm ? (byUsd ? bm.usd : bm.total) : 0);
        }
        acc.spark = spark;
        models.push(acc);
      }
      models.sort((a, b) => {
        const diff = byUsd ? b.usd - a.usd : b.total - a.total;
        if (diff !== 0) return diff;
        if (b.total !== a.total) return b.total - a.total;
        return a.name.localeCompare(b.name);
      });
      for (let i = 0; i < models.length; i++) {
        models[i].colorVar = SERIES_COLOR_VARS[i % SERIES_COLOR_VARS.length];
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

    function buildSparkline(values, color) {
      const w = 60;
      const h = 20;
      const svg = svgEl('svg', {
        class: 'ag-st-model-spark',
        viewBox: '0 0 ' + w + ' ' + h,
        preserveAspectRatio: 'none',
        'aria-hidden': 'true'
      });
      if (!values || values.length < 2) return svg;
      let maxV = 1;
      for (let i = 0; i < values.length; i++) {
        if (values[i] > maxV) maxV = values[i];
      }
      const pts = [];
      for (let i = 0; i < values.length; i++) {
        pts.push({
          x: (i * w) / (values.length - 1),
          y: h - 3 - (values[i] / maxV) * (h - 6)
        });
      }
      svg.appendChild(
        svgEl('path', {
          d: monotonePath(pts),
          fill: 'none',
          stroke: color,
          'stroke-width': '1.5',
          'stroke-linecap': 'round',
          'vector-effect': 'non-scaling-stroke'
        })
      );
      return svg;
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
      clearChildren(ui.kpiGrid);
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

      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const active = state.metric === it.key;
        const btn = createEl('button', 'ag-st-kpi' + (active ? ' is-active' : ''));
        btn.type = 'button';
        btn.setAttribute('role', 'tab');
        btn.setAttribute('aria-selected', active ? 'true' : 'false');

        const head = createEl('div', 'ag-st-kpi-head');
        const lblWrap = createEl('span', 'ag-st-kpi-label-wrap');
        if (active) {
          lblWrap.appendChild(createEl('span', 'ag-st-kpi-dot'));
        }
        lblWrap.appendChild(createEl('span', 'ag-st-kpi-label', it.label));
        head.appendChild(lblWrap);

        if (it.prev !== null && prevTotals && prevTotals.total > 0) {
          let deltaText = '';
          let up = true;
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
          if (deltaText) {
            const good = up && it.key === 'cache';
            const badge = createEl('span', 'ag-st-kpi-delta' + (good ? ' is-good' : ''), deltaText);
            if (compare) badge.title = '对比' + compare;
            head.appendChild(badge);
          }
        }

        btn.appendChild(head);
        btn.appendChild(createEl('div', 'ag-st-kpi-val', fmtMetric(it.val, it.key)));
        btn.appendChild(createEl('div', 'ag-st-kpi-sub', it.sub));
        btn.addEventListener('click', () => {
          state.metric = it.key;
          render();
        });
        ui.kpiGrid.appendChild(btn);
      }
    }

    function renderTrendChart(series, models, hourly, periodKey) {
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
        ui.zoomResetBtn.textContent = '已放大 ' + visible.length + ' ' + (hourly ? '时' : '天') + ' ×';
      } else {
        ui.zoomResetBtn.hidden = true;
      }

      clearChildren(ui.legendList);
      let layers = [];

      if (isCache) {
        const span = createEl('span', 'ag-st-legend-btn');
        const sw = createEl('span', 'ag-st-swatch');
        sw.style.background = readCssVar('--st-accent', '#1A6AE8');
        span.appendChild(sw);
        span.appendChild(createEl('span', '', '缓存命中率'));
        ui.legendList.appendChild(span);
      } else if (isType) {
        for (let i = 0; i < COMP_TYPES.length; i++) {
          const t = COMP_TYPES[i];
          const col = readCssVar(t.colorVar, '#666');
          const vals = [];
          for (let j = 0; j < visible.length; j++) {
            vals.push(visible[j][t.key] || 0);
          }
          layers.push({ key: t.key, label: t.label, color: col, values: vals });

          const pill = createEl('span', 'ag-st-legend-btn');
          const sw = createEl('span', 'ag-st-swatch');
          sw.style.background = col;
          pill.appendChild(sw);
          pill.appendChild(createEl('span', '', t.label));
          ui.legendList.appendChild(pill);
        }
      } else {
        let grand = 0;
        for (let i = 0; i < models.length; i++) {
          grand += state.metric === 'usd' ? models[i].usd : models[i].total;
        }
        const denom = grand || 1;
        const shownLegend = models.slice(0, 6);
        for (let i = 0; i < shownLegend.length; i++) {
          const m = shownLegend[i];
          const col = readCssVar(m.colorVar, '#666');
          const hidden = Boolean(state.hiddenModels[m.id]);
          const mv = state.metric === 'usd' ? m.usd : m.total;
          const pct = Math.round((mv / denom) * 100);

          const btn = createEl('button', 'ag-st-legend-btn' + (hidden ? ' is-dim' : ''));
          btn.type = 'button';
          btn.title = m.name;
          btn.setAttribute('aria-pressed', hidden ? 'false' : 'true');
          const sw = createEl('span', 'ag-st-swatch');
          sw.style.background = hidden ? 'var(--st-track)' : col;
          btn.appendChild(sw);
          btn.appendChild(createEl('span', 'ag-st-legend-name', m.name));
          const pctEl = createEl('span', '', pct + '%');
          pctEl.style.color = 'var(--st-ink-3)';
          btn.appendChild(pctEl);
          btn.addEventListener('click', () => {
            const visibleCount = shownLegend.filter((x) => !state.hiddenModels[x.id]).length;
            if (state.hiddenModels[m.id]) {
              delete state.hiddenModels[m.id];
            } else if (visibleCount > 1) {
              state.hiddenModels[m.id] = true;
            }
            render();
          });
          ui.legendList.appendChild(btn);

          if (!hidden) {
            const vals = [];
            for (let j = 0; j < visible.length; j++) {
              vals.push(metricValOf(visible[j].byModel[m.id], state.metric) || 0);
            }
            layers.push({ key: m.id, label: m.name, color: col, values: vals });
          }
        }
      }

      if (visible.length === 0) {
        state.drawnChartSize = '';
        state.chartOverlay = null;
        if (ui.chartTip) ui.chartTip.hidden = true;
        clearChildren(ui.chartWrap);
        clearChildren(ui.chartAvg);
        clearChildren(ui.chartPeak);
        ui.chartWrap.appendChild(createEl('div', 'ag-st-chart-empty', '当前周期暂无用量记录'));
        return;
      }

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
      clearChildren(ui.chartWrap);
      const PAD = { left: 4, right: 54, top: 22, bottom: 22 };
      const iW = Math.max(1, W - PAD.left - PAD.right);
      const iH = Math.max(1, H - PAD.top - PAD.bottom);
      const baseY = PAD.top + iH;
      const count = visible.length;
      const xAt = (idx) => PAD.left + (count <= 1 ? iW / 2 : (idx * iW) / (count - 1));

      const svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, 'aria-hidden': 'true' });
      const defs = svgEl('defs');

      const gAccent = svgEl('linearGradient', { id: 'ag-stats-grad-accent', x1: '0', y1: '0', x2: '0', y2: '1' });
      gAccent.appendChild(svgEl('stop', { offset: '0%', 'stop-color': 'var(--st-accent)', 'stop-opacity': '0.20' }));
      gAccent.appendChild(svgEl('stop', { offset: '100%', 'stop-color': 'var(--st-accent)', 'stop-opacity': '0' }));
      defs.appendChild(gAccent);

      const gWash = svgEl('linearGradient', { id: 'ag-stats-grad-wash', x1: '0', y1: '0', x2: '0', y2: '1' });
      gWash.appendChild(svgEl('stop', { offset: '0%', 'stop-color': 'var(--st-ink)', 'stop-opacity': '0.09' }));
      gWash.appendChild(svgEl('stop', { offset: '100%', 'stop-color': 'var(--st-ink)', 'stop-opacity': '0' }));
      defs.appendChild(gWash);
      svg.appendChild(defs);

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
          svg.appendChild(svgEl('line', { x1: PAD.left, x2: W - PAD.right, y1: y, y2: y, stroke: 'var(--st-hairline)' }));
          svg.appendChild(svgEl('text', { x: W - PAD.right + 8, y: y + 3.5, class: 'ag-st-axis-lbl' }, Math.round(tv) + '%'));
        }

        for (let i = 0; i < activePts.length; i++) {
          activePts[i].x = xAt(activePts[i].idx);
          activePts[i].y = yAt(activePts[i].rate);
        }

        const accentCol = readCssVar('--st-accent', '#1A6AE8');
        if (activePts.length >= 2) {
          const fullLine = monotonePath(activePts);
          svg.appendChild(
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
              svg.appendChild(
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
            svg.appendChild(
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
              svg.appendChild(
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
          svg.appendChild(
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
        clearChildren(ui.chartAvg);
        ui.chartAvg.appendChild(createEl('span', '', '区间均值 '));
        ui.chartAvg.appendChild(createEl('b', '', avgRate.toFixed(1) + '%'));
        clearChildren(ui.chartPeak);
      } else {
        let maxVal = 0;
        let sumVal = 0;
        for (let i = 0; i < count; i++) {
          let t = 0;
          for (let j = 0; j < layers.length; j++) t += layers[j].values[i] || 0;
          totals.push(t);
          sumVal += t;
          if (t > maxVal) {
            maxVal = t;
            peakIdx = i;
          }
        }
        const step = niceStep(maxVal);
        yAt = (val) => baseY - (val / (step * 4)) * iH;

        for (let i = 0; i <= 4; i++) {
          const tv = step * i;
          const y = yAt(tv);
          const lbl = tv === 0 ? '0' : state.metric === 'tokens' ? fmtTok(tv) : fmtUsd(tv);
          svg.appendChild(svgEl('line', { x1: PAD.left, x2: W - PAD.right, y1: y, y2: y, stroke: 'var(--st-hairline)' }));
          svg.appendChild(svgEl('text', { x: W - PAD.right + 8, y: y + 3.5, class: 'ag-st-axis-lbl' }, lbl));
        }

        const totalPts = [];
        for (let i = 0; i < count; i++) totalPts.push({ x: xAt(i), y: yAt(totals[i]) });
        if (totalPts.length >= 2) {
          const tLine = monotonePath(totalPts);
          svg.appendChild(
            svgEl('path', {
              d:
                tLine +
                'L' +
                totalPts[totalPts.length - 1].x.toFixed(1) +
                ',' +
                baseY.toFixed(1) +
                'L' +
                totalPts[0].x.toFixed(1) +
                ',' +
                baseY.toFixed(1) +
                'Z',
              fill: 'url(#ag-stats-grad-wash)',
              opacity: '1'
            })
          );
          if (layers.length > 1) {
            svg.appendChild(
              svgEl('path', {
                d: tLine,
                fill: 'none',
                stroke: 'var(--st-ink)',
                'stroke-width': '1.2',
                'stroke-dasharray': '2 3',
                opacity: '0.28'
              })
            );
          }
        }

        for (let j = 0; j < layers.length; j++) {
          const l = layers[j];
          const pts = [];
          for (let i = 0; i < count; i++) pts.push({ x: xAt(i), y: yAt(l.values[i] || 0) });
          if (pts.length === 1) {
            svg.appendChild(svgEl('circle', { cx: pts[0].x, cy: pts[0].y, r: '3.2', fill: l.color, opacity: '0.92' }));
          } else {
            svg.appendChild(
              svgEl('path', {
                d: monotonePath(pts),
                fill: 'none',
                stroke: l.color,
                'stroke-width': '1.75',
                'stroke-linecap': 'round',
                opacity: '0.92'
              })
            );
          }
        }

        const avgVal = count > 0 ? sumVal / count : 0;
        if (avgVal > 0) {
          svg.appendChild(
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
          const anchor = px > W - PAD.right - 48 ? 'end' : px < 48 ? 'start' : 'middle';
          svg.appendChild(svgEl('circle', { cx: px, cy: py, r: '7', fill: 'var(--st-accent)', 'fill-opacity': '0.14' }));
          svg.appendChild(
            svgEl('circle', { cx: px, cy: py, r: '3.2', fill: 'var(--st-elevated)', stroke: 'var(--st-accent)', 'stroke-width': '1.8' })
          );
          svg.appendChild(
            svgEl('text', { x: px, y: py - 10, 'text-anchor': anchor, class: 'ag-st-peak-lbl' }, fmtMetric(maxVal, state.metric))
          );
        }

        clearChildren(ui.chartAvg);
        ui.chartAvg.appendChild(createEl('span', '', (hourly ? '时均 ' : '日均 ')));
        ui.chartAvg.appendChild(createEl('b', '', fmtMetric(avgVal, state.metric)));

        clearChildren(ui.chartPeak);
        if (peakIdx >= 0 && maxVal > 0) {
          ui.chartPeak.appendChild(createEl('span', '', '峰值 '));
          ui.chartPeak.appendChild(createEl('b', '', fmtPointLabel(visible[peakIdx].key)));
        }
      }

      const tickCount = Math.min(count, Math.max(2, Math.floor(iW / 86)));
      const usedTick = Object.create(null);
      for (let t = 0; t < tickCount; t++) {
        const idx = tickCount === 1 ? 0 : Math.round((t * (count - 1)) / (tickCount - 1));
        if (usedTick[idx]) continue;
        usedTick[idx] = true;
        const anchor = count === 1 ? 'middle' : idx === 0 ? 'start' : idx === count - 1 ? 'end' : 'middle';
        svg.appendChild(
          svgEl('text', { x: xAt(idx), y: H - 5, 'text-anchor': anchor, class: 'ag-st-axis-lbl' }, fmtShortKey(visible[idx].key))
        );
      }

      const overlay = svgEl('g');
      svg.appendChild(overlay);
      state.chartOverlay = overlay;
      ui.chartWrap.appendChild(svg);
      const tt = ui.chartTip;
      if (tt) tt.hidden = true;

      let drag = null;
      const idxFromEvent = (e) => {
        const r = ui.chartWrap.getBoundingClientRect();
        if (count <= 1) return 0;
        const ratio = (e.clientX - r.left - PAD.left) / iW;
        return Math.max(0, Math.min(count - 1, Math.round(ratio * (count - 1))));
      };

      ui.chartWrap.onpointerdown = (e) => {
        if (e.pointerType === 'touch' || e.button !== 0 || count < 4) return;
        const idx = idxFromEvent(e);
        drag = { from: idx, to: idx };
        state.chartDragging = true;
        if (typeof ui.chartWrap.setPointerCapture === 'function') {
          try { ui.chartWrap.setPointerCapture(e.pointerId); } catch (err) {}
        }
      };

      ui.chartWrap.onpointermove = (e) => {
        const idx = idxFromEvent(e);
        const hx = xAt(idx);
        clearChildren(overlay);
        if (drag) {
          drag.to = idx;
          if (tt) tt.hidden = true;
          const x1 = xAt(Math.min(drag.from, drag.to));
          const x2 = xAt(Math.max(drag.from, drag.to));
          overlay.appendChild(
            svgEl('rect', {
              x: x1,
              y: PAD.top,
              width: Math.max(2, x2 - x1),
              height: iH,
              rx: '3',
              fill: 'var(--st-accent)',
              'fill-opacity': '0.14'
            })
          );
          return;
        }

        const pt = visible[idx];
        overlay.appendChild(
          svgEl('line', {
            x1: hx,
            x2: hx,
            y1: PAD.top,
            y2: baseY,
            stroke: 'var(--st-ink-3)',
            'stroke-opacity': '0.52'
          })
        );

        if (!tt) return;
        clearChildren(tt);
        tt.appendChild(createEl('div', 'ag-st-tt-head', fmtPointLabel(pt.key)));

        if (isCache) {
          const rv = rates[idx];
          if (rv !== null) {
            overlay.appendChild(
              svgEl('circle', {
                cx: hx,
                cy: yAt(rv),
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
          for (let j = 0; j < layers.length; j++) {
            const l = layers[j];
            const v = l.values[idx] || 0;
            if (v <= 0) continue;
            overlay.appendChild(
              svgEl('circle', {
                cx: hx,
                cy: yAt(v),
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
          s1.appendChild(createEl('b', '', fmtMetric(totals[idx] || 0, state.metric)));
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
      };

      const finishDrag = (applyZoom) => {
        if (!drag) return;
        const s = Math.min(drag.from, drag.to);
        const eIdx = Math.max(drag.from, drag.to);
        drag = null;
        state.chartDragging = false;
        if (applyZoom && eIdx - s >= 2) {
          const base = activeZoom ? activeZoom.start : 0;
          state.zoom = { key: periodKey, start: base + s, end: base + eIdx };
          state.pendingRender = false;
          render();
        } else if (state.pendingRender) {
          state.pendingRender = false;
          render();
        } else {
          clearChildren(overlay);
        }
      };

      ui.chartWrap.onpointerup = () => finishDrag(true);
      ui.chartWrap.onpointercancel = () => finishDrag(false);

      ui.chartWrap.onpointerleave = () => {
        if (!drag) {
          clearChildren(overlay);
          if (tt) tt.hidden = true;
        }
      };

      ui.chartWrap.ondblclick = () => {
        if (state.zoom) {
          state.zoom = null;
          render();
        }
      };
    }

    function renderInsights(totals, models, visible, hourly) {
      clearChildren(ui.insightsEl);
      if (totals.total <= 0) {
        ui.insightsEl.hidden = true;
        return;
      }
      ui.insightsEl.hidden = false;

      const pills = [];
      if (models.length > 0) {
        const top = models[0];
        const pct = Math.round((top.total / (totals.total || 1)) * 1000) / 10;
        const p1 = createEl('div', 'ag-st-insight');
        p1.appendChild(createEl('span', '', '主力模型 '));
        p1.appendChild(createEl('b', '', top.name));
        p1.appendChild(createEl('span', '', ' · 占 '));
        p1.appendChild(createEl('b', '', pct + '%'));
        pills.push(p1);
      }

      const p2 = createEl('div', 'ag-st-insight');
      p2.appendChild(createEl('span', '', '缓存命中率 '));
      p2.appendChild(createEl('b', '', totals.cacheRate.toFixed(1) + '%'));
      p2.appendChild(createEl('span', '', ' · 缓存读 '));
      p2.appendChild(createEl('b', '', fmtTok(totals.cached)));
      pills.push(p2);

      let peak = null;
      for (let i = 0; i < visible.length; i++) {
        if (visible[i].total > 0 && (!peak || visible[i].total > peak.total)) peak = visible[i];
      }
      if (peak) {
        const p3 = createEl('div', 'ag-st-insight');
        p3.appendChild(createEl('span', '', '峰值' + (hourly ? '时段 ' : '日 ')));
        p3.appendChild(createEl('b', '', fmtPointLabel(peak.key)));
        p3.appendChild(createEl('span', '', ' · '));
        p3.appendChild(createEl('b', '', fmtTok(peak.total)));
        pills.push(p3);
      }

      for (let i = 0; i < pills.length; i++) ui.insightsEl.appendChild(pills[i]);
    }

    function renderModels(models) {
      clearChildren(ui.modelAside);
      clearChildren(ui.modelList);
      if (ui.modelTip) ui.modelTip.hidden = true;

      ui.modelAside.appendChild(createEl('span', '', models.length + ' 个模型'));

      if (models.length === 0) {
        ui.modelList.appendChild(createEl('div', 'ag-st-empty-row', '当前周期暂无模型消耗'));
        return;
      }

      const byUsd = state.metric === 'usd';
      let maxV = 1;
      for (let i = 0; i < models.length; i++) {
        const mv = byUsd ? models[i].usd : models[i].total;
        if (mv > maxV) maxV = mv;
      }

      const shown = models.slice(0, 8);
      for (let i = 0; i < shown.length; i++) {
        const m = shown[i];
        const col = readCssVar(m.colorVar, '#666');
        const mv = byUsd ? m.usd : m.total;
        const pctW = Math.max(3, (mv / maxV) * 100);
        const hit = m.input > 0 ? Math.round((m.cached / m.input) * 100) : 0;
        const perM = m.total > 0 && m.usd > 0 ? (m.usd / m.total) * 1e6 : 0;

        const li = createEl('li', 'ag-st-model-item');
        const rowEl = createEl('div', 'ag-st-model-row');
        rowEl.tabIndex = 0;

        rowEl.appendChild(createEl('span', 'ag-st-model-rank', String(i + 1)));

        const main = createEl('span', 'ag-st-model-main');
        const head = createEl('span', 'ag-st-model-head');
        const sw = createEl('span', 'ag-st-swatch');
        sw.style.background = col;
        head.appendChild(sw);
        head.appendChild(createEl('span', 'ag-st-model-name', m.name));
        head.appendChild(createEl('span', 'ag-st-model-hit', '命中 ' + hit + '%'));
        main.appendChild(head);

        const track = createEl('span', 'ag-st-model-track');
        const fill = createEl('span', 'ag-st-model-fill');
        fill.style.width = pctW.toFixed(1) + '%';
        fill.style.background = col;
        track.appendChild(fill);
        main.appendChild(track);
        rowEl.appendChild(main);

        rowEl.appendChild(buildSparkline(m.spark, col));

        const nums = createEl('span', 'ag-st-model-nums');
        nums.appendChild(createEl('div', 'ag-st-model-primary', byUsd ? fmtUsd(m.usd) : fmtTok(m.total)));
        const secText = (byUsd ? fmtTok(m.total) : fmtUsd(m.usd)) + (perM > 0 ? ' · ' + fmtUsd(perM) + '/M' : '');
        nums.appendChild(createEl('div', 'ag-st-model-secondary', secText));
        rowEl.appendChild(nums);

        rowEl.addEventListener('mouseenter', (ev) => showModelTip(m, col, ev.currentTarget));
        rowEl.addEventListener('mouseleave', () => { if (ui.modelTip) ui.modelTip.hidden = true; });
        rowEl.addEventListener('focus', (ev) => showModelTip(m, col, ev.currentTarget));
        rowEl.addEventListener('blur', () => { if (ui.modelTip) ui.modelTip.hidden = true; });

        li.appendChild(rowEl);
        ui.modelList.appendChild(li);
      }
    }

    function renderComposition(totals, retained) {
      clearChildren(ui.compBar);
      clearChildren(ui.compTiles);
      const tot = totals.total || 1;
      for (let i = 0; i < COMP_TYPES.length; i++) {
        const t = COMP_TYPES[i];
        const val = totals[t.key] || 0;
        const pct = (val / tot) * 100;
        const col = readCssVar(t.colorVar, '#666');

        if (val > 0) {
          const seg = createEl('div', 'ag-st-comp-seg');
          seg.style.width = Math.max(1.5, pct).toFixed(2) + '%';
          seg.style.background = col;
          seg.title = t.label + ' ' + fmtExact(val) + ' (' + pct.toFixed(1) + '%)';
          ui.compBar.appendChild(seg);
        }

        const tile = createEl('div', 'ag-st-comp-tile');
        tile.title = t.label + '：' + fmtExact(val) + ' tokens (' + pct.toFixed(1) + '%)';
        const th = createEl('div', 'ag-st-comp-tile-head');
        const lbl = createEl('span', 'ag-st-comp-tile-lbl');
        const sw = createEl('span', 'ag-st-swatch');
        sw.style.background = col;
        lbl.appendChild(sw);
        lbl.appendChild(createEl('span', '', t.label));
        th.appendChild(lbl);
        th.appendChild(createEl('span', 'ag-st-comp-tile-sub', pct.toFixed(1) + '%'));
        tile.appendChild(th);
        tile.appendChild(createEl('div', 'ag-st-comp-tile-val', fmtTok(val)));
        ui.compTiles.appendChild(tile);
      }

      const avgCall = totals.calls > 0 ? totals.total / totals.calls : 0;
      const rhythm = [
        ['活跃对话', String(totals.sessions)],
        ['模型调用', fmtExact(totals.calls)],
        ['均次消耗', fmtTok(avgCall)]
      ];
      for (let i = 0; i < rhythm.length; i++) {
        const rTile = createEl('div', 'ag-st-comp-tile is-rhythm');
        const rh = createEl('div', 'ag-st-comp-tile-head');
        rh.appendChild(createEl('span', 'ag-st-comp-tile-lbl', rhythm[i][0]));
        rTile.appendChild(rh);
        rTile.appendChild(createEl('div', 'ag-st-comp-tile-val', rhythm[i][1]));
        ui.compTiles.appendChild(rTile);
      }

      if (retained && retained.totalTokens > 0) {
        ui.retainedBox.hidden = false;
        clearChildren(ui.retainedText);
        ui.retainedText.appendChild(createEl('span', '', '含 '));
        ui.retainedText.appendChild(createEl('b', '', fmtTok(retained.totalTokens)));
        ui.retainedText.appendChild(createEl('span', '', ' 已删对话'));
        ui.retainedBtn.textContent = state.retainedConfirm ? '确认清除' : '清除';
        ui.retainedBtn.className = 'ag-st-stats-btn' + (state.retainedConfirm ? ' is-danger' : '');
      } else {
        ui.retainedBox.hidden = true;
      }
    }

    function renderHeatmap(dailyMap, todayIso) {
      clearChildren(ui.hmStats);
      clearChildren(ui.hmScroll);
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

      const statPairs = [
        ['', String(activeDays), ' 天活跃'],
        ['最长连续 ', String(bestStreak), ' 天'],
        ['当前连续 ', String(curStreak), ' 天']
      ];
      if (busiestDow >= 0) statPairs.push(['最常用 ', WEEKDAYS[busiestDow], '']);
      statPairs.push(['过去 1 年共 ', fmtTok(yearTok), ' tokens']);
      for (let i = 0; i < statPairs.length; i++) {
        const sp = createEl('span');
        if (statPairs[i][0]) sp.appendChild(createEl('span', '', statPairs[i][0]));
        sp.appendChild(createEl('b', '', statPairs[i][1]));
        if (statPairs[i][2]) sp.appendChild(createEl('span', '', statPairs[i][2]));
        ui.hmStats.appendChild(sp);
      }

      const accent = readCssVar('--st-accent', '#1A6AE8');
      const track = readCssVar('--st-track', '#DFE3EC');
      const levelBg = (lv) =>
        lv === 0 ? track : 'color-mix(in srgb, ' + accent + ' ' + [0, 24, 48, 74, 100][lv] + '%, ' + track + ')';

      const hmLeg = createEl('span', 'ag-st-hm-legend');
      hmLeg.appendChild(createEl('span', '', '少'));
      for (let lv = 0; lv <= 4; lv++) {
        const sw = createEl('span', 'ag-st-hm-swatch');
        sw.style.background = levelBg(lv);
        hmLeg.appendChild(sw);
      }
      hmLeg.appendChild(createEl('span', '', '多'));
      ui.hmStats.appendChild(hmLeg);

      const padded = [];
      const leadEmpty = days[0].dow;
      for (let i = 0; i < leadEmpty; i++) padded.push(null);
      for (let i = 0; i < days.length; i++) padded.push(days[i]);
      const weeks = [];
      for (let i = 0; i < padded.length; i += 7) weeks.push(padded.slice(i, i + 7));
      const numW = weeks.length;

      const wrap = createEl('div', 'ag-st-hm-wrap');

      const monthsRow = createEl('div', 'ag-st-hm-months');
      let lastM = -1;
      let lastWi = -99;
      for (let wi = 0; wi < numW; wi++) {
        const first = weeks[wi].find(Boolean);
        if (!first) continue;
        const m = Number(first.iso.slice(5, 7));
        if (m !== lastM) {
          if (wi - lastWi >= 3 || lastWi < 0) {
            const sp = createEl('span', '', m + '月');
            if (wi >= numW - 2) {
              sp.style.right = '0';
            } else {
              sp.style.left = ((wi / numW) * 100).toFixed(2) + '%';
            }
            monthsRow.appendChild(sp);
            lastWi = wi;
          }
          lastM = m;
        }
      }
      wrap.appendChild(monthsRow);

      const grid = createEl('div', 'ag-st-hm-grid');
      grid.style.gridTemplateColumns = 'repeat(' + numW + ', minmax(0, 1fr))';

      const customActive = state.period === 'custom' && state.customStart && state.customEnd;
      for (let r = 0; r < 7; r++) {
        for (let wi = 0; wi < numW; wi++) {
          const item = weeks[wi][r];
          if (!item) {
            grid.appendChild(createEl('div'));
            continue;
          }
          const v = byUsd ? item.pt.usd : item.pt.total;
          const lv = v <= 0 ? 0 : v <= t1 ? 1 : v <= t2 ? 2 : v <= t3 ? 3 : 4;
          const inRange = !customActive || (item.iso >= state.customStart && item.iso <= state.customEnd);
          const cell = createEl('div', 'ag-st-hm-cell');
          cell.style.background = levelBg(lv);
          cell.style.opacity = inRange ? '1' : '0.24';
          cell.addEventListener('mouseenter', (ev) => showHeatmapTip(item, byUsd, ev.currentTarget));
          cell.addEventListener('mouseleave', () => { ui.hmTip.hidden = true; });
          grid.appendChild(cell);
        }
      }
      wrap.appendChild(grid);
      ui.hmScroll.appendChild(wrap);
      const rawW = ui.hmScroll.clientWidth;
      if (rawW > 0 && rawW < 560) {
        ui.hmScroll.scrollLeft = Math.max(0, 560 - rawW);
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
      const busyVisible = state.loading || state.manualRefreshing;
      if (ui.refreshIco) {
        ui.refreshIco.classList.toggle('is-spin', busyVisible);
      }
      if (ui.refreshBtn) {
        ui.refreshBtn.disabled = busyVisible;
      }
    }

    function render() {
      if (!state.mounted) return;
      state.chartDragging = false;
      state.pendingRender = false;
      hideFloatingTips();
      const hasData = Boolean(state.data);
      ui.skelBox.hidden = !(state.loading && !hasData);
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

      // Populate sibling cards and insights first so chartWrap measures its settled post-layout height.
      renderKPIs(mainSum.totals, prevSum, resolved.compare);
      renderComposition(mainSum.totals, state.data.retained);
      renderModels(mainSum.models);
      renderInsights(mainSum.totals, mainSum.models, visible, resolved.hourly);
      renderHeatmap(resolved.dailyMap, resolved.todayIso);
      renderTrendChart(resolved.series, mainSum.models, resolved.hourly, periodKey);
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
      const isSilent = Boolean(silent) && !initial;
      if (initial) state.loading = true;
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
            render();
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

      const sumCard = createEl('section', 'ag-st-card-panel ag-st-sec-summary');
      sumCard.style.setProperty('--st-skel-delay', '0ms');

      const kpiGrid = createEl('div', 'ag-st-kpi-grid');
      const kpiSpecs = [
        { active: true, lblW: '48px', deltaW: '36px', valW: '64%', subW: '76%' },
        { active: false, lblW: '46px', deltaW: '32px', valW: '56%', subW: '58%' },
        { active: false, lblW: '54px', deltaW: '32px', valW: '52%', subW: '68%' }
      ];
      for (let i = 0; i < kpiSpecs.length; i++) {
        const ks = kpiSpecs[i];
        const tile = createEl('div', 'ag-st-kpi' + (ks.active ? ' is-active' : ''));
        const head = createEl('div', 'ag-st-kpi-head');
        const lblWrap = createEl('span', 'ag-st-kpi-label-wrap');
        if (ks.active) {
          lblWrap.appendChild(createStatsBone('is-strong is-pill', '6px', '6px'));
        }
        lblWrap.appendChild(createStatsBone((ks.active ? 'is-strong ' : '') + 'is-pill', ks.lblW, '10px'));
        head.appendChild(lblWrap);
        head.appendChild(createStatsBone((ks.active ? '' : 'is-soft ') + 'is-pill', ks.deltaW, '13px'));
        tile.appendChild(head);

        const valSlot = createEl('div', 'ag-st-kpi-val');
        valSlot.appendChild(createStatsBone('is-strong', ks.valW, '22px', '5px'));
        tile.appendChild(valSlot);

        const subSlot = createEl('div', 'ag-st-kpi-sub');
        subSlot.appendChild(createStatsBone('is-soft is-pill', ks.subW, '9px'));
        tile.appendChild(subSlot);

        kpiGrid.appendChild(tile);
      }
      sumCard.appendChild(kpiGrid);

      const sumComp = createEl('div', 'ag-st-summary-comp');
      const compBar = createEl('div', 'ag-st-comp-bar');
      const segSpecs = [
        { w: '76%', mod: 'is-strong' },
        { w: '13%', mod: '' },
        { w: '7%', mod: 'is-soft' },
        { w: '4%', mod: 'is-soft' }
      ];
      for (let i = 0; i < segSpecs.length; i++) {
        const seg = createEl(
          'div',
          'ag-st-comp-seg ag-st-stats-bone' + (segSpecs[i].mod ? ' ' + segSpecs[i].mod : '')
        );
        seg.style.width = segSpecs[i].w;
        compBar.appendChild(seg);
      }
      sumComp.appendChild(compBar);

      const compTiles = createEl('div', 'ag-st-comp-tiles');
      const tileSpecs = [
        { lblW: '68%', valW: '58%', rhythm: false },
        { lblW: '64%', valW: '54%', rhythm: false },
        { lblW: '66%', valW: '48%', rhythm: false },
        { lblW: '62%', valW: '46%', rhythm: false },
        { lblW: '58%', valW: '42%', rhythm: true },
        { lblW: '60%', valW: '50%', rhythm: true },
        { lblW: '60%', valW: '48%', rhythm: true }
      ];
      for (let i = 0; i < tileSpecs.length; i++) {
        const ts = tileSpecs[i];
        const ct = createEl('div', 'ag-st-comp-tile' + (ts.rhythm ? ' is-rhythm' : ''));
        const th = createEl('div', 'ag-st-comp-tile-head');
        th.appendChild(createStatsBone('is-soft is-pill', ts.lblW, '8px'));
        ct.appendChild(th);
        const tv = createEl('div', 'ag-st-comp-tile-val');
        tv.appendChild(createStatsBone(ts.rhythm ? '' : 'is-strong', ts.valW, '14px', '4px'));
        ct.appendChild(tv);
        compTiles.appendChild(ct);
      }
      sumComp.appendChild(compTiles);
      sumCard.appendChild(sumComp);
      skel.appendChild(sumCard);

      const modCard = createEl('section', 'ag-st-card-panel ag-st-sec-models');
      modCard.style.setProperty('--st-skel-delay', '110ms');

      const modHead = createEl('div', 'ag-st-card-head');
      modHead.appendChild(createStatsBone('is-strong is-pill', '58px', '12px'));
      const modMeta = createEl('div', 'ag-st-card-meta');
      modMeta.appendChild(createStatsBone('is-soft is-pill', '44px', '10px'));
      modHead.appendChild(modMeta);
      modCard.appendChild(modHead);

      const modList = createEl('div', 'ag-st-model-list');
      const rowSpecs = [
        {
          nameW: '56%',
          nameMod: 'is-strong is-pill',
          fillW: '88%',
          fillMod: 'is-strong',
          valW: '46px',
          valMod: 'is-strong',
          costW: '60px',
          wave: 'M1,15 C14,14 22,10 32,11 C42,12 49,5 59,6'
        },
        {
          nameW: '62%',
          nameMod: 'is-strong is-pill',
          fillW: '52%',
          fillMod: '',
          valW: '42px',
          valMod: '',
          costW: '56px',
          wave: 'M1,14 C15,15 24,8 35,10 C45,12 51,7 59,9'
        },
        {
          nameW: '48%',
          nameMod: 'is-pill',
          fillW: '28%',
          fillMod: 'is-soft',
          valW: '38px',
          valMod: '',
          costW: '52px',
          wave: 'M1,16 C16,13 26,15 38,11 C47,9 53,12 59,10'
        },
        {
          nameW: '52%',
          nameMod: 'is-pill',
          fillW: '16%',
          fillMod: 'is-soft',
          valW: '34px',
          valMod: 'is-soft',
          costW: '48px',
          wave: 'M1,16 C18,16 28,13 40,14 C48,15 54,11 59,12'
        }
      ];
      for (let i = 0; i < rowSpecs.length; i++) {
        const rs = rowSpecs[i];
        const row = createEl('div', 'ag-st-model-row');

        const rank = createEl('span', 'ag-st-model-rank');
        rank.appendChild(createStatsBone('is-soft is-pill', '10px', '10px'));
        row.appendChild(rank);

        const main = createEl('span', 'ag-st-model-main');
        const head = createEl('span', 'ag-st-model-head');
        head.appendChild(createStatsBone(rs.nameMod, rs.nameW, '11px'));
        head.appendChild(createStatsBone('is-soft', '34px', '11px', '5px'));
        main.appendChild(head);

        const track = createEl('span', 'ag-st-model-track');
        const fill = createEl(
          'span',
          'ag-st-model-fill ag-st-stats-bone is-pill' + (rs.fillMod ? ' ' + rs.fillMod : '')
        );
        fill.style.width = rs.fillW;
        track.appendChild(fill);
        main.appendChild(track);
        row.appendChild(main);

        const spark = svgEl('svg', {
          class: 'ag-st-model-spark',
          viewBox: '0 0 60 20',
          preserveAspectRatio: 'none',
          'aria-hidden': 'true'
        });
        spark.appendChild(
          svgEl('path', {
            d: rs.wave + ' L59,19 L1,19 Z',
            fill: 'var(--st-stats-bone-soft)'
          })
        );
        spark.appendChild(
          svgEl('path', {
            d: rs.wave,
            fill: 'none',
            stroke: 'var(--st-stats-bone)',
            'stroke-width': '1.5',
            'stroke-linecap': 'round'
          })
        );
        row.appendChild(spark);

        const nums = createEl('span', 'ag-st-model-nums');
        nums.appendChild(createStatsBone(rs.valMod, rs.valW, '11px', '4px'));
        nums.appendChild(createStatsBone('is-soft', rs.costW, '8px', '4px'));
        row.appendChild(nums);

        modList.appendChild(row);
      }
      modCard.appendChild(modList);
      skel.appendChild(modCard);

      const chartCard = createEl('section', 'ag-st-card-panel ag-st-sec-chart');
      chartCard.style.setProperty('--st-skel-delay', '210ms');

      const legRow = createEl('div', 'ag-st-legend-row');
      const legList = createEl('div', 'ag-st-legend-list');
      const legSpecs = [
        { swMod: 'is-strong', w: '68px', mod: 'is-pill' },
        { swMod: 'is-strong', w: '74px', mod: 'is-pill' },
        { swMod: '', w: '62px', mod: 'is-soft is-pill' }
      ];
      for (let i = 0; i < legSpecs.length; i++) {
        const item = createEl('span', 'ag-st-legend-btn');
        item.appendChild(
          createEl('span', 'ag-st-swatch ag-st-stats-bone' + (legSpecs[i].swMod ? ' ' + legSpecs[i].swMod : ''))
        );
        item.appendChild(createStatsBone(legSpecs[i].mod, legSpecs[i].w, '10px'));
        legList.appendChild(item);
      }
      legRow.appendChild(legList);

      const chartMeta = createEl('div', 'ag-st-card-meta');
      const skelSeg = createEl('span', 'ag-st-skel-seg');
      skelSeg.appendChild(createEl('span', 'ag-st-skel-seg-pill'));
      skelSeg.appendChild(createStatsBone('is-soft is-pill', '34px', '9px'));
      chartMeta.appendChild(skelSeg);
      chartMeta.appendChild(createStatsBone('is-soft is-pill', '62px', '10px'));
      chartMeta.appendChild(createStatsBone('is-soft is-pill', '56px', '10px'));
      legRow.appendChild(chartMeta);
      chartCard.appendChild(legRow);

      const chartWrap = createEl('div', 'ag-st-chart-wrap');
      const guides = createEl('div', 'ag-st-skel-guides');
      for (let i = 0; i < 3; i++) {
        guides.appendChild(createEl('div', 'ag-st-skel-guide'));
      }
      chartWrap.appendChild(guides);

      const curveD =
        'M0,76 C70,74 115,62 175,64 C235,66 285,82 350,74 C415,66 465,18 525,22 C560,24 582,42 600,48';
      const chartSvg = svgEl('svg', {
        class: 'ag-st-skel-chart-svg',
        viewBox: '0 0 600 90',
        preserveAspectRatio: 'none',
        'aria-hidden': 'true'
      });
      chartSvg.appendChild(
        svgEl('path', {
          d: curveD + ' L600,90 L0,90 Z',
          fill: 'var(--st-stats-bone-soft)'
        })
      );
      chartSvg.appendChild(
        svgEl('path', {
          d: curveD,
          fill: 'none',
          stroke: 'var(--st-stats-bone-strong)',
          'stroke-width': '2',
          'stroke-linecap': 'round',
          'vector-effect': 'non-scaling-stroke'
        })
      );
      chartWrap.appendChild(chartSvg);

      const yTicks = createEl('div', 'ag-st-skel-y-ticks');
      const yWidths = ['26px', '22px', '22px', '14px'];
      for (let i = 0; i < yWidths.length; i++) {
        yTicks.appendChild(createStatsBone('is-soft is-pill', yWidths[i], '7px'));
      }
      chartWrap.appendChild(yTicks);

      const xTicks = createEl('div', 'ag-st-skel-x-ticks');
      for (let i = 0; i < 6; i++) {
        xTicks.appendChild(createStatsBone('is-soft is-pill', '26px', '7px'));
      }
      chartWrap.appendChild(xTicks);
      chartCard.appendChild(chartWrap);

      const insights = createEl('div', 'ag-st-insights');
      const insightSpecs = [
        ['44px', '88px'],
        ['52px', '78px'],
        ['46px', '74px']
      ];
      for (let i = 0; i < insightSpecs.length; i++) {
        const pill = createEl('div', 'ag-st-insight');
        pill.appendChild(createStatsBone('is-soft is-pill', insightSpecs[i][0], '9px'));
        pill.appendChild(createStatsBone('is-pill', insightSpecs[i][1], '10px'));
        insights.appendChild(pill);
      }
      chartCard.appendChild(insights);
      skel.appendChild(chartCard);

      const hmCard = createEl('section', 'ag-st-card-panel ag-st-sec-heatmap');
      hmCard.style.setProperty('--st-skel-delay', '310ms');

      const hmHead = createEl('div', 'ag-st-card-head');
      hmHead.appendChild(createStatsBone('is-strong is-pill', '58px', '12px'));
      const hmMeta = createEl('div', 'ag-st-card-meta');
      hmMeta.appendChild(createStatsBone('is-soft is-pill', '132px', '10px'));
      const hmLeg = createEl('span', 'ag-st-hm-legend');
      const swMods = ['is-soft', 'is-soft', '', '', 'is-strong'];
      for (let i = 0; i < swMods.length; i++) {
        hmLeg.appendChild(
          createEl('span', 'ag-st-hm-swatch ag-st-stats-bone' + (swMods[i] ? ' ' + swMods[i] : ''))
        );
      }
      hmMeta.appendChild(hmLeg);
      hmHead.appendChild(hmMeta);
      hmCard.appendChild(hmHead);

      const hmScroll = createEl('div', 'ag-st-hm-scroll');
      const hmWrap = createEl('div', 'ag-st-hm-wrap');
      const hmMonths = createEl('div', 'ag-st-hm-months');
      for (let m = 0; m < 12; m++) {
        hmMonths.appendChild(createStatsBone('is-soft is-pill', '20px', '7px'));
      }
      hmWrap.appendChild(hmMonths);

      const hmGrid = createEl('div', 'ag-st-hm-grid');
      for (let r = 0; r < 7; r++) {
        for (let c = 0; c < 36; c++) {
          let tone = '';
          if (c >= 31 && ((r + c) % 3 === 0 || (c >= 34 && r % 2 === 1))) {
            tone = ' is-hi';
          } else if (c >= 25 && (r * 3 + c) % 4 === 0) {
            tone = ' is-mid';
          }
          hmGrid.appendChild(createEl('div', 'ag-st-hm-cell' + tone));
        }
      }
      hmWrap.appendChild(hmGrid);
      hmScroll.appendChild(hmWrap);
      hmCard.appendChild(hmScroll);
      skel.appendChild(hmCard);

      return skel;
    }

    function mount(panelEl) {
      if (!panelEl || state.mounted) return;
      state.mounted = true;

      const root = createEl('div', 'ag-st-stats-stack');

      const errBanner = createEl('div', 'ag-st-notice is-err');
      errBanner.hidden = true;
      const errText = createEl('span', '', '');
      const retryBtn = createEl('button', 'ag-st-text-btn', '重试');
      retryBtn.type = 'button';
      retryBtn.addEventListener('click', () => loadStats(false));
      errBanner.appendChild(errText);
      errBanner.appendChild(retryBtn);
      root.appendChild(errBanner);
      ui.errBanner = errBanner;
      ui.errText = errText;

      const bar = createEl('div', 'ag-st-stats-bar');
      const leftGrp = createEl('div', 'ag-st-stats-bar-group');

      const periodSeg = createEl('div', 'ag-st-seg is-stats-seg');
      periodSeg.setAttribute('role', 'tablist');
      periodSeg.setAttribute('aria-label', '统计周期');
      const periods = [
        { k: 'today', l: '今日' },
        { k: '7d', l: '7 天' },
        { k: '30d', l: '30 天' },
        { k: 'all', l: '全部' }
      ];
      for (let i = 0; i < periods.length; i++) {
        const b = createEl('button', '', periods[i].l);
        b.type = 'button';
        b.setAttribute('data-p', periods[i].k);
        b.addEventListener('click', () => setPeriod(periods[i].k));
        periodSeg.appendChild(b);
      }
      leftGrp.appendChild(periodSeg);
      ui.periodSeg = periodSeg;

      const rangeBtn = createEl('button', 'ag-st-stats-btn');
      rangeBtn.type = 'button';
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
        const pb = createEl('button', 'ag-st-range-preset', pd.label);
        pb.type = 'button';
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
      const rangeCancel = createEl('button', 'ag-st-stats-btn', '重置');
      rangeCancel.type = 'button';
      rangeCancel.addEventListener('click', () => setPeriod('30d'));
      const rangeApply = createEl('button', 'ag-st-stats-btn is-primary', '应用');
      rangeApply.type = 'button';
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
      const retBtn = createEl('button', 'ag-st-stats-btn', '清除');
      retBtn.type = 'button';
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

      const refreshBtn = createEl('button', 'ag-st-stats-btn');
      refreshBtn.type = 'button';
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

      const summaryCard = createEl('section', 'ag-st-card-panel ag-st-sec-summary');
      const kpiGrid = createEl('div', 'ag-st-kpi-grid');
      kpiGrid.setAttribute('role', 'tablist');
      kpiGrid.setAttribute('aria-label', '统计指标');
      summaryCard.appendChild(kpiGrid);
      ui.kpiGrid = kpiGrid;

      const sumComp = createEl('div', 'ag-st-summary-comp');
      const cBar = createEl('div', 'ag-st-comp-bar');
      const cTiles = createEl('div', 'ag-st-comp-tiles');
      sumComp.appendChild(cBar);
      sumComp.appendChild(cTiles);
      summaryCard.appendChild(sumComp);
      ui.compBar = cBar;
      ui.compTiles = cTiles;
      content.appendChild(summaryCard);

      const modelCard = createEl('section', 'ag-st-card-panel ag-st-sec-models');
      const mHead = createEl('div', 'ag-st-card-head');
      mHead.appendChild(createEl('h2', 'ag-st-card-title', '模型消耗'));
      const mAside = createEl('div', 'ag-st-card-meta');
      mHead.appendChild(mAside);
      modelCard.appendChild(mHead);
      const mList = createEl('ol', 'ag-st-model-list');
      modelCard.appendChild(mList);
      ui.modelAside = mAside;
      ui.modelList = mList;
      content.appendChild(modelCard);

      const chartCard = createEl('section', 'ag-st-card-panel ag-st-sec-chart');
      const legRow = createEl('div', 'ag-st-legend-row');
      const legList = createEl('div', 'ag-st-legend-list');
      const chartMeta = createEl('div', 'ag-st-card-meta');

      const viewSeg = createEl('div', 'ag-st-seg is-stats-seg');
      const vModel = createEl('button', 'is-on', '按模型');
      vModel.type = 'button';
      vModel.setAttribute('data-v', 'model');
      vModel.addEventListener('click', () => { state.chartView = 'model'; render(); });
      const vType = createEl('button', '', '按构成');
      vType.type = 'button';
      vType.setAttribute('data-v', 'type');
      vType.addEventListener('click', () => { state.chartView = 'type'; render(); });
      viewSeg.appendChild(vModel);
      viewSeg.appendChild(vType);
      chartMeta.appendChild(viewSeg);
      ui.chartViewSeg = viewSeg;

      const zoomResetBtn = createEl('button', 'ag-st-stats-btn is-accent', '');
      zoomResetBtn.type = 'button';
      zoomResetBtn.style.height = '24px';
      zoomResetBtn.hidden = true;
      zoomResetBtn.addEventListener('click', () => { state.zoom = null; render(); });
      chartMeta.appendChild(zoomResetBtn);
      ui.zoomResetBtn = zoomResetBtn;

      const chartAvg = createEl('span');
      const chartPeak = createEl('span');
      chartMeta.appendChild(chartAvg);
      chartMeta.appendChild(chartPeak);
      ui.chartAvg = chartAvg;
      ui.chartPeak = chartPeak;

      legRow.appendChild(legList);
      legRow.appendChild(chartMeta);
      chartCard.appendChild(legRow);
      ui.legendList = legList;

      const chartWrap = createEl('div', 'ag-st-chart-wrap');
      chartCard.appendChild(chartWrap);
      ui.chartWrap = chartWrap;

      const insights = createEl('div', 'ag-st-insights');
      chartCard.appendChild(insights);
      ui.insightsEl = insights;
      content.appendChild(chartCard);

      const hmCard = createEl('section', 'ag-st-card-panel ag-st-sec-heatmap');
      const hmHead = createEl('div', 'ag-st-card-head');
      hmHead.appendChild(createEl('h2', 'ag-st-card-title', '活跃日历'));
      const hmStats = createEl('div', 'ag-st-card-meta');
      hmHead.appendChild(hmStats);
      hmCard.appendChild(hmHead);
      const hmScroll = createEl('div', 'ag-st-hm-scroll');
      hmCard.appendChild(hmScroll);
      ui.hmStats = hmStats;
      ui.hmScroll = hmScroll;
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
