  var ensureMetricsPill;
  var checkRouteAndMountMetrics;
  if (typeof IS_SWARM_PLUGIN_FRAME === 'undefined' || !IS_SWARM_PLUGIN_FRAME) {
  try {
    for (const staleId of [
      'ag-live-metrics-pill',
      'ag-side-metrics-pill',
      'ag-floating-metrics-pill',
      'ag-live-metrics-tooltip'
    ]) {
      const staleEl = document.getElementById(staleId);
      if (staleEl) staleEl.remove();
    }
    document.querySelectorAll('.ag-live-metrics-pill').forEach((el) => el.remove());
    document.querySelectorAll('[data-ag-row-mode]').forEach((el) => el.removeAttribute('data-ag-row-mode'));
    if (window.__ag_pane_states && typeof window.__ag_pane_states === 'object') {
      for (const k of Object.keys(window.__ag_pane_states)) {
        const ps = window.__ag_pane_states[k];
        if (ps && ps.ro) {
          try { ps.ro.disconnect(); } catch (e) {}
        }
        if (ps && ps.roRaf && typeof cancelAnimationFrame === 'function') {
          try { cancelAnimationFrame(ps.roRaf); } catch (e) {}
        }
      }
    }
    if (window.__ag_pane_route_observer) {
      try { window.__ag_pane_route_observer.disconnect(); } catch (e) {}
      window.__ag_pane_route_observer = null;
    }
    if (window.__ag_pane_route_raf && typeof cancelAnimationFrame === 'function') {
      try { cancelAnimationFrame(window.__ag_pane_route_raf); } catch (e) {}
      window.__ag_pane_route_raf = null;
    }
  } catch (e) {}

  const AG_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const metricsByCid = (window.__ag_metrics_by_cid =
    window.__ag_metrics_by_cid && typeof window.__ag_metrics_by_cid === 'object' ? window.__ag_metrics_by_cid : {});
  const paneStates = (window.__ag_pane_states = {});

  function getOrCreatePaneState(key) {
    if (!paneStates[key]) {
      paneStates[key] = {
        cid: '',
        pillId: '',
        pillEl: null,
        inputBox: null,
        waitTracker: null,
        rowMode: '',
        layoutSig: '',
        toolbarDirty: true,
        toolbarMetrics: null,
        fitSig: '',
        fitWidths: null,
        ro: null,
        roObserved: null,
        roObservedLeft: null,
        roObservedRight: null,
        roRaf: 0,
        lastSnap: null
      };
    }
    return paneStates[key];
  }

  function storeMetricsPayload(cid, payload) {
    if (!cid || !payload) return;
    if (Object.prototype.hasOwnProperty.call(metricsByCid, cid)) {
      delete metricsByCid[cid];
    }
    metricsByCid[cid] = payload;
    const keys = Object.keys(metricsByCid);
    if (keys.length > 12) {
      delete metricsByCid[keys[0]];
    }
  }

  function sanitizePaneToken(raw) {
    return String(raw || '')
      .trim()
      .replace(/[^0-9a-zA-Z_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);
  }

  function parseRouteCascadeInfo() {
    const ids = [];
    let focused = '';
    let hasRouteSegment = false;
    let explicitNewFocused = false;
    try {
      const loc = window.location;
      const pathStr = String(loc && loc.pathname ? loc.pathname : '');
      const searchStr = String(loc && loc.search ? loc.search : '');
      let params = null;
      if (searchStr && typeof URLSearchParams === 'function') {
        try { params = new URLSearchParams(searchStr); } catch (e) {}
      }
      let hasNewToken = false;
      const pushPart = (raw) => {
        const part = String(raw || '').trim();
        if (!part) return;
        if (part === '_new') {
          hasNewToken = true;
          return;
        }
        if (AG_UUID_RE.test(part) || /^[0-9a-zA-Z_-]{8,}$/.test(part)) {
          if (!ids.includes(part)) ids.push(part);
        }
      };
      const mRoute = pathStr.match(/\/c\/([^/?#]+)/i);
      if (mRoute && mRoute[1]) {
        hasRouteSegment = true;
        let decoded = mRoute[1];
        try { decoded = decodeURIComponent(mRoute[1]); } catch (e) {}
        decoded.split(/[\s+]+/).forEach(pushPart);
      }
      if (!hasRouteSegment && ids.length === 0 && params) {
        const qCid = params.get('cascadeId') || '';
        if (qCid) qCid.split(/[\s+]+/).forEach(pushPart);
      }
      const qFocused = params ? String(params.get('focused') || '').trim() : '';
      if (qFocused === '_new') {
        explicitNewFocused = true;
      } else if (qFocused && ids.includes(qFocused)) {
        focused = qFocused;
      } else if (ids.length > 0) {
        focused = ids[0];
      } else if (hasNewToken) {
        explicitNewFocused = true;
      }
    } catch (e) {}
    return { ids, focused, hasRouteSegment, explicitNewFocused };
  }

  function extractCascadeId() {
    try {
      const routeInfo = parseRouteCascadeInfo();
      if (routeInfo.focused) return routeInfo.focused;
      if (routeInfo.explicitNewFocused) return '';
      const views = document.querySelectorAll('[data-testid="conversation-view"][data-cascade-id]');
      let fallbackViewCid = '';
      for (let i = 0; i < views.length; i++) {
        const v = views[i];
        const viewCid = String(v.getAttribute('data-cascade-id') || '').trim();
        if (!AG_UUID_RE.test(viewCid)) continue;
        if (!fallbackViewCid) fallbackViewCid = viewCid;
        const paneEl = v.closest ? v.closest('[data-pane-id]') : null;
        if (paneEl && !paneEl.hasAttribute('data-pane-unfocused')) {
          return viewCid;
        }
      }
      if (fallbackViewCid) return fallbackViewCid;
      if (
        !routeInfo.hasRouteSegment &&
        !document.querySelector('[data-testid="home-greeting"], [data-testid="home-splash-content"]')
      ) {
        const selRow = document.querySelector('[data-testid="conversation-row-sidebar"][data-selected="true"]');
        const selCid = selRow ? selRow.getAttribute('data-cascade-id') || '' : '';
        if (selCid) return selCid;
      }
    } catch (e) {}
    return '';
  }

  function extractViewCascadeId(el, boundaryEl) {
    try {
      if (!el) return '';
      const readValid = (node, attr) => {
        if (!node || !node.getAttribute) return '';
        const v = String(node.getAttribute(attr) || '').trim();
        return AG_UUID_RE.test(v) ? v : '';
      };
      const convView = el.closest ? el.closest('[data-testid="conversation-view"]') : null;
      if (convView && (!boundaryEl || boundaryEl.contains(convView))) {
        const v1 = readValid(convView, 'data-cascade-id') || readValid(convView, 'data-quotable-pane-cascade-id');
        if (v1) return v1;
      }
      const quotable = el.closest ? el.closest('[data-quotable-pane-cascade-id]') : null;
      if (quotable && (!boundaryEl || boundaryEl.contains(quotable))) {
        const v2 = readValid(quotable, 'data-quotable-pane-cascade-id');
        if (v2) return v2;
      }
      const directCid = el.closest ? el.closest('[data-cascade-id]') : null;
      if (directCid && (!boundaryEl || boundaryEl.contains(directCid))) {
        const tid = directCid.getAttribute ? directCid.getAttribute('data-testid') || '' : '';
        if (tid !== 'conversation-row-sidebar' && tid !== 'conversation-row-history') {
          const v3 = readValid(directCid, 'data-cascade-id');
          if (v3) return v3;
        }
      }
      if (boundaryEl && boundaryEl.querySelector) {
        const innerView = boundaryEl.querySelector('[data-testid="conversation-view"][data-cascade-id]');
        const v4 = readValid(innerView, 'data-cascade-id');
        if (v4) return v4;
        const innerQuotable = boundaryEl.querySelector('[data-quotable-pane-cascade-id]');
        const v5 = readValid(innerQuotable, 'data-quotable-pane-cascade-id');
        if (v5) return v5;
      }
    } catch (e) {}
    return '';
  }

  function extractFiberCascadeId(inputBox) {
    try {
      if (!inputBox || typeof getReactFiber !== 'function') return '';
      let cur = getReactFiber(inputBox);
      for (let i = 0; i < 36 && cur; i++, cur = cur.return) {
        const props = cur.memoizedProps;
        if (!props || typeof props !== 'object') continue;
        const direct = props.conversationId || props.cascadeId;
        if (typeof direct === 'string') {
          const trimmed = direct.trim();
          if (AG_UUID_RE.test(trimmed)) return trimmed;
        }
        const val = props.value;
        const asp =
          val &&
          ((val.cascadeContext && val.cascadeContext.state && val.cascadeContext.state.agentStateProvider) ||
            val.agentStateProvider);
        if (asp && typeof asp.getState === 'function') {
          const st = asp.getState();
          const cid = st && st.conversationId ? String(st.conversationId).trim() : '';
          if (AG_UUID_RE.test(cid)) return cid;
        }
      }
    } catch (e) {}
    return '';
  }

  function extractSideCascadeId(sideContent) {
    try {
      if (!sideContent) return '';
      const convEl = sideContent.querySelector('[data-testid="side-question-tab-conversation"][data-cascade-id]');
      const attrCid = convEl ? String(convEl.getAttribute('data-cascade-id') || '').trim() : '';
      if (AG_UUID_RE.test(attrCid)) return attrCid;
    } catch (e) {}
    return '';
  }

  function inspectFloatingComposerHost(box) {
    const floatingHost = box && box.closest ? box.closest('[data-testid="aux-pane-floating-composer"]') : null;
    if (!floatingHost) return null;
    if (floatingHost.getAttribute('data-mode') !== 'expanded') {
      return { host: floatingHost, usable: false };
    }
    const presence = floatingHost.closest
      ? floatingHost.closest('[data-testid="aux-pane-floating-composer-presence"]')
      : null;
    if (presence && presence.getAttribute('data-visible') === 'false') {
      return { host: floatingHost, usable: false };
    }
    return { host: floatingHost, usable: true };
  }

  function isPaneBoxUnfocused(box, tilingPane) {
    const paneWrapper = box && box.closest ? box.closest('[data-pane-id]') : null;
    return Boolean(
      (paneWrapper && paneWrapper.hasAttribute && paneWrapper.hasAttribute('data-pane-unfocused')) ||
        (tilingPane && tilingPane.hasAttribute && tilingPane.hasAttribute('data-pane-unfocused'))
    );
  }

  function discoverConversationPanes(preMainCid) {
    const panes = [];
    try {
      const boxes = document.querySelectorAll('[id="' + SELECTORS.inputBoxId + '"]');
      const mainBoxes = [];
      const sideBoxes = [];
      const floatingBoxes = [];
      for (let i = 0; i < boxes.length; i++) {
        const box = boxes[i];
        if (box.closest && box.closest('[data-testid="subagent-tab-composer"]')) {
          continue;
        }
        const sideContent = box.closest ? box.closest('[data-testid="side-question-tab-content"]') : null;
        const inSide = Boolean(
          sideContent || (box.closest && box.closest('[data-testid="side-question-tab-composer"]'))
        );
        if (inSide) {
          sideBoxes.push(box);
          continue;
        }
        const floatingHost = box.closest ? box.closest('[data-testid="aux-pane-floating-composer"]') : null;
        if (floatingHost) {
          floatingBoxes.push(box);
          continue;
        }
        if (box.closest && box.closest('[data-side-panel-composer]')) {
          continue;
        }
        mainBoxes.push(box);
      }

      const routeInfo = parseRouteCascadeInfo();
      const usedKeys = new Set();
      let hasAnyUnfocusedAttr = false;
      for (let i = 0; i < mainBoxes.length; i++) {
        const tp = mainBoxes[i].closest ? mainBoxes[i].closest('[data-tiling-pane]') : null;
        if (isPaneBoxUnfocused(mainBoxes[i], tp)) {
          hasAnyUnfocusedAttr = true;
          break;
        }
      }

      let focusedMainCid = '';
      for (let i = 0; i < mainBoxes.length; i++) {
        const box = mainBoxes[i];
        const tilingPane = box.closest ? box.closest('[data-tiling-pane]') : null;
        const paneWrapper = box.closest ? box.closest('[data-pane-id]') : null;
        const convView = box.closest ? box.closest('[data-testid="conversation-view"]') : null;
        const isTiled = Boolean(tilingPane);
        const isSingleNonTiled = !isTiled && mainBoxes.length === 1;

        let cid = extractViewCascadeId(box, tilingPane || convView || null);
        if (!cid && isSingleNonTiled) {
          cid = typeof preMainCid === 'string' ? preMainCid : extractCascadeId();
        }

        let paneKey;
        let pillId;
        if (i === 0) {
          paneKey = 'main';
          pillId = 'ag-live-metrics-pill';
        } else {
          const rawPaneId =
            (tilingPane && tilingPane.getAttribute('data-pane-id')) ||
            (paneWrapper && paneWrapper.getAttribute('data-pane-id')) ||
            '';
          const safeId = sanitizePaneToken(rawPaneId) || String(i);
          paneKey = 'tile-' + safeId;
          pillId = 'ag-tile-metrics-pill-' + safeId;
          if (usedKeys.has(paneKey)) {
            paneKey = 'tile-' + safeId + '-' + i;
            pillId = 'ag-tile-metrics-pill-' + safeId + '-' + i;
          }
        }
        usedKeys.add(paneKey);

        const isFocused = hasAnyUnfocusedAttr
          ? !isPaneBoxUnfocused(box, tilingPane)
          : Boolean((routeInfo.focused && cid && cid === routeInfo.focused) || mainBoxes.length === 1);
        if (isFocused && cid && !focusedMainCid) {
          focusedMainCid = cid;
        }

        panes.push({
          key: paneKey,
          pillId,
          inputBox: box,
          container: convView || tilingPane || document,
          cid,
          kind: isTiled ? 'tile' : 'main',
          focused: isFocused
        });
      }

      if (sideBoxes.length > 0) {
        const box = sideBoxes[0];
        const sideContent = box.closest ? box.closest('[data-testid="side-question-tab-content"]') : null;
        panes.push({
          key: 'side',
          pillId: 'ag-side-metrics-pill',
          inputBox: box,
          container: sideContent || box.parentElement || document,
          cid: extractSideCascadeId(sideContent),
          kind: 'side',
          focused: false
        });
      }

      for (let i = 0; i < floatingBoxes.length; i++) {
        const box = floatingBoxes[i];
        const info = inspectFloatingComposerHost(box);
        if (!info || !info.usable) continue;
        // Skip cleanly when hideModelSelector is true (no toolbar context / model-selector-trigger).
        if (!findInputToolbarContext(box)) continue;
        const floatingCid =
          extractViewCascadeId(box, info.host) ||
          extractFiberCascadeId(box) ||
          focusedMainCid ||
          (typeof preMainCid === 'string' && preMainCid ? preMainCid : extractCascadeId());
        if (!floatingCid) continue;
        panes.push({
          key: 'floating',
          pillId: 'ag-floating-metrics-pill',
          inputBox: box,
          container: info.host,
          cid: floatingCid,
          kind: 'floating',
          focused: false
        });
        break;
      }
    } catch (e) {}
    return panes;
  }

  function resolvePrimaryCascadeId(panes, fallbackCid) {
    if (Array.isArray(panes) && panes.length > 0) {
      let mainPane = null;
      let focusedPane = null;
      let firstWithCid = null;
      let floatingPane = null;
      for (let i = 0; i < panes.length; i++) {
        const p = panes[i];
        if (!p || p.kind === 'side') continue;
        if (p.kind === 'floating') {
          if (!floatingPane) floatingPane = p;
          continue;
        }
        if (p.key === 'main') mainPane = p;
        if (p.focused && !focusedPane) focusedPane = p;
        if (p.cid && !firstWithCid) firstWithCid = p;
      }
      if (focusedPane && focusedPane.cid) return focusedPane.cid;
      if (mainPane && mainPane.cid) return mainPane.cid;
      if (firstWithCid && firstWithCid.cid) return firstWithCid.cid;
      if (floatingPane && floatingPane.cid) return floatingPane.cid;
      if (mainPane || focusedPane) return '';
    }
    return typeof fallbackCid === 'string' ? fallbackCid : extractCascadeId();
  }

  function getPaneByKey(paneKey) {
    const panes = discoverConversationPanes();
    for (let i = 0; i < panes.length; i++) {
      if (panes[i].key === paneKey) return panes[i];
    }
    return null;
  }

  function getWatchedCascadeIds(preMainCid, prePanes) {
    const out = [];
    const add = (id) => {
      const s = String(id || '').trim();
      if (AG_UUID_RE.test(s) && !out.includes(s)) out.push(s);
    };
    const panes = Array.isArray(prePanes) ? prePanes : discoverConversationPanes(preMainCid);
    const primaryCid = resolvePrimaryCascadeId(panes, typeof preMainCid === 'string' ? preMainCid : undefined);
    add(primaryCid);
    for (let i = 0; i < panes.length; i++) {
      add(panes[i].cid);
    }
    const routeInfo = parseRouteCascadeInfo();
    add(routeInfo.focused);
    for (let i = 0; i < routeInfo.ids.length; i++) {
      add(routeInfo.ids[i]);
    }
    try {
      document.querySelectorAll('[data-testid="conversation-view"][data-cascade-id]').forEach((el) => {
        add(el.getAttribute('data-cascade-id'));
      });
      document.querySelectorAll('[data-quotable-pane-cascade-id]').forEach((el) => {
        add(el.getAttribute('data-quotable-pane-cascade-id'));
      });
      document.querySelectorAll('[data-testid="side-question-tab-content"]').forEach((sc) => {
        add(extractSideCascadeId(sc));
      });
    } catch (e) {}
    return out;
  }

  window.__ag_get_watched_cascade_ids = getWatchedCascadeIds;

  const TT_SHOW_DELAY_MS = 85;
  const TT_HIDE_DELAY_MS = 180;
  const PILL_FIT_LEVELS = ['full', 'short', 'units', 'min'];
  const PILL_MEASURE_HOST_ID = 'ag-pill-measure-host';

  function normalizePillShapeText(raw, stripTags) {
    const s = String(raw || '');
    if (!s) return '';
    let out = '';
    let inTag = false;
    for (let i = 0; i < s.length; i++) {
      const ch = s.charCodeAt(i);
      if (stripTags) {
        if (ch === 60) {
          inTag = true;
          continue;
        }
        if (inTag) {
          if (ch === 62) inTag = false;
          continue;
        }
      }
      out += ch >= 48 && ch <= 57 ? '0' : s[i];
    }
    return out;
  }

  function getPillParts(pill) {
    let body = pill.__agBodyEl;
    if (!body || body.isConnected === false) {
      body = pill.querySelector('.ag-lm-body');
      pill.__agBodyEl = body || null;
    }
    let state = pill.__agStateEl;
    if (!state || state.isConnected === false) {
      state = pill.querySelector('.ag-lm-state');
      pill.__agStateEl = state || null;
    }
    return { body, state };
  }

  // Digits share identical glyph width under tabular-nums; collapse digits to avoid re-measuring on every streaming tick.
  function readPillShapeSig(pill) {
    const { body: bodyEl, state: stateEl } = getPillParts(pill);
    const bodyRaw = bodyEl ? bodyEl.__agShapeRaw || bodyEl.__agRaw || bodyEl.textContent : '';
    const stateRaw = stateEl ? stateEl.textContent : '';
    if (
      pill.__agLastShapeBody === bodyRaw &&
      pill.__agLastShapeState === stateRaw &&
      pill.__agLastShapeObj
    ) {
      return pill.__agLastShapeObj;
    }
    const bodyShape =
      bodyEl && bodyEl.__agShapeNormSrc === bodyRaw && bodyEl.__agShapeNorm !== undefined
        ? bodyEl.__agShapeNorm
        : normalizePillShapeText(bodyRaw, !(bodyEl && bodyEl.__agShapeNoTags));
    if (bodyEl) {
      bodyEl.__agShapeNormSrc = bodyRaw;
      bodyEl.__agShapeNorm = bodyShape;
    }
    const stateShape = normalizePillShapeText(stateRaw, false);
    const res = {
      sig: bodyShape + '|' + stateShape,
      hasVisibleContent: Boolean(bodyRaw || stateRaw)
    };
    pill.__agLastShapeBody = bodyRaw;
    pill.__agLastShapeState = stateRaw;
    pill.__agLastShapeObj = res;
    return res;
  }

  function ensurePillMeasureHost() {
    if (!document.body) return null;
    let host = document.getElementById(PILL_MEASURE_HOST_ID);
    if (!host) {
      host = document.createElement('div');
      host.id = PILL_MEASURE_HOST_ID;
      host.setAttribute('aria-hidden', 'true');
      host.setAttribute('data-ag-probe', '1');
      host.style.cssText =
        'position:fixed !important;left:-10000px !important;top:0 !important;width:1200px !important;height:48px !important;' +
        'overflow:hidden !important;visibility:hidden !important;pointer-events:none !important;contain:strict !important;';
      document.body.appendChild(host);
    }
    return host;
  }

  function measurePillFitWidths(pill) {
    const host = ensurePillMeasureHost();
    if (!host) return null;
    const probes = [];
    try {
      for (let i = 0; i < PILL_FIT_LEVELS.length; i++) {
        const lv = PILL_FIT_LEVELS[i];
        const probe = pill.cloneNode(true);
        probe.removeAttribute('id');
        const innerId = probe.querySelector && probe.querySelector('[id]');
        if (innerId) innerId.removeAttribute('id');
        // Strip row-mode so bottom-mode's full-width CSS cannot poison intrinsic width measurement.
        probe.removeAttribute('data-ag-row-mode');
        probe.setAttribute('aria-hidden', 'true');
        probe.setAttribute('data-ag-probe', '1');
        probe.setAttribute('data-ag-fit', lv);
        probe.style.cssText =
          'position:absolute !important;left:0 !important;top:0 !important;display:inline-flex !important;' +
          'visibility:hidden !important;pointer-events:none !important;width:auto !important;' +
          'min-width:0 !important;max-width:none !important;flex:none !important;margin:0 !important;';
        host.appendChild(probe);
        probes.push(probe);
      }
      const widths = {};
      for (let i = 0; i < PILL_FIT_LEVELS.length; i++) {
        widths[PILL_FIT_LEVELS[i]] = Math.ceil(probes[i].getBoundingClientRect().width || 0);
      }
      return widths;
    } finally {
      for (let i = 0; i < probes.length; i++) {
        probes[i].remove();
      }
    }
  }

  function getTelemetryLayout() {
    return boot && boot.telemetryLayout === 'detailed' ? 'detailed' : 'compact';
  }

  function payloadView(m) {
    return m && m.hasData && m.view && typeof m.view === 'object' ? m.view : null;
  }

  function metricsTooltipEl() {
    return document.getElementById('ag-live-metrics-tooltip');
  }

  function isMetricsTooltipOpen(tt) {
    return Boolean(tt && tt.getAttribute('data-visible') === '1');
  }

  function clearMetricsTooltipTimers() {
    if (window.__ag_tt_show_timer) {
      clearTimeout(window.__ag_tt_show_timer);
      window.__ag_tt_show_timer = null;
    }
    window.__ag_tt_pending_pane = '';
    if (window.__ag_tt_hide_timer) {
      clearTimeout(window.__ag_tt_hide_timer);
      window.__ag_tt_hide_timer = null;
    }
  }

  function pillAnchorEl(pill) {
    return pill.querySelector('.ag-live-metrics-text') || pill;
  }

  function positionMetricsTooltip(pill, tt, inputBox) {
    if (!pill || !tt) return;
    try {
      const anchor = pillAnchorEl(pill);
      const rect = anchor.getBoundingClientRect();
      const pillRect = pill.getBoundingClientRect();
      const box = inputBox || pill.closest('[id="' + SELECTORS.inputBoxId + '"]') || document.getElementById(SELECTORS.inputBoxId);
      const boxRect = box ? box.getBoundingClientRect() : null;
      const hasPillRect = pillRect.height > 0;
      const anchorTop = hasPillRect ? pillRect.top : boxRect ? boxRect.top : 0;
      const anchorBottom = hasPillRect ? pillRect.bottom : boxRect ? boxRect.bottom : anchorTop;
      const anchorX = rect.width > 0 ? rect.left + rect.width / 2 : boxRect ? boxRect.left + boxRect.width / 2 : 0;
      const ttW = tt.offsetWidth || 244;
      const mini = tt.querySelector ? tt.querySelector('.ag-mp-mini') : null;
      const ttH = Math.max(tt.offsetHeight || 0, mini ? (mini.scrollHeight || 0) + 2 : 0) || 160;
      const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
      const vh = window.innerHeight || document.documentElement.clientHeight || 800;
      const spaceAbove = Math.max(0, Math.round(anchorTop - 21));
      const spaceBelow = Math.max(0, Math.round(vh - anchorBottom - 21));
      const placeBelow = (spaceAbove < ttH || spaceAbove < 160) && spaceBelow > spaceAbove;
      const left = Math.max(12, Math.min(Math.round(anchorX - ttW / 2), vw - ttW - 12));
      tt.style.setProperty('--ag-tt-arrow-x', Math.max(16, Math.min(ttW - 16, Math.round(anchorX - left))) + 'px');
      tt.style.left = left + 'px';
      if (placeBelow) {
        tt.setAttribute('data-ag-placement', 'below');
        tt.style.setProperty('--ag-tt-max-h', Math.max(80, spaceBelow) + 'px');
        tt.style.bottom = 'auto';
        tt.style.top = Math.max(12, Math.round(anchorBottom + 9)) + 'px';
      } else {
        tt.removeAttribute('data-ag-placement');
        tt.style.setProperty('--ag-tt-max-h', Math.max(80, spaceAbove) + 'px');
        tt.style.top = 'auto';
        tt.style.bottom = Math.max(12, Math.round(vh - anchorTop + 9)) + 'px';
      }
    } catch (e) {}
  }

  function syncTooltipLiveOverlay(tt, snap, ownerPill, ownerBox) {
    if (!tt || !snap) return;
    const chipEl = tt.querySelector('.ag-tt-live-chip');
    if (chipEl) {
      if (chipEl.textContent !== snap.chipText) chipEl.textContent = snap.chipText;
      const targetChipClass = 'ag-tt-live-chip' + (snap.chipClass ? ' ' + snap.chipClass : '');
      if (chipEl.className !== targetChipClass) chipEl.className = targetChipClass;
    }
    const noteEl = tt.querySelector('.ag-tt-wait-note');
    if (noteEl) {
      const targetNoteClass = 'ag-tt-wait-note' + (snap.noteClass ? ' ' + snap.noteClass : '');
      if (noteEl.className !== targetNoteClass) noteEl.className = targetNoteClass;
      if (noteEl.getAttribute('data-ag-note-html') !== snap.noteHtml) {
        noteEl.setAttribute('data-ag-note-html', snap.noteHtml);
        noteEl.innerHTML = snap.noteHtml;
        if (ownerPill && isMetricsTooltipOpen(tt)) {
          positionMetricsTooltip(ownerPill, tt, ownerBox);
        }
      }
    }
  }

  function ensureMetricsTooltipEl() {
    let tt = metricsTooltipEl();
    if (!tt && document.body) {
      tt = document.createElement('div');
      tt.id = 'ag-live-metrics-tooltip';
      tt.className = 'no-focus-agent-input';
      tt.setAttribute('data-mode', 'detail');
      document.body.appendChild(tt);
      tt.addEventListener('mouseenter', () => {
        if (window.__ag_tt_hide_timer) {
          clearTimeout(window.__ag_tt_hide_timer);
          window.__ag_tt_hide_timer = null;
        }
      });
      tt.addEventListener('mouseleave', () => {
        scheduleHideMetricsTooltip();
      });
    }
    return tt;
  }

  function renderMetricsTooltipContent(tt, view) {
    const html = renderDetailPanel(view);
    if (tt.__agRaw === html) return false;
    tt.__agRaw = html;
    tt.innerHTML = html;
    return true;
  }

  function hydrateTooltipForPane(paneKey, prePane) {
    const tt = ensureMetricsTooltipEl();
    if (!tt) return null;
    const pane = prePane !== undefined ? prePane : getPaneByKey(paneKey);
    if (!pane && paneKey !== 'main') return null;
    const cid = pane ? pane.cid : extractCascadeId();
    const view = payloadView(cid ? metricsByCid[cid] : null);
    if (!view) return null;
    if (tt.getAttribute('data-mode') !== 'detail') {
      tt.setAttribute('data-mode', 'detail');
    }
    window.__ag_tt_owner_pane = paneKey;
    tt.setAttribute('data-ag-owner-pane', paneKey);
    tt.__agView = view;
    renderMetricsTooltipContent(tt, view);
    const ps = paneStates[paneKey];
    if (ps && ps.lastSnap) syncTooltipLiveOverlay(tt, ps.lastSnap, null, null);
    const pillId = pane ? pane.pillId : ps && ps.pillId ? ps.pillId : 'ag-live-metrics-pill';
    const pill = document.getElementById(pillId);
    return { tt, pane, pill };
  }

  function markOpenZone(paneKey, open) {
    document.querySelectorAll('.ag-live-metrics-pill').forEach((p) => {
      const want = open && p.getAttribute('data-ag-pane') === paneKey ? 'detail' : '';
      if ((p.getAttribute('data-ag-open') || '') === want) return;
      if (want) p.setAttribute('data-ag-open', want);
      else p.removeAttribute('data-ag-open');
    });
  }

  let ttRepositionRaf = 0;
  let ttRepositionBound = false;

  function _syncOpenTooltipPosition() {
    ttRepositionRaf = 0;
    const tt = metricsTooltipEl();
    if (!tt || !isMetricsTooltipOpen(tt)) {
      unbindTooltipRepositionListeners();
      return;
    }
    const paneKey = window.__ag_tt_owner_pane || 'main';
    const pane = getPaneByKey(paneKey);
    const ps = paneStates[paneKey];
    const pillId = pane ? pane.pillId : ps && ps.pillId ? ps.pillId : paneKey === 'main' ? 'ag-live-metrics-pill' : '';
    const pill = pillId ? document.getElementById(pillId) : null;
    if (
      !pane ||
      !pill ||
      pill.isConnected === false ||
      pill.style.display === 'none' ||
      (pane.inputBox && pane.inputBox.closest && pane.inputBox.closest('[data-split-overlaid="true"]'))
    ) {
      hideMetricsTooltip();
      return;
    }
    const pr = pill.getBoundingClientRect ? pill.getBoundingClientRect() : null;
    const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
    const vh = window.innerHeight || document.documentElement.clientHeight || 800;
    if (!pr || pr.width <= 0 || pr.height <= 0 || pr.bottom < 0 || pr.top > vh || pr.right < 0 || pr.left > vw) {
      hideMetricsTooltip();
      return;
    }
    positionMetricsTooltip(pill, tt, pane ? pane.inputBox : null);
  }

  function _scheduleTooltipReposition(e) {
    const tt = metricsTooltipEl();
    if (!tt || !isMetricsTooltipOpen(tt)) {
      unbindTooltipRepositionListeners();
      return;
    }
    if (e && e.type === 'scroll' && e.target && e.target.nodeType === 1 && tt.contains(e.target)) return;
    if (ttRepositionRaf) return;
    if (typeof requestAnimationFrame === 'function') {
      ttRepositionRaf = requestAnimationFrame(_syncOpenTooltipPosition);
    } else {
      _syncOpenTooltipPosition();
    }
  }

  function bindTooltipRepositionListeners() {
    if (ttRepositionBound) return;
    ttRepositionBound = true;
    window.addEventListener('resize', _scheduleTooltipReposition, { passive: true });
    window.addEventListener('scroll', _scheduleTooltipReposition, { capture: true, passive: true });
  }

  function unbindTooltipRepositionListeners() {
    if (ttRepositionRaf && typeof cancelAnimationFrame === 'function') {
      try { cancelAnimationFrame(ttRepositionRaf); } catch (e) {}
      ttRepositionRaf = 0;
    }
    if (!ttRepositionBound) return;
    ttRepositionBound = false;
    window.removeEventListener('resize', _scheduleTooltipReposition);
    window.removeEventListener('scroll', _scheduleTooltipReposition, true);
  }

  function showMetricsTooltip(paneKey, pin) {
    const pane = getPaneByKey(paneKey);
    if (
      pane &&
      pane.inputBox &&
      (pane.inputBox.isConnected === false ||
        (pane.inputBox.closest && pane.inputBox.closest('[data-split-overlaid="true"]')))
    ) {
      return false;
    }
    const res = hydrateTooltipForPane(paneKey, pane);
    if (!res) return false;
    window.__ag_tt_pinned = Boolean(pin);
    if (pin) res.tt.setAttribute('data-pinned', '1');
    else res.tt.removeAttribute('data-pinned');
    if (res.pill) positionMetricsTooltip(res.pill, res.tt, res.pane ? res.pane.inputBox : null);
    res.tt.setAttribute('data-visible', '1');
    bindTooltipRepositionListeners();
    markOpenZone(paneKey, true);
    return true;
  }

  function hideMetricsTooltip() {
    clearMetricsTooltipTimers();
    unbindTooltipRepositionListeners();
    window.__ag_tt_pinned = false;
    const tt = metricsTooltipEl();
    if (tt) {
      tt.removeAttribute('data-visible');
      tt.removeAttribute('data-pinned');
    }
    markOpenZone('', false);
  }

  function scheduleShowMetricsTooltip(paneKey) {
    if (window.__ag_tt_hide_timer) {
      clearTimeout(window.__ag_tt_hide_timer);
      window.__ag_tt_hide_timer = null;
    }
    if (window.__ag_tt_pinned) return;
    if (window.__ag_tt_show_timer) {
      clearTimeout(window.__ag_tt_show_timer);
      window.__ag_tt_show_timer = null;
    }
    window.__ag_tt_pending_pane = paneKey;
    if (isMetricsTooltipOpen(metricsTooltipEl()) && (window.__ag_tt_owner_pane || 'main') === paneKey) {
      window.__ag_tt_pending_pane = '';
      showMetricsTooltip(paneKey, false);
      return;
    }
    window.__ag_tt_show_timer = setTimeout(() => {
      window.__ag_tt_show_timer = null;
      window.__ag_tt_pending_pane = '';
      if (!window.__ag_tt_pinned) showMetricsTooltip(paneKey, false);
    }, TT_SHOW_DELAY_MS);
  }

  function scheduleHideMetricsTooltip() {
    if (window.__ag_tt_show_timer) {
      clearTimeout(window.__ag_tt_show_timer);
      window.__ag_tt_show_timer = null;
    }
    window.__ag_tt_pending_pane = '';
    if (window.__ag_tt_pinned) return;
    if (window.__ag_tt_hide_timer) clearTimeout(window.__ag_tt_hide_timer);
    window.__ag_tt_hide_timer = setTimeout(() => {
      window.__ag_tt_hide_timer = null;
      if (!window.__ag_tt_pinned) hideMetricsTooltip();
    }, TT_HIDE_DELAY_MS);
  }

  const SIDE_PANE = Boolean(boot && boot.sidePane === true);
  const PANE_FRAME_SELECTOR = 'iframe[src^="plugin://agytheme--agytheme-"]';
  const DOCK_KEY_MODE = 'ag_telemetry_dock_mode';
  const DOCK_KEY_SCOPE = 'ag_telemetry_dock_scope';

  const nativePane = {
    prefsCache: null,
    sent: new WeakMap(),
    ready: new WeakSet()
  };

  function dockStorageGet(key) {
    try {
      return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
    } catch (e) {
      return null;
    }
  }

  function normDockBarMode(val) {
    return val === 'hit' || val === 'ctx' || val === 'dur' || val === 'out' ? val : 'hit';
  }

  function dockStorageSet(key, val) {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(key, String(val));
    } catch (e) {}
    if (nativePane.prefsCache) {
      if (key === DOCK_KEY_MODE) {
        nativePane.prefsCache.barMode = normDockBarMode(val);
      } else if (key === DOCK_KEY_SCOPE) {
        nativePane.prefsCache.distScope = val === 'turn' ? 'turn' : 'session';
      }
    }
  }

  function panePrefs() {
    if (nativePane.prefsCache) {
      return { barMode: nativePane.prefsCache.barMode, distScope: nativePane.prefsCache.distScope };
    }
    const mode = dockStorageGet(DOCK_KEY_MODE);
    const prefs = {
      barMode: normDockBarMode(mode),
      distScope: dockStorageGet(DOCK_KEY_SCOPE) === 'turn' ? 'turn' : 'session'
    };
    nativePane.prefsCache = prefs;
    return { barMode: prefs.barMode, distScope: prefs.distScope };
  }

  function hostThemeMode() {
    return detectHostThemeMode({ preferAgAttr: true });
  }

  function paneFrames() {
    const out = [];
    try {
      document.querySelectorAll(PANE_FRAME_SELECTOR).forEach((f) => {
        let cid = '';
        try {
          cid = new URL(f.src).searchParams.get('conversationId') || '';
        } catch (e) {}
        if (f.contentWindow) out.push({ win: f.contentWindow, cid });
      });
    } catch (e) {}
    return out;
  }

  function snapForCid(cid) {
    let floatingFallback = null;
    for (const k of Object.keys(paneStates)) {
      const ps = paneStates[k];
      if (ps && ps.cid === cid && ps.lastSnap) {
        const s = ps.lastSnap;
        const out = {
          visualState: s.visualState,
          isExecuting: Boolean(s.isExecuting),
          chipText: s.chipText || '',
          noteHtml: s.noteHtml || '',
          noteClass: s.noteClass || ''
        };
        if (k === 'floating') {
          if (!floatingFallback) floatingFallback = out;
          continue;
        }
        return out;
      }
    }
    return floatingFallback;
  }

  function postPaneState(frame, force) {
    const shown = frame.cid;
    const snap = snapForCid(shown);
    const theme = hostThemeMode();
    const prefs = panePrefs();
    const sig =
      shown +
      '|' +
      theme +
      '|' +
      prefs.barMode +
      '|' +
      prefs.distScope +
      '|' +
      (snap
        ? snap.visualState + '|' + (snap.isExecuting ? '1' : '0') + '|' + snap.chipText + '|' + snap.noteClass + '|' + snap.noteHtml
        : '');
    if (!force && nativePane.sent.get(frame.win) === sig) return;
    nativePane.sent.set(frame.win, sig);
    const msg = { type: 'agytheme:state', cid: shown, snap, theme, prefs };
    try {
      frame.win.postMessage(msg, '*');
    } catch (e) {}
  }

  function postPaneStates(force) {
    if (!SIDE_PANE) return;
    const frames = paneFrames();
    for (let i = 0; i < frames.length; i++) postPaneState(frames[i], force);
  }

  const _onPaneMessage = (e) => {
    const d = e && e.data;
    if (!d || typeof d !== 'object' || typeof d.type !== 'string' || d.type.indexOf('agytheme:') !== 0) return;
    const frame = paneFrames().find((f) => f.win === e.source);
    if (!frame) return;
    if (d.type === 'agytheme:ready') {
      nativePane.ready.add(frame.win);
      postPaneState(frame, true);
    } else if (d.type === 'agytheme:hb') {
      window.__ag_last_daemon_hb = Date.now();
    } else if (d.type === 'agytheme:prefs') {
      if (d.barMode === 'hit' || d.barMode === 'ctx' || d.barMode === 'dur' || d.barMode === 'out') dockStorageSet(DOCK_KEY_MODE, d.barMode);
      if (d.distScope === 'turn' || d.distScope === 'session') dockStorageSet(DOCK_KEY_SCOPE, d.distScope);
    }
  };

  function setPillContent(pill, bodyHtml, level) {
    const { body } = getPillParts(pill);
    if (body && body.__agRaw !== bodyHtml) {
      body.__agRaw = bodyHtml;
      body.__agShapeRaw = bodyHtml;
      body.__agShapeNoTags = false;
      body.__agStructKey = '';
      body.__agValEls = null;
      body.__agTtftEl = null;
      body.innerHTML = bodyHtml;
    }
    if (pill.getAttribute('data-level') !== level) pill.setAttribute('data-level', level);
  }

  function patchPillInPlace(pill, view, layout) {
    const { body } = getPillParts(pill);
    if (!body) return false;
    const last = view.last || {};
    const sess = view.session || {};
    const ctx = view.ctx || {};
    const sessionHit = view.cacheMode === 'session';
    const isDetailed = layout === 'detailed';
    const structKey = layout + '|' + (sessionHit ? '1' : '0');
    const v0 = tmFmtSec(last.ttft);
    const v1 = tmFmtTps(last.tps) + '/s';
    const v2 = tmFmtPct(sessionHit ? sess.hit : last.hit);
    const v3 = isDetailed ? tmFmtTok(last.out) : '';
    const isSlow = tmIsSlowTtft(last.ttft, sess.ttftMed);
    const shapeRaw = '首字' + v0 + '吞吐' + v1 + (sessionHit ? '累计缓存读' : '缓存读') + v2 + (isDetailed ? '输出' + v3 : '');
    const level = tmLevel(ctx);

    let patchedBody = false;
    if (body.__agStructKey === structKey && body.__agValEls && body.__agValEls.length === (isDetailed ? 4 : 3)) {
      const els = body.__agValEls;
      if (els[0].isConnected !== false) {
        if (els[0].textContent !== v0) els[0].textContent = v0;
        if (els[1].textContent !== v1) els[1].textContent = v1;
        if (els[2].textContent !== v2) els[2].textContent = v2;
        if (isDetailed && els[3].textContent !== v3) els[3].textContent = v3;
        if (body.__agTtftEl && body.__agTtftEl.classList) {
          body.__agTtftEl.classList.toggle('is-slow', isSlow);
        }
        body.__agShapeRaw = shapeRaw;
        body.__agShapeNoTags = true;
        body.__agRaw = '';
        patchedBody = true;
      }
    }
    if (!patchedBody) {
      const bodyHtml = renderPillMetrics(view, layout);
      if (body.__agRaw !== bodyHtml) {
        body.__agRaw = bodyHtml;
        body.innerHTML = bodyHtml;
      }
      body.__agShapeRaw = shapeRaw;
      body.__agShapeNoTags = true;
      const valEls = typeof body.querySelectorAll === 'function' ? body.querySelectorAll('.ag-lm-v') : null;
      if (valEls && valEls.length === (isDetailed ? 4 : 3)) {
        body.__agStructKey = structKey;
        body.__agValEls = valEls;
        body.__agTtftEl = body.querySelector ? body.querySelector('.ag-lm-ttft') : null;
      } else {
        body.__agStructKey = '';
        body.__agValEls = null;
        body.__agTtftEl = null;
      }
    }

    if (pill.getAttribute('data-level') !== level) pill.setAttribute('data-level', level);
    return true;
  }

  function paintPill(pill, m, fallbackLabel) {
    const view = payloadView(m);
    if (view) {
      const layout = getTelemetryLayout();
      const rawSig = m && typeof m.sig === 'string' ? m.sig : '';
      const paintSig = rawSig ? 'v|' + rawSig + '|' + layout : '';
      if (paintSig && pill.__agPaintSig === paintSig && pill.hasAttribute('data-ag-has-data')) {
        return true;
      }
      if (!patchPillInPlace(pill, view, layout)) {
        const ctx = view.ctx || {};
        setPillContent(pill, renderPillMetrics(view, layout), tmLevel(ctx));
      }
      pill.__agPaintSig = paintSig;
      if (!pill.hasAttribute('data-ag-has-data')) pill.setAttribute('data-ag-has-data', '1');
      return true;
    }
    const emptySig = 'e|' + (fallbackLabel || '');
    if (pill.__agPaintSig === emptySig && !pill.hasAttribute('data-ag-has-data')) {
      return false;
    }
    const statusHtml = fallbackLabel ? '<span class="ag-lm-status">' + escapeStatusHtml(fallbackLabel) + '</span>' : '';
    setPillContent(pill, statusHtml, 'ok');
    pill.__agPaintSig = emptySig;
    if (pill.hasAttribute('data-ag-has-data')) pill.removeAttribute('data-ag-has-data');
    return false;
  }

  function findInputToolbarContext(inputBox) {
    if (!inputBox) return null;
    const modelTrigger = inputBox.querySelector('[data-testid="model-selector-trigger"]');
    if (!modelTrigger) return null;
    const isOurs = (el) => !!el && (el.classList.contains('ag-live-metrics-pill') || el.hasAttribute('data-ag-probe'));
    const groupsOf = (row) => {
      const kids = Array.prototype.filter.call(row.children, (el) => !isOurs(el));
      if (kids.length < 2) return null;
      const leftGroup = kids[0];
      const rightGroup = kids[kids.length - 1];
      if (!leftGroup.contains(modelTrigger)) return null;
      return { row, leftGroup, rightGroup };
    };

    const footer = modelTrigger.closest('.agy-composer-footer');
    if (footer && inputBox.contains(footer)) {
      const ctx = groupsOf(footer);
      if (ctx) return ctx;
    }
    let row = modelTrigger.parentElement;
    for (let i = 0; i < 8 && row && row !== inputBox; i++, row = row.parentElement) {
      const cs = getComputedStyle(row);
      if (!/flex/.test(cs.display) || /column/.test(cs.flexDirection)) continue;
      const ctx = groupsOf(row);
      if (ctx) return ctx;
    }
    return null;
  }

  function ensureMetricsPillForPane(pane, forceLayout = false, resetHysteresis = false) {
    if (!pane || !pane.inputBox) return null;
    const { key: paneKey, pillId, inputBox, cid } = pane;
    const ctx = findInputToolbarContext(inputBox);
    if (!ctx) return null;
    const { row, leftGroup, rightGroup } = ctx;
    const ps = getOrCreatePaneState(paneKey);
    ps.pillId = pillId;
    ps.inputBox = inputBox;

    let pill = document.getElementById(pillId);
    if (!pill) {
      pill = document.createElement('div');
      pill.id = pillId;
      pill.className = 'ag-live-metrics-pill';
      pill.setAttribute('data-ag-pane', paneKey);
      const textSpanId = paneKey === 'main' ? ' id="ag-live-metrics-text"' : '';
      pill.innerHTML =
        '<span' +
        textSpanId +
        ' class="ag-live-metrics-text" data-ag-zone="detail"><span class="ag-lm-state"></span><span class="ag-lm-body"></span></span>';
      paintPill(pill, cid ? metricsByCid[cid] : null, '');

      const onEnter = () => {
        const curKey = pill.getAttribute('data-ag-pane') || paneKey;
        const tt = metricsTooltipEl();
        const ownOpen = isMetricsTooltipOpen(tt) && (window.__ag_tt_owner_pane || 'main') === curKey;
        if (ownOpen) {
          if (window.__ag_tt_hide_timer) {
            clearTimeout(window.__ag_tt_hide_timer);
            window.__ag_tt_hide_timer = null;
          }
          return;
        }
        if (window.__ag_tt_show_timer && window.__ag_tt_pending_pane === curKey) return;
        window.__ag_tt_pending_pane = curKey;
        scheduleShowMetricsTooltip(curKey);
      };
      pill.addEventListener('mouseenter', onEnter);

      pill.addEventListener('mouseleave', () => {
        scheduleHideMetricsTooltip();
      });

      pill.addEventListener('click', (e) => {
        e.stopPropagation();
        clearMetricsTooltipTimers();
        const curKey = pill.getAttribute('data-ag-pane') || paneKey;
        const tt = metricsTooltipEl();
        const isOwnPinned =
          window.__ag_tt_pinned &&
          isMetricsTooltipOpen(tt) &&
          (window.__ag_tt_owner_pane || 'main') === curKey;
        if (isOwnPinned) {
          hideMetricsTooltip();
        } else {
          showMetricsTooltip(curKey, true);
        }
      });
    } else {
      if (pill.getAttribute('data-ag-pane') !== paneKey) {
        pill.setAttribute('data-ag-pane', paneKey);
      }
      if (pill.isConnected && !inputBox.contains(pill)) {
        ps.toolbarDirty = true;
        ps.layoutSig = '';
      }
    }
    ps.pillEl = pill;
    const prevObserved = ps.roObserved;
    const prevParent = pill.parentElement;

    const needReobserve =
      ps.roObserved !== row || ps.roObservedLeft !== leftGroup || ps.roObservedRight !== rightGroup;
    const needToolbarMeasure = forceLayout || resetHysteresis || needReobserve || ps.toolbarDirty !== false || !ps.toolbarMetrics;
    if (needToolbarMeasure) {
      const rw = Math.round(row.getBoundingClientRect().width || 0);
      const measureIntrinsicWidth = (el, depth) => {
        if (!el || el === pill) return 0;
        let cs = null;
        try { cs = getComputedStyle(el); } catch (e) {}
        if (cs && cs.display === 'none') return 0;
        const kids = el.children;
        const grows = cs && (parseFloat(cs.flexGrow || '0') || 0) > 0;
        // Unwrap flex-growing containers so expanded empty space is not miscounted as occupied toolbar width.
        if (depth < 4 && (depth === 0 || grows) && kids && kids.length > 0) {
          let w = 0;
          let visible = 0;
          for (let i = 0; i < kids.length; i++) {
            const ch = kids[i];
            if (ch === pill) continue;
            const cw = measureIntrinsicWidth(ch, depth + 1);
            if (cw > 0) {
              w += cw;
              visible++;
            }
          }
          if (cs) {
            const gap = parseFloat(cs.columnGap || cs.gap || '0') || 0;
            const pad = (parseFloat(cs.paddingLeft || '0') || 0) + (parseFloat(cs.paddingRight || '0') || 0);
            if (visible > 1 && gap > 0) w += Math.ceil(gap * (visible - 1));
            if (pad > 0) w += Math.ceil(pad);
          }
          return w;
        }
        return Math.ceil((el.getBoundingClientRect && el.getBoundingClientRect().width) || 0);
      };
      ps.toolbarMetrics = {
        rowWidth: rw,
        leftUsed: measureIntrinsicWidth(leftGroup, 0),
        rightUsed: measureIntrinsicWidth(rightGroup, 0)
      };
      ps.toolbarDirty = false;
    }
    const rowWidth = ps.toolbarMetrics.rowWidth;
    const leftUsed = ps.toolbarMetrics.leftUsed;
    const rightUsed = ps.toolbarMetrics.rightUsed;
    if (resetHysteresis) ps.rowMode = '';
    const prevMode = ps.rowMode || '';

    const { sig: contentSig, hasVisibleContent } = readPillShapeSig(pill);
    if (forceLayout || ps.fitSig !== contentSig || !ps.fitWidths) {
      const measured = measurePillFitWidths(pill);
      if (measured) {
        ps.fitWidths = measured;
        const minW = measured[PILL_FIT_LEVELS[PILL_FIT_LEVELS.length - 1]] || 0;
        ps.fitSig = !hasVisibleContent || minW > 0 ? contentSig : '';
      }
    }
    const avail = rowWidth - leftUsed - rightUsed - 24;
    const curIdx = prevMode === 'bottom' ? PILL_FIT_LEVELS.length : PILL_FIT_LEVELS.indexOf(prevMode);
    let mode = 'bottom';
    if (rowWidth <= 0 || !ps.fitWidths || !row.parentElement) {
      mode = 'full';
    } else {
      for (let i = 0; i < PILL_FIT_LEVELS.length; i++) {
        const slack = curIdx >= 0 && i < curIdx ? 16 : 0;
        if (ps.fitWidths[PILL_FIT_LEVELS[i]] + slack <= avail) {
          mode = PILL_FIT_LEVELS[i];
          break;
        }
      }
    }
    const below = mode === 'bottom';
    let fit = mode;
    if (below) {
      fit = PILL_FIT_LEVELS[PILL_FIT_LEVELS.length - 1];
      for (const lv of PILL_FIT_LEVELS) {
        if (ps.fitWidths[lv] <= rowWidth - 16) {
          fit = lv;
          break;
        }
      }
    }
    const rowMode = below ? 'bottom' : 'middle';
    const sig = mode + ':' + fit + ':' + Math.round(rowWidth / 8) + ':' + Math.round(avail / 8);
    const rowAttrMismatch = below ? row.hasAttribute('data-ag-row-mode') : row.getAttribute('data-ag-row-mode') !== 'middle';
    const pillAttrMismatch = pill.getAttribute('data-ag-row-mode') !== rowMode || pill.getAttribute('data-ag-fit') !== fit;

    if (forceLayout || ps.layoutSig !== sig || rowAttrMismatch || pillAttrMismatch || !pill.isConnected || !inputBox.contains(pill)) {
      ps.rowMode = mode;
      ps.layoutSig = sig;
      inputBox.querySelectorAll('[data-ag-row-mode]').forEach((el) => {
        if (el !== pill && (below || el !== row)) el.removeAttribute('data-ag-row-mode');
      });
      if (!below) row.setAttribute('data-ag-row-mode', 'middle');
      pill.setAttribute('data-ag-row-mode', rowMode);
      pill.setAttribute('data-ag-fit', fit);
    }
    if (below) {
      if (pill.parentElement !== row.parentElement || row.nextElementSibling !== pill) {
        row.parentElement.insertBefore(pill, row.nextSibling);
      }
    } else if (pill.parentElement !== row || pill.nextElementSibling !== rightGroup) {
      row.insertBefore(pill, rightGroup);
    }
    if (prevObserved && prevObserved !== row) {
      clearRowModeIfEmpty(prevObserved);
    }
    if (prevParent && prevParent !== row && prevParent !== prevObserved) {
      clearRowModeIfEmpty(prevParent);
    }

    if (needReobserve && typeof ResizeObserver !== 'undefined') {
      if (ps.ro) {
        try { ps.ro.disconnect(); } catch (e) {}
      }
      if (ps.roRaf && typeof cancelAnimationFrame === 'function') {
        try { cancelAnimationFrame(ps.roRaf); } catch (e) {}
        ps.roRaf = 0;
      }
      ps.roObserved = row;
      ps.roObservedLeft = leftGroup;
      ps.roObservedRight = rightGroup;
      const lastWidths = typeof WeakMap === 'function' ? new WeakMap() : null;
      const runRelayout = () => {
        ps.roRaf = 0;
        ps.toolbarDirty = true;
        const curPane = getPaneByKey(paneKey);
        if (!curPane || curPane.inputBox !== inputBox) return;
        const p = document.getElementById(pillId);
        if (!p || p.style.display === 'none' || !inputBox.contains(p)) return;
        ensureMetricsPillForPane(curPane, false, false);
        const tt = metricsTooltipEl();
        if (tt && isMetricsTooltipOpen(tt) && (window.__ag_tt_owner_pane || 'main') === paneKey) {
          positionMetricsTooltip(p, tt, curPane.inputBox);
        }
      };
      ps.ro = new ResizeObserver((entries) => {
        // Ignore pure vertical height changes (e.g. multi-line typing in composer) unless width changed.
        if (lastWidths && Array.isArray(entries) && entries.length > 0) {
          let widthChanged = false;
          for (let i = 0; i < entries.length; i++) {
            const ent = entries[i];
            if (!ent || !ent.target) continue;
            const w = ent.contentRect ? Math.round(ent.contentRect.width) : -1;
            if (w < 0) {
              widthChanged = true;
              break;
            }
            const prevW = lastWidths.get(ent.target);
            if (prevW !== w) {
              lastWidths.set(ent.target, w);
              if (prevW !== undefined) {
                widthChanged = true;
              } else if (ent.target === row && ps.toolbarMetrics && Math.abs(w - ps.toolbarMetrics.rowWidth) > 1) {
                widthChanged = true;
              }
            }
          }
          if (!widthChanged) {
            const tt = metricsTooltipEl();
            if (tt && isMetricsTooltipOpen(tt) && (window.__ag_tt_owner_pane || 'main') === paneKey) {
              const p = document.getElementById(pillId);
              if (p) positionMetricsTooltip(p, tt, inputBox);
            }
            return;
          }
        }
        ps.toolbarDirty = true;
        if (typeof requestAnimationFrame === 'function') {
          if (ps.roRaf) return;
          ps.roRaf = requestAnimationFrame(runRelayout);
        } else {
          runRelayout();
        }
      });
      try { ps.ro.observe(inputBox); } catch (e) {}
      try { ps.ro.observe(row); } catch (e) {}
      try { ps.ro.observe(leftGroup); } catch (e) {}
      try { ps.ro.observe(rightGroup); } catch (e) {}
    }

    return pill;
  }

  function clearRowModeIfEmpty(el) {
    if (!el || !el.hasAttribute || !el.hasAttribute('data-ag-row-mode')) return;
    if (!el.querySelector || !el.querySelector('.ag-live-metrics-pill')) {
      try { el.removeAttribute('data-ag-row-mode'); } catch (e) {}
    }
  }

  function clearTooltipIfOwnedBy(paneKey, clearContent) {
    if ((window.__ag_tt_owner_pane || '') === paneKey) {
      hideMetricsTooltip();
      if (clearContent) {
        const tt = metricsTooltipEl();
        if (tt) {
          tt.__agRaw = '';
          tt.__agView = null;
          tt.innerHTML = '';
        }
      }
    } else if ((window.__ag_tt_pending_pane || '') === paneKey) {
      if (window.__ag_tt_show_timer) {
        clearTimeout(window.__ag_tt_show_timer);
        window.__ag_tt_show_timer = null;
      }
      window.__ag_tt_pending_pane = '';
    }
  }

  function teardownPaneState(ps) {
    if (!ps) return;
    if (ps.pillId) {
      const byId = document.getElementById(ps.pillId);
      if (byId) {
        const parent = byId.parentElement;
        try { byId.remove(); } catch (e) {}
        clearRowModeIfEmpty(parent);
      }
    }
    if (ps.pillEl && ps.pillEl.isConnected) {
      const parent = ps.pillEl.parentElement;
      try { ps.pillEl.remove(); } catch (e) {}
      clearRowModeIfEmpty(parent);
    }
    clearRowModeIfEmpty(ps.roObserved);
    if (ps.ro) {
      try { ps.ro.disconnect(); } catch (e) {}
      ps.ro = null;
    }
    ps.roObserved = null;
    ps.roObservedLeft = null;
    ps.roObservedRight = null;
    ps.pillEl = null;
    ps.pillId = '';
    ps.inputBox = null;
    if (ps.roRaf && typeof cancelAnimationFrame === 'function') {
      try { cancelAnimationFrame(ps.roRaf); } catch (e) {}
      ps.roRaf = 0;
    }
    ps.cid = '';
    ps.waitTracker = null;
    ps.lastSnap = null;
    ps.layoutSig = '';
    ps.rowMode = '';
    ps.toolbarDirty = true;
    ps.toolbarMetrics = null;
    ps.fitSig = '';
    ps.fitWidths = null;
  }

  function pruneStalePills(activePanes) {
    const activeKeys = new Set();
    const activePillIds = new Set();
    const activeBoxByPillId = new Map();
    for (let i = 0; i < activePanes.length; i++) {
      const pane = activePanes[i];
      activeKeys.add(pane.key);
      activePillIds.add(pane.pillId);
      activeBoxByPillId.set(pane.pillId, pane.inputBox);
      const ps = paneStates[pane.key];
      if (ps && ps.inputBox && ps.inputBox !== pane.inputBox) {
        teardownPaneState(ps);
        clearTooltipIfOwnedBy(pane.key, true);
      }
    }

    const trackedKeys = Object.keys(paneStates);
    for (let i = 0; i < trackedKeys.length; i++) {
      const k = trackedKeys[i];
      if (activeKeys.has(k)) continue;
      teardownPaneState(paneStates[k]);
      delete paneStates[k];
      clearTooltipIfOwnedBy(k, true);
    }

    for (const knownId of ['ag-live-metrics-pill', 'ag-side-metrics-pill', 'ag-floating-metrics-pill']) {
      const stale = document.getElementById(knownId);
      if (!stale) continue;
      const expectedBox = activeBoxByPillId.get(knownId);
      if (expectedBox && expectedBox.contains(stale)) continue;
      const parent = stale.parentElement;
      try { stale.remove(); } catch (e) {}
      clearRowModeIfEmpty(parent);
    }

    try {
      document.querySelectorAll('.ag-live-metrics-pill').forEach((el) => {
        if (el.getAttribute('data-ag-probe') === '1') return;
        const expectedBox = el.id ? activeBoxByPillId.get(el.id) : null;
        if (el.id && activePillIds.has(el.id) && expectedBox && expectedBox.contains(el)) return;
        const parent = el.parentElement;
        try { el.remove(); } catch (e) {}
        clearRowModeIfEmpty(parent);
      });
    } catch (e) {}

    if (window.__ag_tt_owner_pane && !activeKeys.has(window.__ag_tt_owner_pane)) {
      hideMetricsTooltip();
    }
  }

  ensureMetricsPill = function ensureMetricsPill(forceLayout = false, resetHysteresis = false) {
    const panes = discoverConversationPanes();
    pruneStalePills(panes);
    let mainPill = null;
    for (let i = 0; i < panes.length; i++) {
      const pill = ensureMetricsPillForPane(panes[i], forceLayout, resetHysteresis);
      if (panes[i].key === 'main') mainPill = pill;
    }
    return mainPill;
  }

  function applyPendingWaitVisualsForPane(pane, now, paintedCid, preLive) {
    const { key: paneKey, pillId, inputBox, container, cid: curCid } = pane;
    const ps = getOrCreatePaneState(paneKey);
    if (ps.inputBox && ps.inputBox !== inputBox) {
      teardownPaneState(ps);
      clearTooltipIfOwnedBy(paneKey, true);
    }
    const m = curCid && metricsByCid[curCid] ? metricsByCid[curCid] : null;
    const st = m && m.status ? m.status : null;
    const live =
      preLive !== undefined
        ? preLive
        : typeof readLiveCascadeRuntimeState === 'function'
        ? readLiveCascadeRuntimeState(curCid, inputBox, container)
        : null;

    if (ps.cid && ps.cid !== curCid) {
      ps.layoutSig = '';
      ps.fitSig = '';
      ps.fitWidths = null;
      ps.rowMode = '';
      clearTooltipIfOwnedBy(paneKey, true);
    }
    ps.cid = curCid;
    ps.pillId = pillId;
    ps.inputBox = inputBox;
    const activity = deriveActivity({ st, live });
    const liveMatched = Boolean(live && live.matched);
    const liveProgressLen = liveMatched ? Number(live.activeProgressLen) || 0 : 0;
    let contentLen = liveProgressLen;
    if (contentLen <= 0 && activity.isExecuting && typeof readActiveStreamProgressLen === 'function') {
      contentLen = readActiveStreamProgressLen(container);
      // Seed baseline DOM length on idle->executing transition so existing prose does not register as live streaming.
      if (ps.waitTracker && ps.waitTracker.cid === curCid && !ps.waitTracker.waitStartMs) {
        ps.waitTracker = Object.assign({}, ps.waitTracker, { contentLen });
      }
    }
    ps.waitTracker = advanceWaitTracker(ps.waitTracker, {
      now,
      cid: curCid,
      activity,
      stepCounts: [
        st && typeof st.totalSteps === 'number' ? st.totalSteps : 0,
        st && typeof st.totalGenerations === 'number' ? st.totalGenerations : 0,
        liveMatched && typeof live.totalStepsLen === 'number' ? live.totalStepsLen : 0
      ],
      contentLen,
      unconnected: Boolean(
        curCid && liveMatched && live.hasProvider && Number(live.aspStatus) === 0 && !live.hasTrajectory
      )
    });
    const { waitSec, unconnSec, isStreaming } = ps.waitTracker;
    const slowWaitSec = typeof WAIT_DEFAULTS === 'object' && WAIT_DEFAULTS ? WAIT_DEFAULTS.SLOW_WAIT_SEC : 60;
    const snap = computeStatusSnapshot({
      now,
      st,
      live,
      waitSec,
      unconnSec,
      lastHb: window.__ag_last_daemon_hb || 0,
      visibleSince: window.__ag_visible_since || 0,
      documentHidden: Boolean(document.hidden),
      navigatorOnline: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
      hasConversation: Boolean(curCid),
      curModel:
        activity.isExecuting && waitSec >= slowWaitSec && typeof getSelectedModelLabel === 'function'
          ? getSelectedModelLabel(inputBox)
          : '',
      isStreaming
    });
    ps.lastSnap = snap;

    const hasData = Boolean(payloadView(m));
    const hasActiveStatus = Boolean(
      snap.visualState === 'error' || snap.visualState === 'slow' || snap.isExecuting
    );
    const showPill = Boolean(MODULES.metrics && (hasData || hasActiveStatus));

    let pill = document.getElementById(pillId);
    if (pill && (!pill.isConnected || !inputBox.contains(pill))) {
      const oldParent = pill.parentElement;
      try { pill.remove(); } catch (e) {}
      clearRowModeIfEmpty(oldParent);
      pill = null;
    }
    if (showPill && !pill) {
      pill = ensureMetricsPillForPane(pane, false, false);
    }
    if (pill) ps.pillEl = pill;

    if (pill) {
      const wasHidden = pill.style.display !== 'inline-flex';
      const disp = showPill ? 'inline-flex' : 'none';
      if (pill.style.display !== disp) pill.style.display = disp;

      let pillShapeChanged = false;
      if (showPill) {
        if (!(hasData && paintedCid && curCid === paintedCid && pill.hasAttribute('data-ag-has-data'))) {
          const prevShape = readPillShapeSig(pill).sig;
          const fallbackLabel =
            snap.visualState === 'error'
              ? (snap.chipText || '连接异常')
              : snap.visualState === 'slow'
              ? (snap.chipText || '等待响应…')
              : snap.isExecuting
              ? (snap.chipText || '生成中…')
              : '';
          paintPill(pill, m, fallbackLabel);
          pillShapeChanged = prevShape !== readPillShapeSig(pill).sig;
        }
      } else {
        paintPill(pill, null, '');
        const ctx = findInputToolbarContext(inputBox);
        if (ctx && ctx.row && ctx.row.hasAttribute('data-ag-row-mode')) {
          ctx.row.removeAttribute('data-ag-row-mode');
        }
        ps.layoutSig = '';
        ps.rowMode = '';
        if (
          (window.__ag_tt_owner_pane || 'main') === paneKey &&
          (isMetricsTooltipOpen(metricsTooltipEl()) || window.__ag_tt_pinned || window.__ag_tt_show_timer)
        ) {
          hideMetricsTooltip();
        }
      }

      const state =
        snap.visualState === 'error' || snap.visualState === 'slow' || snap.isExecuting
          ? snap.visualState
          : 'idle';
      if (pill.getAttribute('data-state') !== state) pill.setAttribute('data-state', state);
      const live = snap.isExecuting ? '1' : '0';
      if (pill.getAttribute('data-ag-live') !== live) pill.setAttribute('data-ag-live', live);
      const compacting = Boolean(
        (m && m.view && m.view.ctx && m.view.ctx.compacting) ||
          activity.kind === 'compact'
      );
      if (compacting) {
        if (pill.getAttribute('data-compacting') !== '1') pill.setAttribute('data-compacting', '1');
      } else if (pill.hasAttribute('data-compacting')) {
        pill.removeAttribute('data-compacting');
      }
      const stateEl = getPillParts(pill).state;
      let stateTextChanged = false;
      if (stateEl) {
        const stateText =
          hasData && (state === 'slow' || state === 'error')
            ? snap.chipText || (state === 'error' ? '连接异常' : '等待响应')
            : '';
        if (stateEl.textContent !== stateText) {
          stateEl.textContent = stateText;
          stateTextChanged = true;
        }
      }
      if (
        showPill &&
        (wasHidden || !inputBox.contains(pill) || !ps.layoutSig || ps.toolbarDirty || stateTextChanged || pillShapeChanged)
      ) {
        pill = ensureMetricsPillForPane(pane, false, false) || pill;
        if (pill) ps.pillEl = pill;
      }
      const wantTitle = !showPill || hasData ? '' : snap.dotTitle || '';
      if ((pill.getAttribute('title') || '') !== wantTitle) {
        if (wantTitle) pill.setAttribute('title', wantTitle);
        else pill.removeAttribute('title');
      }
    }

    if (
      !showPill &&
      (window.__ag_tt_owner_pane || 'main') === paneKey &&
      (isMetricsTooltipOpen(metricsTooltipEl()) || window.__ag_tt_pinned || window.__ag_tt_show_timer)
    ) {
      hideMetricsTooltip();
    }

    const tt = metricsTooltipEl();
    if (tt && (window.__ag_tt_owner_pane || 'main') === paneKey) {
      syncTooltipLiveOverlay(tt, snap, pill, inputBox);
    }

    return snap;
  }

  function needsLiveProbeTimer() {
    if (!MODULES.metrics || document.hidden) return false;
    const keys = Object.keys(paneStates);
    for (let i = 0; i < keys.length; i++) {
      const ps = paneStates[keys[i]];
      if (!ps) continue;
      const snap = ps.lastSnap;
      if (
        snap &&
        (snap.shouldStartWaitTimer ||
          snap.isExecuting ||
          snap.isStreamUnconnected ||
          snap.visualState === 'running' ||
          snap.visualState === 'slow')
      ) {
        return true;
      }
      const wt = ps.waitTracker;
      if (wt && (wt.waitStartMs > 0 || wt.unconnStartMs > 0 || wt.isStreaming)) {
        return true;
      }
    }
    return false;
  }

  function syncLiveProbeTimer() {
    if (needsLiveProbeTimer()) {
      if (!window.__ag_live_probe_timer) {
        window.__ag_live_probe_timer = setInterval(() => {
          if (document.hidden) {
            syncLiveProbeTimer();
            return;
          }
          applyPendingWaitVisuals();
        }, 1000);
      }
    } else if (window.__ag_live_probe_timer) {
      try { clearInterval(window.__ag_live_probe_timer); } catch (e) {}
      window.__ag_live_probe_timer = null;
    }
  }

  function applyPendingWaitVisuals(prePanes, _preMainCid, paintedCid, preLiveByKey) {
    if (!MODULES.metrics) {
      syncLiveProbeTimer();
      return null;
    }
    const now = Date.now();
    const panes = Array.isArray(prePanes) ? prePanes : discoverConversationPanes();
    if (!Array.isArray(prePanes)) pruneStalePills(panes);
    let mainSnap = null;
    for (let i = 0; i < panes.length; i++) {
      const preLive = preLiveByKey && Object.prototype.hasOwnProperty.call(preLiveByKey, panes[i].key) ? preLiveByKey[panes[i].key] : undefined;
      const snap = applyPendingWaitVisualsForPane(panes[i], now, paintedCid, preLive);
      if (panes[i].key === 'main') {
        mainSnap = snap;
      }
    }
    postPaneStates(false);
    syncLiveProbeTimer();
    return mainSnap;
  }

  window.__ag_refresh_wait_ui = applyPendingWaitVisuals;

  const PANE_ROUTE_SKIP_SELECTOR =
    '.bg-sidebar, aside, [data-testid="sidebar"], [data-testid="conversation-row-sidebar"], ' +
    '[role="dialog"], [role="alertdialog"], [data-base-ui-portal], [data-radix-popper-content-wrapper], ' +
    '[data-markdown-root], [data-lexical-editor="true"], .monaco-editor, .monaco-diff-editor, .xterm, .prose, .markdown, ' +
    '[data-turn-content], [data-turn-index], [data-step-index], ' +
    '[data-testid="user-message-content"], [data-testid="conversation-navigator-turn"], ' +
    '[data-testid="subagent-tab-composer"], [data-testid="code-block"], ' +
    '[data-testid*="tool-call"], [data-testid*="tool-card"], [data-testid*="diff-card"], ' +
    '[data-testid*="file-change"], [data-testid*="review-card"], [data-testid*="diff-viewer"], ' +
    '[data-ag-scene-bg], [data-ag-probe="1"], ' +
    '#ag-live-metrics-pill, .ag-live-metrics-pill, #ag-live-metrics-tooltip, #ag-pill-measure-host';

  function ensurePaneRouteObserver() {
    if (!MODULES.metrics || !document.body || typeof MutationObserver === 'undefined') return;
    if (window.__ag_pane_route_observer) return;
    const scheduleSync = () => {
      if (window.__ag_pane_route_raf) return;
      window.__ag_pane_route_raf = requestAnimationFrame(() => {
        window.__ag_pane_route_raf = null;
        checkRouteAndMountMetrics();
      });
    };
    const skipCache = new WeakMap();
    const isSkippedTarget = (el) => {
      if (!el || el.nodeType !== 1 || !el.closest) return false;
      const cached = skipCache.get(el);
      if (cached !== undefined) return cached;
      const p = el.parentElement;
      if (p && skipCache.get(p) === true) {
        skipCache.set(el, true);
        return true;
      }
      const res = Boolean(el.closest(PANE_ROUTE_SKIP_SELECTOR));
      skipCache.set(el, res);
      return res;
    };
    const PANE_NODE_SELECTOR =
      '[data-testid="side-question-tab-content"], ' +
      '[data-testid="aux-pane-floating-composer"], ' +
      '[data-tiling-pane], ' +
      '[data-testid="conversation-view"], ' +
      '[data-testid="model-selector-trigger"], ' +
      '[id="' + SELECTORS.inputBoxId + '"]';
    window.__ag_pane_route_observer = new MutationObserver((mutations) => {
      let hitPane = false;
      for (let i = 0; i < mutations.length; i++) {
        const m = mutations[i];
        if (m.type === 'attributes') {
          const attr = m.attributeName;
          const t = m.target;
          if (attr === 'data-cascade-id' || attr === 'data-quotable-pane-cascade-id') {
            if (!isSkippedTarget(t)) {
              hitPane = true;
              break;
            }
          } else if (attr === 'data-pane-unfocused') {
            if (t && t.nodeType === 1 && t.hasAttribute && t.hasAttribute('data-pane-id')) {
              hitPane = true;
              break;
            }
          } else if (attr === 'data-mode') {
            if (t && t.nodeType === 1 && t.getAttribute && t.getAttribute('data-testid') === 'aux-pane-floating-composer') {
              hitPane = true;
              break;
            }
          } else if (attr === 'data-visible') {
            if (
              t &&
              t.nodeType === 1 &&
              t.getAttribute &&
              t.getAttribute('data-testid') === 'aux-pane-floating-composer-presence'
            ) {
              hitPane = true;
              break;
            }
          } else if (attr === 'data-split-overlaid') {
            if (t && t.nodeType === 1) {
              hitPane = true;
              break;
            }
          }
          continue;
        }
        if (isSkippedTarget(m.target)) {
          continue;
        }
        const checkList = (nodes) => {
          if (!nodes || nodes.length === 0) return;
          for (let j = 0; j < nodes.length; j++) {
            const n = nodes[j];
            if (n.nodeType !== 1) continue;
            if (n.matches && n.matches(PANE_ROUTE_SKIP_SELECTOR)) continue;
            const tid = n.getAttribute ? n.getAttribute('data-testid') || '' : '';
            if (
              n.id === SELECTORS.inputBoxId ||
              tid === 'side-question-tab-content' ||
              tid === 'side-question-tab-composer' ||
              tid === 'side-question-tab-conversation' ||
              tid === 'aux-pane-floating-composer' ||
              tid === 'aux-pane-floating-composer-host' ||
              tid === 'aux-pane-floating-composer-presence' ||
              tid === 'conversation-view' ||
              tid === 'model-selector-trigger' ||
              (n.hasAttribute && n.hasAttribute('data-tiling-pane')) ||
              (n.firstElementChild && n.querySelector && n.querySelector(PANE_NODE_SELECTOR))
            ) {
              hitPane = true;
              return;
            }
          }
        };
        checkList(m.addedNodes);
        if (!hitPane) checkList(m.removedNodes);
        if (hitPane) break;
      }
      if (hitPane) {
        scheduleSync();
      }
    });
    try {
      window.__ag_pane_route_observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: [
          'data-cascade-id',
          'data-quotable-pane-cascade-id',
          'data-pane-unfocused',
          'data-mode',
          'data-visible',
          'data-split-overlaid'
        ]
      });
    } catch (e) {}
  }

  window.__ag_apply_prefs = function (prefs) {
    if (!prefs || typeof prefs !== 'object') return;
    if (prefs.telemetryLayout === 'compact' || prefs.telemetryLayout === 'detailed') {
      boot.telemetryLayout = prefs.telemetryLayout;
      if (window.__AGYTHEME_CTX__) window.__AGYTHEME_CTX__.telemetryLayout = prefs.telemetryLayout;
    }
    const panes = discoverConversationPanes();
    pruneStalePills(panes);
    for (let i = 0; i < panes.length; i++) {
      const pane = panes[i];
      const pill = document.getElementById(pane.pillId);
      if (pill && pane.inputBox.contains(pill) && pane.cid && metricsByCid[pane.cid]) {
        paintPill(pill, metricsByCid[pane.cid], '');
        ensureMetricsPillForPane(pane, true, true);
      }
    }
    applyPendingWaitVisuals(panes);
  };

  window.__ag_render_metrics = function (payload) {
    window.__ag_last_daemon_hb = Date.now();
    if (!payload || typeof payload !== 'object') return;
    const payloadCid = String(payload.cid || payload.cascadeId || '').trim();
    if (!payloadCid) return;

    const panes = discoverConversationPanes();
    const primaryCid = resolvePrimaryCascadeId(panes);
    let matchedWatched = false;
    for (let i = 0; i < panes.length; i++) {
      if (panes[i].cid === payloadCid) matchedWatched = true;
    }
    if (!matchedWatched) {
      if (payloadCid === primaryCid) {
        matchedWatched = true;
      } else {
        const watched = getWatchedCascadeIds(primaryCid, panes);
        if (!watched.includes(payloadCid)) return;
      }
    }

    storeMetricsPayload(payloadCid, payload);
    if (payloadCid === primaryCid) {
      window.__ag_last_metrics = payload;
    }
    if (!MODULES.metrics) return;

    pruneStalePills(panes);
    // Read live runtime state before DOM mutations so loading-banner rect reads never cause a forced reflow.
    const preLiveByKey = {};
    if (typeof readLiveCascadeRuntimeState === 'function') {
      for (let i = 0; i < panes.length; i++) {
        const p = panes[i];
        preLiveByKey[p.key] = readLiveCascadeRuntimeState(p.cid, p.inputBox, p.container);
      }
    }
    const tt = metricsTooltipEl();
    const hasView = Boolean(payloadView(payload));
    for (let i = 0; i < panes.length; i++) {
      const pane = panes[i];
      if (pane.cid !== payloadCid) continue;
      if (!hasView) continue;
      const ps = getOrCreatePaneState(pane.key);
      ps.pillId = pane.pillId;
      ps.inputBox = pane.inputBox;
      let pill = ps.pillEl;
      if (!pill || pill.isConnected === false || pill.id !== pane.pillId || !pane.inputBox.contains(pill)) {
        pill = document.getElementById(pane.pillId);
        ps.pillEl = pill && pane.inputBox.contains(pill) ? pill : null;
      }
      const needsMount = !pill || !pill.isConnected || !pane.inputBox.contains(pill);
      const prevFitSig = ps.fitSig || '';
      if (needsMount) {
        pill = ensureMetricsPillForPane(pane, false, false);
        ps.pillEl = pill || null;
      }
      if (pill && paintPill(pill, payload, '')) {
        const nextFitSig = readPillShapeSig(pill).sig;
        if (needsMount || !pane.inputBox.contains(pill) || ps.toolbarDirty || !ps.layoutSig || prevFitSig !== nextFitSig) {
          pill = ensureMetricsPillForPane(pane, false, false) || pill;
          ps.pillEl = pill || null;
        }
      }
      if (isMetricsTooltipOpen(tt) && (window.__ag_tt_owner_pane || 'main') === pane.key) {
        const res = hydrateTooltipForPane(pane.key, pane);
        if (res && pill) positionMetricsTooltip(pill, res.tt, pane.inputBox);
      }
    }

    ensurePaneRouteObserver();
    applyPendingWaitVisuals(panes, primaryCid, hasView ? payloadCid : '', preLiveByKey);
  };

  function currentRouteKey() {
    if (!window.location) return '';
    return String(window.location.pathname || '') + String(window.location.search || '') + String(window.location.hash || '');
  }
  let lastDispatchedRouteKey = currentRouteKey();
  function dispatchRouteChangeEvent(pathname) {
    try {
      const ev =
        typeof CustomEvent === 'function'
          ? new CustomEvent('agytheme:route-change', { detail: { pathname } })
          : typeof Event === 'function'
          ? new Event('agytheme:route-change')
          : null;
      if (ev && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(ev);
      }
    } catch (e) {}
  }
  function emitRouteChangeIfNeeded() {
    const curKey = currentRouteKey();
    if (curKey === lastDispatchedRouteKey) return;
    lastDispatchedRouteKey = curKey;
    dispatchRouteChangeEvent((window.location && window.location.pathname) || '');
  }
  window.__ag_emit_route_change = emitRouteChangeIfNeeded;

  checkRouteAndMountMetrics = function checkRouteAndMountMetrics() {
    emitRouteChangeIfNeeded();
    if (!MODULES.metrics) return;
    const routeCid = extractCascadeId();
    const panes = discoverConversationPanes(routeCid);
    pruneStalePills(panes);

    const primaryCid = resolvePrimaryCascadeId(panes, routeCid);
    const watchedIds = getWatchedCascadeIds(primaryCid, panes);
    const watchedList = watchedIds.join(',');
    const watchedSig = watchedIds.length > 1 ? watchedIds.slice().sort().join(',') : watchedList;
    window.__ag_watched_cascade_id = primaryCid || '';
    const nextLastMetrics = primaryCid && metricsByCid[primaryCid] ? metricsByCid[primaryCid] : null;
    if (window.__ag_last_metrics !== nextLastMetrics) {
      window.__ag_last_metrics = nextLastMetrics;
    }
    if (window.__ag_last_watched_sig !== watchedSig) {
      window.__ag_last_watched_sig = watchedSig;
      if (typeof window.__agRequestMetrics === 'function') {
        try { window.__agRequestMetrics(watchedList); } catch (e) {}
      }
    }

    for (let i = 0; i < panes.length; i++) {
      const pane = panes[i];
      const ps = getOrCreatePaneState(pane.key);
      ps.pillId = pane.pillId;
      ps.inputBox = pane.inputBox;
      if (ps.cid !== pane.cid) {
        ps.cid = pane.cid;
        ps.waitTracker = null;
        ps.layoutSig = '';
        ps.fitSig = '';
        ps.fitWidths = null;
        ps.rowMode = '';
        clearTooltipIfOwnedBy(pane.key, true);
        const pill = document.getElementById(pane.pillId);
        if (pill && pane.inputBox.contains(pill)) {
          paintPill(pill, pane.cid ? metricsByCid[pane.cid] : null, '');
        }
      }
      if (pane.cid && payloadView(metricsByCid[pane.cid])) {
        const curPill =
          ps.pillEl && ps.pillEl.isConnected && ps.pillEl.id === pane.pillId
            ? ps.pillEl
            : document.getElementById(pane.pillId);
        if (!curPill || !curPill.isConnected || !pane.inputBox.contains(curPill) || !ps.layoutSig || ps.toolbarDirty) {
          const mounted = ensureMetricsPillForPane(pane, false, false);
          if (mounted) ps.pillEl = mounted;
        }
      }
    }

    const openTt = metricsTooltipEl();
    if (isMetricsTooltipOpen(openTt) || window.__ag_tt_pinned || window.__ag_tt_show_timer) {
      const ownerKey =
        isMetricsTooltipOpen(openTt) || window.__ag_tt_pinned
          ? window.__ag_tt_owner_pane || 'main'
          : window.__ag_tt_pending_pane || window.__ag_tt_owner_pane || 'main';
      let ownerPane = null;
      for (let i = 0; i < panes.length; i++) {
        if (panes[i].key === ownerKey) {
          ownerPane = panes[i];
          break;
        }
      }
      const ownerBox = ownerPane ? ownerPane.inputBox : null;
      if (
        !ownerBox ||
        ownerBox.isConnected === false ||
        (ownerBox.closest && ownerBox.closest('[data-split-overlaid="true"]'))
      ) {
        hideMetricsTooltip();
      }
    }

    ensurePaneRouteObserver();
    applyPendingWaitVisuals(panes, primaryCid);
  };

  window.__ag_on_route_change = checkRouteAndMountMetrics;

  function scheduleRouteMetricsCheck() {
    if (window.__ag_route_check_timer) clearTimeout(window.__ag_route_check_timer);
    window.__ag_route_check_timer = setTimeout(() => {
      window.__ag_route_check_timer = null;
      if (typeof window.__ag_on_route_change === 'function') window.__ag_on_route_change();
    }, 40);
  }
  window.__ag_schedule_route_check = scheduleRouteMetricsCheck;

  let origHistoryPush = null;
  let origHistoryReplace = null;
  let wrappedHistoryPush = null;
  let wrappedHistoryReplace = null;
  if (!window.__ag_history_hooked && typeof history === 'object' && history) {
    window.__ag_history_hooked = true;
    origHistoryPush = history.pushState;
    origHistoryReplace = history.replaceState;
    const _origPush = origHistoryPush;
    const _origReplace = origHistoryReplace;
    wrappedHistoryPush = function () {
      const res = _origPush.apply(this, arguments);
      if (typeof window.__ag_emit_route_change === 'function') window.__ag_emit_route_change();
      if (typeof window.__ag_schedule_route_check === 'function') window.__ag_schedule_route_check();
      return res;
    };
    wrappedHistoryReplace = function () {
      const res = _origReplace.apply(this, arguments);
      if (typeof window.__ag_emit_route_change === 'function') window.__ag_emit_route_change();
      if (typeof window.__ag_schedule_route_check === 'function') window.__ag_schedule_route_check();
      return res;
    };
    history.pushState = wrappedHistoryPush;
    history.replaceState = wrappedHistoryReplace;
  }

  const _onPopState = () => {
    emitRouteChangeIfNeeded();
    scheduleRouteMetricsCheck();
  };
  const _onVisibility = () => {
    if (!document.hidden) {
      window.__ag_visible_since = Date.now();
      applyPendingWaitVisuals();
    } else {
      syncLiveProbeTimer();
    }
  };
  const _onNetworkChange = () => applyPendingWaitVisuals();
  const _closeMetricsTooltip = () => {
    hideMetricsTooltip();
  };
  const _onEscapeKey = (e) => {
    if (!e || e.key !== 'Escape') return;
    const tt = metricsTooltipEl();
    const isVisibleOrPinned = Boolean(window.__ag_tt_pinned || isMetricsTooltipOpen(tt));
    if (
      !isVisibleOrPinned &&
      !window.__ag_tt_show_timer &&
      !window.__ag_tt_hide_timer
    ) {
      return;
    }
    if (isVisibleOrPinned) {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopPropagation === 'function') e.stopPropagation();
    }
    _closeMetricsTooltip();
  };
  const _onDocClick = (e) => {
    if (!window.__ag_tt_pinned && !window.__ag_tt_show_timer && !isMetricsTooltipOpen(metricsTooltipEl())) {
      return;
    }
    const t = e && e.target;
    if (!t || !t.closest) return;
    if (
      t.closest('.ag-live-metrics-pill') ||
      t.closest('#ag-live-metrics-pill') ||
      t.closest('#ag-live-metrics-tooltip')
    ) {
      return;
    }
    _closeMetricsTooltip();
  };

  window.__ag_tt_pinned = false;
  window.__ag_tt_owner_pane = MODULES.metrics ? 'main' : '';
  window.__ag_tt_pending_pane = '';
  window.__ag_last_watched_sig = '';

  window.addEventListener('popstate', _onPopState);
  document.addEventListener('visibilitychange', _onVisibility);
  window.addEventListener('online', _onNetworkChange);
  window.addEventListener('offline', _onNetworkChange);
  window.addEventListener('keydown', _onEscapeKey, true);
  window.addEventListener('message', _onPaneMessage);
  document.addEventListener('click', _onDocClick, true);

  if (MODULES.metrics) {
    if (!window.__ag_visible_since) window.__ag_visible_since = Date.now();
    window.__ag_metrics_route_watcher = setInterval(() => {
      if (!document.hidden) checkRouteAndMountMetrics();
    }, 5000);
    syncLiveProbeTimer();
  } else {
    window.__ag_watched_cascade_id = '';
    window.__ag_last_watched_sig = '';
    window.__ag_tt_owner_pane = '';
    window.__ag_last_metrics = null;
    try {
      const tt = metricsTooltipEl();
      if (tt) tt.remove();
      document.querySelectorAll('.ag-live-metrics-pill').forEach((el) => el.remove());
      document.querySelectorAll('[data-ag-row-mode]').forEach((el) => el.removeAttribute('data-ag-row-mode'));
      const measureHost = document.getElementById(PILL_MEASURE_HOST_ID);
      if (measureHost) measureHost.remove();
    } catch (e) {}
  }

  window.__ag_cleanup_fns.push(() => {
    window.removeEventListener('popstate', _onPopState);
    document.removeEventListener('visibilitychange', _onVisibility);
    window.removeEventListener('online', _onNetworkChange);
    window.removeEventListener('offline', _onNetworkChange);
    window.removeEventListener('keydown', _onEscapeKey, true);
    window.removeEventListener('message', _onPaneMessage);
    document.removeEventListener('click', _onDocClick, true);
    unbindTooltipRepositionListeners();
    window.__ag_schedule_route_check = null;
    if (wrappedHistoryPush && typeof history === 'object' && history) {
      try {
        if (history.pushState === wrappedHistoryPush) history.pushState = origHistoryPush;
        if (history.replaceState === wrappedHistoryReplace) history.replaceState = origHistoryReplace;
      } catch (e) {}
      if (history.pushState !== wrappedHistoryPush && history.replaceState !== wrappedHistoryReplace) {
        window.__ag_history_hooked = false;
      }
      origHistoryPush = null;
      origHistoryReplace = null;
      wrappedHistoryPush = null;
      wrappedHistoryReplace = null;
    }
    for (const staleId of [
      'ag-live-metrics-pill',
      'ag-side-metrics-pill',
      'ag-floating-metrics-pill',
      'ag-live-metrics-tooltip'
    ]) {
      const staleEl = document.getElementById(staleId);
      if (staleEl) {
        try { staleEl.remove(); } catch (e) {}
      }
    }
    try {
      document.querySelectorAll('.ag-live-metrics-pill').forEach((el) => el.remove());
      document.querySelectorAll('[data-ag-row-mode]').forEach((el) => el.removeAttribute('data-ag-row-mode'));
    } catch (e) {}
    window.__ag_tt_pinned = false;
    window.__ag_tt_owner_pane = '';
    window.__ag_tt_pending_pane = '';
    window.__ag_watched_cascade_id = '';
    window.__ag_last_watched_sig = '';
    for (const k of Object.keys(paneStates)) {
      teardownPaneState(paneStates[k]);
      delete paneStates[k];
    }
    if (window.__ag_pane_states === paneStates) {
      window.__ag_pane_states = null;
    }
    if (window.__ag_route_check_timer) {
      clearTimeout(window.__ag_route_check_timer);
      window.__ag_route_check_timer = null;
    }
    if (window.__ag_pane_route_observer) {
      try { window.__ag_pane_route_observer.disconnect(); } catch (e) {}
      window.__ag_pane_route_observer = null;
    }
    if (window.__ag_pane_route_raf && typeof cancelAnimationFrame === 'function') {
      try { cancelAnimationFrame(window.__ag_pane_route_raf); } catch (e) {}
      window.__ag_pane_route_raf = null;
    }
    if (window.__ag_metrics_route_watcher) {
      clearInterval(window.__ag_metrics_route_watcher);
      window.__ag_metrics_route_watcher = null;
    }
    if (window.__ag_live_probe_timer) {
      clearInterval(window.__ag_live_probe_timer);
      window.__ag_live_probe_timer = null;
    }
    if (window.__ag_tt_show_timer) {
      clearTimeout(window.__ag_tt_show_timer);
      window.__ag_tt_show_timer = null;
    }
    if (window.__ag_tt_hide_timer) {
      clearTimeout(window.__ag_tt_hide_timer);
      window.__ag_tt_hide_timer = null;
    }
    const measureHost = document.getElementById(PILL_MEASURE_HOST_ID);
    if (measureHost) {
      try { measureHost.remove(); } catch (e) {}
    }
    window.__ag_render_metrics = null;
    window.__ag_on_route_change = null;
    window.__ag_refresh_wait_ui = null;
    window.__ag_apply_prefs = null;
    window.__ag_get_watched_cascade_ids = null;
    window.__ag_emit_route_change = null;
  });
  }
