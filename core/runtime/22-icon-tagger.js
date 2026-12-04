  // React-safe semantic SVG icon tagger: ONLY sets/removes `data-ag-icon` attributes on <svg> elements.
  // Never adds, removes, or mutates child nodes inside React-managed trees.
  (() => {
    if (IS_SWARM_PLUGIN_FRAME) return;

    const ICON_ATTR = 'data-ag-icon';
    const FAST_SKIP_ANCESTOR =
      '[data-markdown-root], .prose, .markdown, [data-testid="user-message-content"], ' +
      '[data-lexical-editor="true"], .monaco-editor, .monaco-diff-editor, .xterm, ' +
      '[role="menu"], [role="listbox"], [data-radix-popper-content-wrapper], ' +
      '#ag-telemetry-dock, #ag-live-metrics-pill, .ag-live-metrics-pill, #ag-live-metrics-tooltip, #ag-telemetry-hover, ' +
      '#ag-studio-overlay, #ag-studio-iframe, [data-ag-scene-bg], [data-ag-probe="1"]';
    const EXCLUDE_SELECTOR =
      FAST_SKIP_ANCESTOR +
      ', [data-ag-icon-ignore], ' +
      '[role="listbox"], [role="menu"], [role="option"], [role="menuitem"], ' +
      '[data-radix-popper-content-wrapper], [data-radix-menu-content], ' +
      '[data-select-popup], .agy-overlay, .agy-fastpick, .quick-input-widget, ' +
      '[class*="bottom-full"]';

    const SIDEBAR_SELECTOR = '.bg-sidebar, aside, [data-testid="sidebar"]';
    const COMPOSER_SELECTOR =
      '#' +
      String(SELECTORS.inputBoxId || 'antigravity.agentSidePanelInputBox').replace(/\./g, '\\.') +
      ', [data-testid="side-question-tab-composer"]';
    const HOME_HERO_SELECTOR = '[data-testid="home-greeting"], [data-testid="home-splash-content"]';

    if (window.__ag_icon_tagger_observer) {
      try {
        window.__ag_icon_tagger_observer.disconnect();
      } catch (e) {}
      window.__ag_icon_tagger_observer = null;
    }

    function clearAllIconTags() {
      try {
        if (!document || typeof document.querySelectorAll !== 'function') return;
        const tagged = document.querySelectorAll('svg[' + ICON_ATTR + ']');
        for (let i = 0; i < tagged.length; i++) {
          try {
            tagged[i].removeAttribute(ICON_ATTR);
          } catch (e) {}
        }
      } catch (e) {}
    }

    if (!ENABLED || MODULES.theme === false) {
      clearAllIconTags();
      window.__ag_tag_icons = null;
      return;
    }

    function attrVal(el, name) {
      if (!el || typeof el.getAttribute !== 'function') return '';
      const v = el.getAttribute(name);
      return typeof v === 'string' ? v.trim() : '';
    }

    function matchesSel(el, sel) {
      if (!el || typeof el.matches !== 'function') return false;
      try {
        return el.matches(sel);
      } catch (e) {
        return false;
      }
    }

    function getSvgClass(svg) {
      const c = attrVal(svg, 'class');
      if (c) return c.toLowerCase();
      try {
        if (svg.className && typeof svg.className.baseVal === 'string') {
          return svg.className.baseVal.toLowerCase();
        }
      } catch (e) {}
      return '';
    }

    const pathSigCache = typeof WeakMap === 'function' ? new WeakMap() : null;
    function getSvgPathSig(svg) {
      if (!svg) return '';
      if (pathSigCache && pathSigCache.has(svg)) return pathSigCache.get(svg);
      let sig = '';
      try {
        if (typeof svg.querySelectorAll !== 'function') return '';
        const nodes = svg.querySelectorAll('path, polyline, polygon, line, circle, rect');
        if (nodes && nodes.length > 0) {
          const parts = [];
          const max = Math.min(nodes.length, 10);
          for (let i = 0; i < max; i++) {
            const n = nodes[i];
            const tag = (n.tagName || '').toLowerCase();
            if (tag === 'path') {
              const d = attrVal(n, 'd');
              if (d) parts.push('p:' + d.replace(/\s+/g, ' '));
            } else if (tag === 'polyline' || tag === 'polygon') {
              const pts = attrVal(n, 'points');
              if (pts) parts.push(tag[0] + ':' + pts.replace(/\s+/g, ' '));
            } else if (tag === 'circle') {
              parts.push('c:' + attrVal(n, 'cx') + ',' + attrVal(n, 'cy') + ',' + attrVal(n, 'r'));
            } else if (tag === 'rect') {
              parts.push('r:' + attrVal(n, 'width') + 'x' + attrVal(n, 'height'));
            } else if (tag === 'line') {
              parts.push(
                'l:' + attrVal(n, 'x1') + ',' + attrVal(n, 'y1') + '-' + attrVal(n, 'x2') + ',' + attrVal(n, 'y2')
              );
            }
          }
          sig = parts.join('|');
        }
      } catch (e) {}
      if (pathSigCache) pathSigCache.set(svg, sig);
      return sig;
    }

    function isDropdownChevron(svg, cls, sig) {
      if (/\blucide-chevron-(down|up)\b|\blucide-chevrons-up-down\b|\blucide-caret\b/.test(cls)) {
        return true;
      }
      if (!sig) return false;
      // Standard 24x24 Lucide chevron-down / chevron-up / chevrons-up-down paths
      if (
        /^p:m6 9 6 6 6-6$/i.test(sig) ||
        /^p:m6 9l6 6 6-6$/i.test(sig) ||
        /^p:m18 15-6-6-6 6$/i.test(sig) ||
        /^p:m7 15 5 5 5-5\|p:m7 9 5-5 5 5$/i.test(sig)
      ) {
        return true;
      }
      return false;
    }

    function isPrimaryButtonSvg(svg, host) {
      if (!host || typeof host.querySelectorAll !== 'function') return true;
      const svgs = host.querySelectorAll('svg');
      if (!svgs || svgs.length <= 1) return true;
      for (let i = 0; i < svgs.length; i++) {
        const s = svgs[i];
        const c = getSvgClass(s);
        const sig = isDropdownChevron(s, c, '') ? '' : getSvgPathSig(s);
        if (isDropdownChevron(s, c, sig)) continue;
        return s === svg;
      }
      return false;
    }

    function gatherMeta(el) {
      if (!el) return '';
      const fields = [
        attrVal(el, 'data-testid'),
        attrVal(el, 'href'),
        attrVal(el, 'aria-label'),
        attrVal(el, 'data-ag-orig-aria-label'),
        attrVal(el, 'title'),
        attrVal(el, 'data-ag-orig-title')
      ];
      return fields.filter(Boolean).join(' ').toLowerCase();
    }

    function getCompactText(el) {
      if (!el || typeof el.textContent !== 'string') return '';
      const raw = el.textContent.replace(/\s+/g, ' ').trim();
      return raw.length <= 48 ? raw : '';
    }

    function matchByClass(cls, inComposer, inSidebar, inHeaderOrTopbar) {
      if (!cls) return '';
      if (/\blucide-panel-left\b|\blucide-sidebar-left\b/.test(cls)) return 'sidebar-toggle';
      if (/\blucide-panel-right\b|\blucide-sidebar-right\b/.test(cls)) return 'panel-right';
      if (/\blucide-search\b/.test(cls)) return 'search';
      if (/\blucide-square-pen\b|\blucide-pen-square\b|\blucide-message-square-plus\b/.test(cls)) return 'new-chat';
      if (/\blucide-clock\b|\blucide-timer\b|\blucide-alarm-clock\b|\blucide-workflow\b/.test(cls) && inSidebar) {
        return 'automation';
      }
      if (/\blucide-sparkles\b|\blucide-wand-sparkles\b|\blucide-puzzle\b|\blucide-blocks\b/.test(cls) && inSidebar) {
        return 'skills';
      }
      if (/\blucide-folder\b|\blucide-folder-open\b|\blucide-folder-closed\b/.test(cls)) return 'folder';
      if (/\blucide-list-filter\b|\blucide-filter\b|\blucide-sliders-horizontal\b/.test(cls) && inSidebar) {
        return 'filter';
      }
      if (/\blucide-pin\b|\blucide-pin-off\b/.test(cls)) return 'pin';
      if (/\blucide-settings\b|\blucide-cog\b/.test(cls)) return 'settings';
      if (/\blucide-activity\b|\blucide-gauge\b/.test(cls) && inHeaderOrTopbar) return 'telemetry';
      if (/\blucide-ellipsis\b|\blucide-more-horizontal\b|\blucide-more-vertical\b/.test(cls)) return 'more';
      if (inComposer) {
        if (/\blucide-laptop\b|\blucide-monitor\b|\blucide-computer\b/.test(cls)) return 'local';
        if (/\blucide-git-branch\b|\blucide-git-fork\b/.test(cls)) return 'branch';
        if (/\blucide-plus\b|\blucide-paperclip\b/.test(cls)) return 'attach';
        if (/\blucide-shield\b|\blucide-shield-check\b|\blucide-shield-alert\b/.test(cls)) return 'shield';
        if (/\blucide-mic\b|\blucide-microphone\b/.test(cls)) return 'mic';
        if (/\blucide-square\b|\blucide-circle-stop\b|\blucide-octagon\b/.test(cls)) return 'stop';
        if (/\blucide-arrow-up\b|\blucide-send\b|\blucide-corner-down-left\b/.test(cls)) return 'send';
      }
      if (inHeaderOrTopbar || inSidebar) {
        if (/\blucide-arrow-left\b/.test(cls)) return 'nav-back';
        if (/\blucide-arrow-right\b/.test(cls)) return 'nav-forward';
      }
      return '';
    }

    function matchByPathSig(sig, inComposer, inSidebar, inHeaderOrTopbar) {
      if (!sig) return '';
      // Panel left / right (18x18 rect + vertical divider at x=9 or x=15)
      if (sig.indexOf('r:18x18') !== -1) {
        if (/p:m9 3v18/i.test(sig) || /l:9,3-9,21/i.test(sig)) return 'sidebar-toggle';
        if (/p:m15 3v18/i.test(sig) || /l:15,3-15,21/i.test(sig)) return 'panel-right';
      }
      // Magnifying glass (search)
      if (/c:11,11,8/.test(sig) && /21 21/i.test(sig)) return 'search';
      // Folder silhouette
      if (/p:m20 20a2 2 0 0 0 2-2v8/i.test(sig) || /p:m4 20h16a2 2 0 0 0 2-2v8/i.test(sig) || /p:m22 19a2/i.test(sig)) {
        return 'folder';
      }
      // Three-dot overflow (more)
      if (
        (sig.indexOf('c:12,12,1') !== -1 && sig.indexOf('c:19,12,1') !== -1 && sig.indexOf('c:5,12,1') !== -1) ||
        (sig.indexOf('c:12,12,1') !== -1 && sig.indexOf('c:12,5,1') !== -1 && sig.indexOf('c:12,19,1') !== -1)
      ) {
        return 'more';
      }
      // Pin
      if (/p:m12 17v5/i.test(sig) && (inSidebar || inHeaderOrTopbar)) return 'pin';
      // Filter (3 decreasing horizontal bars or funnel)
      if (
        inSidebar &&
        ((/p:m3 6h18/i.test(sig) && /p:m7 12h10/i.test(sig)) || /p:m22 3h2l8 9\.46/i.test(sig))
      ) {
        return 'filter';
      }
      // Settings cog
      if (/p:m12\.22 2h-\.44/i.test(sig) && sig.indexOf('c:12,12,3') !== -1) return 'settings';
      if (inComposer) {
        // Git branch
        if (sig.indexOf('c:18,6,3') !== -1 && sig.indexOf('c:6,18,3') !== -1) return 'branch';
        // Plus / attach
        if (
          (/p:m5 12h14/i.test(sig) && /p:m12 5v14/i.test(sig)) ||
          (/l:12,5-12,19/.test(sig) && /l:5,12-19,12/.test(sig))
        ) {
          return 'attach';
        }
        // Shield
        if (/p:m20 13c0 5-3\.5 7\.5-7\.66 8\.95/i.test(sig) || /p:m12 22s8-4 8-10v5/i.test(sig)) {
          return 'shield';
        }
        // Microphone
        if (/p:m12 2a3 3 0 0 0-3 3v7/i.test(sig) || /p:m19 10v2a7 7 0 0 1-14 0/i.test(sig)) {
          return 'mic';
        }
        // Send arrow-up or paper plane
        if (
          (/p:m5 12l7-7 7 7/i.test(sig) || /p:m5 12 7-7 7 7/i.test(sig)) &&
          /p:m12 19v5/i.test(sig)
        ) {
          return 'send';
        }
      }
      if (inHeaderOrTopbar || inSidebar) {
        if ((/p:m12 19-7-7 7-7/i.test(sig) || /p:m12 19l-7-7 7-7/i.test(sig)) && /p:m19 12h5/i.test(sig)) {
          return 'nav-back';
        }
        if ((/p:m12 5 7 7-7 7/i.test(sig) || /p:m12 5l7 7-7 7/i.test(sig)) && /p:m5 12h14/i.test(sig)) {
          return 'nav-forward';
        }
      }
      return '';
    }

    const inputBoxIdRaw = String(SELECTORS.inputBoxId || 'antigravity.agentSidePanelInputBox');
    const fastSkipCache = typeof WeakMap === 'function' ? new WeakMap() : null;

    function classifySvg(svg) {
      if (!svg || typeof svg.closest !== 'function') return '';

      const cls = getSvgClass(svg);
      const isClsChevron = /\blucide-chevron-(down|up)\b|\blucide-chevrons-up-down\b|\blucide-caret\b/.test(cls);

      // Single upward ancestor walk replaces ~10 separate closest() traversals per SVG.
      let host = null;
      let homeRoot = null;
      let bgCard = null;
      let inComposer = false;
      let inSidebar = false;
      let inConvRow = false;
      let inHeaderOrTopbar = false;

      if (svg.parentElement || svg.parentNode) {
        for (let cur = svg, depth = 0; cur && depth < 64; cur = cur.parentElement || cur.parentNode, depth++) {
          if (typeof cur.nodeType === 'number' && cur.nodeType !== 1) continue;
          const cid = cur.id || (cur.getAttribute ? cur.getAttribute('id') : '');
          if (cid === 'ag-sidebar-studio-btn') return 'studio';
          if (cid === 'ag-telemetry-dock-btn') return 'telemetry';
          if (fastSkipCache && fastSkipCache.get(cur) === true) return '';
          if (matchesSel(cur, EXCLUDE_SELECTOR)) {
            if (fastSkipCache && cur.isConnected !== false && matchesSel(cur, FAST_SKIP_ANCESTOR)) {
              fastSkipCache.set(cur, true);
              if (svg.isConnected !== false) fastSkipCache.set(svg, true);
            }
            return '';
          }
          const tag = (cur.tagName || '').toUpperCase();
          const role = cur.getAttribute ? cur.getAttribute('role') || '' : '';
          const tid = cur.getAttribute ? cur.getAttribute('data-testid') || '' : '';
          if (!host && (tag === 'BUTTON' || tag === 'A' || role === 'button')) host = cur;
          if (!homeRoot && (tid === 'home-greeting' || tid === 'home-splash-content')) homeRoot = cur;
          if (!inComposer && (cid === inputBoxIdRaw || tid === 'side-question-tab-composer')) inComposer = true;
          if (!bgCard && (cur.classList ? cur.classList.contains('bg-card') : matchesSel(cur, '.bg-card'))) bgCard = cur;
          if (!inSidebar && (tag === 'ASIDE' || tid === 'sidebar' || (cur.classList ? cur.classList.contains('bg-sidebar') : matchesSel(cur, '.bg-sidebar')))) {
            inSidebar = true;
          }
          if (!inConvRow && tid === 'conversation-row-sidebar') inConvRow = true;
          if (
            !inHeaderOrTopbar &&
            (tag === 'HEADER' || tag === 'NAV' || role === 'toolbar' || tid === 'titlebar' || tid === 'top-bar')
          ) {
            inHeaderOrTopbar = true;
          }
        }
      } else {
        if (svg.closest('#ag-sidebar-studio-btn')) return 'studio';
        if (svg.closest('#ag-telemetry-dock-btn')) return 'telemetry';
        if (svg.closest(EXCLUDE_SELECTOR)) return '';
        homeRoot = svg.closest(HOME_HERO_SELECTOR);
        host = svg.closest('button, a, [role="button"]');
        inComposer = Boolean(svg.closest(COMPOSER_SELECTOR));
        bgCard = inComposer ? svg.closest('.bg-card') : null;
        inSidebar = Boolean(svg.closest(SIDEBAR_SELECTOR));
        inConvRow = Boolean(svg.closest('[data-testid="conversation-row-sidebar"]'));
        inHeaderOrTopbar = Boolean(
          svg.closest('header, nav, [role="toolbar"], [data-testid="titlebar"], [data-testid="top-bar"]')
        );
      }

      // Home empty-state center arch logo
      if (homeRoot && !host && !inComposer) {
        return 'hero-logo';
      }

      // Fast-path skip dropdown chevrons before checking parent labels
      if (isClsChevron) {
        return '';
      }

      if (inComposer && bgCard) {
        if (
          !matchesSel(bgCard, '.surface-composer-card') &&
          typeof bgCard.querySelector === 'function' &&
          !bgCard.querySelector('[data-lexical-editor="true"]')
        ) {
          return '';
        }
      }

      // 4. Semantic match via SVG class name BEFORE computing path signatures (skips querySelectorAll on Lucide icons).
      const byCls = matchByClass(cls, inComposer, inSidebar, inHeaderOrTopbar);
      if (byCls) return byCls;

      // Check path-based chevron skip lazily only when class matching did not identify the icon.
      let cachedSig = null;
      const getSig = () => {
        if (cachedSig === null) cachedSig = getSvgPathSig(svg);
        return cachedSig;
      };
      if (host && isDropdownChevron(svg, cls, getSig())) {
        return '';
      }

      // 5. Semantic match via interactive ancestor attributes & text
      if (host) {
        const meta = (gatherMeta(svg) + ' ' + gatherMeta(host)).trim();
        const txt = getCompactText(host);
        const primary = isPrimaryButtonSvg(svg, host);

        if (inComposer) {
          if (primary) {
            if (
              matchesSel(host, '[data-testid="location-selector-trigger"]') ||
              /\blocation-selector\b|this computer|本机/.test(meta) ||
              /^(本机|local|this computer|remote|远程)$/i.test(txt)
            ) {
              return 'local';
            }
            if (
              matchesSel(host, '[data-testid="branch-pill-trigger"], [data-testid="project-branch-picker"]') ||
              /\bbranch\b|分支/.test(meta)
            ) {
              return 'branch';
            }
            if (
              matchesSel(host, '[data-testid="project-selector-trigger"], [aria-label^="Select project"], [aria-label^="选择项目"]') ||
              /\b(project-selector|select project|workspace|folder)\b|选择项目|工作区|文件夹/.test(meta)
            ) {
              return 'folder';
            }
            if (
              matchesSel(host, '[data-testid="permissions-selector-trigger"], [data-testid="permissions-preset-option-default"]') ||
              /\bpermission|shield\b|自动判断|审批|权限/.test(meta) ||
              /^(自动判断|auto|auto-approve|ask|审批)$/i.test(txt)
            ) {
              return 'shield';
            }
            if (/\b(cancel|stop|abort)\b|取消|停止/.test(meta)) {
              return 'stop';
            }
            if (/\b(attach|add context|add file|upload|insert)\b|附件|添加上下文|上传/.test(meta) || txt === '+') {
              return 'attach';
            }
            if (
              !matchesSel(host, '[data-testid="voice-live-pill"]') &&
              /\b(mic|microphone|dictat|speech|voice input)\b|麦克风|语音输入/.test(meta)
            ) {
              return 'mic';
            }
            if (
              matchesSel(host, 'button[type="submit"], [data-testid="send-button"], [data-testid="voice-live-pill"]') ||
              /\b(send|submit|voice-live)\b|发送|提交/.test(meta)
            ) {
              return 'send';
            }
          }
        } else if (inSidebar) {
          if (inConvRow) {
            // Inside conversation rows, only tag pin / more action buttons
            if (/\b(pin|unpin)\b|置顶|固定/.test(meta)) return 'pin';
            if (/\b(more|options|menu|actions)\b|更多/.test(meta)) return 'more';
          } else if (primary) {
            if (
              matchesSel(host, '[data-testid="settings-button"], a[href="/settings"]') ||
              /\bsettings\b|系统设置/.test(meta) ||
              txt === '系统设置' ||
              txt === 'Settings'
            ) {
              return 'settings';
            }
            if (
              matchesSel(host, 'a[href="/automations"]') ||
              /\bautomation/i.test(meta) ||
              txt === '自动化任务' ||
              txt === 'Automations' ||
              txt === '自动化'
            ) {
              return 'automation';
            }
            if (
              matchesSel(host, 'a[href="/customizations"], a[href="/skills"]') ||
              /\b(customization|skill)/i.test(meta) ||
              txt === '技能与自定义' ||
              txt === 'Customizations' ||
              txt === 'Skills'
            ) {
              return 'skills';
            }
            if (
              /\b(new-chat|new-conversation|new conversation|new chat)\b|新建对话|新对话/.test(meta) ||
              txt === '新建对话' ||
              txt === 'New conversation' ||
              txt === 'New chat'
            ) {
              return 'new-chat';
            }
            if (/\b(toggle sidebar|collapse sidebar|expand sidebar|sidebar-toggle)\b|侧边栏/.test(meta)) {
              return 'sidebar-toggle';
            }
            if (/\b(go back|navigate back|nav-back)\b|^back$|后退|返回/.test(meta)) {
              return 'nav-back';
            }
            if (/\b(go forward|navigate forward|nav-forward)\b|^forward$|前进/.test(meta)) {
              return 'nav-forward';
            }
            if (/\b(search|find)\b|搜索|查找/.test(meta)) {
              return 'search';
            }
            if (/\b(filter|sort)\b|筛选|过滤/.test(meta)) {
              return 'filter';
            }
            if (/\b(pin|unpin)\b|置顶|固定/.test(meta)) {
              return 'pin';
            }
            if (/\b(folder|workspace|open folder|project)\b|工作区|文件夹/.test(meta)) {
              return 'folder';
            }
            if (/\b(more|options|menu)\b|更多/.test(meta)) {
              return 'more';
            }
          }
        } else if (primary) {
          // Header / global toolbar
          if (matchesSel(host, '[data-testid="settings-button"]') || /\bsettings\b|系统设置/.test(meta)) {
            return 'settings';
          }
          if (/\b(toggle sidebar|collapse sidebar|expand sidebar|sidebar-toggle)\b|侧边栏/.test(meta)) {
            return 'sidebar-toggle';
          }
          if (/\b(panel-right|right panel|aux pane|inspector|toggle right)\b|右侧面板|辅栏/.test(meta)) {
            return 'panel-right';
          }
          if (/\b(go back|navigate back|nav-back)\b|^back$|后退|返回/.test(meta)) {
            return 'nav-back';
          }
          if (/\b(go forward|navigate forward|nav-forward)\b|^forward$|前进/.test(meta)) {
            return 'nav-forward';
          }
          if (/\b(search|find)\b|搜索/.test(meta)) {
            return 'search';
          }
          if (/\b(pin|unpin)\b|置顶|固定/.test(meta)) {
            return 'pin';
          }
          if (/\b(more|overflow|menu)\b|更多/.test(meta) && inHeaderOrTopbar) {
            return 'more';
          }
        }
      }

      // 6. Clean SVG path geometry fallback
      return matchByPathSig(getSig(), inComposer, inSidebar, inHeaderOrTopbar);
    }

    const classifiedSvgs = typeof WeakSet === 'function' ? new WeakSet() : null;
    let dirtyRoots = new Set();

    function isSvgElement(node) {
      return Boolean(node && (node.tagName === 'svg' || node.tagName === 'SVG'));
    }

    function hasFastSkipAncestor(el, batchSafe) {
      if (!el || typeof el.closest !== 'function') return false;
      if (fastSkipCache) {
        if (fastSkipCache.get(el) === true) return true;
        if (el.parentElement && fastSkipCache.get(el.parentElement) === true) {
          if (el.isConnected !== false) fastSkipCache.set(el, true);
          return true;
        }
      }
      if (batchSafe && batchSafe.has(el)) return false;
      try {
        const hit = el.closest(FAST_SKIP_ANCESTOR);
        if (hit) {
          if (fastSkipCache && el.isConnected !== false) {
            fastSkipCache.set(el, true);
            fastSkipCache.set(hit, true);
          }
          return true;
        }
        if (batchSafe) batchSafe.add(el);
        return false;
      } catch (e) {
        return false;
      }
    }

    function containsSvg(node) {
      if (isSvgElement(node)) return true;
      if (typeof node.querySelector === 'function') {
        try {
          return Boolean(node.querySelector('svg'));
        } catch (e) {
          return false;
        }
      }
      if (typeof node.querySelectorAll === 'function') {
        try {
          return node.querySelectorAll('svg').length > 0;
        } catch (e) {
          return false;
        }
      }
      return false;
    }

    function tagSingleSvg(svg, force) {
      if (!svg) return;
      if (!force && classifiedSvgs && classifiedSvgs.has(svg)) return;
      const next = classifySvg(svg);
      const prev = attrVal(svg, ICON_ATTR);
      if (next) {
        if (prev !== next) {
          try {
            svg.setAttribute(ICON_ATTR, next);
          } catch (e) {}
        }
      } else if (prev) {
        try {
          svg.removeAttribute(ICON_ATTR);
        } catch (e) {}
      }
      if (classifiedSvgs) classifiedSvgs.add(svg);
    }

    function scanIcons(root, force) {
      const forceRescan = force !== false;
      try {
        if (isSvgElement(root)) {
          tagSingleSvg(root, forceRescan);
          return;
        }
        const scope = root && typeof root.querySelectorAll === 'function' ? root : document;
        if (!scope || typeof scope.querySelectorAll !== 'function') return;
        const svgs = scope.querySelectorAll('svg');
        for (let i = 0; i < svgs.length; i++) {
          tagSingleSvg(svgs[i], forceRescan);
        }
      } catch (e) {}
    }

    let rafId = 0;
    let timerId = 0;
    let disposed = false;

    function flushDirtyRoots() {
      rafId = 0;
      timerId = 0;
      if (disposed || dirtyRoots.size === 0) return;
      const rootSet = dirtyRoots;
      dirtyRoots = new Set();
      const batchSafe = new Set();
      rootSet.forEach((r) => {
        if (!r || r.isConnected === false) return;
        let covered = false;
        for (let p = r.parentNode; p; p = p.parentNode) {
          if (rootSet.has(p) || (fastSkipCache && fastSkipCache.get(p) === true)) {
            covered = true;
            break;
          }
        }
        if (covered) return;
        if (hasFastSkipAncestor(r, batchSafe)) return;
        if (isSvgElement(r)) {
          tagSingleSvg(r, false);
        } else if (typeof r.querySelectorAll === 'function') {
          scanIcons(r, false);
        }
      });
    }

    function scheduleFlush() {
      if (disposed || rafId || timerId) return;
      if (typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          if (disposed) return;
          if (!timerId) {
            timerId = setTimeout(flushDirtyRoots, 80);
          }
        });
      } else {
        timerId = setTimeout(flushDirtyRoots, 80);
      }
    }

    function startObserver() {
      if (disposed || !document.body || typeof MutationObserver !== 'function') return;
      try {
        const obs = new MutationObserver((records) => {
          let queued = false;
          const batchSafe = new Set();
          for (let i = 0; i < records.length; i++) {
            const rec = records[i];
            if (!rec || rec.type !== 'childList' || !rec.addedNodes || rec.addedNodes.length === 0) {
              continue;
            }
            const target = rec.target;
            if (target && (target.nodeType === 1 || typeof target.closest === 'function') && hasFastSkipAncestor(target, batchSafe)) {
              continue;
            }
            for (let j = 0; j < rec.addedNodes.length; j++) {
              const node = rec.addedNodes[j];
              if (!node) continue;
              if (typeof node.nodeType === 'number' && node.nodeType !== 1) continue;
              if (!node.tagName) continue;
              if (matchesSel(node, FAST_SKIP_ANCESTOR)) {
                if (fastSkipCache && node.isConnected !== false) fastSkipCache.set(node, true);
                continue;
              }
              if (!isSvgElement(node)) {
                if (node.children && node.children.length === 0) continue;
                if (typeof node.querySelector === 'function' && !node.querySelector('svg')) continue;
              }
              dirtyRoots.add(node);
              queued = true;
            }
          }
          if (queued) {
            scheduleFlush();
          }
        });
        obs.observe(document.body, { childList: true, subtree: true });
        window.__ag_icon_tagger_observer = obs;
      } catch (e) {}
    }

    window.__ag_tag_icons = scanIcons;

    function cleanup() {
      disposed = true;
      dirtyRoots.clear();
      if (rafId && typeof cancelAnimationFrame === 'function') {
        try {
          cancelAnimationFrame(rafId);
        } catch (e) {}
        rafId = 0;
      }
      if (timerId) {
        try {
          clearTimeout(timerId);
        } catch (e) {}
        timerId = 0;
      }
      if (window.__ag_icon_tagger_observer) {
        try {
          window.__ag_icon_tagger_observer.disconnect();
        } catch (e) {}
        window.__ag_icon_tagger_observer = null;
      }
      window.__ag_tag_icons = null;
      clearAllIconTags();
    }

    if (Array.isArray(window.__ag_cleanup_fns)) {
      window.__ag_cleanup_fns.push(cleanup);
    }

    if (document.body) {
      scanIcons(document);
      startObserver();
    } else if (typeof window.addEventListener === 'function') {
      const onReady = () => {
        if (disposed) return;
        scanIcons(document);
        startObserver();
      };
      window.addEventListener('DOMContentLoaded', onReady, { once: true });
    }
  })();
