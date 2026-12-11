  // ============================================================
  // Wide Editorial Theme Cards (Left Real Canvas + Right Monograph)
  // ============================================================

  function resolveCardSubtitle(t, modeKey) {
    const modeSub = t && t.sceneSubtitle && typeof t.sceneSubtitle[modeKey] === 'string' ? t.sceneSubtitle[modeKey].trim() : '';
    if (modeSub) return modeSub;
    if (t && typeof t.subtitle === 'string' && t.subtitle.trim()) return t.subtitle.trim();
    return '';
  }

  function resolveStageBackdrop(t, modeKey) {
    const modeBg = t && t.stageFallback && typeof t.stageFallback[modeKey] === 'string' ? t.stageFallback[modeKey].trim() : '';
    if (modeBg) return modeBg;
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

  function applyPreviewSlotStyle(el, slot) {
    if (!el || !slot || typeof slot !== 'object' || !el.style) return false;
    let applied = false;
    const map = [
      ['top', 'top'],
      ['right', 'right'],
      ['bottom', 'bottom'],
      ['left', 'left'],
      ['width', 'width'],
      ['height', 'height'],
      ['borderRadius', 'borderRadius'],
      ['background', 'background'],
      ['image', 'backgroundImage'],
      ['opacity', 'opacity']
    ];
    for (let i = 0; i < map.length; i++) {
      const val = slot[map[i][0]];
      if (typeof val === 'string' && val.trim()) {
        el.style[map[i][1]] = val.trim();
        applied = true;
      }
    }
    return applied;
  }

  function hasCompiledPreviewTokens(themeId) {
    if (!themeId || !document || !document.head || typeof document.head.querySelectorAll !== 'function') return false;
    const needle = '[data-scene-theme="' + themeId + '"]';
    const styles = document.head.querySelectorAll('style');
    for (let i = 0; i < styles.length; i++) {
      const txt = styles[i].textContent || '';
      if (txt.indexOf(needle) >= 0) return true;
    }
    return false;
  }

  function applyCustomStageFallbackVars(stageEl, themeObj, mode) {
    if (!stageEl || !themeObj || !stageEl.style || typeof stageEl.style.setProperty !== 'function') return;
    // Preview tokens for all discovered built-in & user themes are compiled into head <style>;
    // only fall back to swatch-derived inline vars if no compiled rule exists for this theme ID.
    if (hasCompiledPreviewTokens(String(themeObj.id || ''))) return;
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
  function buildStageSkeleton(themeObj) {
    const preview = themeObj && themeObj.preview && typeof themeObj.preview === 'object' ? themeObj.preview : null;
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
    if (preview && preview.greetingSlot) {
      const gSlot = createEl('i', 'ag-st-skel-greeting-slot');
      if (applyPreviewSlotStyle(gSlot, preview.greetingSlot)) {
        greet.appendChild(gSlot);
      }
    }
    main.appendChild(greet);

    const composer = createEl('div', 'ag-st-skel-composer');
    if (preview && preview.composerSlot) {
      const cSlot = createEl('div', 'ag-st-skel-composer-slot');
      if (applyPreviewSlotStyle(cSlot, preview.composerSlot)) {
        composer.appendChild(cSlot);
      }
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

    const displayName = (t && typeof t.name === 'string' && t.name.trim()) || id;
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
    stage.setAttribute('data-scene-border', t && t.borderless ? 'borderless' : 'hairline');
    stage.style.setProperty('--st-stage-fallback', resolveStageBackdrop(t, cardMode));
    applyCustomStageFallbackVars(stage, t, cardMode);

    const mainCanvas = createEl('canvas', 'ag-st-stage-canvas');
    mainCanvas.width = StudioSceneEngine.RENDER_W;
    mainCanvas.height = StudioSceneEngine.RENDER_H;
    mainCanvas.setAttribute('aria-hidden', 'true');
    stage.appendChild(mainCanvas);
    stage.appendChild(buildStageSkeleton(t));

    // Right: Monograph editorial metadata + Light/Dark live thumbnail switchers
    const body = createEl('div', 'ag-st-card-body');

    const top = createEl('div', 'ag-st-card-top');
    const idxWrap = createEl('div', 'ag-st-card-meta');
    const idxLabel = (index + 1 < 10 ? '0' : '') + (index + 1);
    idxWrap.appendChild(createEl('span', 'ag-st-card-idx', idxLabel));
    if (t && t.source === 'user') {
      idxWrap.appendChild(createEl('span', 'ag-st-card-source', '自定义'));
    }
    top.appendChild(idxWrap);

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
