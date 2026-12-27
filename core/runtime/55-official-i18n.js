  // The client ships its own message catalogs at /i18n/<locale>.json (one shared id per message, all locales).
  // They stand in for text that neither the dictionary nor the rules cover, so new client versions are not left in English.
  const OFFICIAL_WORD_RE = /[A-Za-z][A-Za-z'’-]*/g;
  const OFFICIAL_STOP_WORDS = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'your', 'you', 'this', 'that', 'are', 'was', 'not']);
  // Placeholders that hold somebody's name or raw payload for a thing; everything else (durations, states) is translated in turn.
  const OFFICIAL_NAME_RE =
    /NAME|TITLE|FILE|PATH|FOLDER|HOST|URL|SITE|DOMAIN|ORIGIN|QUERY|TEXT|COMMAND|BRANCH|_ID$|PROMPT|CONTENT|PATTERN|USER|ACCOUNT|REF|APP|PROVIDER|SERVER|MODEL|ALT$|MESSAGE|ERROR|REASON|DETAIL|DESCRIPTION|VALUE|OUTPUT|CODE|STATUS/;
  const OFFICIAL_LOOSE_SELECTOR = 'button, a, label, [role="button"], [role="switch"], [role="tab"], [role="option"], [role^="menuitem"], [role="status"], [role="alert"], [aria-live]';
  // Official wording → the wording this dictionary uses for the same thing.
  const OFFICIAL_TERMS = [
    [/产物/g, '交付工件'],
    [/子智能体/g, '子代理'],
    [/代码库/g, '代码仓库'],
    [/沙箱/g, '沙盒'],
    [/计算机/g, '电脑'],
    [/浏览器使用/g, '浏览器操作'],
    [/工作树/g, 'Worktree'],
    [/ ?(?<![\w./-])[Hh]ooks?(?![\w./-]) ?/g, '钩子'],
    [/ ?(?<![\w./-])[Ss]kills?(?![\w./-]) ?/g, '技能'],
    [/ ?(?<![\w./-])[Ff]ork(?![\w./-]) ?/g, '分叉']
  ];

  function officialTerms(zh) {
    for (const [from, to] of OFFICIAL_TERMS) {
      zh = zh.replace(from, (hit, at, all) => {
        const latin = /^[A-Za-z]/.test(to);
        // A placeholder counts as a Latin word: keep the space next to it.
        const before = /^ /.test(hit) || latin ? all[at - 1] || '' : '';
        const after = / $/.test(hit) || latin ? all[at + hit.length] || '' : '';
        const gap = latin ? /[一-鿿]/ : /[\w$]/;
        return (gap.test(before) ? ' ' : '') + to + (gap.test(after) ? ' ' : '');
      });
    }
    return zh;
  }

  function splitOfficialPlural(msg) {
    const head = /\{(\w+), plural, /.exec(msg);
    if (!head) return null;
    const forms = Object.create(null);
    let depth = 0;
    let from = head.index + head[0].length;
    let form = '';
    let i = from;
    for (; i < msg.length; i++) {
      if (msg[i] === '{') {
        if (depth++ === 0) {
          form = msg.slice(from, i).trim();
          from = i + 1;
        }
      } else if (msg[i] === '}') {
        if (depth === 0) break;
        if (--depth === 0) {
          forms[form] = msg.slice(from, i);
          from = i + 1;
        }
      }
    }
    return { name: head[1], before: msg.slice(0, head.index), forms, after: msg.slice(i + 1) };
  }

  // One [English, Chinese] pair per plural form; "#" becomes the number itself or a numeric placeholder.
  function expandOfficialPlural(en, zh) {
    const e = splitOfficialPlural(en);
    if (!e) return [[en, zh]];
    const z = splitOfficialPlural(zh);
    if (!z) return [];
    const out = [];
    for (const form in e.forms) {
      const count = form[0] === '=' ? form.slice(1) : '$' + e.name + '#$';
      const zhForm = form in z.forms ? z.forms[form] : z.forms.other;
      if (typeof zhForm !== 'string') continue;
      const fill = (p, text) => p.before + text.replace(/#/g, () => count) + p.after;
      out.push(...expandOfficialPlural(fill(e, e.forms[form]), fill(z, zhForm)));
    }
    return out;
  }

  // Links and bold runs are rendered as separate text nodes, so each run is matched on its own.
  function splitOfficialMarkup(en, zh) {
    const mark = /\$((?:START|END)(?:_[A-Z0-9_]+)?)\$/;
    const e = en.split(mark);
    if (e.length === 1) return [[en, zh]];
    const z = zh.split(mark);
    if (z.length !== e.length) return [];
    for (let i = 1; i < e.length; i += 2) if (e[i] !== z[i]) return [];
    return e.map((text, i) => [text.trim(), z[i].trim()]).filter((pair, i) => i % 2 === 0 && / /.test(pair[0]));
  }

  function createOfficialI18n(enCatalog, zhCatalog) {
    const hasCjk = /[一-鿿]/;
    const hole = /\$([A-Z]\w*#?)\$|\{(\w+)\}/;
    const flat = (s) => s.trim().replace(/\s+/g, ' ');
    const plain = new Map();
    const templates = [];
    const spread = new Map();

    const addPair = (en, zh) => {
      if (!en || !hasCjk.test(zh) || en.includes('$$') || /^Google [A-Z]\w+$/.test(en)) return;
      const parts = en.split(hole);
      if (parts.length === 1) {
        // Lone words are too easily somebody's own name for a thing; the dictionary decides on those.
        if ((en.includes(' ') || /(?:…|\.\.\.)$/.test(en)) && !plain.has(en)) plain.set(en, zh);
        return;
      }
      const names = [];
      const words = [];
      let source = '^';
      let size = 0;
      for (let i = 0; i < parts.length; i += 3) {
        const text = parts[i];
        size += text.length;
        source += text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        // Letters that touch a placeholder may be the tail of a longer word.
        const whole = text.replace(i > 0 ? /^[A-Za-z]+/ : /^$/, '').replace(i + 1 < parts.length ? /[A-Za-z]+$/ : /$^/, '');
        words.push(...(whole.match(OFFICIAL_WORD_RE) || []));
        if (i + 1 < parts.length) {
          const name = parts[i + 1] || parts[i + 2];
          names.push(name);
          source += name.endsWith('#') ? '([\\d,.]+)' : '(.+?)';
        }
      }
      const solid = words.filter((w) => w.length > 2 && !OFFICIAL_STOP_WORDS.has(w.toLowerCase()));
      if (!solid.length) return;
      for (const w of new Set(solid)) spread.set(w, (spread.get(w) || 0) + 1);
      templates.push({
        re: new RegExp(source + '$'),
        names,
        zh: zh.split(hole),
        solid,
        size,
        weak: words.length < 2 && !/[:"“]/.test(en)
      });
    };

    for (const id in enCatalog) {
      const en = enCatalog[id] && enCatalog[id].message;
      const zh = zhCatalog[id] && zhCatalog[id].message;
      if (typeof en !== 'string' || typeof zh !== 'string') continue;
      for (const [e, z] of expandOfficialPlural(flat(en), officialTerms(flat(zh)))) {
        for (const pair of splitOfficialMarkup(e, z)) addPair(pair[0], pair[1]);
      }
    }

    // Each template waits under its rarest word, so a lookup only tries the few that could match.
    const byWord = new Map();
    for (const t of templates) {
      const key = t.solid.reduce((a, b) => (spread.get(b) < spread.get(a) ? b : a));
      if (!byWord.has(key)) byWord.set(key, []);
      byWord.get(key).push(t);
    }

    function fillTemplate(t, found, translate) {
      const values = Object.create(null);
      t.names.forEach((name, i) => {
        values[name] = OFFICIAL_NAME_RE.test(name) || name.endsWith('#') ? found[i + 1] : translate(found[i + 1]) || found[i + 1];
      });
      let out = '';
      for (let i = 0; i < t.zh.length; i += 3) {
        let text = t.zh[i];
        // No gap between two Chinese runs.
        if (hasCjk.test(out.slice(-1)) && /^ [一-鿿]/.test(text)) text = text.slice(1);
        out += text;
        if (i + 1 >= t.zh.length) break;
        const value = values[t.zh[i + 1] || t.zh[i + 2]];
        if (typeof value !== 'string') return null;
        if (hasCjk.test(value[0]) && /[一-鿿] $/.test(out)) out = out.slice(0, -1);
        out += value;
      }
      return out;
    }

    function find(raw, contextEl, translate) {
      const text = flat(raw);
      if (text.length < 3 || text.length > 900) return null;
      const exact =
        plain.get(text) ||
        plain.get(text.endsWith('...') ? text.slice(0, -3) + '…' : text.endsWith('…') ? text.slice(0, -1) + '...' : '');
      if (exact) return exact;
      let best = null;
      let bestFound = null;
      for (const word of new Set(text.match(OFFICIAL_WORD_RE) || [])) {
        for (const t of byWord.get(word) || []) {
          if (best && t.size <= best.size) continue;
          const found = t.re.exec(text);
          if (!found) continue;
          if (t.weak) {
            const known = found.slice(1).every((v) => /^[\d\s.,:%/+-]+$/.test(v) || translate(v));
            const control = contextEl && contextEl.closest && contextEl.closest(OFFICIAL_LOOSE_SELECTOR);
            if (!known && !(control && text.length <= 90)) continue;
          }
          best = t;
          bestFound = found;
        }
      }
      return best ? fillTemplate(best, bestFound, translate) : null;
    }

    return { find, plainCount: plain.size, templateCount: templates.length };
  }

  function loadOfficialI18n(done) {
    const resolveCatalogUrls = () => {
      const script = Array.from(document.scripts).find((s) => /\/main\.js(?:\?|$)/.test(s.src || ''));
      const main = new URL(script ? script.src : '/main.js', location.href);
      const v = main.searchParams.get('v');
      const urlOf = (locale) => {
        const url = new URL('i18n/' + locale + '.json', main);
        if (url.origin !== location.origin) return null;
        if (v) url.searchParams.set('v', v);
        return url.href;
      };
      const enUrl = urlOf('en');
      const zhUrl = urlOf('zh-CN');
      return enUrl && zhUrl ? { enUrl, zhUrl, key: enUrl + '|' + zhUrl } : null;
    };
    try {
      const urls = resolveCatalogUrls();
      const kept = window.__ag_official_i18n;
      if (urls && kept && kept.key === urls.key && kept.api) return done(kept.api);
    } catch (e) {}
    const start = async () => {
      try {
        const native = window.chrome && window.chrome.i18n;
        if (!native || typeof native.getMessage !== 'function') return;
        const urls = resolveCatalogUrls();
        if (!urls) return;
        const kept = window.__ag_official_i18n;
        if (kept && kept.key === urls.key && kept.api) return done(kept.api);
        const catalog = async (href) => {
          try {
            const res = await fetch(href, { credentials: 'same-origin' });
            if (!res.ok) return null;
            const data = await res.json();
            return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
          } catch (e) {
            return null;
          }
        };
        const [en, zh] = await Promise.all([catalog(urls.enUrl), catalog(urls.zhUrl)]);
        if (!en || !zh) return;
        const api = createOfficialI18n(en, zh);
        window.__ag_official_i18n = { key: urls.key, api };
        done(api);
      } catch (e) {}
    };
    const soon = () => (typeof requestIdleCallback === 'function' ? requestIdleCallback(start, { timeout: 3000 }) : setTimeout(start, 200));
    if (document.readyState === 'complete') soon();
    else window.addEventListener('load', soon, { once: true });
  }
