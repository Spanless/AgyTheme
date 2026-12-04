  const TM_RING_R = 6;
  const TM_RING_C = 2 * Math.PI * TM_RING_R;

  function tmNum(v) {
    return typeof v === 'number' && isFinite(v) ? v : 0;
  }

  function tmEsc(s) {
    if (typeof escapeStatusHtml === 'function') return escapeStatusHtml(s);
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function tmTrim(fixed) {
    return fixed.indexOf('.') >= 0 ? fixed.replace(/\.?0+$/, '') : fixed;
  }

  const TM_INT_FMT =
    typeof Intl === 'object' && Intl && typeof Intl.NumberFormat === 'function'
      ? new Intl.NumberFormat('en-US')
      : null;

  function tmFmtInt(n) {
    const v = Math.round(tmNum(n));
    if (v > -1000 && v < 1000) return String(v);
    return TM_INT_FMT ? TM_INT_FMT.format(v) : v.toLocaleString('en-US');
  }

  function tmFmtTok(n) {
    const v = tmNum(n);
    if (v <= 0) return '0';
    if (v < 1000) return String(Math.round(v));
    if (v < 9950) return tmTrim((v / 1000).toFixed(1)) + '千';
    if (v < 999500) {
      const w = v / 10000;
      return tmTrim(w >= 100 ? String(Math.round(w)) : w.toFixed(1)) + '万';
    }
    if (v < 99950000) {
      const m = v / 1e6;
      return tmTrim(m >= 10 ? m.toFixed(1) : m.toFixed(2)) + '百万';
    }
    const y = v / 1e8;
    return tmTrim(y >= 10 ? y.toFixed(1) : y.toFixed(2)) + '亿';
  }

  function tmFmtSec(s) {
    const v = Math.max(0, tmNum(s));
    if (v < 10) return v.toFixed(1) + 's';
    if (v < 59.5) return Math.round(v) + 's';
    const total = Math.round(v);
    if (total < 3600) {
      const m = Math.floor(total / 60);
      const r = total % 60;
      return m + '分' + (r ? String(r).padStart(2, '0') + '秒' : '钟');
    }
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    return h + '小时' + (m ? String(m).padStart(2, '0') + '分' : '');
  }

  function tmFmtShortSec(s) {
    const v = Math.max(0, tmNum(s));
    if (v < 10) return v.toFixed(1) + 's';
    if (v < 59.5) return Math.round(v) + 's';
    const total = Math.round(v);
    if (total < 3600) {
      const m = Math.floor(total / 60);
      const r = total % 60;
      return m + 'm' + (r ? String(r).padStart(2, '0') + 's' : '');
    }
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    return h + 'h' + (m ? String(m).padStart(2, '0') + 'm' : '');
  }

  function tmFmtClock(s) {
    const total = Math.max(0, Math.floor(tmNum(s)));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const r = total % 60;
    const mm = String(m).padStart(2, '0');
    const ss = String(r).padStart(2, '0');
    return h > 0 ? h + ':' + mm + ':' + ss : mm + ':' + ss;
  }

  let _tmTodayStart = 0;
  let _tmTodayEnd = 0;
  let _tmTodayYear = 0;
  function tmEnsureTodayBounds() {
    const now = Date.now();
    if (now >= _tmTodayStart && now < _tmTodayEnd) return;
    const d = new Date(now);
    _tmTodayYear = d.getFullYear();
    _tmTodayStart = new Date(_tmTodayYear, d.getMonth(), d.getDate()).getTime();
    _tmTodayEnd = new Date(_tmTodayYear, d.getMonth(), d.getDate() + 1).getTime();
  }

  function tmPad2(x) {
    return x < 10 ? '0' + x : String(x);
  }

  function tmFmtTime(ms, sameDayAs) {
    const t = tmNum(ms);
    if (t <= 0) return '';
    tmEnsureTodayBounds();
    const d = new Date(t);
    const hm = tmPad2(d.getHours()) + ':' + tmPad2(d.getMinutes());
    const refMs = tmNum(sameDayAs);
    const isToday = t >= _tmTodayStart && t < _tmTodayEnd;
    if (refMs <= 0) {
      if (isToday) return hm + ':' + tmPad2(d.getSeconds());
    } else if (refMs >= _tmTodayStart && refMs < _tmTodayEnd) {
      if (isToday) return hm + ':' + tmPad2(d.getSeconds());
    } else {
      const rd = new Date(refMs);
      if (d.getFullYear() === rd.getFullYear() && d.getMonth() === rd.getMonth() && d.getDate() === rd.getDate()) {
        return hm;
      }
    }
    const md = d.getMonth() + 1 + '月' + d.getDate() + '日 ' + hm;
    return d.getFullYear() === _tmTodayYear ? md : d.getFullYear() + '年' + md;
  }

  function tmFmtPct(p) {
    const v = tmNum(p);
    if (v <= 0) return '0%';
    if (v < 10) return tmTrim(v.toFixed(1)) + '%';
    const r = Math.round(v);
    return (r >= 100 && v < 100 ? 99 : r) + '%';
  }

  function tmFmtTps(t) {
    const v = tmNum(t);
    if (v <= 0) return '0';
    return v < 10 ? tmTrim(v.toFixed(1)) : String(Math.round(v));
  }

  function tmUnitHtml(str) {
    return tmEsc(str).replace(/([^\d.,\s]+)/g, '<u>$1</u>');
  }

  function tmClamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function tmLevel(ctx) {
    const lv = ctx && ctx.level;
    return lv === 'warn' || lv === 'crit' || lv === 'compacted' ? lv : 'ok';
  }

  function tmLimitSrcText(src) {
    if (src === 'manual') return '手动设置';
    if (src === 'model') return '模型声明';
    return '默认值';
  }

  function tmIsSlowTtft(ttft, median) {
    const v = tmNum(ttft);
    const m = tmNum(median);
    return v >= 10 && m > 0 && v >= m * 3;
  }

  function tmCallE2eTps(c) {
    const dur = tmNum(c && c.dur);
    const out = tmNum(c && c.out);
    return dur > 0 && out > 0 ? out / dur : 0;
  }

  function tmCallFresh(c) {
    return Math.max(0, tmNum(c && c.in) + tmNum(c && c.cw));
  }

  function renderContextRing(ctx) {
    const c = ctx || {};
    const pct = tmClamp(tmNum(c.pct), 0, 100);
    const arc = pct > 0 ? Math.max((TM_RING_C * pct) / 100, 1.4) : 0;
    const state = c.compacting ? 'compacting' : '';
    return (
      '<svg class="ag-lm-ring" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" data-level="' +
      tmLevel(c) +
      '"' +
      (state ? ' data-state="' + state + '"' : '') +
      '><circle class="ag-lm-ring-trk" cx="8" cy="8" r="' +
      TM_RING_R +
      '"/><circle class="ag-lm-ring-arc" cx="8" cy="8" r="' +
      TM_RING_R +
      '" stroke-dasharray="' +
      arc.toFixed(2) +
      ' ' +
      TM_RING_C.toFixed(2) +
      '" transform="rotate(-90 8 8)"/></svg>'
    );
  }

  function tmPillItem(key, value, cls, shortKey) {
    return (
      '<span class="ag-lm-item' +
      (cls ? ' ' + cls : '') +
      '"><span class="ag-lm-k"' +
      (shortKey ? ' data-short="' + tmEsc(shortKey) + '"' : '') +
      '>' +
      key +
      '</span><span class="ag-lm-v">' +
      tmEsc(value) +
      '</span></span>'
    );
  }

  function renderPillMetrics(view, layout) {
    const v = view || {};
    const last = v.last || {};
    const sess = v.session || {};
    const sessionHit = v.cacheMode === 'session';
    const items = [
      tmPillItem('首字', tmFmtSec(last.ttft), 'ag-lm-ttft' + (tmIsSlowTtft(last.ttft, sess.ttftMed) ? ' is-slow' : '')),
      tmPillItem('吞吐', tmFmtTps(last.tps) + '/s', ''),
      tmPillItem(sessionHit ? '累计缓存读' : '缓存读', tmFmtPct(sessionHit ? sess.hit : last.hit), 'ag-lm-cache', '缓存')
    ];
    if (layout === 'detailed') items.push(tmPillItem('输出', tmFmtTok(last.out), 'ag-lm-opt'));
    return items.join('<span class="ag-lm-sep" aria-hidden="true"></span>');
  }

  function contextRingLabel(ctx) {
    const c = ctx || {};
    if (c.compacting) return '上下文：正在压缩';
    if (c.compacted) return '上下文：已压缩，下一次调用后刷新';
    return '上下文 ' + tmFmtPct(c.pct) + '（' + tmFmtTok(c.used) + ' / ' + tmFmtTok(c.limit) + '）';
  }

  function tmStackBar(parts, total, extraCls) {
    const sum = parts.reduce((a, p) => a + Math.max(0, tmNum(p[1])), 0);
    const denom = Math.max(sum, tmNum(total));
    let html = '<div class="ag-mp-bar' + (extraCls ? ' ' + extraCls : '') + '">';
    if (denom > 0) {
      for (let i = 0; i < parts.length; i++) {
        const val = Math.max(0, tmNum(parts[i][1]));
        if (val <= 0) continue;
        html += '<i class="' + parts[i][0] + '" style="width:' + ((val / denom) * 100).toFixed(2) + '%"></i>';
      }
    }
    return html + '</div>';
  }

  function tmWaterfallBar(last, cls) {
    const ttft = Math.max(0, tmNum(last && last.ttft));
    const gen = Math.max(0, tmNum(last && last.gen));
    const out = tmNum(last && last.out);
    const think = tmNum(last && last.think);
    const thinkShare = out > 0 ? tmClamp(think / out, 0, 1) : 0;
    const segs = [
      ['ag-c-wait', ttft],
      ['ag-c-think', gen * thinkShare],
      ['ag-c-resp', gen * (1 - thinkShare)]
    ];
    let html = '<div class="' + (cls || 'ag-mp-wf') + '">';
    for (let i = 0; i < segs.length; i++) {
      if (segs[i][1] <= 0) continue;
      html += '<i class="' + segs[i][0] + '" style="flex-grow:' + segs[i][1].toFixed(3) + '"></i>';
    }
    return html + '</div>';
  }

  function renderDetailPanel(view) {
    const v = view || {};
    const last = v.last || {};
    const sess = v.session || {};
    const slowTtft = tmIsSlowTtft(last.ttft, sess.ttftMed);
    const e2e = tmCallE2eTps(last);
    const footLeft =
      (sess.calls > 1 && sess.ttftMed > 0 ? '中位 ' + tmFmtSec(sess.ttftMed) : '首轮调用') +
      (e2e > 0 ? ' · 端到端 ' + tmFmtTps(e2e) + '/s' : '');

    return (
      '<div class="ag-mp ag-mp-mini" data-mode="detail" data-level="' +
      tmLevel(v.ctx) +
      '">' +
      '<div class="ag-mp-mini-hd"><span class="ag-mp-title">' +
      tmEsc(last.model || '模型调用') +
      '</span><span class="ag-tt-live-chip"></span></div>' +
      '<div class="ag-tt-wait-note"></div>' +
      '<div class="ag-mp-grid3">' +
      '<div class="ag-mp-cell' +
      (slowTtft ? ' is-slow' : '') +
      '"><div class="ag-mp-ck">首字</div><div class="ag-mp-cv">' +
      tmUnitHtml(tmFmtSec(last.ttft)) +
      '</div></div>' +
      '<div class="ag-mp-cell"><div class="ag-mp-ck">吞吐</div><div class="ag-mp-cv">' +
      tmUnitHtml(tmFmtTps(last.tps) + '/s') +
      '</div></div>' +
      '<div class="ag-mp-cell"><div class="ag-mp-ck">缓存读</div><div class="ag-mp-cv">' +
      tmUnitHtml(tmFmtPct(last.hit)) +
      '</div></div>' +
      '</div>' +
      tmWaterfallBar(last, 'ag-mp-wf') +
      '<div class="ag-mp-mini-foot"><span>' +
      tmEsc(footLeft) +
      '</span><button type="button" class="ag-mp-open" data-ag-open-dock="timeline">详情 ↗</button></div>' +
      '</div>'
    );
  }

  function tmCompactOutlook(ctx) {
    const c = ctx || {};
    if (c.compacting) return '正在压缩上下文…';
    if (c.compacted) return c.summaryKb > 0 ? '摘要 ' + c.summaryKb + ' KB · 下步刷新' : '已压缩 · 下步刷新';
    if (c.growthN >= 3 && c.growth > 0) {
      if (c.callsLeft > 999 || c.callsLeft < 0) return '↗ +' + tmFmtTok(c.growth) + '/步';
      return '↗ +' + tmFmtTok(c.growth) + '/步 · 约 ' + tmFmtInt(c.callsLeft) + ' 步';
    }
    return '余 ' + tmFmtTok(c.remain);
  }

  function renderContextPanel(view) {
    const v = view || {};
    const ctx = v.ctx || {};
    const level = tmLevel(ctx);
    const limit = tmNum(ctx.limit);
    const heroLeft = ctx.compacted
      ? '<div class="ag-cp-big is-compacted">已压缩</div>'
      : '<div class="ag-cp-big">' + tmUnitHtml(tmFmtPct(ctx.pct)) + '</div>';
    const heroRight =
      '<div class="ag-cp-used"><b>' +
      tmUnitHtml(tmFmtTok(ctx.used)) +
      '</b> / ' +
      tmUnitHtml(tmFmtTok(limit)) +
      '</div>';
    const marks =
      limit > 0
        ? '<i class="ag-cp-mark" style="left:75%"></i><i class="ag-cp-mark" style="left:90%"></i>'
        : '';

    return (
      '<div class="ag-mp ag-mp-mini ag-cp" data-mode="ctx" data-level="' +
      level +
      '">' +
      '<div class="ag-tt-wait-note"></div>' +
      '<div class="ag-cp-hero">' +
      heroLeft +
      heroRight +
      '</div>' +
      '<div class="ag-cp-barwrap">' +
      tmStackBar(
        ctx.compacted ? [['ag-c-compacted', ctx.used]] : [['ag-c-cache', ctx.cached], ['ag-c-fresh', ctx.fresh]],
        limit,
        'ag-cp-bar'
      ) +
      marks +
      '</div>' +
      '<div class="ag-mp-mini-foot"><span>' +
      tmEsc(tmCompactOutlook(ctx)) +
      '</span><button type="button" class="ag-mp-open" data-ag-open-dock="ctx">详情 ↗</button></div>' +
      '</div>'
    );
  }
