  // React-safe semantic SVG icon tagger: ONLY sets/removes `data-ag-icon` on <svg> elements.
  // Supports both legacy Lucide icons (<2.42) and Material/Google Symbols inline Ix SVGs (2.42+).
  (() => {
    if (IS_SWARM_PLUGIN_FRAME) return;

    const ICON_ATTR = 'data-ag-icon';
    const MATERIAL_VIEWBOX = '0 -960 960 960';
    const FAST_SKIP_ANCESTOR =
      '[role="dialog"], [role="alertdialog"], [data-base-ui-portal], [data-floating-ui-portal], [data-radix-popper-content-wrapper], ' +
      '[data-testid="model-selector-panel"], [data-testid="feed-details"], [data-testid="media-modal-side-panel"], ' +
      '[data-markdown-root], .prose, .markdown, [data-testid="user-message-content"], ' +
      '[data-lexical-editor="true"], .monaco-editor, .monaco-diff-editor, .xterm, ' +
      '[role="menu"], [role="listbox"], [role="option"], [role="menuitem"], ' +
      '[data-popover-popup], [data-menu-popup], [data-select-popup], [data-hover-card-popup], ' +
      '[data-radix-menu-content], [data-radix-popover-content], ' +
      '.bg-popover, .agy-overlay, .agy-fastpick, .quick-input-widget, [class*="bottom-full"], ' +
      '[data-ag-icon-ignore], [data-ag-scene-bg], [data-ag-probe="1"], ' +
      '#ag-live-metrics-pill, .ag-live-metrics-pill, #ag-live-metrics-tooltip, ' +
      '[data-testid*="tool-call"], [data-testid*="tool-card"], [data-testid*="diff-card"], ' +
      '[data-testid*="file-change"], [data-testid*="review-card"], [data-testid*="diff-viewer"]';

    const NEGATIVE_CLASS_RE =
      /\blucide-shield-(alert|off|x|ban|question|minus)\b|\blucide-pin-off\b|\blucide-folder-open\b|\blucide-(more|ellipsis)-vertical\b|\blucide-octagon-(alert|x)\b|\blucide-(triangle-alert|alert-triangle|alert-circle|circle-alert)\b|\blucide-mic-off\b/;
    const CHEVRON_CLASS_RE = /\blucide-chevron-(down|up)\b|\blucide-chevrons-up-down\b|\blucide-caret\b/;
    const CLEAR_NEG_RE = /\b(clear|reset|delete|archive|close|remove|show|hide)\b|清除|清空|重置|删除|归档|关闭|移除|显示|隐藏/;
    const inputBoxIdRaw = String(SELECTORS.inputBoxId || 'antigravity.agentSidePanelInputBox');

    // Exact Material/Google Symbols (Ix / e1a) <path d> prefix fingerprints (verified collision-free across all 282 glyphs).
    const MATERIAL_CHEVRON_GLYPHS = new Set([
      'keyboard_arrow_down',
      'keyboard_arrow_up',
      'chevron_left',
      'chevron_right',
      'unfold_more',
      'unfold_less',
      'expand_less',
      'expand_all',
      'collapse_all'
    ]);
    const MATERIAL_NEGATIVE_GLYPHS = new Set([
      'keep_off',
      'push_pin_fill',
      'lock',
      'more_vert',
      'folder_open',
      'folder_off',
      'mic_off',
      'warning',
      'error',
      'gpp_maybe',
      'shield_lock',
      'check_alert',
      'priority_high',
      'chat_error',
      'progress_activity',
      'toc',
      'inbox',
      'dock_to_bottom'
    ]);
    const MATERIAL_REMOTE_GLYPHS = new Set(['cloud', 'language', 'hub']);
    const MATERIAL_ALERT_GLYPHS = new Set(['gpp_maybe', 'warning', 'error', 'shield_lock', 'check_alert', 'priority_high']);
    const MATERIAL_PREFIX_TABLE = [
      // Chevrons
      ['M480-357.85L', 'keyboard_arrow_down'],
      ['M466.54-375.', 'keyboard_arrow_down'],
      ['M480-541.85l', 'keyboard_arrow_up'],
      ['M560-253.85L', 'chevron_left'],
      ['M517.85-480l', 'chevron_right'],
      ['M517.85-480L', 'chevron_right'],
      ['M480-134.62L', 'unfold_more'],
      ['M356-173.85L', 'unfold_less'],
      ['M296-358.46l', 'expand_less'],
      ['M480-93.85L2', 'expand_all'],
      ['M296-93.85L2', 'collapse_all'],
      // Negative / alert / spinner / excluded glyphs
      ['M660-820v60H', 'keep_off'],
      ['M620-760v288', 'push_pin_fill'],
      ['M252.31-100q', 'lock'],
      ['M480-189.23q', 'more_vert'],
      ['M170-180q-29.15,0-49.58', 'folder_open'],
      ['M852.92-220.', 'folder_off'],
      ['M689.61-392.', 'mic_off'],
      ['M74.62-140L4', 'warning'],
      ['M502.92-300.', 'error'],
      ['M502.92-344.', 'gpp_maybe'],
      ['M382-253.85L', 'check_alert'],
      ['M480-163.08q', 'priority_high'],
      ['M376-414.23L', 'chat_error'],
      ['M332.55-129.', 'progress_activity'],
      ['M140-302.31v', 'toc'],
      // Remote environment glyphs
      ['M260-180q-82', 'cloud'],
      ['M332.5-129.9', 'language'],
      ['M162.12-82.1', 'hub'],
      // Positive UI chrome glyphs (standard + rounded variants)
      ['M294.92-450L', 'arrow_back'],
      ['M665.08-450H', 'arrow_forward'],
      ['M380.77-335.', 'search'],
      ['M450-450H250', 'add'],
      ['M618.92-298.', 'schedule'],
      ['M510-492.15V', 'schedule'],
      ['M130-830H430', 'dashboard_customize'],
      ['M166.15-530q', 'dashboard_customize'],
      ['M480-405.39ZM100-1', 'home_repair_service'],
      ['M480-405.39ZM100-2', 'home_repair_service'],
      ['M450-130V-35', 'tune'],
      ['M458.62-138.', 'tune'],
      ['M411.15-260v', 'filter_list'],
      ['M441.15-260q', 'filter_list'],
      ['M455.39-180q', 'filter_list'],
      ['M620-471.54L691.54-400', 'keep'],
      ['M387.69-100L', 'settings'],
      ['M435.69-100q', 'settings'],
      ['M249.23-420q', 'more_horiz'],
      ['M55.39-150.7', 'computer'],
      ['M85.39-150.7', 'computer'],
      ['M263.85-140v', 'computer'],
      ['M286.99-100.', 'branch'],
      ['M370-140V-704', 'branch'],
      ['M530-140V-290', 'branch'],
      ['M450-180V-46', 'branch'],
      ['M706.92-334.', 'attach_file'],
      ['M409.04-449.', 'mic'],
      ['M140-190V-77', 'send'],
      ['M330-330H630', 'stop_circle']
    ];

    if (window.__ag_icon_tagger_observer) {
      try { window.__ag_icon_tagger_observer.disconnect(); } catch (e) {}
      window.__ag_icon_tagger_observer = null;
    }
    if (window.__ag_icon_tagger_theme_fn) {
      try { window.removeEventListener('agytheme:theme-changed', window.__ag_icon_tagger_theme_fn); } catch (e) {}
      window.__ag_icon_tagger_theme_fn = null;
    }

    let classifiedSvgs = typeof WeakSet === 'function' ? new WeakSet() : null;
    let fastSkipCache = typeof WeakMap === 'function' ? new WeakMap() : null;

    const attrVal = (el, name) => (el && typeof el.getAttribute === 'function' ? String(el.getAttribute(name) || '').trim() : '');
    const isSvg = (n) => Boolean(n && (n.tagName === 'svg' || n.tagName === 'SVG'));
    function matchesSel(el, sel) {
      if (!el || typeof el.matches !== 'function') return false;
      try { return el.matches(sel); } catch (e) { return false; }
    }
    function getClass(el) {
      const c = attrVal(el, 'class');
      if (c) return c.toLowerCase();
      try { return el && el.className && typeof el.className.baseVal === 'string' ? el.className.baseVal.toLowerCase() : ''; } catch (e) { return ''; }
    }
    function clearAllIconTags() {
      try {
        if (document && typeof document.querySelectorAll === 'function') {
          document.querySelectorAll('svg[' + ICON_ATTR + ']').forEach((el) => { try { el.removeAttribute(ICON_ATTR); } catch (e) {} });
        }
      } catch (e) {}
      if (typeof WeakSet === 'function') classifiedSvgs = new WeakSet();
      if (typeof WeakMap === 'function') fastSkipCache = new WeakMap();
    }

    if (!ENABLED || MODULES.theme === false) {
      clearAllIconTags();
      window.__ag_tag_icons = null;
      return;
    }

    function shouldTagIcons(detail) {
      if ((detail && detail.nativeYield) || attrVal(document.documentElement, 'data-ag-native-theme') === 'active' || window.__ag_native_theme_active === true) return false;
      if (attrVal(document.documentElement, 'data-ag-icon-pack') === 'on') return true;
      if (detail && detail.manifest && typeof detail.manifest.hasIconPack === 'boolean') {
        return detail.manifest.hasIconPack;
      }
      const themeId = (detail && typeof detail.theme === 'string' && detail.theme.trim()) || attrVal(document.documentElement, 'data-ag-theme') || DEFAULT_THEME;
      if (!themeId) return false;
      if (Array.isArray(THEMES)) {
        for (let i = 0; i < THEMES.length; i++) {
          if (THEMES[i] && THEMES[i].id === themeId && typeof THEMES[i].hasIconPack === 'boolean') {
            return THEMES[i].hasIconPack;
          }
        }
      }
      const craft = (THEME_CRAFT_CSS && THEME_CRAFT_CSS[themeId]) || '';
      return craft.indexOf(ICON_ATTR) !== -1 || craft.indexOf('--ag-ico-') !== -1;
    }

    function readOriginalAttr(el, attrName, origAttrName) {
      const cur = attrVal(el, attrName);
      const orig = attrVal(el, origAttrName);
      if (!orig) return cur;
      const last = attrVal(el, origAttrName + '-last');
      if (last) return last === cur ? orig : cur;
      return cur && cur !== orig ? cur + ' ' + orig : orig;
    }
    function gatherMeta(el) {
      if (!el) return '';
      const aria = readOriginalAttr(el, 'aria-label', 'data-ag-orig-aria-label');
      const title = readOriginalAttr(el, 'title', 'data-ag-orig-title');
      return [attrVal(el, 'data-testid'), attrVal(el, 'href'), aria, title].filter(Boolean).join(' ').toLowerCase();
    }
    function getCompactText(el) {
      if (!el || typeof el.textContent !== 'string') return '';
      const raw = el.textContent.replace(/\s+/g, ' ').trim();
      return raw.length <= 48 ? raw : '';
    }
    function isHiddenNode(el, checkAria) {
      if (!el) return false;
      if (typeof el.hasAttribute === 'function' && el.hasAttribute('hidden')) return true;
      if (checkAria && attrVal(el, 'aria-hidden') === 'true') return true;
      const c = getClass(el);
      return /(?:^|\s)opacity-0(?:\s|$)/.test(c) && !/(?:^|\s)opacity-100(?:\s|$)/.test(c);
    }
    function isHiddenInHost(svg, host) {
      if (isHiddenNode(svg, false)) return true;
      for (let cur = svg.parentElement || svg.parentNode; cur && cur !== host; cur = cur.parentElement || cur.parentNode) {
        if ((cur.nodeType === undefined || cur.nodeType === 1) && isHiddenNode(cur, true)) return true;
      }
      return false;
    }
    function getMaterialPathD(svg) {
      if (!svg || attrVal(svg, 'viewBox') !== MATERIAL_VIEWBOX) return '';
      let pathEl = null;
      const first = svg.firstElementChild || (svg.children && svg.children[0]) || null;
      if (first && String(first.tagName || '').toLowerCase() === 'path') {
        pathEl = first;
      } else if (typeof svg.querySelector === 'function') {
        pathEl = svg.querySelector('path');
      }
      return pathEl ? attrVal(pathEl, 'd') : '';
    }
    function identifyMaterialGlyph(d) {
      if (!d) return '';
      // Disambiguate shared-prefix glyph families before general prefix scan.
      if (d.indexOf('M212.31-140q-29.92,0-51.11') === 0) {
        if (d.indexOf('H212.31ZM320-200') !== -1 || d.indexOf('H212.31ZM380-200') !== -1) return 'dock_to_right';
        if (d.indexOf('H212.31ZM640-200') !== -1 || d.indexOf('H212.31ZM580-200') !== -1) return 'dock_to_left';
        if (d.indexOf('H212.31ZM200-320') !== -1) return 'dock_to_bottom';
        return '';
      }
      if (d.indexOf('M212.31-140Q182-140') === 0) {
        return d.indexOf('V-327.69H628.46') !== -1 ? 'inbox' : '';
      }
      if (d.indexOf('M781.69-136.92L530.46-388.16') === 0) {
        return d.length <= 336 ? 'search' : '';
      }
      if (d.indexOf('M172.31-180Q142-180 121-201t-21-51.31V-707.69Q100-738 121-759t51.31-21H') === 0) {
        if (d.indexOf('t51.31-21H391.92') !== -1) return 'folder';
        if (d.indexOf('t51.31-21H362') !== -1 && d.length <= 520 && d.indexOf('ZM570-410') === -1) return 'folder';
        return '';
      }
      if (d.indexOf('M480-100.77Q350.23-136.16') === 0) {
        return d.indexOf('ZM400.77-326.92') !== -1 || d.length > 260 ? 'shield_lock' : 'shield';
      }
      for (let i = 0; i < MATERIAL_PREFIX_TABLE.length; i++) {
        if (d.indexOf(MATERIAL_PREFIX_TABLE[i][0]) === 0) return MATERIAL_PREFIX_TABLE[i][1];
      }
      return '';
    }
    function getMaterialGlyph(svg) {
      return identifyMaterialGlyph(getMaterialPathD(svg));
    }
    function isChevronSvg(svg, cls, glyph) {
      const c = cls !== undefined ? cls : getClass(svg);
      if (CHEVRON_CLASS_RE.test(c)) return true;
      const g = glyph !== undefined ? glyph : getMaterialGlyph(svg);
      return Boolean(g && MATERIAL_CHEVRON_GLYPHS.has(g));
    }
    function isNegativeSvg(svg, cls, glyph) {
      const c = cls !== undefined ? cls : getClass(svg);
      if (/\banimate-spin\b|\blucide-loader(?:-2|-circle)?\b/.test(c) || NEGATIVE_CLASS_RE.test(c)) return true;
      const g = glyph !== undefined ? glyph : getMaterialGlyph(svg);
      return Boolean(g && MATERIAL_NEGATIVE_GLYPHS.has(g));
    }
    function isPrimaryButtonSvg(svg, host) {
      if (!host || typeof host.querySelectorAll !== 'function') return true;
      if (isHiddenInHost(svg, host)) return false;
      const svgs = host.querySelectorAll('svg');
      if (!svgs || svgs.length <= 1) return true;
      for (let i = 0; i < svgs.length; i++) {
        if (isHiddenInHost(svgs[i], host) || isChevronSvg(svgs[i])) continue;
        return svgs[i] === svg;
      }
      return false;
    }
    function isHeroLogoSvg(svg, homeRoot, cls) {
      if (/\blucide\b|\blucide-|\banimate-spin\b/.test(cls) || /\b(?:w|h|size)-(?:[1-6]|3\.5|4\.5|5\.5)\b/.test(cls)) return false;
      const isHomeMark = /\bhome-greeting-mark\b/.test(cls);
      if (!isHomeMark && attrVal(svg, 'viewBox') === MATERIAL_VIEWBOX) return false;
      let depth = 0, hasWrapperText = false;
      for (let cur = svg.parentElement || svg.parentNode; cur && cur !== homeRoot; cur = cur.parentElement || cur.parentNode) {
        if (cur.nodeType !== undefined && cur.nodeType !== 1) continue;
        depth++;
        const tag = (cur.tagName || '').toUpperCase();
        if (tag === 'P' || tag === 'LI' || tag === 'TABLE' || tag === 'FORM') return false;
        if (matchesSel(cur, '[role="alert"], [role="status"], [role="banner"], .agy-card, [data-testid*="tip"], [data-testid*="banner"], [data-testid*="card"], [data-testid*="alert"], [data-testid*="warning"]')) return false;
        if (typeof cur.textContent === 'string' && cur.textContent.trim().length > 0) hasWrapperText = true;
      }
      const wAttr = parseFloat(attrVal(svg, 'width')), hAttr = parseFloat(attrVal(svg, 'height'));
      const hasAttrDims = !isNaN(wAttr) && !isNaN(hAttr) && wAttr > 0 && hAttr > 0;
      if (hasAttrDims && (Math.max(wAttr, hAttr) < 28 || Math.max(wAttr, hAttr) > 260)) return false;
      if (attrVal(homeRoot, 'data-testid') === 'home-greeting') return depth <= 2 && (isHomeMark || hasAttrDims || !hasWrapperText);
      if (/\b(logo|brand|emblem|antigravity|hero)\b/.test(gatherMeta(svg) + ' ' + cls)) return true;
      return depth <= 2 && !hasWrapperText && (hasAttrDims || /\b(?:w|h|size)-(?:[89]|1[0-9]|2[0-4])\b/.test(cls));
    }

    const isAlertShield = (cls, meta, txt, glyph) =>
      Boolean(glyph && MATERIAL_ALERT_GLYPHS.has(glyph)) ||
      /(?:^|\s)text-(?:destructive|red|amber|orange|yellow|rose|warning|error)\b/.test(cls) ||
      /\b(turbo|alert|warn|warning|danger|unrestricted|bypass|yolo|full access|allow all|no confirmation|disabled?|off|unsafe|risk)\b|全自动放行|全自动|无限制|全部允许|跳过审批|警告|危险|已关闭/.test((meta + ' ' + txt).toLowerCase());
    const isRemote = (cls, meta, txt, glyph, host) =>
      Boolean(glyph && MATERIAL_REMOTE_GLYPHS.has(glyph)) ||
      attrVal(host, 'data-location-kind') === 'cloud' ||
      attrVal(host, 'data-project-icon') === 'cloud' ||
      /\blucide-(cloud|globe|server|network|container|wifi)\b/.test(cls) ||
      /\b(remote|ssh|cloud|devbox|sandbox|container|codespace)\b|远程|云端/.test((meta + ' ' + txt).toLowerCase());
    const isUnpin = (meta, txt) => /\bunpin\b|取消置顶|取消固定/.test((meta + ' ' + txt).toLowerCase());
    function isMoreMeta(meta, txt, allowActions) {
      if (!meta || CLEAR_NEG_RE.test(meta)) return false;
      const lowTxt = (txt || '').toLowerCase();
      if (lowTxt && CLEAR_NEG_RE.test(lowTxt)) return false;
      if (/\b(load more|view more|see more|read more)\b|加载更多|查看更多|展开更多|再显示/.test(meta + ' ' + lowTxt)) return false;
      return allowActions ? /\b(more|options|menu|actions|overflow)\b|更多/.test(meta) : /\b(more|options|menu|overflow)\b|更多/.test(meta);
    }
    function isShellTopBarCluster(el) {
      if (!el || !el.parentElement) return false;
      const parent = el.parentElement;
      const inShell = parent.classList
        ? parent.classList.contains('agy-inset-shell') || parent.classList.contains('agy-shell')
        : matchesSel(parent, '.agy-inset-shell, .agy-shell');
      if (!inShell) return false;
      return el.classList
        ? el.classList.contains('absolute') && el.classList.contains('z-50')
        : matchesSel(el, '.absolute.z-50');
    }

    function classifySvg(svg) {
      if (!svg || typeof svg.closest !== 'function') return '';
      const cls = getClass(svg);
      if (/\banimate-spin\b|\blucide-loader(?:-2|-circle)?\b/.test(cls)) return '';
      const isMaterial = attrVal(svg, 'viewBox') === MATERIAL_VIEWBOX;
      const glyph = isMaterial ? getMaterialGlyph(svg) : '';
      if (glyph === 'progress_activity') return '';
      let host = null, homeRoot = null, inComposer = false, inSidebar = false, inConvRow = false, inHeader = false;
      for (let cur = svg, depth = 0; cur && depth < 64; cur = cur.parentElement || cur.parentNode, depth++) {
        if (cur.nodeType !== undefined && cur.nodeType !== 1) continue;
        if (fastSkipCache && fastSkipCache.get(cur) === true) return '';
        if (matchesSel(cur, FAST_SKIP_ANCESTOR)) {
          if (fastSkipCache) {
            if (cur.isConnected !== false) fastSkipCache.set(cur, true);
            for (let p = svg; p && p !== cur; p = p.parentElement || p.parentNode) {
              if ((p.nodeType === undefined || p.nodeType === 1) && p.isConnected !== false) fastSkipCache.set(p, true);
            }
          }
          return '';
        }
        const tag = (cur.tagName || '').toUpperCase(), cid = cur.id || attrVal(cur, 'id'), role = attrVal(cur, 'role'), tid = attrVal(cur, 'data-testid');
        if (!host && (tag === 'BUTTON' || tag === 'A' || role === 'button')) host = cur;
        if (!homeRoot && (tid === 'home-greeting' || tid === 'home-splash-content')) homeRoot = cur;
        if (!inComposer && (cid === inputBoxIdRaw || tid === 'side-question-tab-composer' || tid === 'subagent-tab-composer' || tid === 'aux-pane-floating-composer')) inComposer = true;
        if (!inSidebar && ((tag === 'ASIDE' && tid !== 'feed-details' && tid !== 'media-modal-side-panel') || tid === 'sidebar' || (cur.classList ? cur.classList.contains('bg-sidebar') : matchesSel(cur, '.bg-sidebar')))) inSidebar = true;
        if (!inConvRow && (tid === 'conversation-row-sidebar' || tid === 'conversation-row-history')) inConvRow = true;
        if (!inHeader && (tag === 'HEADER' || tag === 'NAV' || role === 'toolbar' || tid === 'titlebar' || tid === 'top-bar' || (cur.classList ? cur.classList.contains('agy-layout-vars') : matchesSel(cur, '.agy-layout-vars')) || isShellTopBarCluster(cur))) inHeader = true;
      }
      if (homeRoot && !host && !inComposer) return isHeroLogoSvg(svg, homeRoot, cls) ? 'hero-logo' : '';
      if (isChevronSvg(svg, cls, glyph) || isNegativeSvg(svg, cls, glyph)) return '';

      const svgTid = attrVal(svg, 'data-testid');
      if (!host) {
        if (svgTid === 'conversation-pinned-icon' || svgTid === 'conversation-pinned-indicator' || svgTid === 'sidebar-agent-thread-pinned-icon') return 'pin';
        if (inConvRow) {
          if (glyph === 'keep' || /\blucide-pin\b/.test(cls)) return 'pin';
          return '';
        }
        if (inComposer) {
          if (glyph === 'branch') return 'branch';
          return '';
        }
        if (inSidebar || inHeader) {
          if (glyph === 'search') return 'search';
          if (inSidebar && glyph === 'folder') return 'folder';
        }
        return '';
      }

      if (!isPrimaryButtonSvg(svg, host)) return '';
      if (matchesSel(host, '[data-testid="feeds-button"], [data-testid="app-icon-new-conversation-button"], [data-testid="aux-pane-floating-composer-trigger"]')) return '';
      const inVoiceLivePill = typeof host.closest === 'function'
        ? Boolean(host.closest('[data-testid="voice-live-pill"]'))
        : matchesSel(host, '[data-testid="voice-live-pill"]');
      if (inVoiceLivePill && !matchesSel(host, 'button[data-testid="send-button"], .agy-send-button')) return '';

      const meta = (gatherMeta(svg) + ' ' + gatherMeta(host)).trim(), txt = getCompactText(host);
      if (/\bagytheme\b|\/studio(?:$|[/?#])|主题工坊/i.test(meta + ' ' + txt) || /agytheme/i.test(attrVal(host, 'data-sidecar-id'))) return 'studio';

      if (matchesSel(host, '[data-testid="sidebar-toggle"]')) return 'sidebar-toggle';
      if (matchesSel(host, '[data-testid="toggle-aux-sidebar"]')) return 'panel-right';
      if (matchesSel(host, '[data-testid="running-row-stop"], [data-testid="side-question-stop-button"], [data-testid="side-question-tab-stop"]')) return 'stop';
      if (matchesSel(host, '[data-testid="side-question-reply-send"], [data-testid="voice-dock-send"]')) return 'send';

      if (inConvRow) {
        if (!isUnpin(meta, txt) && (/\blucide-pin\b/.test(cls) || glyph === 'keep' || matchesSel(host, '[data-testid="conversation-pin-button"]') || (!glyph && !CLEAR_NEG_RE.test(meta) && /\bpin\b|置顶|固定/.test(meta)))) return 'pin';
        if (/\blucide-ellipsis\b|\blucide-more-horizontal\b/.test(cls) || glyph === 'more_horiz' || (!glyph && isMoreMeta(meta, txt, true))) return 'more';
        return '';
      }
      if (inComposer) {
        if (matchesSel(host, 'button[data-testid="send-button"], .agy-send-button, [data-testid="side-question-reply-send"], [data-testid="voice-dock-send"], [data-queued-action="send-now"]')) return 'send';
        if (/\blucide-circle-stop\b|\blucide-square-stop\b/.test(cls) || glyph === 'stop_circle' || matchesSel(host, 'button[data-testid="input-cancel-button"], .agy-stop-button, button[data-testid="stop-button"], [data-testid="cancel-button"], [data-testid="side-question-stop-button"]') || (!glyph && !/\blucide-octagon\b/.test(cls) && /\b(cancel|stop|abort)\b|取消|停止/.test(meta))) return 'stop';
        if (/\blucide-git-branch\b|\blucide-git-fork\b/.test(cls) || glyph === 'branch' || matchesSel(host, '[data-testid="branch-pill-trigger"]')) return 'branch';
        if (/\blucide-plus\b|\blucide-paperclip\b/.test(cls) || glyph === 'attach_file' || matchesSel(host, '[data-testid="add-context-button"], [data-testid="chat-composer-attach"]') || (glyph === 'add' && !matchesSel(host, '[data-testid="composer-connectors-browse"]'))) return 'attach';
        if (!/\b(mute|unmute|end)\b|静音|挂断/.test(meta) && !matchesSel(host, '[data-testid="voice-dock-mute"], [data-testid="voice-mute-button"]') && (/\blucide-mic\b|\blucide-microphone\b/.test(cls) || glyph === 'mic')) return 'mic';
        if (!isRemote(cls, meta, txt, glyph, host) && (/\blucide-laptop\b|\blucide-monitor\b|\blucide-computer\b/.test(cls) || glyph === 'computer' || matchesSel(host, '[data-testid="location-selector-trigger"]') || (!glyph && (/\blocation-selector\b|this computer|本机/.test(meta) || /^(本机|local|this computer)$/i.test(txt))))) return 'local';
        if (!isAlertShield(cls + ' ' + getClass(host), meta, txt, glyph) && (/\blucide-shield\b|\blucide-shield-check\b/.test(cls) || glyph === 'shield' || (!isMaterial && !/\blucide-(?:eye|lock)\b/.test(cls) && (matchesSel(host, '[data-testid="permissions-selector-trigger"], [data-testid="permissions-preset-option-default"]') || /\b(?:permission|shield)\b|自动判断|敏感确认|严格模式|审批|权限/.test(meta) || /^(?:自动判断|自动|敏感确认|严格模式|严格|auto|auto-approve|strict|ask|审批)(?:\s*\((?:auto|default|strict|ask|preview|auto preview)\))?$/i.test(txt))))) return 'shield';
        if ((/\blucide-folder\b|\blucide-folder-closed\b/.test(cls) || glyph === 'folder') && !isRemote(cls, meta, txt, glyph, host)) return 'folder';
        return '';
      }
      if (inSidebar) {
        if (matchesSel(host, '[data-testid="new-conversation-button"]') || /\blucide-square-pen\b|\blucide-pen-square\b|\blucide-message-square-plus\b/.test(cls) || (glyph === 'add' && !matchesSel(host, '[data-testid="sidebar-add-project-button"]') && /\bnew[-_\s]*(?:chat|conversation)\b|新建对话|新对话/i.test(meta + ' ' + txt))) return 'new-chat';
        if (matchesSel(host, '[data-testid="customize-sidebar-button"], [data-testid="plugins-visibility-trigger"]') || /\blucide-list-filter\b|\blucide-filter\b|\blucide-sliders-horizontal\b/.test(cls) || glyph === 'tune' || glyph === 'filter_list') return 'filter';
        if (matchesSel(host, '[data-testid="automations-button"], a[href="/automations"]') || /\blucide-clock\b|\blucide-timer\b|\blucide-alarm-clock\b|\blucide-workflow\b/.test(cls) || ((!glyph || glyph === 'schedule') && (/\bautomation/.test(meta) || /^(自动化任务|自动化|automations?)$/i.test(txt)))) return 'automation';
        if (matchesSel(host, '[data-testid="plugins-button"], a[href="/customizations"], a[href="/skills"], a[href="/plugins"]') || /\blucide-sparkles\b|\blucide-wand-sparkles\b|\blucide-puzzle\b|\blucide-blocks\b/.test(cls) || glyph === 'dashboard_customize' || glyph === 'home_repair_service' || (!glyph && (/\b(customization|skill|plugin)/.test(meta) || /^(技能与自定义|扩展插件|插件市场|插件|customizations?|skills?|plugins?)$/i.test(txt)))) return 'skills';
        if ((/\blucide-folder\b|\blucide-folder-closed\b/.test(cls) || glyph === 'folder') && !isRemote(cls, meta, txt, glyph, host)) return 'folder';
        if (glyph === 'stop_circle' || /\blucide-circle-stop\b|\blucide-square-stop\b/.test(cls)) return 'stop';
      }
      if (inHeader || inSidebar) {
        if (/\blucide-panel-left\b|\blucide-sidebar-left\b/.test(cls) || glyph === 'dock_to_right') return 'sidebar-toggle';
        if (/\blucide-panel-right\b|\blucide-sidebar-right\b/.test(cls) || glyph === 'dock_to_left') return 'panel-right';
        if ((/\blucide-arrow-left\b/.test(cls) || glyph === 'arrow_back') && (inHeader || !txt)) return 'nav-back';
        if ((/\blucide-arrow-right\b/.test(cls) || glyph === 'arrow_forward') && (inHeader || !txt)) return 'nav-forward';
        if (matchesSel(host, '[data-testid="sidebar-search-button"], [data-testid="mobile-search-conversations"]') || /\blucide-search\b/.test(cls) || glyph === 'search') return 'search';
      }
      if (matchesSel(host, '[data-testid="sidebar-search-button"], [data-testid="mobile-search-conversations"]')) return 'search';
      if (matchesSel(host, '[data-testid="settings-button"], a[href="/settings"]') || ((inSidebar || inHeader) && (/\blucide-settings\b|\blucide-cog\b/.test(cls) || glyph === 'settings' || (!isMaterial && !CLEAR_NEG_RE.test(meta) && (/\bsettings\b|系统设置/.test(meta) || txt === '系统设置' || txt === 'Settings'))))) return 'settings';
      if (!CLEAR_NEG_RE.test(meta) && !isUnpin(meta, txt) && (/\blucide-pin\b/.test(cls) || ((inSidebar || inHeader) && glyph === 'keep') || (!glyph && /\bpin\b|置顶|固定/.test(meta)))) return 'pin';
      if ((inSidebar || inHeader) && (/\blucide-ellipsis\b|\blucide-more-horizontal\b/.test(cls) || glyph === 'more_horiz' || (!glyph && isMoreMeta(meta, txt, false)))) return 'more';
      return '';
    }

    function hasFastSkip(el, batchSafe) {
      if (!el || typeof el.closest !== 'function') return false;
      if (batchSafe && batchSafe.has(el)) return false;
      if (fastSkipCache) {
        const walked = [];
        for (let cur = el, depth = 0; cur && depth < 64; cur = cur.parentElement || cur.parentNode, depth++) {
          if (cur.nodeType !== undefined && cur.nodeType !== 1) continue;
          if (fastSkipCache.get(cur) === true) {
            for (let i = 0; i < walked.length; i++) {
              if (walked[i].isConnected !== false) fastSkipCache.set(walked[i], true);
            }
            return true;
          }
          walked.push(cur);
        }
      }
      try {
        const hit = el.closest(FAST_SKIP_ANCESTOR);
        if (hit) {
          if (fastSkipCache) {
            if (hit.isConnected !== false) fastSkipCache.set(hit, true);
            for (let p = el, depth = 0; p && p !== hit && depth < 64; p = p.parentElement || p.parentNode, depth++) {
              if ((p.nodeType === undefined || p.nodeType === 1) && p.isConnected !== false) fastSkipCache.set(p, true);
            }
          }
          return true;
        }
        if (batchSafe) {
          for (let p = el, depth = 0; p && depth < 64; p = p.parentElement || p.parentNode, depth++) {
            if (p.nodeType === undefined || p.nodeType === 1) batchSafe.add(p);
          }
        }
      } catch (e) {}
      return false;
    }

    function tagSingleSvg(svg, force) {
      if (!svg) return;
      if (force) { if (classifiedSvgs) classifiedSvgs.delete(svg); }
      else if (classifiedSvgs && classifiedSvgs.has(svg)) return;
      const next = classifySvg(svg), prev = attrVal(svg, ICON_ATTR);
      if (next) { if (prev !== next) { try { svg.setAttribute(ICON_ATTR, next); } catch (e) {} } }
      else if (prev) { try { svg.removeAttribute(ICON_ATTR); } catch (e) {} }
      if (classifiedSvgs) classifiedSvgs.add(svg);
    }

    function scanIcons(root, force) {
      const forceRescan = force !== false;
      try {
        if (isSvg(root)) { tagSingleSvg(root, forceRescan); return; }
        const scope = root && typeof root.querySelectorAll === 'function' ? root : document;
        if (!scope || typeof scope.querySelectorAll !== 'function') return;
        const svgs = scope.querySelectorAll('svg');
        for (let i = 0; i < svgs.length; i++) tagSingleSvg(svgs[i], forceRescan);
      } catch (e) {}
    }

    let dirtyRoots = new Set(), rafId = 0, timerId = 0, disposed = false, taggerActive = false;
    function cancelFlush() {
      if (rafId && typeof cancelAnimationFrame === 'function') { try { cancelAnimationFrame(rafId); } catch (e) {} rafId = 0; }
      if (timerId) { try { clearTimeout(timerId); } catch (e) {} timerId = 0; }
    }
    function flushDirtyRoots() {
      rafId = 0; timerId = 0;
      if (disposed || !taggerActive || dirtyRoots.size === 0) return;
      const rootSet = dirtyRoots; dirtyRoots = new Set();
      const batchSafe = new Set();
      rootSet.forEach((r) => {
        if (!r || r.isConnected === false) return;
        for (let p = r.parentNode; p; p = p.parentNode) if (rootSet.has(p) || (fastSkipCache && fastSkipCache.get(p) === true)) return;
        if (hasFastSkip(r, batchSafe)) return;
        if (isSvg(r)) tagSingleSvg(r, false);
        else if (typeof r.querySelectorAll === 'function') scanIcons(r, false);
      });
    }
    function scheduleFlush() {
      if (disposed || !taggerActive || rafId || timerId) return;
      if (typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(flushDirtyRoots);
      } else {
        timerId = setTimeout(flushDirtyRoots, 16);
      }
    }
    function stopObserver() {
      dirtyRoots.clear(); cancelFlush();
      if (window.__ag_icon_tagger_observer) { try { window.__ag_icon_tagger_observer.disconnect(); } catch (e) {} window.__ag_icon_tagger_observer = null; }
    }
    function queueHostSvgs(hostEl) {
      if (!hostEl || typeof hostEl.querySelectorAll !== 'function') return false;
      const svgs = hostEl.querySelectorAll('svg');
      if (!svgs || svgs.length === 0) return false;
      for (let i = 0; i < svgs.length; i++) {
        if (classifiedSvgs) classifiedSvgs.delete(svgs[i]);
        dirtyRoots.add(svgs[i]);
      }
      return true;
    }
    function startObserver() {
      if (disposed || !taggerActive || !document.body || typeof MutationObserver !== 'function' || window.__ag_icon_tagger_observer) return;
      try {
        const obs = new MutationObserver((records) => {
          if (disposed || !taggerActive) return;
          let queued = false;
          const batchSafe = new Set();
          for (let i = 0; i < records.length; i++) {
            const rec = records[i];
            if (!rec) continue;
            if (rec.type === 'attributes') {
              const target = rec.target;
              if (!target || target.nodeType !== 1) continue;
              if (rec.attributeName === 'd') {
                const parentSvg = target.parentElement || target.parentNode;
                if (String(target.tagName || '').toLowerCase() !== 'path' || !isSvg(parentSvg) || attrVal(parentSvg, 'viewBox') !== MATERIAL_VIEWBOX) continue;
                if (hasFastSkip(parentSvg, batchSafe)) continue;
                if (classifiedSvgs) classifiedSvgs.delete(parentSvg);
                dirtyRoots.add(parentSvg);
                queued = true;
                continue;
              }
              if (hasFastSkip(target, batchSafe)) continue;
              if (isSvg(target)) {
                if (classifiedSvgs) classifiedSvgs.delete(target);
                dirtyRoots.add(target);
                if ((rec.attributeName === 'class' || rec.attributeName === 'hidden' || rec.attributeName === 'aria-hidden') && typeof target.closest === 'function') {
                  const parentHost = target.closest('button, a, [role="button"]');
                  if (parentHost && !hasFastSkip(parentHost, batchSafe)) queueHostSvgs(parentHost);
                }
                queued = true;
                continue;
              }
              const tag = (target.tagName || '').toUpperCase();
              const isHost = tag === 'BUTTON' || tag === 'A' || attrVal(target, 'role') === 'button';
              let hostEl = isHost ? target : null;
              if (!hostEl && (rec.attributeName === 'class' || rec.attributeName === 'hidden' || rec.attributeName === 'aria-hidden') && typeof target.closest === 'function') {
                const parentHost = target.closest('button, a, [role="button"]');
                if (parentHost && !hasFastSkip(parentHost, batchSafe)) hostEl = parentHost;
              }
              if (hostEl && queueHostSvgs(hostEl)) queued = true;
              continue;
            }
            if (rec.type !== 'childList') continue;
            const target = rec.target;
            if (target && target.nodeType === 1 && hasFastSkip(target, batchSafe)) continue;
            if (target && target.nodeType === 1) {
              if (isSvg(target)) {
                if (classifiedSvgs) classifiedSvgs.delete(target);
                dirtyRoots.add(target);
                queued = true;
              } else {
                const tag = (target.tagName || '').toUpperCase();
                const hostEl =
                  tag === 'BUTTON' || tag === 'A' || attrVal(target, 'role') === 'button'
                    ? target
                    : typeof target.closest === 'function'
                    ? target.closest('button, a, [role="button"]')
                    : null;
                if (hostEl && !hasFastSkip(hostEl, batchSafe) && queueHostSvgs(hostEl)) {
                  queued = true;
                }
              }
            }
            if (!rec.addedNodes || rec.addedNodes.length === 0) continue;
            for (let j = 0; j < rec.addedNodes.length; j++) {
              const node = rec.addedNodes[j];
              if (!node || node.nodeType !== 1 || !node.tagName) continue;
              if (matchesSel(node, FAST_SKIP_ANCESTOR)) { if (fastSkipCache && node.isConnected !== false) fastSkipCache.set(node, true); continue; }
              if (isSvg(node)) { if (classifiedSvgs) classifiedSvgs.delete(node); dirtyRoots.add(node); queued = true; }
              else if ((!node.children || node.children.length > 0) && typeof node.querySelector === 'function' && node.querySelector('svg')) { dirtyRoots.add(node); queued = true; }
            }
          }
          if (queued) scheduleFlush();
        });
        obs.observe(document.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: [
            'class', 'aria-label', 'data-ag-orig-aria-label', 'title', 'data-ag-orig-title',
            'hidden', 'aria-hidden', 'data-testid', 'data-sidecar-id',
            'd', 'viewBox', 'data-location-kind', 'data-project-icon'
          ]
        });
        window.__ag_icon_tagger_observer = obs;
      } catch (e) {}
    }

    function stopTagging() { taggerActive = false; stopObserver(); clearAllIconTags(); }
    function syncTaggerLifecycle(detail) {
      if (disposed) return;
      if (!shouldTagIcons(detail)) { stopTagging(); return; }
      if (!document.body || taggerActive) return;
      taggerActive = true;
      scanIcons(document, true);
      startObserver();
    }

    window.__ag_tag_icons = (root, force) => { if (disposed || !shouldTagIcons()) { stopTagging(); return; } scanIcons(root, force); };
    const onThemeChanged = (ev) => syncTaggerLifecycle(ev && ev.detail);
    if (typeof window.addEventListener === 'function') {
      window.__ag_icon_tagger_theme_fn = onThemeChanged;
      window.addEventListener('agytheme:theme-changed', onThemeChanged);
    }
    let onIconDcl = null;
    if (Array.isArray(window.__ag_cleanup_fns)) {
      window.__ag_cleanup_fns.push(() => {
        disposed = true; taggerActive = false; stopObserver();
        if (onIconDcl && typeof window.removeEventListener === 'function') {
          try { window.removeEventListener('DOMContentLoaded', onIconDcl); } catch (e) {}
          onIconDcl = null;
        }
        if (window.__ag_icon_tagger_theme_fn === onThemeChanged) {
          try { window.removeEventListener('agytheme:theme-changed', onThemeChanged); } catch (e) {}
          window.__ag_icon_tagger_theme_fn = null;
        }
        window.__ag_tag_icons = null;
        clearAllIconTags();
      });
    }
    if (document.body) syncTaggerLifecycle();
    else if (typeof window.addEventListener === 'function') {
      onIconDcl = () => { onIconDcl = null; if (!disposed) syncTaggerLifecycle(); };
      window.addEventListener('DOMContentLoaded', onIconDcl, { once: true });
    }
  })();
