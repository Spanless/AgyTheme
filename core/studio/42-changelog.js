  // ============================================================
  // Topbar Version/Update Controls, Release Notes Modal & Changelog Tab
  // ============================================================

  const CL_CJK_RE = /[\u3400-\u9FFF\uF900-\uFAFF]/;
  const CL_LATIN_RE = /[A-Za-z]/;
  const CL_VER_BANNER_RE = /^\s*#{1,3}\s*(?:\[?v?\d+\.\d+\.\d+[^\]]*\]?|changelog\b|更新日志)/i;
  const CL_HEADING_RE = /^\s*#{2,4}\s+(.+?)\s*$/;
  const CL_BULLET_RE = /^\s*[-*+]\s+(.+?)\s*$/;
  const CL_INDENT_RE = /^(?:\s{2,}|\t+)(.+?)\s*$/;
  const CL_SINGLE_LINE_PAIR_RE = /^(.+?[\u3400-\u9FFF].*?)\s+\/\s+([A-Z`][A-Za-z0-9`'" ,.:;()\-+/]{5,})$/;
  const CL_INLINE_TOKEN_RE = /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\((?:https?:\/\/|#)[^)\s]+\)/g;

  function makeChangelogSvg(tag, attrs) {
    if (typeof createSvgEl === 'function') {
      return createSvgEl(tag, attrs);
    }
    if (typeof document === 'undefined' || typeof document.createElementNS !== 'function') {
      return null;
    }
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

  function buildRefreshIconSvg() {
    const svg = makeChangelogSvg('svg', {
      class: 'ag-st-sync-ico',
      width: '13',
      height: '13',
      viewBox: '0 0 16 16',
      fill: 'none',
      'aria-hidden': 'true'
    });
    if (!svg) return null;
    svg.appendChild(
      makeChangelogSvg('path', {
        d: 'M13.2 8A5.2 5.2 0 1 1 11.75 4.38',
        stroke: 'currentColor',
        'stroke-width': '1.45',
        'stroke-linecap': 'round'
      })
    );
    svg.appendChild(
      makeChangelogSvg('path', {
        d: 'M13.3 2.4V5.35H10.35',
        stroke: 'currentColor',
        'stroke-width': '1.45',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round'
      })
    );
    return svg;
  }

  function normalizePlainVer(raw) {
    return String(raw || '').trim().replace(/^v/i, '');
  }

  function fmtReleaseDate(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : s.slice(0, 16);
  }

  function findReleaseForVersion(list, ver) {
    if (!Array.isArray(list) || list.length === 0) return null;
    const target = normalizePlainVer(ver);
    if (target) {
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        if (!item) continue;
        if (
          normalizePlainVer(item.version) === target ||
          normalizePlainVer(item.tag) === target
        ) {
          return item;
        }
      }
    }
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (item && item.isNewer && !item.prerelease) return item;
    }
    return null;
  }

  function classifyReleaseCategory(rawHeading) {
    const clean = String(rawHeading || '').replace(/^#+\s*/, '').trim();
    if (!clean) return null;
    let zh = clean;
    let en = '';
    const slashIdx = clean.indexOf('/');
    if (slashIdx > 0) {
      const left = clean.slice(0, slashIdx).trim();
      const right = clean.slice(slashIdx + 1).trim();
      if (left && right) {
        zh = left;
        en = right;
      }
    }
    let tone = 'changed';
    if (/新增|added|feature|new/i.test(clean)) {
      tone = 'added';
    } else if (/修复|fixed|fix|bug/i.test(clean)) {
      tone = 'fixed';
    } else if (/移除|删除|废弃|安全|removed|deprecated|security/i.test(clean)) {
      tone = 'removed';
    }
    return { zh, en, raw: clean, tone };
  }

  function splitBulletLines(lines) {
    if (!Array.isArray(lines) || lines.length === 0) {
      return { primary: '', secondary: '' };
    }
    if (lines.length === 1) {
      const single = lines[0].trim();
      const m = single.match(CL_SINGLE_LINE_PAIR_RE);
      if (m) {
        return { primary: m[1].trim(), secondary: m[2].trim() };
      }
      return { primary: single, secondary: '' };
    }
    if (CL_CJK_RE.test(lines[0])) {
      let splitAt = -1;
      for (let i = 1; i < lines.length; i++) {
        if (!CL_CJK_RE.test(lines[i]) && CL_LATIN_RE.test(lines[i])) {
          splitAt = i;
          break;
        }
      }
      if (splitAt > 0) {
        let allTrailingNonCjk = true;
        for (let j = splitAt; j < lines.length; j++) {
          if (CL_CJK_RE.test(lines[j])) {
            allTrailingNonCjk = false;
            break;
          }
        }
        if (allTrailingNonCjk) {
          return {
            primary: lines.slice(0, splitAt).join(' ').trim(),
            secondary: lines.slice(splitAt).join(' ').trim()
          };
        }
      }
    }
    return { primary: lines.join(' ').trim(), secondary: '' };
  }

  function parseReleaseMarkdown(markdownBody) {
    const raw = typeof markdownBody === 'string' ? markdownBody : '';
    const lines = raw.split(/\r?\n/);
    const sections = [];
    let currentSec = null;
    let currentList = null;
    let activeBullet = null;
    let activePara = [];

    function ensureSection() {
      if (!currentSec) {
        currentSec = { heading: null, blocks: [] };
        sections.push(currentSec);
      }
      return currentSec;
    }

    function flushBullet() {
      if (!activeBullet) return;
      const pair = splitBulletLines(activeBullet);
      activeBullet = null;
      if (!pair.primary && !pair.secondary) return;
      const sec = ensureSection();
      if (!currentList) {
        currentList = { type: 'list', items: [] };
        sec.blocks.push(currentList);
      }
      currentList.items.push(pair);
    }

    function flushPara() {
      if (activePara.length === 0) return;
      const text = activePara.join(' ').trim();
      activePara = [];
      if (!text) return;
      currentList = null;
      ensureSection().blocks.push({ type: 'para', text });
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();
      if (!trimmed) {
        flushBullet();
        flushPara();
        continue;
      }

      const hMatch = line.match(CL_HEADING_RE);
      if (hMatch) {
        flushBullet();
        flushPara();
        currentList = null;
        if (CL_VER_BANNER_RE.test(line)) {
          continue;
        }
        const heading = classifyReleaseCategory(hMatch[1]);
        if (heading) {
          currentSec = { heading, blocks: [] };
          sections.push(currentSec);
        }
        continue;
      }

      if (/^\s*#\s+/.test(line) && CL_VER_BANNER_RE.test(line)) {
        flushBullet();
        flushPara();
        continue;
      }

      const bMatch = line.match(CL_BULLET_RE);
      if (bMatch) {
        flushBullet();
        flushPara();
        activeBullet = [bMatch[1].trim()];
        continue;
      }

      if (activeBullet) {
        const indMatch = line.match(CL_INDENT_RE);
        if (indMatch) {
          activeBullet.push(indMatch[1].trim());
          continue;
        }
        flushBullet();
      }

      currentList = null;
      activePara.push(trimmed);
    }

    flushBullet();
    flushPara();

    return sections.filter((sec) => sec.heading || sec.blocks.length > 0);
  }

  function extractFirstSummaryLine(markdownBody) {
    const sections = parseReleaseMarkdown(markdownBody);
    for (let i = 0; i < sections.length; i++) {
      const blocks = sections[i].blocks;
      for (let j = 0; j < blocks.length; j++) {
        const blk = blocks[j];
        if (blk.type === 'list' && blk.items.length > 0 && blk.items[0].primary) {
          return blk.items[0].primary.replace(/`([^`]+)`/g, '$1');
        }
        if (blk.type === 'para' && blk.text) {
          return blk.text.replace(/`([^`]+)`/g, '$1');
        }
      }
    }
    return '';
  }

  function appendInlineFormattedText(parent, rawText) {
    const s = String(rawText || '');
    if (!s) return;
    CL_INLINE_TOKEN_RE.lastIndex = 0;
    let lastIdx = 0;
    let m;
    while ((m = CL_INLINE_TOKEN_RE.exec(s)) !== null) {
      if (m.index > lastIdx) {
        parent.appendChild(document.createTextNode(s.slice(lastIdx, m.index)));
      }
      if (m[1] !== undefined) {
        parent.appendChild(createEl('code', 'ag-st-code-chip', m[1]));
      } else if (m[2] !== undefined) {
        parent.appendChild(createEl('strong', 'ag-st-cl-strong', m[2]));
      } else if (m[3] !== undefined) {
        parent.appendChild(document.createTextNode(m[3]));
      }
      lastIdx = CL_INLINE_TOKEN_RE.lastIndex;
    }
    if (lastIdx < s.length) {
      parent.appendChild(document.createTextNode(s.slice(lastIdx)));
    }
  }

  function renderReleaseBodyDom(container, markdownBody, fallbackNote) {
    if (!container) return;
    clearChildren(container);
    const primaryMd = typeof markdownBody === 'string' && markdownBody.trim() ? markdownBody : '';
    const fallback = typeof fallbackNote === 'string' && fallbackNote.trim() ? fallbackNote.trim() : '';
    const sections = parseReleaseMarkdown(primaryMd || fallback);
    if (sections.length === 0) {
      container.appendChild(createEl('p', 'ag-st-cl-muted', '暂无更新记录'));
      return;
    }
    for (let i = 0; i < sections.length; i++) {
      const sec = sections[i];
      const secEl = createEl('div', 'ag-st-cl-sec');
      if (sec.heading) {
        const cat = createEl('div', 'ag-st-cl-cat is-' + sec.heading.tone);
        cat.appendChild(createEl('span', 'ag-st-cl-cat-zh', sec.heading.zh));
        if (sec.heading.en) {
          cat.appendChild(createEl('span', 'ag-st-cl-cat-en', sec.heading.en));
        }
        secEl.appendChild(cat);
      }
      for (let j = 0; j < sec.blocks.length; j++) {
        const blk = sec.blocks[j];
        if (blk.type === 'list') {
          const ul = createEl('ul', 'ag-st-cl-items');
          for (let k = 0; k < blk.items.length; k++) {
            const item = blk.items[k];
            const li = createEl('li', 'ag-st-cl-item');
            const dot = createEl('i', 'ag-st-cl-bullet');
            dot.setAttribute('aria-hidden', 'true');
            const copy = createEl('div', 'ag-st-cl-item-copy');
            if (item.primary) {
              const zhEl = createEl('div', 'ag-st-cl-zh');
              appendInlineFormattedText(zhEl, item.primary);
              copy.appendChild(zhEl);
            }
            if (item.secondary) {
              const enEl = createEl('div', 'ag-st-cl-en');
              appendInlineFormattedText(enEl, item.secondary);
              copy.appendChild(enEl);
            }
            li.appendChild(dot);
            li.appendChild(copy);
            ul.appendChild(li);
          }
          secEl.appendChild(ul);
        } else if (blk.type === 'para' && blk.text) {
          const p = createEl('p', 'ag-st-cl-para');
          appendInlineFormattedText(p, blk.text);
          secEl.appendChild(p);
        }
      }
      container.appendChild(secEl);
    }
  }

  function buildSkeletonBulletRow(zhWidth, enWidth) {
    const row = createEl('div', 'ag-st-cl-item');
    row.appendChild(createEl('span', 'ag-st-cl-bone is-dot'));
    const copy = createEl('div', 'ag-st-cl-item-copy');
    const zh = createEl('span', 'ag-st-cl-bone is-zh');
    zh.style.width = zhWidth;
    const en = createEl('span', 'ag-st-cl-bone is-en is-soft');
    en.style.width = enWidth;
    copy.appendChild(zh);
    copy.appendChild(en);
    row.appendChild(copy);
    return row;
  }

  function renderModalNotesSkeleton(container) {
    if (!container) return;
    clearChildren(container);
    const wrap = createEl('div', 'ag-st-cl-body ag-st-modal-skel');
    wrap.setAttribute('aria-hidden', 'true');
    const sec = createEl('div', 'ag-st-cl-sec');
    sec.appendChild(createEl('span', 'ag-st-cl-bone is-cat'));
    const list = createEl('div', 'ag-st-cl-items');
    list.appendChild(buildSkeletonBulletRow('82%', '70%'));
    list.appendChild(buildSkeletonBulletRow('68%', '58%'));
    sec.appendChild(list);
    wrap.appendChild(sec);
    container.appendChild(wrap);
  }

  function renderChangelogSkeleton(container) {
    if (!container) return;
    clearChildren(container);
    const specs = [
      {
        delay: '0ms',
        hasBadge: true,
        groups: [
          [['80%', '68%'], ['66%', '56%']],
          [['74%', '62%']]
        ]
      },
      {
        delay: '110ms',
        hasBadge: false,
        groups: [
          [['76%', '64%'], ['84%', '71%']]
        ]
      },
      {
        delay: '220ms',
        hasBadge: false,
        groups: [
          [['70%', '60%'], ['62%', '52%']]
        ]
      }
    ];
    for (let i = 0; i < specs.length; i++) {
      const sp = specs[i];
      const card = createEl('article', 'ag-st-cl-card is-skel');
      card.setAttribute('aria-hidden', 'true');
      card.style.setProperty('--st-cl-skel-delay', sp.delay);

      const head = createEl('div', 'ag-st-cl-card-head');
      const lead = createEl('div', 'ag-st-cl-card-lead');
      lead.appendChild(createEl('span', 'ag-st-cl-bone is-ver'));
      if (sp.hasBadge) {
        lead.appendChild(createEl('span', 'ag-st-cl-bone is-badge is-soft'));
      }
      const meta = createEl('div', 'ag-st-cl-card-meta');
      meta.appendChild(createEl('span', 'ag-st-cl-bone is-date is-soft'));
      head.appendChild(lead);
      head.appendChild(meta);
      card.appendChild(head);

      const body = createEl('div', 'ag-st-cl-body');
      for (let g = 0; g < sp.groups.length; g++) {
        const sec = createEl('div', 'ag-st-cl-sec');
        sec.appendChild(createEl('span', 'ag-st-cl-bone is-cat'));
        const list = createEl('div', 'ag-st-cl-items');
        const rows = sp.groups[g];
        for (let r = 0; r < rows.length; r++) {
          list.appendChild(buildSkeletonBulletRow(rows[r][0], rows[r][1]));
        }
        sec.appendChild(list);
        body.appendChild(sec);
      }
      card.appendChild(body);
      container.appendChild(card);
    }
  }

  function resolveUpdateActionBtnState(u) {
    const phase = (u && u.phase) || 'idle';
    if (st.applyingUpdate) {
      return { text: '更新中…', disabled: true };
    }
    if (phase === 'downloading') {
      return { text: '下载中…', disabled: true };
    }
    if (phase === 'verifying' || phase === 'installing') {
      return { text: '安装中…', disabled: true };
    }
    if (phase === 'restarting') {
      return { text: '重启中…', disabled: true };
    }
    if (phase === 'done') {
      return { text: '已更新', disabled: true };
    }
    const hasErr = phase === 'error' || Boolean(u && u.error);
    return {
      text: hasErr ? '重试更新' : '立即更新',
      disabled: Boolean(st.rollingBack)
    };
  }

  function renderTopbarUpdate() {
    const s = st.settings;
    const u = (s && s.update) || {};
    const cur = fmtVer(resolveStudioCurrentVersion());
    const latest = fmtVer(u.latestVersion || '');
    const phase = u.phase || 'idle';
    const busyPhase =
      phase === 'downloading' ||
      phase === 'verifying' ||
      phase === 'installing' ||
      phase === 'restarting';
    const busy = Boolean(st.applyingUpdate || busyPhase);
    const checking = Boolean(st.checkingUpdate || phase === 'checking');
    const avail = Boolean(u.updateAvailable && u.latestVersion) && phase !== 'done';

    const verBtn = dom.topVerBtn || byId('ag-st-top-ver');
    if (verBtn) {
      verBtn.textContent = cur;
      verBtn.classList.toggle('is-active', st.tab === 'changelog');
      verBtn.title = '查看更新日志';
      verBtn.setAttribute('aria-label', '当前版本 ' + cur + '，查看更新日志');
    }

    const updBtn = dom.topUpdBtn || byId('ag-st-top-upd');
    const updText = dom.topUpdText || byId('ag-st-top-upd-text');
    if (updBtn && updText) {
      const showUpd = busy || avail;
      updBtn.hidden = !showUpd;
      if (showUpd) {
        const hasErr = !busy && (phase === 'error' || Boolean(u.error));
        updBtn.classList.toggle('is-busy', busy);
        updBtn.classList.toggle('is-err', hasErr);
        if (st.applyingUpdate && !busyPhase) {
          updText.textContent = '更新中…';
        } else if (phase === 'downloading') {
          const pct = Math.max(0, Math.min(100, Math.round(Number(u.percent) || 0)));
          updText.textContent = pct > 0 ? '更新中 ' + pct + '%' : '下载中…';
        } else if (phase === 'verifying' || phase === 'installing') {
          updText.textContent = '正在安装…';
        } else if (phase === 'restarting') {
          updText.textContent = '正在重启…';
        } else {
          updText.textContent = '发现新版 ' + latest;
        }
      }
    }

    const checkBtn = dom.topCheckBtn || byId('ag-st-top-check');
    const checkLbl = dom.topCheckLabel || byId('ag-st-top-check-label');
    if (checkBtn) {
      checkBtn.disabled = checking || busy || Boolean(st.rollingBack);
      checkBtn.classList.toggle('is-checking', checking);
      checkBtn.setAttribute('aria-busy', checking ? 'true' : 'false');
    }
    if (checkLbl) {
      checkLbl.textContent = checking ? '检查中…' : '检查更新';
    }
  }

  function renderChangelogHeader() {
    const metaEl = dom.clMetaPill || byId('ag-st-cl-meta');
    const refreshBtn = dom.clRefreshBtn || byId('ag-st-cl-refresh');
    const refreshLbl = dom.clRefreshLabel || byId('ag-st-cl-refresh-label');
    const u = (st.settings && st.settings.update) || {};
    const cur = fmtVer(resolveStudioCurrentVersion());
    const avail = Boolean(u.updateAvailable && u.latestVersion) && u.phase !== 'done';
    const latest = avail ? fmtVer(u.latestVersion) : '';

    if (metaEl) {
      clearChildren(metaEl);
      metaEl.appendChild(createEl('span', '', '当前版本 ' + cur));
      if (avail && latest !== 'v--') {
        metaEl.appendChild(createEl('span', 'ag-st-cl-meta-upd', ' · 可更新至 ' + latest));
      }
    }
    if (refreshBtn) {
      const loading = Boolean(st.releasesLoading);
      refreshBtn.disabled = loading;
      refreshBtn.classList.toggle('is-loading', loading);
      refreshBtn.setAttribute('aria-busy', loading ? 'true' : 'false');
    }
    if (refreshLbl) {
      refreshLbl.textContent = st.releasesLoading ? '刷新中…' : '刷新';
    }
  }

  function syncChangelogCardButtons() {
    const listEl = dom.clList || byId('ag-st-cl-list');
    if (!listEl || typeof listEl.querySelectorAll !== 'function') return;
    const btns = listEl.querySelectorAll('.ag-st-cl-upd-btn');
    if (!btns || btns.length === 0) return;
    const u = (st.settings && st.settings.update) || {};
    const btnState = resolveUpdateActionBtnState(u);
    for (let i = 0; i < btns.length; i++) {
      btns[i].disabled = btnState.disabled;
      btns[i].textContent = btnState.text;
    }
  }

  function renderChangelogPanel() {
    renderChangelogHeader();
    const listEl = dom.clList || byId('ag-st-cl-list');
    if (!listEl) return;

    if (!st.releasesLoaded && (!Array.isArray(st.releases) || st.releases.length === 0)) {
      if (st.releasesError && !st.releasesLoading) {
        clearChildren(listEl);
        listEl.appendChild(createEl('div', 'ag-st-empty', st.releasesError));
      } else {
        renderChangelogSkeleton(listEl);
      }
      return;
    }

    clearChildren(listEl);
    const list = Array.isArray(st.releases) ? st.releases : [];
    if (list.length === 0) {
      listEl.appendChild(createEl('div', 'ag-st-empty', st.releasesError || '暂无更新日志'));
      return;
    }

    const u = (st.settings && st.settings.update) || {};
    const targetLatest = normalizePlainVer(u.latestVersion || '');
    const btnState = resolveUpdateActionBtnState(u);
    let assignedApplyBtn = false;

    for (let i = 0; i < list.length; i++) {
      const entry = list[i];
      if (!entry) continue;
      const entryVerPlain = normalizePlainVer(entry.version || entry.tag);
      const verLabel = fmtVer(entryVerPlain || entry.tag || '');
      const isNewer = Boolean(entry.isNewer);
      const isCurrent = Boolean(entry.isCurrent);
      const card = createEl(
        'article',
        'ag-st-cl-card' + (isNewer ? ' is-newer' : isCurrent ? ' is-current' : '')
      );
      if (entryVerPlain) card.setAttribute('data-release-ver', entryVerPlain);

      const head = createEl('div', 'ag-st-cl-card-head');
      const lead = createEl('div', 'ag-st-cl-card-lead');
      lead.appendChild(createEl('h2', 'ag-st-cl-ver', verLabel));
      if (isCurrent) {
        lead.appendChild(createEl('span', 'ag-st-cl-badge is-current', '当前版本'));
      } else if (isNewer) {
        lead.appendChild(createEl('span', 'ag-st-cl-badge is-newer', '新版本'));
      }
      if (entry.prerelease) {
        lead.appendChild(createEl('span', 'ag-st-cl-badge is-pre', '预览版'));
      }

      const meta = createEl('div', 'ag-st-cl-card-meta');
      const dateStr = fmtReleaseDate(entry.publishedAt);
      if (dateStr) {
        const timeEl = createEl('time', 'ag-st-cl-date', dateStr);
        timeEl.setAttribute('datetime', dateStr);
        meta.appendChild(timeEl);
      }

      const canApplyThis =
        isNewer &&
        !entry.prerelease &&
        !assignedApplyBtn &&
        (!targetLatest || entryVerPlain === targetLatest);
      if (canApplyThis) {
        assignedApplyBtn = true;
        const applyBtn = createEl('button', 'ag-st-btn is-primary ag-st-cl-upd-btn', btnState.text);
        applyBtn.type = 'button';
        applyBtn.disabled = btnState.disabled;
        applyBtn.addEventListener('click', () => {
          triggerUpdateApply();
        });
        meta.appendChild(applyBtn);
      }

      head.appendChild(lead);
      head.appendChild(meta);
      card.appendChild(head);

      const body = createEl('div', 'ag-st-cl-body');
      renderReleaseBodyDom(body, entry.body || '', '');
      card.appendChild(body);
      listEl.appendChild(card);
    }
  }

  function syncUpdateModal() {
    const modal = dom.updModal || byId('ag-st-upd-modal');
    if (!modal) return;
    modal.hidden = !st.updModalOpen;
    if (!st.updModalOpen) return;

    const s = st.settings;
    const u = (s && s.update) || {};
    const cur = fmtVer(resolveStudioCurrentVersion());
    const matchedEntry = findReleaseForVersion(st.releases, u.latestVersion);
    const latestRaw = u.latestVersion || (matchedEntry && (matchedEntry.version || matchedEntry.tag)) || '';
    const latest = fmtVer(latestRaw);
    const phase = u.phase || 'idle';

    if (dom.updModalTag) {
      dom.updModalTag.textContent = phase === 'done' ? '更新就绪' : '发现新版本';
    }
    if (dom.updModalTitle) {
      clearChildren(dom.updModalTitle);
      dom.updModalTitle.appendChild(createEl('span', 'ag-st-ver-from', cur));
      dom.updModalTitle.appendChild(createEl('span', 'ag-st-ver-arrow', ' → '));
      dom.updModalTitle.appendChild(createEl('span', 'ag-st-ver-to', latest));
    }

    const pubDate = fmtReleaseDate(u.publishedAt || (matchedEntry && matchedEntry.publishedAt) || '');
    if (dom.updModalDate) {
      dom.updModalDate.textContent = pubDate;
      dom.updModalDate.hidden = !pubDate;
    }

    const mdBody =
      (typeof u.releaseBody === 'string' && u.releaseBody.trim() ? u.releaseBody : '') ||
      (matchedEntry && typeof matchedEntry.body === 'string' && matchedEntry.body.trim() ? matchedEntry.body : '');
    const fallbackNote = typeof u.releaseNote === 'string' ? u.releaseNote.trim() : '';

    if (dom.updModalNotes) {
      if (!mdBody && st.releasesLoading) {
        if (st.updModalNotesSig !== '__loading__') {
          st.updModalNotesSig = '__loading__';
          renderModalNotesSkeleton(dom.updModalNotes);
        }
      } else {
        const nextSig = hashString(mdBody + '\n||\n' + fallbackNote);
        if (st.updModalNotesSig !== nextSig) {
          st.updModalNotesSig = nextSig;
          renderReleaseBodyDom(dom.updModalNotes, mdBody, fallbackNote);
        }
      }
    }

    const busyPhase =
      phase === 'downloading' ||
      phase === 'verifying' ||
      phase === 'installing' ||
      phase === 'restarting';
    const hasErr = phase === 'error' || Boolean(u.error);
    const isDone = phase === 'done';
    const showProg = Boolean(st.applyingUpdate || busyPhase || hasErr || isDone);

    if (dom.updModalProgWrap) {
      dom.updModalProgWrap.hidden = !showProg;
      dom.updModalProgWrap.classList.toggle('is-err', hasErr && !busyPhase && !st.applyingUpdate);
      dom.updModalProgWrap.classList.toggle('is-done', isDone && !hasErr);
      if (showProg) {
        let msg = '';
        if (st.applyingUpdate && !busyPhase) {
          msg = u.message || '正在启动更新…';
        } else if (hasErr && !busyPhase) {
          msg = u.error || u.message || '更新失败，请重试';
        } else if (isDone) {
          msg = u.message || '更新已完成，重开窗口后生效';
        } else {
          msg =
            u.message ||
            (phase === 'downloading'
              ? '正在下载新版本…'
              : phase === 'restarting'
                ? '正在重启…'
                : '正在校验并安装…');
        }
        if (dom.updModalProgMsg) dom.updModalProgMsg.textContent = msg;

        const rawPct = Number(u.percent) || 0;
        const pct = isDone ? 100 : Math.max(6, Math.min(100, Math.round(rawPct || 12)));
        const showPctNum = Boolean(busyPhase && rawPct > 0);
        if (dom.updModalProgPct) {
          dom.updModalProgPct.hidden = !showPctNum;
          dom.updModalProgPct.textContent = Math.round(rawPct) + '%';
        }
        const trackEl = dom.updModalProgBar && dom.updModalProgBar.parentNode;
        if (trackEl) {
          trackEl.hidden = Boolean(hasErr && !busyPhase && !st.applyingUpdate);
        }
        if (dom.updModalProgBar) {
          dom.updModalProgBar.style.width = pct + '%';
        }
      }
    }

    if (dom.updModalLaterBtn) {
      dom.updModalLaterBtn.textContent = isDone ? '关闭' : '稍后';
    }
    if (dom.updModalApplyBtn) {
      const btnState = resolveUpdateActionBtnState(u);
      dom.updModalApplyBtn.disabled = btnState.disabled;
      dom.updModalApplyBtn.textContent = btnState.text;
    }
  }

  function syncExternalUpdateViews() {
    renderTopbarUpdate();
    syncUpdateModal();
    renderChangelogHeader();
    syncChangelogCardButtons();
  }

  function openUpdateModal() {
    if (st.disposed) return;
    const modal = dom.updModal || byId('ag-st-upd-modal');
    if (!modal) return;
    if (!st.updModalOpen && typeof document !== 'undefined') {
      st.updModalFocusPrev = document.activeElement || null;
    }
    st.updModalOpen = true;
    const u = (st.settings && st.settings.update) || {};
    const matchedEntry = findReleaseForVersion(st.releases, u.latestVersion);
    const hasBody =
      (typeof u.releaseBody === 'string' && u.releaseBody.trim()) ||
      (matchedEntry && typeof matchedEntry.body === 'string' && matchedEntry.body.trim());
    if (!hasBody && !st.releasesLoading && mcpConnected) {
      loadReleasesCatalog(false, { silent: true });
    }
    syncUpdateModal();
    const focusTarget =
      (dom.updModalApplyBtn && !dom.updModalApplyBtn.disabled && dom.updModalApplyBtn) ||
      dom.updModalCloseBtn;
    if (focusTarget && typeof focusTarget.focus === 'function') {
      try {
        focusTarget.focus();
      } catch (e) {}
    }
  }

  function closeUpdateModal() {
    if (!st.updModalOpen) return;
    st.updModalOpen = false;
    st.updModalNotesSig = '';
    const modal = dom.updModal || byId('ag-st-upd-modal');
    if (modal) modal.hidden = true;
    const prev = st.updModalFocusPrev;
    st.updModalFocusPrev = null;
    if (prev && typeof prev.focus === 'function' && (!prev.isConnected || prev.isConnected === true)) {
      try {
        prev.focus();
      } catch (e) {}
    }
  }

  function onUpdateModalKeyDown(e) {
    if (e && e.key === 'Escape' && st.updModalOpen) {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopPropagation === 'function') e.stopPropagation();
      closeUpdateModal();
    }
  }

  function syncSettingsUpdateFromReleases(res) {
    if (!res || typeof res !== 'object') return;
    const list = Array.isArray(res.releases) ? res.releases : [];
    if (!st.settings) st.settings = {};
    const curU = (st.settings && st.settings.update) || {};
    const phase = curU.phase || 'idle';
    const busyPhase =
      st.applyingUpdate ||
      phase === 'downloading' ||
      phase === 'verifying' ||
      phase === 'installing' ||
      phase === 'restarting';
    if (busyPhase) return;

    const latestVer =
      (typeof res.latestVersion === 'string' && res.latestVersion.trim()) ||
      (typeof curU.latestVersion === 'string' && curU.latestVersion.trim()) ||
      '';
    const latestEntry = findReleaseForVersion(list, latestVer);
    const entryBody = latestEntry && typeof latestEntry.body === 'string' ? latestEntry.body.trim() : '';
    const entryPub = latestEntry && typeof latestEntry.publishedAt === 'string' ? latestEntry.publishedAt.trim() : '';
    const entryUrl = latestEntry && typeof latestEntry.releaseUrl === 'string' ? latestEntry.releaseUrl.trim() : '';

    if (res.updateAvailable && latestVer) {
      const nextBody = entryBody || curU.releaseBody || '';
      st.settings.update = Object.assign({}, curU, {
        currentVersion: res.currentVersion || curU.currentVersion || st.settings.version || '',
        latestVersion: latestVer,
        updateAvailable: true,
        checkStatus: 'update_available',
        releaseBody: nextBody,
        releaseNote: curU.releaseNote || extractFirstSummaryLine(nextBody),
        publishedAt: entryPub || curU.publishedAt || '',
        releaseUrl: entryUrl || curU.releaseUrl || '',
        checkedAt: curU.checkedAt || res.cachedAt || Math.floor(Date.now() / 1000)
      });
    } else if (curU.updateAvailable && latestVer && (!curU.releaseBody || !curU.publishedAt) && latestEntry) {
      st.settings.update = Object.assign({}, curU, {
        releaseBody: curU.releaseBody || entryBody,
        publishedAt: curU.publishedAt || entryPub,
        releaseUrl: curU.releaseUrl || entryUrl
      });
    }
  }

  function loadReleasesCatalog(force, opts) {
    if (st.disposed) return Promise.resolve();
    const o = opts && typeof opts === 'object' ? opts : {};
    const manual = Boolean(force && !o.silent);
    const silent = Boolean(o.silent);
    if (st.releasesLoading && !force) return Promise.resolve();

    const seq = ++st.releasesReqSeq;
    st.releasesLoading = true;
    if (!silent) {
      st.releasesError = '';
      if (st.tab === 'changelog') renderChangelogPanel();
      else renderChangelogHeader();
    }
    if (st.updModalOpen) syncUpdateModal();

    return callBackend('studio_releases', { force: Boolean(force) })
      .then((res) => {
        if (st.disposed || seq !== st.releasesReqSeq) return;
        st.releasesLoading = false;
        const list = res && Array.isArray(res.releases) ? res.releases : [];
        st.releases = list;
        st.releasesLoaded = true;
        st.releasesStale = Boolean(res && res.stale);
        st.releasesCachedAt = (res && Number(res.cachedAt)) || 0;
        st.releasesError = list.length === 0 && res && typeof res.error === 'string' ? res.error.trim() : '';

        syncSettingsUpdateFromReleases(res);
        renderUpdateSection();
        if (st.tab === 'changelog') {
          renderChangelogPanel();
        }
        if (manual) {
          if (st.releasesStale) {
            showToast('远端暂不可达，当前显示本地版本记录', false);
          } else {
            showToast('已刷新更新日志', false);
          }
        }
      })
      .catch((err) => {
        if (st.disposed || seq !== st.releasesReqSeq) return;
        st.releasesLoading = false;
        const fallbackData = err && err.data && Array.isArray(err.data.releases) ? err.data : null;
        if (fallbackData && fallbackData.releases.length > 0) {
          st.releases = fallbackData.releases;
          st.releasesLoaded = true;
          st.releasesStale = true;
          st.releasesError = '';
          syncSettingsUpdateFromReleases(fallbackData);
          renderUpdateSection();
          if (st.tab === 'changelog') renderChangelogPanel();
          if (manual) showToast('远端暂不可达，当前显示本地版本记录', false);
          return;
        }
        if (silent) {
          if (st.updModalOpen) syncUpdateModal();
          return;
        }
        st.releasesError = (err && err.message) || '无法加载更新日志';
        if (st.releasesLoaded && Array.isArray(st.releases) && st.releases.length > 0) {
          st.releasesStale = true;
        }
        if (st.tab === 'changelog') {
          renderChangelogPanel();
        } else {
          renderChangelogHeader();
        }
        if (st.updModalOpen) syncUpdateModal();
        if (manual) {
          showToast(st.releasesError, true);
        }
      });
  }

  function ensureReleasesLoaded() {
    if (st.disposed || st.releasesLoading || !mcpConnected) return;
    if (!st.releasesLoaded) {
      loadReleasesCatalog(false);
    }
  }

  function cancelPassiveReleasesCheck() {
    if (st.passiveReleasesTimer) {
      clearTimeout(st.passiveReleasesTimer);
      st.passiveReleasesTimer = 0;
    }
  }

  function schedulePassiveReleasesCheck() {
    if (
      st.disposed ||
      st.passiveReleasesScheduled ||
      st.releasesLoaded ||
      st.releasesLoading ||
      !mcpConnected
    ) {
      return;
    }
    const u = st.settings && st.settings.update;
    if (u && u.checkedAt) return;
    st.passiveReleasesScheduled = true;
    st.passiveReleasesTimer = setTimeout(() => {
      st.passiveReleasesTimer = 0;
      if (st.disposed || !mcpConnected || st.releasesLoaded || st.releasesLoading) return;
      const curU = st.settings && st.settings.update;
      if (curU && curU.checkedAt) return;
      loadReleasesCatalog(false, { silent: true });
    }, 260);
  }

  function triggerUpdateCheck(fromUser) {
    if (st.disposed || st.applyingUpdate || st.checkingUpdate || st.rollingBack) return;
    if (fromUser) st.userCheckedUpdate = true;
    const prevU = (st.settings && st.settings.update) || {};
    st.checkingUpdate = true;
    if (!st.settings) st.settings = {};
    st.settings.update = Object.assign({}, prevU, { phase: 'checking', error: '' });
    renderUpdateSection();

    callBackend('studio_update_check', {})
      .then((next) => {
        st.checkingUpdate = false;
        if (st.disposed) return;
        if (!st.settings) st.settings = {};
        if (next && typeof next === 'object') {
          st.settings.update = next;
        }
        renderUpdateSection();
        if (st.releasesLoaded || st.tab === 'changelog') {
          loadReleasesCatalog(true, { silent: true });
        }
        const u = (st.settings && st.settings.update) || {};
        const phase = u.phase || 'idle';
        if (
          phase === 'downloading' ||
          phase === 'verifying' ||
          phase === 'installing' ||
          phase === 'restarting'
        ) {
          startUpdatePoll();
          return;
        }
        if (fromUser) {
          if (u.updateAvailable && u.latestVersion) {
            openUpdateModal();
          } else if (u.error) {
            showToast(u.error, true);
          } else if (u.checkStatus === 'no_release') {
            showToast('暂无可用发布版本', false);
          } else {
            showToast('当前已是最新版本 ' + fmtVer(resolveStudioCurrentVersion()), false);
          }
        }
      })
      .catch((err) => {
        st.checkingUpdate = false;
        if (st.disposed) return;
        const msg = (err && err.message) || '检查更新失败';
        if (!st.settings) st.settings = {};
        st.settings.update = Object.assign({}, prevU, { phase: 'idle', error: msg });
        renderUpdateSection();
        if (fromUser) {
          showToast(msg, true);
        }
      });
  }

  function triggerUpdateApply() {
    if (st.disposed || st.applyingUpdate || st.checkingUpdate || st.rollingBack) return;
    const prevU = (st.settings && st.settings.update) || {};
    if (!prevU.updateAvailable || !prevU.latestVersion) return;
    st.userCheckedUpdate = true;
    st.applyingUpdate = true;
    if (!st.settings) st.settings = {};
    st.settings.update = Object.assign({}, prevU, { error: '' });
    renderSettings();

    callBackend('studio_update_apply', {})
      .then((next) => {
        st.applyingUpdate = false;
        if (st.disposed) return;
        if (!st.settings) st.settings = {};
        if (next && typeof next === 'object') {
          st.settings.update = next;
        }
        renderSettings();
        const phase = next && next.phase;
        if (
          phase === 'downloading' ||
          phase === 'verifying' ||
          phase === 'installing' ||
          phase === 'restarting'
        ) {
          startUpdatePoll();
        } else if (phase === 'done') {
          scheduleReloadSettings(2200);
        }
      })
      .catch((err) => {
        st.applyingUpdate = false;
        if (st.disposed) return;
        if (!st.settings) st.settings = {};
        st.settings.update = Object.assign({}, prevU, {
          phase: 'error',
          error: (err && err.message) || '更新失败'
        });
        renderSettings();
      });
  }

  function mountTopbarRight(topInner) {
    if (!topInner) return;
    const right = createEl('div', 'ag-st-topbar-right');

    const verBtn = createEl('button', 'ag-st-top-ver', fmtVer(resolveStudioCurrentVersion()));
    verBtn.id = 'ag-st-top-ver';
    verBtn.type = 'button';
    verBtn.title = '查看更新日志';

    const updBtn = createEl('button', 'ag-st-top-upd');
    updBtn.id = 'ag-st-top-upd';
    updBtn.type = 'button';
    updBtn.hidden = true;
    const updDot = createEl('i', 'ag-st-top-upd-dot');
    updDot.setAttribute('aria-hidden', 'true');
    const updText = createEl('span', 'ag-st-top-upd-text', '');
    updText.id = 'ag-st-top-upd-text';
    updBtn.appendChild(updDot);
    updBtn.appendChild(updText);

    const checkBtn = createEl('button', 'ag-st-top-check');
    checkBtn.id = 'ag-st-top-check';
    checkBtn.type = 'button';
    checkBtn.setAttribute('aria-label', '检查更新');
    const checkSvg = buildRefreshIconSvg();
    if (checkSvg) checkBtn.appendChild(checkSvg);
    const checkLabel = createEl('span', 'ag-st-top-check-label', '检查更新');
    checkLabel.id = 'ag-st-top-check-label';
    checkBtn.appendChild(checkLabel);

    right.appendChild(verBtn);
    right.appendChild(updBtn);
    right.appendChild(checkBtn);
    topInner.appendChild(right);

    dom.topRight = right;
    dom.topVerBtn = verBtn;
    dom.topUpdBtn = updBtn;
    dom.topUpdDot = updDot;
    dom.topUpdText = updText;
    dom.topCheckBtn = checkBtn;
    dom.topCheckLabel = checkLabel;
  }

  function mountChangelogPanel(panel) {
    if (!panel) return;
    const head = createEl('div', 'ag-st-cl-head');
    const headLeft = createEl('div', 'ag-st-cl-head-left');
    headLeft.appendChild(createEl('h1', 'ag-st-cl-title', '更新日志'));
    const metaPill = createEl('span', 'ag-st-cl-meta', '当前版本 ' + fmtVer(resolveStudioCurrentVersion()));
    metaPill.id = 'ag-st-cl-meta';
    headLeft.appendChild(metaPill);

    const refreshBtn = createEl('button', 'ag-st-cl-refresh');
    refreshBtn.id = 'ag-st-cl-refresh';
    refreshBtn.type = 'button';
    refreshBtn.setAttribute('aria-busy', 'false');
    const refreshSvg = buildRefreshIconSvg();
    if (refreshSvg) refreshBtn.appendChild(refreshSvg);
    const refreshLbl = createEl('span', '', '刷新');
    refreshLbl.id = 'ag-st-cl-refresh-label';
    refreshBtn.appendChild(refreshLbl);

    head.appendChild(headLeft);
    head.appendChild(refreshBtn);

    const list = createEl('div', 'ag-st-cl-list');
    list.id = 'ag-st-cl-list';
    renderChangelogSkeleton(list);

    panel.appendChild(head);
    panel.appendChild(list);

    dom.clMetaPill = metaPill;
    dom.clRefreshBtn = refreshBtn;
    dom.clRefreshLabel = refreshLbl;
    dom.clList = list;
  }

  function mountUpdateModal(app) {
    if (!app) return;
    const backdrop = createEl('div', 'ag-st-modal-backdrop');
    backdrop.id = 'ag-st-upd-modal';
    backdrop.hidden = true;

    const dialog = createEl('div', 'ag-st-modal');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'ag-st-upd-modal-title');

    const head = createEl('div', 'ag-st-modal-head');
    const titleWrap = createEl('div', 'ag-st-modal-title-wrap');
    const meta = createEl('div', 'ag-st-modal-meta');
    const tag = createEl('span', 'ag-st-upd-tag', '发现新版本');
    const dateEl = createEl('span', 'ag-st-upd-date', '');
    dateEl.id = 'ag-st-upd-modal-date';
    dateEl.hidden = true;
    meta.appendChild(tag);
    meta.appendChild(dateEl);

    const title = createEl('h2', 'ag-st-modal-title', '');
    title.id = 'ag-st-upd-modal-title';
    titleWrap.appendChild(meta);
    titleWrap.appendChild(title);

    const closeBtn = createEl('button', 'ag-st-modal-close', '×');
    closeBtn.id = 'ag-st-upd-modal-close';
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', '关闭');

    head.appendChild(titleWrap);
    head.appendChild(closeBtn);

    const body = createEl('div', 'ag-st-modal-body');
    const notes = createEl('div', 'ag-st-cl-body');
    notes.id = 'ag-st-upd-modal-notes';

    const progWrap = createEl('div', 'ag-st-modal-prog');
    progWrap.id = 'ag-st-upd-modal-prog';
    progWrap.hidden = true;
    const progTop = createEl('div', 'ag-st-modal-prog-top');
    const progMsg = createEl('span', 'ag-st-modal-prog-msg', '');
    const progPct = createEl('span', 'ag-st-modal-prog-pct', '');
    progPct.hidden = true;
    progTop.appendChild(progMsg);
    progTop.appendChild(progPct);
    const progTrack = createEl('div', 'ag-st-modal-prog-track');
    const progBar = createEl('i', 'ag-st-modal-prog-bar');
    progTrack.appendChild(progBar);
    progWrap.appendChild(progTop);
    progWrap.appendChild(progTrack);

    body.appendChild(notes);
    body.appendChild(progWrap);

    const foot = createEl('div', 'ag-st-modal-foot');
    const allBtn = createEl('button', 'ag-st-text-btn', '全部更新日志');
    allBtn.id = 'ag-st-upd-modal-all';
    allBtn.type = 'button';

    const actions = createEl('div', 'ag-st-modal-actions');
    const laterBtn = createEl('button', 'ag-st-btn', '稍后');
    laterBtn.id = 'ag-st-upd-modal-later';
    laterBtn.type = 'button';
    const applyBtn = createEl('button', 'ag-st-btn is-primary', '立即更新');
    applyBtn.id = 'ag-st-upd-modal-apply';
    applyBtn.type = 'button';
    actions.appendChild(laterBtn);
    actions.appendChild(applyBtn);

    foot.appendChild(allBtn);
    foot.appendChild(actions);

    dialog.appendChild(head);
    dialog.appendChild(body);
    dialog.appendChild(foot);
    backdrop.appendChild(dialog);
    app.appendChild(backdrop);

    dom.updModal = backdrop;
    dom.updModalDialog = dialog;
    dom.updModalTag = tag;
    dom.updModalTitle = title;
    dom.updModalDate = dateEl;
    dom.updModalCloseBtn = closeBtn;
    dom.updModalBody = body;
    dom.updModalNotes = notes;
    dom.updModalProgWrap = progWrap;
    dom.updModalProgBar = progBar;
    dom.updModalProgMsg = progMsg;
    dom.updModalProgPct = progPct;
    dom.updModalAllBtn = allBtn;
    dom.updModalLaterBtn = laterBtn;
    dom.updModalApplyBtn = applyBtn;
  }

  function bindChangelogEvents() {
    if (dom.topVerBtn) {
      dom.topVerBtn.addEventListener('click', () => {
        closeUpdateModal();
        setTab('changelog');
      });
    }
    if (dom.topUpdBtn) {
      dom.topUpdBtn.addEventListener('click', () => {
        openUpdateModal();
      });
    }
    if (dom.topCheckBtn) {
      dom.topCheckBtn.addEventListener('click', () => {
        triggerUpdateCheck(true);
      });
    }
    if (dom.clRefreshBtn) {
      dom.clRefreshBtn.addEventListener('click', () => {
        loadReleasesCatalog(true);
      });
    }
    if (dom.updModal) {
      dom.updModal.addEventListener('click', (e) => {
        if (e && e.target === dom.updModal) {
          closeUpdateModal();
        }
      });
    }
    if (dom.updModalCloseBtn) {
      dom.updModalCloseBtn.addEventListener('click', closeUpdateModal);
    }
    if (dom.updModalLaterBtn) {
      dom.updModalLaterBtn.addEventListener('click', closeUpdateModal);
    }
    if (dom.updModalAllBtn) {
      dom.updModalAllBtn.addEventListener('click', () => {
        closeUpdateModal();
        setTab('changelog');
      });
    }
    if (dom.updModalApplyBtn) {
      dom.updModalApplyBtn.addEventListener('click', () => {
        triggerUpdateApply();
      });
    }
  }
