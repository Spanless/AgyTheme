  // ============================================================
  // Wide Editorial Theme Cards (Left Real Canvas + Right Monograph)
  // ============================================================

  function resolveCardSubtitle(t, modeKey) {
    const modeSub = t && t.sceneSubtitle && typeof t.sceneSubtitle[modeKey] === 'string' ? t.sceneSubtitle[modeKey].trim() : '';
    if (modeSub) return modeSub;
    if (t && typeof t.subtitle === 'string' && t.subtitle.trim()) return t.subtitle.trim();
    return '';
  }

  const SAFE_STORE_PREVIEW_RE = /^data:image\/(?:webp|png|jpeg);base64,[A-Za-z0-9+/=\s]+$/i;

  function sanitizePreviewCssValue(raw) {
    if (typeof raw !== 'string') return '';
    const s = raw.trim();
    if (!s || s.length > 32768) return '';
    if (/[;{}\r\n\\]|\/\*/.test(s)) return '';
    if (/\b(?:image-set|-webkit-image-set|expression)\s*\(/i.test(s)) return '';
    const urlRe = /url\s*\(\s*(['"]?)(.*?)\1\s*\)/gi;
    let m;
    while ((m = urlRe.exec(s)) !== null) {
      const target = String(m[2] || '').trim();
      if (!/^data:image\/(?:webp|png|jpeg|gif|svg\+xml)[;,]/i.test(target)) {
        return '';
      }
    }
    if (/url\s*\(/i.test(s.replace(urlRe, ''))) return '';
    return s;
  }

  function resolveStageBackdrop(t, modeKey) {
    const modeBg =
      t && t.stageFallback && typeof t.stageFallback[modeKey] === 'string'
        ? sanitizePreviewCssValue(t.stageFallback[modeKey])
        : '';
    if (modeBg) return modeBg;
    const sw = t && t.swatches && Array.isArray(t.swatches[modeKey]) ? t.swatches[modeKey] : [];
    const c0 = sanitizePreviewCssValue(sw[0]);
    const c1 = sanitizePreviewCssValue(sw[1]);
    if (c0 && c1) return 'linear-gradient(145deg, ' + c0 + ' 0%, ' + c1 + ' 100%)';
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

  function applyPreviewSlotStyle(el, slot, mode, isComposerSlot) {
    if (!el || !slot || typeof slot !== 'object' || !el.style) return false;
    const modeKey = mode === 'dark' ? 'dark' : 'light';
    const modeOverride = slot[modeKey] && typeof slot[modeKey] === 'object' ? slot[modeKey] : null;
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
      ['opacity', 'opacity']
    ];
    for (let i = 0; i < map.length; i++) {
      const key = map[i][0];
      const prop = map[i][1];
      const val =
        modeOverride && typeof modeOverride[key] === 'string' && modeOverride[key].trim()
          ? modeOverride[key]
          : slot[key];
      const safeVal = sanitizePreviewCssValue(val);
      if (safeVal) {
        el.style[prop] = safeVal;
        applied = true;
      } else {
        el.style[prop] = '';
      }
    }
    const image = (modeOverride && modeOverride.image) || slot.image;
    const safeImage = sanitizePreviewCssValue(image);
    // Clearing backgroundImage after setting the shorthand also erases a
    // gradient supplied via the slot background (notably the paint ridge).
    if (safeImage) {
      el.style.backgroundImage = safeImage;
      applied = true;
    } else if (isComposerSlot && !el.style.background) {
      el.style.backgroundImage = 'var(--sk-crest-image, none)';
    }
    return applied || Boolean(slot.light || slot.dark);
  }

  function hasCompiledPreviewTokens(themeId) {
    if (!themeId || !document) return false;
    const needle = '[data-scene-theme="' + themeId + '"]';
    const previewEl = byId('ag-studio-preview-tokens');
    if (previewEl) {
      return (previewEl.textContent || '').indexOf(needle) >= 0;
    }
    if (!document.head || typeof document.head.querySelectorAll !== 'function') return false;
    const styles = document.head.querySelectorAll('style');
    for (let i = 0; i < styles.length; i++) {
      const txt = styles[i].textContent || '';
      if (txt.indexOf(needle) >= 0) return true;
    }
    return false;
  }

  function applyCustomStageFallbackVars(stageEl, themeObj, mode) {
    if (!stageEl || !themeObj || !stageEl.style || typeof stageEl.style.setProperty !== 'function') return;
    // Preview tokens for all discovered built-in & user themes are compiled into #ag-studio-preview-tokens;
    // only fall back to swatch-derived inline vars if no compiled rule exists for this theme ID.
    if (hasCompiledPreviewTokens(String(themeObj.id || ''))) {
      if (typeof stageEl.style.removeProperty === 'function') {
        const keys = ['--sk-shell', '--sk-bg', '--sk-composer', '--sk-accent', '--sk-send-bg', '--sk-send-fg'];
        for (let i = 0; i < keys.length; i++) stageEl.style.removeProperty(keys[i]);
      }
      return;
    }
    const sw = themeObj.swatches && Array.isArray(themeObj.swatches[mode]) ? themeObj.swatches[mode] : [];
    const c0 = sanitizePreviewCssValue(sw[0]);
    const c1 = sanitizePreviewCssValue(sw[1]);
    const c2 = sanitizePreviewCssValue(sw[2]);
    const c3 = sanitizePreviewCssValue(sw[3]);
    const accent = sanitizePreviewCssValue(themeObj.accent && themeObj.accent[mode]) || c3;
    const canRemove = typeof stageEl.style.removeProperty === 'function';
    if (c0) stageEl.style.setProperty('--sk-shell', c0);
    else if (canRemove) stageEl.style.removeProperty('--sk-shell');
    if (c1) stageEl.style.setProperty('--sk-bg', c1);
    else if (canRemove) stageEl.style.removeProperty('--sk-bg');
    if (c2) stageEl.style.setProperty('--sk-composer', c2);
    else if (canRemove) stageEl.style.removeProperty('--sk-composer');
    if (accent) {
      stageEl.style.setProperty('--sk-accent', accent);
      stageEl.style.setProperty('--sk-send-bg', accent);
      stageEl.style.setProperty('--sk-send-fg', isLightColor(accent) ? '#111318' : '#FFFFFF');
    } else if (canRemove) {
      stageEl.style.removeProperty('--sk-accent');
      stageEl.style.removeProperty('--sk-send-bg');
      stageEl.style.removeProperty('--sk-send-fg');
    }
  }

  // Authentic Antigravity Home UI skeleton overlaid cleanly on top of the live WebGL2 canvas:
  // frosted left sidebar + quiet upper-middle greeting + bottom-anchored composer island.
  function buildStageSkeleton(themeObj, initialMode) {
    const preview = themeObj && themeObj.preview && typeof themeObj.preview === 'object' ? themeObj.preview : null;
    const skel = createEl('div', 'ag-st-skel');
    skel.setAttribute('aria-hidden', 'true');
    let gSlot = null;
    let cSlot = null;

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
      gSlot = createEl('i', 'ag-st-skel-greeting-slot');
      if (applyPreviewSlotStyle(gSlot, preview.greetingSlot, initialMode, false)) {
        greet.appendChild(gSlot);
      } else {
        gSlot = null;
      }
    }
    main.appendChild(greet);

    const composer = createEl('div', 'ag-st-skel-composer');
    if (preview && preview.composerSlot) {
      cSlot = createEl('div', 'ag-st-skel-composer-slot');
      if (applyPreviewSlotStyle(cSlot, preview.composerSlot, initialMode, true)) {
        composer.appendChild(cSlot);
      } else {
        cSlot = null;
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
    skel.__agSyncSlots = (mode) => {
      if (gSlot && preview && preview.greetingSlot) {
        applyPreviewSlotStyle(gSlot, preview.greetingSlot, mode, false);
      }
      if (cSlot && preview && preview.composerSlot) {
        applyPreviewSlotStyle(cSlot, preview.composerSlot, mode, true);
      }
    };
    return skel;
  }

  function findThemeDisplayName(id) {
    for (let i = 0; i < st.themes.length; i++) {
      const t = st.themes[i];
      if (t && t.id === id) {
        return (typeof t.name === 'string' && t.name.trim()) || id;
      }
    }
    return id;
  }

  function renderThemeCard(t, index) {
    const id = String(t.id || '');
    const themeEnabled = isStudioThemeEnabled();
    const active = themeEnabled && id !== '' && id === st.activeTheme;
    const queued = !themeEnabled && st.settingsLoaded && id !== '' && id === st.committedTheme;
    const cardMode = st.cardModes[id] === 'dark' || st.cardModes[id] === 'light' ? st.cardModes[id] : st.mode;
    st.cardModes[id] = cardMode;

    const displayName = (t && typeof t.name === 'string' && t.name.trim()) || id;
    const desc = (t && typeof t.description === 'string' && t.description.trim()) || '';

    const card = createEl('article', 'ag-st-card' + (active ? ' is-active' : '') + (queued ? ' is-queued' : ''));
    card.setAttribute('role', 'button');
    card.tabIndex = 0;
    card.setAttribute('data-theme-id', id);
    card.setAttribute('data-active', active ? 'true' : 'false');
    card.setAttribute('data-queued', queued ? 'true' : 'false');
    card.setAttribute('aria-pressed', active || queued ? 'true' : 'false');
    card.setAttribute('aria-label', displayName);

    // Left: 16:10 live WebGL2 artwork canvas + authentic Antigravity Home UI skeleton
    // Static-wallpaper-only user themes render via CSS --sk-wallpaper on .ag-st-stage;
    // skipping the opaque 2D fallback canvas prevents burying the wallpaper image.
    const isStaticWallpaperOnly = !(t && t.hasScene) && !!(t && t.backdrop && t.backdrop.hasStaticWallpaper);
    const stage = createEl('div', 'ag-st-stage');
    stage.setAttribute('data-scene-theme', id);
    stage.setAttribute('data-scene-mode', cardMode);
    stage.style.setProperty('--st-stage-fallback', resolveStageBackdrop(t, cardMode));
    applyCustomStageFallbackVars(stage, t, cardMode);

    let mainCanvas = null;
    if (!isStaticWallpaperOnly) {
      mainCanvas = createEl('canvas', 'ag-st-stage-canvas');
      mainCanvas.width = StudioSceneEngine.RENDER_W;
      mainCanvas.height = StudioSceneEngine.RENDER_H;
      mainCanvas.setAttribute('aria-hidden', 'true');
      stage.appendChild(mainCanvas);
    }
    const skel = buildStageSkeleton(t, cardMode);
    stage.appendChild(skel);

    // Right: Monograph editorial metadata + Light/Dark live thumbnail switchers
    const body = createEl('div', 'ag-st-card-body');

    const top = createEl('div', 'ag-st-card-top');
    const idxWrap = createEl('div', 'ag-st-card-meta');
    const idxLabel = (index + 1 < 10 ? '0' : '') + (index + 1);
    idxWrap.appendChild(createEl('span', 'ag-st-card-idx', idxLabel));
    if (t && t.source === 'official') {
      const ver = t.version ? String(t.version).trim().replace(/^v/i, '') : '';
      idxWrap.appendChild(
        createEl('span', 'ag-st-card-source is-official', '拓展' + (ver ? ' · v' + ver : ''))
      );
    } else if (t && t.source === 'user') {
      idxWrap.appendChild(createEl('span', 'ag-st-card-source', '自定义'));
    }
    if (t && t.hasBlockedScene) {
      idxWrap.appendChild(createEl('span', 'ag-st-card-blocked', '动态背景未启用'));
    }
    top.appendChild(idxWrap);

    const isOfficial = Boolean(t && t.source === 'official');
    const isUser = Boolean(t && t.source === 'user');
    const isExternal = isOfficial || isUser;
    const stateSlot = createEl('div', 'ag-st-card-state' + (isExternal ? ' has-actions' : ''));
    if (isExternal) {
      const extSource = isUser ? 'user' : 'official';
      const confirmKey = extSource + ':' + id;
      const actions = createEl('div', 'ag-st-card-actions');
      actions.addEventListener('click', (e) => {
        if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
      });
      const busy = st.storeBusyIds[confirmKey] || st.storeBusyIds[id] || '';
      if (isOfficial) {
        const updateVer = resolveOfficialUpdateVersion(t);
        if (updateVer) {
          const updBtn = createButton(
            'button',
            'themeUpdate',
            'ag-st-card-action is-accent',
            busy === 'updating' ? '更新中…' : '更新 v' + updateVer
          );
          updBtn.setAttribute('data-card-action', 'update');
          updBtn.disabled = Boolean(busy);
          updBtn.addEventListener('click', (e) => {
            if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
            installStoreTheme(id, true);
          });
          actions.appendChild(updBtn);
        }
      }
      const confirming = st.storeUninstallConfirmId === confirmKey;
      const rmBtn = createButton(
        'button',
        'themeUninstall',
        'ag-st-card-action is-danger' + (confirming ? ' is-confirm' : ''),
        busy === 'uninstalling' ? '卸载中…' : confirming ? '确认卸载' : '卸载'
      );
      rmBtn.setAttribute('data-card-action', 'uninstall');
      rmBtn.disabled = Boolean(busy);
      rmBtn.addEventListener('click', (e) => {
        if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
        requestUninstallExternalTheme(id, extSource);
      });
      actions.appendChild(rmBtn);
      stateSlot.appendChild(actions);
    }
    const activeBadge = createEl('span', 'ag-st-card-active');
    activeBadge.appendChild(createEl('i'));
    activeBadge.appendChild(createEl('span', '', '使用中'));
    stateSlot.appendChild(activeBadge);
    stateSlot.appendChild(createEl('span', 'ag-st-card-queued', '已选 · 待启用'));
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
      if (skel && typeof skel.__agSyncSlots === 'function') skel.__agSyncSlots(m);
      subEl.textContent = resolveCardSubtitle(t, m);
      for (let k = 0; k < thumbBtns.length; k++) {
        const on = thumbBtns[k].getAttribute('data-thumb-mode') === m;
        thumbBtns[k].classList.toggle('is-selected', on);
        thumbBtns[k].setAttribute('aria-pressed', on ? 'true' : 'false');
      }
      if (mainCanvas) {
        StudioSceneEngine.attach(mainCanvas, id, m, true, true, true, true);
      }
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
    if (mainCanvas) {
      StudioSceneEngine.attach(mainCanvas, id, cardMode, true, true, true, false);
      StudioSceneEngine.bindStageHover(stage, mainCanvas, id, () => st.cardModes[id] || st.mode);
    }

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

    const cards = createEl('div', 'ag-st-loading-cards');
    cards.setAttribute('role', 'status');
    cards.setAttribute('aria-label', '正在加载主题列表');
    for (let i = 0; i < 3; i++) {
      cards.appendChild(createLoadingCard(i * 140));
    }
    grid.appendChild(cards);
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
    const focused = document.activeElement;
    const oldCard = focused && focused.closest && focused.closest('[data-theme-id]');
    const focusId = oldCard && oldCard.getAttribute('data-theme-id');
    const focusMode = oldCard && focused.getAttribute ? focused.getAttribute('data-thumb-mode') : null;
    const focusAction = oldCard && focused.getAttribute ? focused.getAttribute('data-card-action') : null;
    StudioSceneEngine.stopHover();
    StudioSceneEngine.resetSubscribers();
    st.galleryLoading = false;
    grid.removeAttribute('aria-busy');
    grid.textContent = '';
    if (!Array.isArray(st.themes) || st.themes.length === 0) {
      st.themesSig = '';
      grid.appendChild(createEl('div', 'ag-st-empty', '暂无主题'));
      syncThemeNotice();
      renderStoreSection();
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
    if (focusId) {
      const card = Array.from(grid.children).find((el) => el.getAttribute('data-theme-id') === focusId);
      let target = null;
      if (card && (focusAction === 'update' || focusAction === 'uninstall')) {
        target = card.querySelector('[data-card-action="' + focusAction + '"]:not(:disabled)');
      }
      if (!target && card && (focusMode === 'light' || focusMode === 'dark')) {
        target = card.querySelector('[data-thumb-mode="' + focusMode + '"]');
      }
      if (!target) {
        target = card;
      }
      if (target && typeof target.focus === 'function') {
        target.focus({ preventScroll: true });
      }
    }
    syncThemeNotice();
    renderStoreSection();
  }

  // ============================================================
  // Extension Theme Store Section (Lazy GitHub Release Catalog)
  // ============================================================

  function formatPackBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return '';
    if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB';
    return Math.max(1, Math.round(n / 1024)) + ' KB';
  }

  function resolveStorePreviewSrc(item, modeKey) {
    if (!item || typeof item !== 'object') return '';
    const raw =
      modeKey === 'dark'
        ? typeof item.previewDark === 'string'
          ? item.previewDark.trim()
          : ''
        : typeof item.previewLight === 'string'
          ? item.previewLight.trim()
          : '';
    if (!raw || raw.length > 262144) return '';
    return SAFE_STORE_PREVIEW_RE.test(raw) ? raw : '';
  }

  function renderStoreCard(item) {
    const id = String(item.id || '');
    const cardMode = st.storeCardModes[id] === 'dark' || st.storeCardModes[id] === 'light' ? st.storeCardModes[id] : st.mode;
    st.storeCardModes[id] = cardMode;

    const displayName = (typeof item.name === 'string' && item.name.trim()) || id;
    const desc = (typeof item.description === 'string' && item.description.trim()) || '';
    const busy = st.storeBusyIds[id] || '';
    const sizeLabel = formatPackBytes(item.sizeBytes);
    const metaLabel = (item.version ? 'v' + item.version : '') + (item.version && sizeLabel ? ' · ' : '') + sizeLabel;

    const card = createEl('article', 'ag-st-card ag-st-store-card');
    card.setAttribute('data-store-theme-id', id);

    // Left 16:10 artwork preview stage with miniature Antigravity UI skeleton
    const stage = createEl('div', 'ag-st-stage');
    stage.setAttribute('data-scene-theme', id);
    stage.setAttribute('data-scene-mode', cardMode);
    stage.style.setProperty('--st-stage-fallback', resolveStageBackdrop(item, cardMode));
    applyCustomStageFallbackVars(stage, item, cardMode);

    const previewImg = createEl('img', 'ag-st-stage-img');
    previewImg.alt = displayName + ' 预览';
    previewImg.decoding = 'async';
    previewImg.addEventListener('error', () => {
      previewImg.hidden = true;
      previewImg.removeAttribute('src');
    });
    const initSrc = resolveStorePreviewSrc(item, cardMode);
    if (initSrc) {
      previewImg.hidden = false;
      previewImg.src = initSrc;
    } else {
      previewImg.hidden = true;
      previewImg.removeAttribute('src');
    }
    stage.appendChild(previewImg);

    const skel = buildStageSkeleton(item, cardMode);
    stage.appendChild(skel);

    // Right metadata + Download action + Light/Dark preview thumbnails
    const body = createEl('div', 'ag-st-card-body');

    const top = createEl('div', 'ag-st-card-top');
    const metaWrap = createEl('div', 'ag-st-card-meta');
    metaWrap.appendChild(createEl('span', 'ag-st-card-source is-official', '拓展'));
    if (metaLabel) {
      metaWrap.appendChild(createEl('span', 'ag-st-store-meta', metaLabel));
    }
    top.appendChild(metaWrap);

    const dlBtn = createButton('buttonPrimary', 'install', 'ag-st-store-btn' + (busy ? ' is-busy' : ''));
    const needsEngine = item.status === 'needs_engine';
    dlBtn.disabled = Boolean(busy) || needsEngine;
    if (needsEngine) {
      dlBtn.textContent = '需要 AgyTheme ' + (item.minEngine || '新版');
    } else if (busy) {
      const sp = createEl('span', 'ag-st-spinner');
      sp.setAttribute('aria-hidden', 'true');
      dlBtn.appendChild(sp);
      dlBtn.appendChild(createEl('span', '', '下载校验中…'));
    } else {
      dlBtn.textContent = '下载安装';
    }
    dlBtn.addEventListener('click', (e) => {
      if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
      installStoreTheme(id, false);
    });
    top.appendChild(dlBtn);
    body.appendChild(top);

    const copy = createEl('div', 'ag-st-card-copy');
    copy.appendChild(createEl('h2', 'ag-st-card-name', displayName));
    const subEl = createEl('div', 'ag-st-card-sub', resolveCardSubtitle(item, cardMode));
    copy.appendChild(subEl);
    if (desc) {
      copy.appendChild(createEl('p', 'ag-st-card-desc', desc));
    }
    body.appendChild(copy);

    const thumbs = createEl('div', 'ag-st-thumbs');
    const thumbBtns = [];
    function setStoreCardMode(nextMode) {
      const m = nextMode === 'dark' ? 'dark' : 'light';
      if (st.storeCardModes[id] === m) return;
      st.storeCardModes[id] = m;
      stage.setAttribute('data-scene-mode', m);
      stage.style.setProperty('--st-stage-fallback', resolveStageBackdrop(item, m));
      applyCustomStageFallbackVars(stage, item, m);
      if (skel && typeof skel.__agSyncSlots === 'function') skel.__agSyncSlots(m);
      subEl.textContent = resolveCardSubtitle(item, m);
      const nextSrc = resolveStorePreviewSrc(item, m);
      if (nextSrc) {
        previewImg.hidden = false;
        previewImg.src = nextSrc;
      } else {
        previewImg.hidden = true;
        previewImg.removeAttribute('src');
      }
      for (let k = 0; k < thumbBtns.length; k++) {
        const on = thumbBtns[k].getAttribute('data-thumb-mode') === m;
        thumbBtns[k].classList.toggle('is-selected', on);
        thumbBtns[k].setAttribute('aria-pressed', on ? 'true' : 'false');
      }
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
      tb.style.setProperty('--st-thumb-bg', resolveStageBackdrop(item, ms.key));
      const tSrc = resolveStorePreviewSrc(item, ms.key);
      if (tSrc) {
        const tim = createEl('img', 'ag-st-thumb-img');
        tim.alt = '';
        tim.decoding = 'async';
        tim.setAttribute('aria-hidden', 'true');
        tim.addEventListener('error', () => {
          tim.hidden = true;
          tim.removeAttribute('src');
        });
        tim.src = tSrc;
        tb.appendChild(tim);
      }
      tb.appendChild(createEl('span', 'ag-st-thumb-tag', ms.label));
      tb.addEventListener('click', (e) => {
        if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
        setStoreCardMode(ms.key);
      });
      thumbBtns.push(tb);
      thumbs.appendChild(tb);
    }

    body.appendChild(thumbs);
    card.appendChild(stage);
    card.appendChild(body);
    return card;
  }

  function renderStoreSection() {
    const sec = dom.storeSec || byId('ag-st-store-sec');
    const grid = dom.storeGrid || byId('ag-st-store-grid');
    const statusEl = dom.storeStatus || byId('ag-st-store-status');
    const summaryEl = dom.storeSummary || byId('ag-st-store-summary');
    const refreshBtn = dom.storeRefreshBtn || byId('ag-st-store-refresh');
    if (!sec || !grid || !statusEl) return;

    if (refreshBtn) {
      refreshBtn.disabled = Boolean(st.storeLoading);
      refreshBtn.textContent = st.storeLoading ? '刷新中…' : '刷新';
      refreshBtn.setAttribute('aria-busy', st.storeLoading ? 'true' : 'false');
    }

    const installedIds = Object.create(null);
    if (Array.isArray(st.themes)) {
      for (let i = 0; i < st.themes.length; i++) {
        if (st.themes[i] && st.themes[i].id) installedIds[st.themes[i].id] = st.themes[i].source || 'builtin';
      }
    }

    const catalog = Array.isArray(st.storeCatalog) ? st.storeCatalog : [];
    const downloadable = catalog.filter(
      (item) => item && item.id && item.status !== 'builtin' && !installedIds[item.id]
    );
    const updatableCount = catalog.filter((item) => item && item.status === 'update_available').length;
    const readyCount = downloadable.filter((item) => item.status !== 'needs_engine').length;

    if (summaryEl) {
      if (st.storeLoading) {
        summaryEl.textContent = st.storeLoaded ? '正在刷新拓展主题清单…' : '正在获取拓展主题清单…';
      } else if (downloadable.length > 0) {
        summaryEl.textContent =
          (readyCount > 0 ? readyCount + ' 款可下载' : '更新 AgyTheme 后可下载') +
          (updatableCount > 0 ? ' · ' + updatableCount + ' 款可更新' : '') +
          (st.storeStale ? ' · 离线' : '');
      } else if (st.storeLoaded && catalog.length > 0) {
        if (updatableCount > 0) {
          summaryEl.textContent = updatableCount + ' 款已安装主题可更新' + (st.storeStale ? ' · 离线' : '');
        } else {
          summaryEl.textContent = '全部拓展主题均已安装' + (st.storeStale ? ' · 离线' : '');
        }
      } else if (st.storeLoaded) {
        summaryEl.textContent = '当前暂无可下载的拓展主题';
      } else if (st.storeError) {
        summaryEl.textContent = '暂时离线 · 不影响已安装主题';
      } else {
        summaryEl.textContent = '按需下载';
      }
    }

    statusEl.textContent = '';
    if (st.storeLoading && !st.storeLoaded && downloadable.length === 0) {
      statusEl.hidden = false;
      const sp = createEl('span', 'ag-st-spinner');
      sp.setAttribute('aria-hidden', 'true');
      statusEl.appendChild(sp);
      statusEl.appendChild(createEl('span', '', '正在获取拓展主题…'));
    } else if (st.storeStale && st.storeError) {
      statusEl.hidden = false;
      statusEl.appendChild(createEl('span', '', '当前处于离线缓存模式'));
      const retryBtn = createButton('textButton', 'retry', 'ag-st-text-btn', '重试');
      retryBtn.addEventListener('click', () => loadStoreCatalog(true));
      statusEl.appendChild(retryBtn);
    } else if (st.storeError) {
      statusEl.hidden = false;
      statusEl.appendChild(createEl('span', '', st.storeError));
      const retryBtn = createButton('textButton', 'retry', 'ag-st-text-btn', '重试');
      retryBtn.addEventListener('click', () => loadStoreCatalog(true));
      statusEl.appendChild(retryBtn);
    } else {
      statusEl.hidden = true;
    }

    grid.textContent = '';
    if (downloadable.length === 0) {
      grid.hidden = true;
      return;
    }
    grid.hidden = false;
    const frag = typeof document.createDocumentFragment === 'function' ? document.createDocumentFragment() : null;
    for (let i = 0; i < downloadable.length; i++) {
      const card = renderStoreCard(downloadable[i]);
      if (frag) frag.appendChild(card);
      else grid.appendChild(card);
    }
    if (frag) grid.appendChild(frag);
  }

  function refreshGalleryOrDefer() {
    st.themesSig = '';
    if (!st.bootReady && mcpSdk) {
      st.bootGalleryDeferred = true;
    } else if ((typeof document !== 'undefined' && document.hidden) || st.tab !== 'gallery') {
      st.galleryDirty = true;
      renderStoreSection();
    } else {
      st.galleryDirty = false;
      renderGallery();
    }
  }

  function cancelLazyStoreCatalog() {
    if (st.storeLazyRaf && typeof cancelAnimationFrame === 'function') {
      try {
        cancelAnimationFrame(st.storeLazyRaf);
      } catch (e) {}
      st.storeLazyRaf = 0;
    }
    if (st.storeLazyTimer) {
      clearTimeout(st.storeLazyTimer);
      st.storeLazyTimer = 0;
    }
  }

  function canAutoLoadStoreCatalog() {
    return Boolean(
      mcpConnected &&
      !st.disposed &&
      !(typeof document !== 'undefined' && document.hidden) &&
      st.tab === 'gallery' &&
      !st.storeLoaded &&
      !st.storeLoading
    );
  }

  function scheduleLazyStoreCatalog() {
    if (!canAutoLoadStoreCatalog()) return;
    if (st.storeLazyRaf || st.storeLazyTimer) return;
    const armTimer = () => {
      st.storeLazyRaf = 0;
      if (!canAutoLoadStoreCatalog()) return;
      st.storeLazyTimer = setTimeout(() => {
        st.storeLazyTimer = 0;
        if (!canAutoLoadStoreCatalog()) return;
        loadStoreCatalog(false);
      }, 120);
    };
    if (typeof requestAnimationFrame === 'function') {
      st.storeLazyRaf = requestAnimationFrame(armTimer);
    } else {
      armTimer();
    }
  }

  function loadStoreCatalog(force) {
    cancelLazyStoreCatalog();
    if (!mcpConnected || st.disposed || st.storeLoading) return Promise.resolve();
    const manual = Boolean(force);
    st.storeLoading = true;
    if (manual) st.storeError = '';
    renderStoreSection();
    return callBackend('studio_store_catalog', { force: manual })
      .then((res) => {
        st.storeLoading = false;
        if (st.disposed) return;
        st.storeLoaded = true;
        if (res && Array.isArray(res.themes)) {
          st.storeCatalog = res.themes;
        }
        st.storeStale = Boolean(res && res.stale);
        st.storeError = (res && typeof res.error === 'string' && res.error.trim()) || '';
        const hasThemes = Array.isArray(st.themes) && st.themes.length > 0;
        const nextSig = hasThemes ? themesSignature(st.themes) : '';
        if (hasThemes && nextSig !== st.themesSig) {
          if ((typeof document !== 'undefined' && document.hidden) || st.tab !== 'gallery') {
            st.galleryDirty = true;
            renderStoreSection();
          } else {
            st.galleryDirty = false;
            renderGallery();
          }
        } else {
          renderStoreSection();
        }
        if (manual) {
          if (st.storeStale) {
            showToast('远端暂不可达，当前显示本地缓存清单', false);
          } else {
            showToast('已刷新拓展主题', false);
          }
        }
      })
      .catch((err) => {
        st.storeLoading = false;
        if (st.disposed) return;
        st.storeError = (err && err.message) || '无法连接主题市场';
        if (st.storeLoaded && Array.isArray(st.storeCatalog) && st.storeCatalog.length > 0) {
          st.storeStale = true;
        }
        renderStoreSection();
        if (manual) {
          showToast(st.storeError, true);
        }
      });
  }

  function installStoreTheme(id, isUpdate) {
    if (!id || st.disposed || st.storeBusyIds[id] || st.storeBusyIds['official:' + id] || st.storeBusyIds['user:' + id]) {
      return;
    }
    st.storeBusyIds[id] = isUpdate ? 'updating' : 'installing';
    if (isUpdate) {
      refreshGalleryOrDefer();
    } else {
      renderStoreSection();
    }
    callBackend('studio_store_install', {
      id,
      known: Object.assign({}, studioHookKeys)
    })
      .then((res) => {
        delete st.storeBusyIds[id];
        if (st.disposed) return;
        if (res && res.catalog && Array.isArray(res.catalog.themes)) {
          st.storeCatalog = res.catalog.themes;
          st.storeLoaded = true;
          st.storeStale = false;
          st.storeError = '';
        }
        st.storeMutationSeq = (st.storeMutationSeq || 0) + 1;
        const savingNow = Boolean(st.pendingSaveCount > 0 || st.themeSaving);
        st.themesSig = '';
        let ingested = false;
        if (typeof studioSync === 'object' && studioSync && typeof studioSync.ingestPayload === 'function') {
          ingested = studioSync.ingestPayload(res, {
            keepActiveTheme: Boolean(st.themeSaving),
            preserveOptimisticConfig: savingNow
          });
        } else if (res && res.settings) {
          applySettingsData({ ...res.settings, cursor: res.cursor || '' }, Boolean(st.themeSaving), res.themeCss, res.previewCss);
          ingested = true;
        }
        if (!ingested) {
          refreshGalleryOrDefer();
        }
        const installedTheme = Array.isArray(st.themes) ? st.themes.find((t) => t && t.id === id) : null;
        const name = (installedTheme && installedTheme.name) || id;
        if (installedTheme && installedTheme.hasBlockedScene) {
          showToast((isUpdate ? '已更新「' : '已安装「') + name + '」（开启「自定义脚本」可启用动态背景）', false);
        } else {
          showToast(isUpdate ? '已更新「' + name + '」' : '已安装「' + name + '」，点击卡片即可切换', false);
        }
      })
      .catch((err) => {
        delete st.storeBusyIds[id];
        if (st.disposed) return;
        if (isUpdate) {
          refreshGalleryOrDefer();
        } else {
          renderStoreSection();
        }
        showToast((err && err.message) || (isUpdate ? '更新主题失败' : '下载安装失败'), true);
      });
  }

  function requestUninstallExternalTheme(id, source) {
    if (!id || st.disposed || st.storeBusyIds[id] || st.storeBusyIds['official:' + id] || st.storeBusyIds['user:' + id]) {
      return;
    }
    const extSource = source === 'user' ? 'user' : 'official';
    const confirmKey = extSource + ':' + id;
    if (st.storeUninstallConfirmId !== confirmKey) {
      st.storeUninstallConfirmId = confirmKey;
      if (st.storeUninstallTimer) clearTimeout(st.storeUninstallTimer);
      st.storeUninstallTimer = setTimeout(() => {
        st.storeUninstallTimer = 0;
        if (st.disposed) return;
        if (st.storeUninstallConfirmId === confirmKey) {
          st.storeUninstallConfirmId = '';
          refreshGalleryOrDefer();
          syncThemeNotice();
        }
      }, 3500);
      refreshGalleryOrDefer();
      syncThemeNotice();
      return;
    }
    if (st.storeUninstallTimer) {
      clearTimeout(st.storeUninstallTimer);
      st.storeUninstallTimer = 0;
    }
    st.storeUninstallConfirmId = '';
    st.storeBusyIds[confirmKey] = 'uninstalling';
    refreshGalleryOrDefer();
    syncThemeNotice();
    const hadSourceCard =
      Array.isArray(st.themes) &&
      st.themes.some((x) => x && x.id === id && x.source === extSource);
    const prevName = hadSourceCard ? findThemeDisplayName(id) : id;
    callBackend('studio_store_uninstall', {
      id,
      source: extSource,
      known: Object.assign({}, studioHookKeys)
    })
      .then((res) => {
        delete st.storeBusyIds[confirmKey];
        if (st.disposed) return;
        if (res && res.catalog && Array.isArray(res.catalog.themes)) {
          st.storeCatalog = res.catalog.themes;
        }
        st.storeMutationSeq = (st.storeMutationSeq || 0) + 1;
        if (
          st.themeSaving &&
          (st.activeTheme === id ||
            st.committedTheme === id ||
            (st.settings && st.settings.config && st.settings.config.theme === id))
        ) {
          ++st.themeReqSeq;
          st.themeSaving = false;
        }
        const savingNow = Boolean(st.pendingSaveCount > 0 || st.themeSaving);
        st.themesSig = '';
        let ingested = false;
        if (typeof studioSync === 'object' && studioSync && typeof studioSync.ingestPayload === 'function') {
          ingested = studioSync.ingestPayload(res, {
            keepActiveTheme: Boolean(st.themeSaving),
            preserveOptimisticConfig: savingNow,
            resetThemeIfId: id
          });
        } else if (res && res.settings) {
          applySettingsData({ ...res.settings, cursor: res.cursor || '' }, Boolean(st.themeSaving), res.themeCss, res.previewCss);
          ingested = true;
        }
        if (!ingested) {
          refreshGalleryOrDefer();
        }
        syncThemeNotice();
        const restoredUnderlying =
          extSource === 'user' &&
          hadSourceCard &&
          Array.isArray(st.themes) &&
          st.themes.some((x) => x && x.id === id);
        showToast(
          restoredUnderlying
            ? '已卸载自定义「' + prevName + '」，已恢复原主题'
            : '已卸载「' + prevName + '」',
          false
        );
      })
      .catch((err) => {
        delete st.storeBusyIds[confirmKey];
        if (st.disposed) return;
        refreshGalleryOrDefer();
        syncThemeNotice();
        showToast((err && err.message) || '卸载失败', true);
      });
  }

  function syncGalleryActiveState() {
    const grid = dom.grid || byId('ag-st-grid');
    const cards = grid ? grid.children : document.querySelectorAll('.ag-st-card[data-theme-id]');
    const themeEnabled = isStudioThemeEnabled();
    for (let i = 0; i < cards.length; i++) {
      const card = cards[i];
      const themeId = typeof card.getAttribute === 'function' ? card.getAttribute('data-theme-id') : null;
      if (!themeId) continue;
      const on = themeEnabled && themeId === st.activeTheme;
      const queued = !themeEnabled && st.settingsLoaded && themeId === st.committedTheme;
      card.classList.toggle('is-active', on);
      card.classList.toggle('is-queued', queued);
      card.setAttribute('data-active', on ? 'true' : 'false');
      card.setAttribute('data-queued', queued ? 'true' : 'false');
      card.setAttribute('aria-pressed', on || queued ? 'true' : 'false');
    }
    syncThemeNotice();
    renderStoreSection();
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
    if (
      !id ||
      st.disposed ||
      st.storeBusyIds[id] === 'uninstalling' ||
      st.storeBusyIds['official:' + id] === 'uninstalling' ||
      st.storeBusyIds['user:' + id] === 'uninstalling'
    ) {
      return;
    }
    const prevTheme = st.committedTheme || st.activeTheme || '';
    const prevActiveTheme = st.activeTheme || '';
    const styleEl = document.getElementById('ag-theme-pack');
    const prevCss =
      styleEl && typeof styleEl.__agRawCss === 'string'
        ? styleEl.__agRawCss
        : styleEl && typeof styleEl.textContent === 'string'
          ? styleEl.textContent
          : '';
    const canApplyVisual = isStudioThemeEnabled();
    if (st.settings && st.settings.config) {
      const nextCfg = cloneConfig(st.settings.config);
      nextCfg.theme = id;
      st.settings = Object.assign({}, st.settings, { config: nextCfg });
    }
    if (canApplyVisual) {
      st.activeTheme = id;
      syncGalleryActiveState();
      if (Object.prototype.hasOwnProperty.call(st.themeCssCache, id)) {
        if (document.documentElement) {
          document.documentElement.setAttribute('data-ag-theme', id);
        }
        fetchStudioThemeCss(id, '');
      }
    } else {
      st.committedTheme = id;
      syncGalleryActiveState();
    }

    st.themeSaving = true;
    const seq = ++st.themeReqSeq;
    const saveSeq = ++st.settingsSaveSeq;
    const run = () => {
      if (st.disposed || seq !== st.themeReqSeq) return;
      const storeSeq = st.storeMutationSeq || 0;
      return callBackend('studio_save_settings', { theme: id })
        .then((raw) => {
          if (st.disposed || seq !== st.themeReqSeq) return;
          const storeChanged = storeSeq !== (st.storeMutationSeq || 0);
          let data = raw;
          if (storeChanged && data && typeof data === 'object') {
            data = Object.assign({}, data, {
              themes: st.themes,
              themeErrors: (st.settings && st.settings.themeErrors) || data.themeErrors,
              cursor: ''
            });
            delete data.previewCss;
          }
          const resolvedTheme =
            (data && data.config && typeof data.config.theme === 'string' && data.config.theme.trim()) || id;
          st.committedTheme = resolvedTheme;
          st.lastSettingsAt = Date.now();
          if (data && typeof data === 'object') {
            if (typeof data.themeCss === 'string' && data.themeCss.trim() && !isHostCraftCss(data.themeCss)) {
              st.themeCssCache[resolvedTheme] = data.themeCss;
            }
          }
          const enabledNow = isStudioThemeEnabled(data);
          if (enabledNow) {
            st.activeTheme = resolvedTheme;
          }
          if (saveSeq === st.settingsSaveSeq) {
            applySettingsData(data, true);
          } else if (
            enabledNow &&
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
          if (!enabledNow) {
            const name = findThemeDisplayName(resolvedTheme);
            const masterOff = Boolean(data && data.config && data.config.enabled === false);
            const modOff = Boolean(data && data.config && data.config.modules && data.config.modules.theme === false);
            if (masterOff) {
              showToast('已选定「' + name + '」，启用 AgyTheme 后生效', false);
            } else if (modOff) {
              showToast('已选定「' + name + '」，开启「主题外观」后生效', false);
            } else {
              showToast('已选定「' + name + '」', false);
            }
          }
        })
        .catch((err) => {
          if (st.disposed || seq !== st.themeReqSeq) return;
          const rollbackTheme = prevTheme;
          st.committedTheme = rollbackTheme;
          if (st.settings && st.settings.config) {
            const nextCfg = cloneConfig(st.settings.config);
            nextCfg.theme = rollbackTheme;
            st.settings = Object.assign({}, st.settings, { config: nextCfg });
          }
          if (canApplyVisual && isStudioThemeEnabled()) {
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
          } else {
            syncGalleryActiveState();
          }
          showToast((err && err.message) || '保存失败', true);
        });
    };
    st.settingsSaveQueue = st.settingsSaveQueue.then(run, run).finally(() => {
      if (seq === st.themeReqSeq) {
        st.themeSaving = false;
        if (!st.disposed && st.pendingSaveCount === 0 && !hasBusyStoreOps()) {
          studioSync.refresh();
        }
      }
    });
  }
