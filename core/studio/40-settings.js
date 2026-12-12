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
      const hasErr = phase === 'error' || Boolean(u.error);
      if (verDot) {
        verDot.style.display = 'inline-block';
        verDot.className = 'ag-st-dot ' + (hasErr ? 'is-err' : 'is-warn');
      }
      verEl.textContent = cur + ' → ' + latest;
      if (hasErr) {
        setInlineNote(noteEl, u.error || u.message || '更新失败，请重试', 'err');
      } else {
        setInlineNote(noteEl, u.releaseNote || '发现新版本', 'warn');
      }
      btn.className = 'ag-st-btn is-primary';
      btn.disabled = st.rollingBack;
      btn.textContent = hasErr ? '重试更新' : '立即更新';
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
    const dirNote = dom.dirNote || byId('ag-st-dir-note');
    if (dirNote) {
      const errs = s && Array.isArray(s.themeErrors) ? s.themeErrors : [];
      if (errs.length > 0) {
        const items = errs.map((e) => {
          const rec = e || {};
          return (rec.id ? String(rec.id) + ': ' : '') + (rec.error ? String(rec.error) : '格式无效');
        });
        const prefix = errs.length > 1 ? errs.length + ' 个自定义主题加载失败 · ' : '自定义主题加载失败 · ';
        setInlineNote(dirNote, prefix + items.join('；'), 'warn');
      } else {
        setInlineNote(dirNote, '', '');
      }
    }
    renderLauncherGuide();
    syncThemeNotice();
  }

  function themeItemSignature(t, themeHashes) {
    if (!t || typeof t !== 'object') return '';
    let previewSig = '';
    try {
      previewSig = t.preview ? JSON.stringify(t.preview) : '';
    } catch (e) {}
    const subL = t.sceneSubtitle && t.sceneSubtitle.light ? t.sceneSubtitle.light : '';
    const subD = t.sceneSubtitle && t.sceneSubtitle.dark ? t.sceneSubtitle.dark : '';
    const fbL = t.stageFallback && t.stageFallback.light ? t.stageFallback.light : '';
    const fbD = t.stageFallback && t.stageFallback.dark ? t.stageFallback.dark : '';
    const accL = t.accent && t.accent.light ? t.accent.light : '';
    const accD = t.accent && t.accent.dark ? t.accent.dark : '';
    const swL = t.swatches && Array.isArray(t.swatches.light) ? t.swatches.light.join(',') : '';
    const swD = t.swatches && Array.isArray(t.swatches.dark) ? t.swatches.dark.join(',') : '';
    const serverHash =
      (themeHashes && typeof themeHashes[t.id] === 'string' && themeHashes[t.id]) ||
      t.paletteHash ||
      t.hash ||
      t.contentHash ||
      '';
    return [
      t.id,
      t.name,
      t.subtitle || '',
      t.description || '',
      subL,
      subD,
      fbL,
      fbD,
      accL,
      accD,
      swL,
      swD,
      t.order,
      t.source || '',
      t.hasScene ? '1' : '0',
      t.borderless ? '1' : '0',
      serverHash,
      previewSig
    ].join(':');
  }

  function themesSignature(list) {
    if (!Array.isArray(list) || list.length === 0) return '';
    const hashes = st.settings && st.settings.themeHashes && typeof st.settings.themeHashes === 'object' ? st.settings.themeHashes : null;
    const customJsOn = !(st.settings && st.settings.config && st.settings.config.modules && st.settings.config.modules.customJs === false);
    return (
      st.mode +
      '|' +
      (customJsOn ? '1' : '0') +
      '|' +
      st.previewCssSig +
      '|' +
      list.map((t) => themeItemSignature(t, hashes)).join(';')
    );
  }

  function applySettingsData(data, keepActiveTheme, extraThemeCss, extraPreviewCss) {
    if (!data || typeof data !== 'object') return;
    const prevPreviewSig = st.previewCssSig;
    st.settings = data;
    st.settingsLoaded = true;
    const hasExtraPreview = typeof extraPreviewCss === 'string' && extraPreviewCss.trim() !== '';
    const hasDataPreview = typeof data.previewCss === 'string';
    if (hasExtraPreview) {
      setPreviewTokensStyle(extraPreviewCss);
    } else if (hasDataPreview) {
      setPreviewTokensStyle(data.previewCss);
    }
    const hashes = data.themeHashes && typeof data.themeHashes === 'object' ? data.themeHashes : null;
    let themeContentChanged = false;
    if (Array.isArray(data.themes)) {
      st.themes = data.themes;
      const nextMap = Object.create(null);
      for (let i = 0; i < data.themes.length; i++) {
        const t = data.themes[i];
        if (!t || !t.id) continue;
        const sig = themeItemSignature(t, hashes);
        nextMap[t.id] = sig;
        if (Object.prototype.hasOwnProperty.call(st.themeSigsById, t.id) && st.themeSigsById[t.id] !== sig) {
          StudioSceneEngine.invalidate(t.id);
          delete st.themeCssCache[t.id];
          themeContentChanged = true;
        }
      }
      for (const oldId in st.themeSigsById) {
        if (!Object.prototype.hasOwnProperty.call(nextMap, oldId)) {
          StudioSceneEngine.invalidate(oldId);
          delete st.themeCssCache[oldId];
          themeContentChanged = true;
        }
      }
      st.themeSigsById = nextMap;
    }
    if (!hashes && prevPreviewSig && st.previewCssSig && prevPreviewSig !== st.previewCssSig) {
      for (let i = 0; i < st.themes.length; i++) {
        const t = st.themes[i];
        if (t && t.id && t.source === 'user') {
          StudioSceneEngine.invalidate(t.id);
          delete st.themeCssCache[t.id];
          themeContentChanged = true;
        }
      }
    }
    const customJsOn = !(data.config && data.config.modules && data.config.modules.customJs === false);
    const customJsChanged = StudioSceneEngine.setCustomJsEnabled(customJsOn);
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
    if (!st.bootReady && mcpSdk) {
      st.bootGalleryDeferred = true;
    } else if (nextSig !== st.themesSig || st.galleryLoading || themeContentChanged || customJsChanged) {
      st.themesSig = nextSig;
      if (document.hidden || st.tab !== 'gallery') {
        st.galleryDirty = true;
        syncGalleryActiveState();
      } else {
        st.galleryDirty = false;
        renderGallery();
      }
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
    const incomingPreviewCss =
      typeof payload.previewCss === 'string' && payload.previewCss.trim()
        ? payload.previewCss
        : payload.settings && typeof payload.settings.previewCss === 'string'
          ? payload.settings.previewCss
          : '';
    if (payload.settings && typeof payload.settings === 'object') {
      const settingsObj =
        (!Array.isArray(payload.settings.themes) || payload.settings.themes.length === 0) && extractedThemes.length > 0
          ? Object.assign({}, payload.settings, { themes: extractedThemes })
          : payload.settings;
      st.lastSettingsAt = Date.now();
      applySettingsData(settingsObj, false, incomingCss, incomingPreviewCss);
    } else if (extractedThemes.length > 0) {
      if (incomingPreviewCss) {
        setPreviewTokensStyle(incomingPreviewCss);
      }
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
      if (!st.bootReady && mcpSdk) {
        st.bootGalleryDeferred = true;
      } else {
        st.themesSig = themesSignature(st.themes);
        renderGallery();
      }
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

  function scheduleSettingsRefresh(minAgeMs) {
    if (!mcpConnected || document.hidden || st.settingsInFlight || st.pendingSaveCount > 0) return;
    const age = typeof minAgeMs === 'number' && minAgeMs >= 0 ? minAgeMs : 1500;
    if (st.settingsLoaded && Date.now() - st.lastSettingsAt < age) return;
    if (st.focusRefreshTimer) clearTimeout(st.focusRefreshTimer);
    st.focusRefreshTimer = setTimeout(() => {
      st.focusRefreshTimer = 0;
      if (!mcpConnected || document.hidden || st.settingsInFlight || st.pendingSaveCount > 0) return;
      if (st.settingsLoaded && Date.now() - st.lastSettingsAt < age) return;
      loadSettings();
    }, 200);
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
      .catch((err) => {
        if (st.themes.length === 0) {
          renderGalleryEmpty('未连接到本地服务');
        } else {
          showToast((err && err.message) || '刷新设置失败', true);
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

  function applyPatchToConfig(cfg, patch) {
    const next = cloneConfig(cfg);
    if (!patch || typeof patch !== 'object') return next;
    for (const k in patch) {
      if (!Object.prototype.hasOwnProperty.call(patch, k)) continue;
      if (k === 'modules' && patch.modules && typeof patch.modules === 'object') {
        for (const mk in patch.modules) {
          if (Object.prototype.hasOwnProperty.call(patch.modules, mk)) {
            next.modules[mk] = Boolean(patch.modules[mk]);
          }
        }
      } else {
        next[k] = patch[k];
      }
    }
    return next;
  }

  function saveSettingsPatch(patch) {
    if (!st.settingsLoaded) return Promise.resolve();
    const prevConfig = cloneConfig(st.settings && st.settings.config);
    if (st.pendingSaveCount === 0) {
      st.optimisticBaseConfig = prevConfig;
    }
    st.pendingSaveCount++;
    if (st.settings && typeof st.settings === 'object') {
      st.settings = Object.assign({}, st.settings, { config: applyPatchToConfig(prevConfig, patch) });
    }
    renderSettings();
    const seq = ++st.settingsSaveSeq;
    const run = () =>
      callBackend('studio_save_settings', patch)
        .then((data) => {
          st.pendingSaveCount = Math.max(0, st.pendingSaveCount - 1);
          st.lastSettingsAt = Date.now();
          if (data && typeof data === 'object') {
            const cfgTheme =
              data.config && typeof data.config.theme === 'string' ? data.config.theme.trim() : '';
            if (cfgTheme) st.committedTheme = cfgTheme;
            if (seq === st.settingsSaveSeq) {
              st.optimisticBaseConfig = null;
              applySettingsData(data, true);
            } else {
              st.optimisticBaseConfig = cloneConfig(data.config);
              const keepCfg = cloneConfig(st.settings && st.settings.config);
              st.settings = Object.assign({}, data, { config: keepCfg });
            }
          }
          if (seq !== st.settingsSaveSeq) return;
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
          st.pendingSaveCount = Math.max(0, st.pendingSaveCount - 1);
          showToast((err && err.message) || '保存失败', true);
          if (seq !== st.settingsSaveSeq) return;
          const rollbackCfg = cloneConfig(st.optimisticBaseConfig || prevConfig);
          st.optimisticBaseConfig = null;
          if (st.settings && typeof st.settings === 'object') {
            st.settings = Object.assign({}, st.settings, { config: rollbackCfg });
          }
          const customJsChanged = StudioSceneEngine.setCustomJsEnabled(rollbackCfg.modules.customJs !== false);
          const qualityChanged = StudioSceneEngine.setScenePrefs(rollbackCfg.sceneQuality, rollbackCfg.sceneResolution);
          if (customJsChanged || qualityChanged) {
            refreshGalleryForSceneChange();
          }
          renderSettings();
          syncGalleryActiveState();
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
