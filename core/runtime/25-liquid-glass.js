  // Liquid glass. This file is only part of the bundle while the switch is on, see internal/bundle/glass.go.
  //
  // A lens is a backdrop-filter that bends what lies behind an element near its rim. Its shape follows from the size of
  // the element, its color from what the theme painted there, and its brightness from the text on it.
  (function initLiquidGlass() {
    const TARGETS = /*__AG_GLASS_TARGETS__*/ [];
    if (!ENABLED || IS_SWARM_PLUGIN_FRAME || MODULES.theme === false || !TARGETS.length || typeof window.matchMedia !== 'function') return;

    const NS = 'http://www.w3.org/2000/svg';
    const root = document.documentElement;
    const LENS = 'data-ag-lens';
    const PLAIN = 'data-ag-lens-off'; // empty: shows the theme's own look while it is being read. "still": only holds transitions
    const VARS = ['--ag-lg', '--ag-lg-keep', '--ag-lg-shadow', '--ag-lg-inset', '--ag-lg-edge'];
    const OWN = [...VARS, '--ag-lg-rim'];

    // Depths in px. "glow" is how far light runs in from the rim, "spread" how far the colors part.
    const GLASS = {
      panel: { bevel: 30, thick: 38, dome: 20, frost: 4.6, soft: 2.4, glow: 7, spread: 0.05, glint: 0.8 },
      card: { bevel: 22, thick: 30, dome: 15, frost: 5.2, soft: 1.9, glow: 4.4, spread: 0.05, glint: 0.8 },
      control: { bevel: 15, thick: 20, dome: 11, frost: 1.4, soft: 0.9, glow: 4, spread: 0.07, glint: 0.85 },
      lens: { bevel: 13, thick: 14, dome: 11, frost: 0.5, soft: 0.5, glow: 3.5, spread: 0.09, glint: 0.95 }
    };

    // As a layer inside the theme's own, the glass wins over the theme and loses to user/custom.css. A layer of its own would
    // have to be named ahead of the theme's, which would move the theme's below the host's.
    // The variables do not inherit, or a change on a card would restyle everything inside it.
    const STYLE = `@layer ag-user, ag-theme, ag-slots;
${OWN.map((v) => `@property ${v} { syntax: "*"; inherits: false; }`).join('\n')}
@layer ag-slots.glass {
[${PLAIN}], [${PLAIN}]::before, [${PLAIN}]::after { transition: none !important; }
[${LENS}]:not([${PLAIN}=""]) { background: none !important; --ag-lg-rim: inset .8px 1px .6px -.35px rgba(255,255,255,.46), inset -.8px -.9px .6px -.35px rgba(255,255,255,.3), inset 0 0 .5px .5px rgba(255,255,255,.1); }
[${LENS}][data-ag-lens-tone="light"]:not([${PLAIN}=""]) { --ag-lg-rim: inset .8px 1px .6px -.35px rgba(255,255,255,.95), inset -.8px -.9px .6px -.35px rgba(255,255,255,.8); }
[${LENS}][data-ag-lens-rim="off"]:not([${PLAIN}=""]) { --ag-lg-rim: 0 0 #0000; }
[${LENS}][data-ag-lens-rim="sunk"]:not([${PLAIN}=""]) { --ag-lg-rim: inset 0 1.5px 2.5px -.5px rgba(0,0,0,.6), inset 0 0 1px .5px rgba(0,0,0,.18), inset 0 -.8px .6px -.35px rgba(255,255,255,.26); }
[${LENS}][data-ag-lens-rim="sunk"][data-ag-lens-tone="light"]:not([${PLAIN}=""]) { --ag-lg-rim: inset 0 1.5px 2.5px -.5px rgba(40,30,20,.34), inset 0 0 1px .5px rgba(40,30,20,.1), inset 0 -.8px .6px -.35px rgba(255,255,255,.9); }
[data-ag-lens-frame~="self"]:not([${PLAIN}=""]), [data-ag-lens-frame~="before"]:not([${PLAIN}=""])::before, [data-ag-lens-frame~="after"]:not([${PLAIN}=""])::after { border-image: none !important; border-color: transparent !important; }
[data-ag-lens-wash]:not([${PLAIN}=""]) { background: var(--ag-lg-keep) !important; }
/* What scrolls under this header blurs away, and with nothing under it the header is just the pane. The blur sits on a layer,
   or a field in the header would see nothing behind it. */
[data-ag-lens-veil] { background: none !important; isolation: isolate !important; z-index: 1 !important; }
[data-ag-lens-veil]::before { content: "" !important; display: block !important; position: absolute !important; inset: 0 !important; z-index: -1 !important; background: none !important; backdrop-filter: blur(14px) !important; opacity: 0; animation: ag-lens-veil 1ms linear both !important; animation-timeline: scroll(nearest) !important; animation-range: 0 20px !important; }
@keyframes ag-lens-veil { from { opacity: 0; } to { opacity: 1; } }
[${LENS}="self"]:not([${PLAIN}=""]) { background: var(--ag-lg-keep, none) !important; backdrop-filter: var(--ag-lg) !important; box-shadow: var(--ag-lg-rim), var(--ag-lg-shadow, 0 0 #0000) !important; }
[${LENS}]:is([${LENS}="before"], [${LENS}="after"]):not([${PLAIN}=""]) { isolation: isolate !important; }
[${LENS}][data-ag-lens-place]:not([${PLAIN}=""]) { position: relative !important; }
[${LENS}="before"]:not([${PLAIN}=""])::before, [${LENS}="after"]:not([${PLAIN}=""])::after { ${OWN.map((v) => `${v}: inherit;`).join(' ')} content: "" !important; display: block !important; position: absolute !important; inset: var(--ag-lg-inset, 0px) !important; z-index: -2 !important; width: auto !important; height: auto !important; margin: 0 !important; padding: 0 !important; border: 0 solid !important; border-image: var(--ag-lg-edge, none) !important; border-radius: inherit !important; opacity: 1 !important; transform: none !important; mask: none !important; clip-path: none !important; pointer-events: none !important; background: var(--ag-lg-keep, none) !important; backdrop-filter: var(--ag-lg) !important; box-shadow: var(--ag-lg-rim) !important; }
[data-ag-lens-clear] { background: none !important; }
[data-ag-lens-over] { z-index: 1 !important; }
/* The chat fades out at both ends through a mask, which would leave every lens in it without a backdrop. */
html[data-ag-theme] [data-testid="autoscroll-viewport"] { mask-image: none !important; }
}
@media (prefers-reduced-motion: no-preference) {
  :is(button, a, [role="button"])[${LENS}] { transition: color .15s, scale .5s linear(0, .31 9%, .94 24%, 1.1 33%, 1.12 38%, 1.05 52%, .99 66%, 1); }
  :is(button, a, [role="button"])[${LENS}]:active { scale: 1.04; transition: color .15s, scale .12s ease-out; }
}`;

    // ── Colors ──────────────────────────────────────────────────────────────────────────────────────────────────

    const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
    const linear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const luminance = (c) => 0.2126 * linear(c[0]) + 0.7152 * linear(c[1]) + 0.0722 * linear(c[2]);
    const swatch = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
    const parsed = new Map();

    // The canvas understands every notation that computed styles use.
    function rgba(text) {
      let c = parsed.get(text);
      if (!c) {
        swatch.clearRect(0, 0, 1, 1);
        swatch.fillStyle = '#0000';
        swatch.fillStyle = text;
        swatch.fillRect(0, 0, 1, 1);
        c = Array.from(swatch.getImageData(0, 0, 1, 1).data, (v) => v / 255);
        if (parsed.size > 2000) parsed.clear();
        parsed.set(text, c);
      }
      return c;
    }
    function over(top, under) {
      const a = top[3] + under[3] * (1 - top[3]);
      return a ? [0, 1, 2].map((i) => (top[i] * top[3] + under[i] * under[3] * (1 - top[3])) / a).concat(a) : [0, 0, 0, 0];
    }
    function splitList(text) {
      const out = [];
      let depth = 0, start = 0;
      for (let i = 0; i < text.length; i++) {
        if (text[i] === '(') depth++;
        else if (text[i] === ')') depth--;
        else if (text[i] === ',' && !depth) { out.push(text.slice(start, i).trim()); start = i + 1; }
      }
      out.push(text.slice(start).trim());
      return out;
    }

    // Splits a background into the color it amounts to and the pictures and thin lines that stay on top of the glass.
    // "matter" is for a surface whose material gives way to the glass: its repeating grain goes, a single picture stays.
    function readFill(cs, matter) {
      let fill = rgba(cs.backgroundColor);
      const keep = [];
      if (cs.backgroundImage !== 'none') {
        let picture = false;
        const lists = [cs.backgroundPosition, cs.backgroundSize, cs.backgroundRepeat].map(splitList);
        splitList(cs.backgroundImage).map((image, i) => [image, ...lists.map((l) => l[i % l.length])]).reverse().forEach(([image, at, size, repeat]) => {
          const thin = size.split(' ').some((v) => v.endsWith('px') && parseFloat(v) < 8);
          const stay = () => void keep.unshift(`${image} ${at} / ${size} ${repeat}`);
          if (matter && !thin && image.includes('url(') && repeat !== 'no-repeat') return;
          if (!thin && image.includes('url(')) picture = true;
          if (thin || image.includes('url(')) return stay();
          const stops = (image.match(/(?:rgba?|hsla?|oklab|oklch|lab|lch|color)\([^()]*\)/g) || []).map(rgba);
          if (!stops.length) return;
          const a = stops.reduce((s, c) => s + c[3], 0);
          if (picture && a / stops.length < 0.4) return stay(); // a shade over the picture
          fill = over(a ? [0, 1, 2].map((k) => stops.reduce((s, c) => s + c[k] * c[3], 0) / a).concat(a / stops.length) : [0, 0, 0, 0], fill);
        });
      }
      return { fill, keep: keep.join(', ') };
    }

    // Themes draw two kinds of nine-slice edges. A line or a pattern is an ornament and stays. A wide even band is the
    // material of the surface itself, such as paper, and would frame the glass with a second material. An edge that is dark
    // above and light below belongs to something pressed in.
    const frames = new Map(); // edge → { sunk } for a material, null for an ornament, undefined while it is loading
    function weigh(im, slice, width, border) {
      const w = im.naturalWidth, h = im.naturalHeight, first = (v) => v.replace('fill', '').trim().split(' ')[0], cut = first(slice), show = first(width);
      const k = Math.min(parseFloat(cut) * (cut.endsWith('%') ? h / 100 : 1), h / 2), shown = show.endsWith('px') ? parseFloat(show) : parseFloat(show) * border || k;
      const W = 48, H = Math.max(1, Math.min(64, Math.round(k))), g = Object.assign(document.createElement('canvas'), { width: W, height: H * 2 }).getContext('2d', { willReadFrequently: true });
      const mid = Math.max(w - 2 * k, 4), x = (w - mid) / 2;
      g.imageSmoothingEnabled = false; // a pattern must not average out to an even band
      g.drawImage(im, x, 0, mid, k, 0, 0, W, H);
      g.drawImage(im, x, h - k, mid, k, 0, H, W, H);
      const d = g.getImageData(0, 0, W, H * 2).data, light = [0, 0], mass = [1e-6, 1e-6];
      let even = 0, uneven = 0;
      for (let y = 0; y < H * 2; y++) {
        let a = 0, sq = 0, l = 0;
        for (let i = y * W * 4, e = i + W * 4; i < e; i += 4) { const v = d[i + 3] / 255; a += v; sq += v * v; l += v * luminance([d[i] / 255, d[i + 1] / 255, d[i + 2] / 255]); }
        const side = y < H ? 0 : 1, mean = a / W;
        light[side] += l; mass[side] += a;
        if (!side && mean > 0.15) { if (Math.sqrt(Math.max(0, sq / W - mean * mean)) < mean * 0.5) even++; else uneven++; }
      }
      return (even / H) * shown < 2.5 || uneven > even * 0.3 ? null : { sunk: light[0] / mass[0] < (light[1] / mass[1]) * 0.6 };
    }
    function frameOf(cs) {
      const url = /^url\("(.*)"\)$/.exec(cs.borderImageSource)?.[1];
      if (!url) return null;
      const key = [cs.borderImageSlice, cs.borderImageWidth, cs.borderTopWidth, url].join('|');
      if (!frames.has(key)) {
        frames.set(key, undefined);
        const im = new Image(), slice = cs.borderImageSlice, width = cs.borderImageWidth, border = parseFloat(cs.borderTopWidth);
        im.src = url;
        im.decode().then(() => weigh(im, slice, width, border)).catch(() => null).then((v) => {
          if (disposed) return;
          frames.set(key, v);
          for (const [el, s] of live) if (s.look?.cut === 'loading') dirty.add(el);
          wake();
        });
      }
      return frames.get(key);
    }

    // Luminances of the text that sits right on the lens.
    function readInks(el, max = 48) {
      const inks = [];
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
        acceptNode: (n) => (n.nodeType === 3 ? (n.data.trim() ? 1 : 3) : n !== el && (n.hasAttribute(LENS) || n.getAttribute('aria-hidden') === 'true') ? 2 : 3)
      });
      const seen = new Set();
      for (let n; inks.length < max && (n = walk.nextNode()); ) {
        const p = n.parentElement;
        if (seen.has(p)) continue;
        seen.add(p);
        const c = rgba(getComputedStyle(p).color);
        if (c[3] > 0.25) inks.push(c);
      }
      return inks;
    }

    // ── Tone ────────────────────────────────────────────────────────────────────────────────────────────────────
    // One curve per channel rolls off toward a limit, then more saturation gives the hues back. The limit is solved so
    // that no color a backdrop can have leaves the pane too close to its text.

    const Q = [0.213, 0.715, 0.072];
    const cube = Array.from({ length: 125 }, (_, i) => [(i % 5) / 4, (((i / 5) | 0) % 5) / 4, ((i / 25) | 0) / 4]);
    const saturate = (c, s) => { const m = c[0] * Q[0] + c[1] * Q[1] + c[2] * Q[2]; return c.map((v) => clamp(m + (v - m) * s)); };
    const rolloff = (dark, end) => (x) => {
      const u = dark ? x : 1 - x, room = dark ? end : 1 - end, y = (room * (1 - Math.exp(-u / room))) / (1 - Math.exp(-1 / room));
      return dark ? y : 1 - y;
    };
    const tones = new Map();
    function tone(o) {
      const key = [o.dark, o.edge, o.vivid, o.tint].join();
      let out = tones.get(key);
      if (out) return out;
      const a = o.tint[3], far = o.dark ? 0 : 1;
      let color = o.tint.slice(0, 3);
      const safe = (end) => {
        const f = rolloff(o.dark, end);
        return cube.every((c) => { const l = luminance(saturate(c.map(f), o.vivid).map((v, i) => v * (1 - a) + color[i] * a)); return o.dark ? l <= o.edge : l >= o.edge; });
      };
      // A theme color that is itself too close to its text moves first, just far enough.
      for (let k = 0; k < 60 && !safe(o.dark ? 0.06 : 0.94); k++) color = color.map((v) => v + (far - v) * 0.05);
      let lo = 0, hi = 1;
      for (let k = 0; k < 12; k++) {
        const m = (lo + hi) / 2;
        if (safe(clamp(o.dark ? m : 1 - m, 0.001, 0.999))) lo = m; else hi = m;
      }
      const f = rolloff(o.dark, clamp(o.dark ? lo : 1 - lo, 0.001, 0.999));
      out = { color, table: Array.from({ length: 17 }, (_, i) => f(i / 16).toFixed(4)).join(' ') };
      tones.set(key, out);
      return out;
    }

    // ── Lens ────────────────────────────────────────────────────────────────────────────────────────────────────

    // How far a ray that enters the bevel at depth t lands inward (Snell's law, n = 1.5).
    function profile(b, thick, dome, steps = 256) {
      const f = (t) => (1 - (1 - t) ** 4) ** 0.25, out = new Float32Array(steps + 1), e = 1e-4;
      for (let i = 0; i <= steps; i++) {
        const t = Math.max(i / steps, 0.006), slope = (((f(Math.min(1, t + e)) - f(Math.max(0, t - e))) / (2 * e)) * dome) / b, angle = Math.atan(slope);
        out[i] = Math.tan(angle - Math.asin(Math.sin(angle) / 1.5)) * (f(t) * dome + thick);
      }
      const end = out[steps];
      for (let i = 0; i <= steps; i++) out[i] -= end * (i / steps);
      return out;
    }

    // Three small maps. field: red and green hold the offset. ring: where the bent picture replaces the frosted one.
    // glow: gray light inside the rim, brighter toward the upper left.
    // Geometry maps depend only on shape and slot kind—never on tint, text edge, or hover lift—so they are cached separately.
    const mapCache = new Map();
    function maps(w, h, r, kind, flush) {
      const base = GLASS[kind], rr0 = Math.min(r, Math.min(w, h) / 2);
      const mKey = [w.toFixed(1), h.toFixed(1), rr0.toFixed(1), kind, flush.join('')].join('|');
      const cached = mapCache.get(mKey);
      if (cached) {
        mapCache.delete(mKey);
        mapCache.set(mKey, cached);
        return cached;
      }
      const reach = 2 * base.bevel, [pt, pr, pb, pl] = flush.map((v) => (v ? reach : 0)), W0 = w + pl + pr, H0 = h + pt + pb;
      // On a low control the light stays clear of the text.
      const small = Math.min(W0, H0), glow = Math.min(base.glow, small * 0.1), b = Math.min(base.bevel, small / 2), prof = profile(b, base.thick, base.dome), max = Math.max(...prof);
      const hx = W0 / 2, hy = H0 / 2, rr = Math.min(r, small / 2), rw = Math.min(rr + b * 0.9, small / 2);
      const draw = (scale, paint) => {
        const W = Math.max(2, Math.round(w * scale)), H = Math.max(2, Math.round(h * scale)), c = Object.assign(document.createElement('canvas'), { width: W, height: H });
        const g = c.getContext('2d', { willReadFrequently: true }), im = g.createImageData(W, H), A = im.data;
        for (let j = 0, k = 0; j < H; j++) for (let i = 0; i < W; i++, k += 4) {
          const x = ((i + 0.5) / W) * w + pl - hx, y = ((j + 0.5) / H) * h + pt - hy, ax = Math.abs(x), ay = Math.abs(y);
          let qx = ax - hx + rr, qy = ay - hy + rr;
          const d = rr - Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - Math.min(Math.max(qx, qy), 0);
          // The direction comes from a rounder outline, so it turns along a longer arc and corners show no crease.
          qx = Math.max(ax - hx + rw, 0); qy = Math.max(ay - hy + rw, 0);
          const l = Math.hypot(qx, qy);
          A[k + 3] = 255;
          paint(A, k, clamp(d / b), l ? (Math.sign(x) * qx) / l : 0, l ? (Math.sign(y) * qy) / l : 0);
        }
        g.putImageData(im, 0, 0);
        return c.toDataURL();
      };
      const area = w * h;
      const out = {
        max,
        field: draw(Math.min(0.75, Math.sqrt(12000 / area)), (A, k, t, nx, ny) => { const p = t * 256, i = p | 0, D = (prof[i] + (prof[Math.min(256, i + 1)] - prof[i]) * (p - i)) / max; A[k] = 128 - nx * D * 127; A[k + 1] = 128 - ny * D * 127; A[k + 2] = 128; }),
        ring: draw(Math.min(0.5, Math.sqrt(6000 / area)), (A, k, t) => { const v = 1 - t; A[k] = A[k + 1] = A[k + 2] = 255; A[k + 3] = 255 * Math.min(1, v * v * (3 - 2 * v) * 1.35); }),
        glow: draw(Math.min(0.6, Math.sqrt(9000 / area)), (A, k, t, nx, ny) => { const c = nx * -0.57 + ny * -0.82, v = (Math.max(0, Math.exp((-t * b) / glow) - 0.06) / 0.94) * (0.3 + 0.7 * Math.max(0, c) ** 1.5 + 0.45 * Math.max(0, -c) ** 2); A[k] = A[k + 1] = A[k + 2] = 255 * Math.min(1, v * base.glint); })
      };
      if (mapCache.size >= 64) mapCache.delete(mapCache.keys().next().value);
      mapCache.set(mKey, out);
      return out;
    }

    let defs = null, serial = 0;
    function filterHost() {
      if (defs && defs.isConnected) return defs;
      const svg = document.createElementNS(NS, 'svg');
      svg.id = 'ag-liquid-glass';
      svg.setAttribute('aria-hidden', 'true');
      svg.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none';
      defs = svg.appendChild(document.createElementNS(NS, 'defs'));
      for (const c of lenses.values()) defs.append(c.filter);
      document.body.append(svg);
      return defs;
    }

    // The browser works a filter out as a tree: a result that two later steps read is computed twice. So every step
    // feeds exactly one other, and only the plain backdrop is read more than once.
    function build(w, h, r, kind, o) {
      const filter = document.createElementNS(NS, 'filter');
      const add = (name, attrs, parent = filter) => { const e = document.createElementNS(NS, name); for (const k in attrs) if (attrs[k] != null) e.setAttribute(k, attrs[k]); return parent.appendChild(e); };
      for (const [k, v] of Object.entries({ id: 'ag-lg-' + ++serial, x: 0, y: 0, width: 1, height: 1, 'color-interpolation-filters': 'sRGB' })) filter.setAttribute(k, v);
      const im = maps(w, h, r, kind, o.flush), reach = im.max * 2, src = 'SourceGraphic', opaque = '1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 0 1';
      const image = (href, result) => add('feImage', { href, preserveAspectRatio: 'none', result });
      const bend = (scale) => add('feDisplacementMap', { in: src, in2: 'field', scale, xChannelSelector: 'R', yChannelSelector: 'G' });
      image(im.field, 'field');
      if (level < 1) {
        [0, 6, 12].forEach((at, i) => {
          bend(reach * (1 + (i - 1) * o.spread));
          const m = Array(20).fill(0); m[at] = 1; m[18] = 1;
          add('feColorMatrix', { values: m.join(' '), result: 'c' + i });
        });
        add('feComposite', { in: 'c0', in2: 'c1', operator: 'arithmetic', k2: 1, k3: 1, result: 'c01' });
        add('feComposite', { in: 'c01', in2: 'c2', operator: 'arithmetic', k2: 1, k3: 1 });
      } else bend(reach);
      add('feGaussianBlur', { stdDeviation: o.soft });
      add('feColorMatrix', { values: opaque, result: 'bent' });
      image(im.ring, 'ring');
      add('feComposite', { in: 'bent', in2: 'ring', operator: 'in', result: 'edge' });
      add('feGaussianBlur', { in: src, stdDeviation: o.frost });
      add('feColorMatrix', { values: opaque, result: 'frost' });
      add('feComposite', { in: 'edge', in2: 'frost', operator: 'over' });
      const t = o.edge == null ? { color: o.tint } : tone(o), a = o.tint[3];
      if (t.table) { const f = add('feComponentTransfer', {}); for (const c of 'RGB') add('feFunc' + c, { type: 'table', tableValues: t.table }, f); }
      add('feColorMatrix', { values: [0, 1, 2].map((i) => Q.map((q, j) => (((1 - o.vivid) * q + (i === j ? o.vivid : 0)) * (1 - a)).toFixed(4)).join(' ') + ` 0 ${(t.color[i] * a).toFixed(4)}`).join(' ') + ' 0 0 0 1 0', result: 'pane' });
      // The rim multiplies what it covers, so its light has the color of the backdrop. A little white keeps it visible over black.
      image(im.glow, 'light');
      add('feComposite', { in: 'pane', in2: 'light', operator: 'arithmetic', k1: o.lit[0], k2: 1, k3: o.lit[1] });
      return filter;
    }

    const lenses = new Map(); // key → { filter, used, idle }
    const bucket = (v) => (v <= 64 ? Math.round(v) : Math.round(v / Math.max(2, v * 0.012)) * Math.max(2, v * 0.012));
    function lens(w, h, r, kind, o) {
      const bw = bucket(w), bh = bucket(h), key = [bw.toFixed(1), bh.toFixed(1), r.toFixed(1), kind, level, JSON.stringify(o)].join('|');
      let c = lenses.get(key);
      if (!c) { lenses.set(key, (c = { key, filter: build(bw, bh, r, kind, o), used: 0, idle: 0 })); filterHost().append(c.filter); }
      return c;
    }
    function release(c) {
      if (!c || --c.used > 0) return;
      c.idle = performance.now();
      const spare = [...lenses.values()].filter((e) => !e.used).sort((a, b) => a.idle - b.idle);
      for (const e of spare.slice(0, Math.max(0, spare.length - 24))) { e.filter.remove(); lenses.delete(e.key); }
    }

    // ── Elements ────────────────────────────────────────────────────────────────────────────────────────────────

    const ALL = TARGETS.map((t) => t.sel).join(',');
    const SIDES = ['Top', 'Right', 'Bottom', 'Left'];
    const live = new Map(); // element → what is known about it
    let dirty = new Set(); // to be read again
    let jobs = new Set(); // read, waiting for a lens
    let level = 0; // 0 full, 1 without color fringes, 2 plain frost
    let on = false;
    let disposed = false;

    const calm = window.matchMedia('(prefers-reduced-transparency: reduce)');
    const contrast = window.matchMedia('(forced-colors: active)');
    const allowed = () => root.hasAttribute('data-ag-theme') && root.getAttribute('data-ag-native-theme') !== 'active' && !calm.matches && !contrast.matches;

    function detach(el, s) {
      clearTimeout(s.wait);
      sizes.unobserve(el); views.unobserve(el);
      release(s.lens);
      for (const a of [LENS, PLAIN, 'data-ag-lens-tone', 'data-ag-lens-rim', 'data-ag-lens-place', 'data-ag-lens-frame', 'data-ag-lens-wash']) el.removeAttribute(a);
      for (const v of VARS) el.style.removeProperty(v);
      if (!el.getAttribute('style')) el.removeAttribute('style');
      for (const c of s.cleared) c.removeAttribute('data-ag-lens-clear');
      for (const c of s.over) c.removeAttribute('data-ag-lens-over');
      for (const c of s.veils) c.removeAttribute('data-ag-lens-veil');
      live.delete(el); dirty.delete(el); jobs.delete(el);
    }

    // The theme's hover, press and focus styles are under the glass, so a control is read again when it enters or leaves
    // such a state. Only that control and the lenses around it, never the page. Bare ones still show the theme itself.
    const states = { pointer: new Set(), press: new Set(), focus: new Set() };
    function stir(state, node) {
      if (disposed) return;
      noteActivity();
      const now = new Set(), was = states[state];
      for (let p = node instanceof Element ? node : null; p; p = p.parentElement) { const s = live.get(p); if (s?.opts && s.target.kind !== 'panel' && s.target.kind !== 'wash') now.add(p); }
      states[state] = now;
      for (const el of [...was, ...now]) if (live.has(el) && was.has(el) !== now.has(el)) dirty.add(el);
      wake();
    }
    const onOver = (e) => stir('pointer', e.target), onOut = (e) => { if (!e.relatedTarget) stir('pointer', null); };
    const onDown = (e) => stir('press', e.target), onUp = () => stir('press', null);
    const onFocus = (e) => stir('focus', e.target), onBlur = (e) => { if (!e.relatedTarget) stir('focus', null); };
    const INPUTS = [['pointerover', onOver], ['pointerout', onOut], ['pointerdown', onDown], ['pointerup', onUp], ['pointercancel', onUp], ['focusin', onFocus], ['focusout', onBlur]];

    // These styles on an ancestor hide the page behind it from a lens. An opacity is often just an entrance, so it is
    // looked at again a little later.
    function cutOff(el, known) {
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        let why = known.get(p);
        if (why === undefined) {
          const c = getComputedStyle(p);
          why = c.filter !== 'none' || c.maskImage !== 'none' || c.clipPath !== 'none' || c.mixBlendMode !== 'normal' ||
            (c.backdropFilter !== 'none' && !p.hasAttribute(LENS)) ? 'cut' : Number(c.opacity) < 1 ? 'fading' : '';
          known.set(p, why);
        }
        if (why) return why;
      }
      return '';
    }

    // Everything that asks the browser for styles or sizes happens here, before anything is written.
    function read(el, s, known) {
      const cs = getComputedStyle(el), pseudo = (p) => { const q = getComputedStyle(el, p); return q.content !== 'none' && q.content !== 'normal' && q.display !== 'none' ? q : null; };
      const kind = s.target.kind;
      if (kind === 'wash') {
        // Part of the pane that holds it, so it takes that glass and only shades it.
        let p = el.parentElement;
        while (p && !(live.get(p)?.opts && live.get(p).look.spot !== 'self')) p = p.parentElement;
        return p ? Object.assign(readFill(cs, live.get(p).look.matter), { cut: '', veils: s.target.sticky ? [...el.querySelectorAll(s.target.sticky)] : [] }) : { cut: 'fading' };
      }
      let { fill, keep } = readFill(cs);
      const look = { fill, keep };
      s.w = el.offsetWidth; s.h = el.offsetHeight;
      // A control that the theme leaves bare stays bare, and so does a small one that is a painting itself, frame or face.
      const face = s.target.solid || (kind === 'lens' && !el.childElementCount && !el.textContent);
      look.cut = (face && (cs.borderImageSource !== 'none' || keep.includes('url('))) || (fill[3] < 0.03 && !keep && kind !== 'panel' && kind !== 'card') ? 'bare' : cutOff(el, known);
      if (look.cut) return look;
      const before = pseudo('::before'), after = pseudo('::after'), edges = [['self', cs], ['before', before], ['after', after]].map(([name, q]) => [name, q && frameOf(q)]);
      if (edges.some(([, f]) => f === undefined)) return Object.assign(look, { cut: 'loading' });
      const matter = edges.filter(([, f]) => f), gone = (name) => matter.some(([n]) => n === name);
      look.frame = matter.map(([name]) => name).join(' ');
      look.matter = matter.length > 0;
      look.sunk = matter.some(([, f]) => f.sunk);
      if (look.matter) { ({ fill, keep } = readFill(cs, true)); Object.assign(look, { fill, keep }); }
      const scrolls = /auto|scroll/.test(cs.overflowY + cs.overflowX) && kind !== 'panel';
      const replaced = /^(INPUT|TEXTAREA|SELECT|IMG)$/.test(el.tagName), box = el.getBoundingClientRect();
      const ring = cs.boxShadow !== 'none' && splitList(cs.boxShadow).some((v) => v.includes('inset') || /\)\s0px 0px 0px [.\d]+px$/.test(v));
      look.border = SIDES.map((k) => parseFloat(cs[`border${k}Width`]) || 0);
      look.edged = ring || (before && !gone('before')) || (!gone('self') && (cs.borderImageSource !== 'none' || look.border.some((v, i) => v > 0 && rgba(cs[`border${SIDES[i]}Color`])[3] > 0.12)));
      look.spot = !s.target.holds || scrolls || replaced || (before && after) ? 'self' : before ? 'after' : 'before';
      // A layer fills the element up to the outside of its border, or up to the inside where the element clips its content.
      const clips = cs.overflowX !== 'visible' || cs.overflowY !== 'visible';
      look.inset = look.spot !== 'self' && !clips && look.border.some(Boolean) ? look.border.map((b) => `${-b}px`).join(' ') : '';
      // A lens on a layer covers the edge that the element draws itself, so the layer draws it again in the same place and the
      // first one goes. Where the element clips, the first one stays, for the part that is outside.
      look.edge = '';
      if (look.spot !== 'self' && !gone('self') && cs.borderImageSource !== 'none') {
        const px = (list, more) => { const v = list.split(' '); return SIDES.map((_, i) => v[i] ?? v[i - 2] ?? v[0]).map((x, i) => (isNaN(x) && !x.endsWith('px') ? x : `${(isNaN(x) ? parseFloat(x) : x * look.border[i]) + (more ? look.border[i] : 0)}px`)).join(' '); };
        look.edge = `${cs.borderImageSource} ${cs.borderImageSlice} / ${px(cs.borderImageWidth)} / ${px(cs.borderImageOutset, clips)} ${cs.borderImageRepeat}`;
        if (!clips) look.frame = `${look.frame} self`.trim();
      }
      look.place = cs.position === 'static';
      look.shadow = cs.boxShadow;
      const paint = [cs.backgroundColor, cs.backgroundImage, cs.boxShadow, cs.borderTopColor, cs.borderImageSource, before?.borderImageSource].join('|'), held = states.pointer.has(el) || states.press.has(el);
      if (!held && !states.focus.has(el)) s.rest = paint;
      // The theme answers the pointer here. A button that fades instead does so with its glass, and more shade would cancel that.
      look.lift = held && s.rest !== undefined && s.rest !== paint && !(s.target.solid && cs.opacity < 1);
      look.ink = rgba(cs.color);
      look.inks = readInks(el);
      look.radius = parseFloat(cs.borderTopLeftRadius) || 0;
      look.flush = kind === 'panel' ? [box.top < 2, box.right > innerWidth - 2, box.bottom > innerHeight - 2, box.left < 2].map(Number) : [0, 0, 0, 0];
      look.inner = s.target.inner ? [...el.querySelectorAll(s.target.inner.replace('&', ':scope'))] : [];
      // An icon laid over a field comes before it in the page, so the lens would cover it.
      look.over = [];
      if (replaced) for (let p = el.previousElementSibling; p; p = p.previousElementSibling) if (getComputedStyle(p).position === 'absolute') look.over.push(p);
      return look;
    }

    function options(el, s) {
      const v = s.look, kind = s.target.kind, base = GLASS[kind], textLum = luminance(v.ink), dark = textLum > 0.35;
      const chroma = Math.max(...v.fill.slice(0, 3)) - Math.min(...v.fill.slice(0, 3)), hot = s.target.solid ? v.fill[3] : clamp((chroma * v.fill[3] - 0.18) / 0.32);
      const weight = kind === 'panel' ? clamp(v.fill[3] * 0.5, 0.08, 0.5) : clamp(v.fill[3] * 0.36, 0.06, 0.36);
      // The glass thins the theme's answer to the pointer, so for that moment more of the theme's color comes through.
      const alpha = clamp((v.fill[3] < 0.03 ? 0.04 : weight + (0.8 - weight) * hot) + (v.lift ? (dark ? 0.12 : 0.22) : 0), 0, 0.92);
      // Text that is translucent is judged against the pane it will sit on.
      const inks = (v.inks.length ? v.inks : [v.ink]).map((c) => luminance(over(c, dark ? [0.12, 0.12, 0.14, 1] : [0.92, 0.92, 0.92, 1])));
      const thumb = kind === 'lens' && !v.inks.length && !el.querySelector('svg, i');
      const worst = dark ? Math.min(...inks.filter((l) => l > 0.08).concat(textLum)) : Math.max(...inks.filter((l) => l < 0.52).concat(textLum));
      const edge = thumb ? null : dark ? clamp((worst + 0.05) / 5.2 - 0.05, 0.02, 0.18) : clamp((worst + 0.05) * 5 - 0.05, 0.34, 0.84);
      let tint = v.fill.slice(0, 3).concat(thumb ? Math.max(0.35, alpha) : alpha);
      // A strong color hardly changes that way. It moves away from its text, which the limit on contrast never takes back.
      if (v.lift) tint = over(hot > 0.5 ? (dark ? [0, 0, 0, 0.12] : [1, 1, 1, 0.12]) : [1, 1, 1, 0.04], tint);
      const bright = thumb ? 1 : clamp(hot * 1.6), mix = (a, b) => Math.round((a + (b - a) * bright) * 20) / 20;
      const quantEdge = edge == null ? null : (dark ? Math.floor(edge * 100) : Math.ceil(edge * 100)) / 100;
      let lit = v.sunk ? [dark ? 0.6 : 0, 0.01] : [mix(dark ? 3.4 : 0.3, 1.2), thumb ? 0.2 : 0.1];
      // On compact text-bearing controls, text overlaps the rim glow zone; clamp specular boost so post-glow contrast stays >= 4.5:1.
      const compactText = !thumb && quantEdge != null && (kind === 'control' || kind === 'lens' || Math.min(s.w, s.h) < 56);
      if (compactText && dark && !v.sunk) {
        const maxPostGlow = clamp((worst + 0.05) / 4.5 - 0.05, quantEdge, 0.22);
        const glint = base.glint * 0.7;
        const k3 = Math.min(lit[1], Math.max(0.01, Math.round(((maxPostGlow - quantEdge) / Math.max(0.2, glint)) * 50) / 50));
        const rem = Math.max(0, maxPostGlow - quantEdge - k3 * glint);
        const k1 = Math.min(lit[0], Math.round((rem / Math.max(0.01, quantEdge * glint)) * 20) / 20);
        lit = [k1, k3];
      }
      return Object.assign({}, base, {
        dark, flush: v.flush, vivid: dark ? 1.7 : 1.5,
        edge: quantEdge,
        tint: tint.slice(0, 3).map((c) => Math.round(c * 32) / 32).concat(Math.round(tint[3] * 25) / 25),
        lit
      });
    }

    function undress(el, s) {
      for (const a of [LENS, 'data-ag-lens-frame', 'data-ag-lens-wash']) el.removeAttribute(a);
      for (const c of s.veils) c.removeAttribute('data-ag-lens-veil');
      s.veils = [];
      jobs.delete(el);
      release(s.lens);
      s.lens = s.opts = null;
    }

    // Reads a batch of elements and then writes, only unmasking elements that already carry a lens to avoid double sync reflows.
    function restyle(els, known) {
      const masked = [];
      for (const el of els) {
        if (el.hasAttribute(LENS) || el.hasAttribute('data-ag-lens-wash')) {
          el.setAttribute(PLAIN, '');
          masked.push(el);
        }
      }
      const looks = els.map((el) => read(el, live.get(el), known));
      els.forEach((el, i) => {
        const s = live.get(el), v = (s.look = looks[i]);
        if (masked.includes(el)) el.setAttribute(PLAIN, 'still');
        for (let p = el.parentElement; p && !v.cut; p = p.parentElement) if (live.get(p)?.opts && live.get(p).look.spot === 'self') v.cut = 'cut';
        if (v.cut) {
          undress(el, s);
          el.removeAttribute(PLAIN);
          if (v.cut === 'fading' && (s.tries = (s.tries || 0) + 1) < 12) {
            setTimeout(() => { if (!disposed && live.has(el)) { dirty.add(el); wake(); } }, 120);
          }
          return;
        }
        s.tries = 0;
        s.opts = s.target.kind === 'wash' ? {} : options(el, s);
        jobs.add(el);
      });
    }

    function fit(el, s) {
      if (level >= 2) {
        release(s.lens);
        s.lens = null;
        const t = s.opts.edge == null ? { color: s.opts.tint } : tone(s.opts), c = t.color.map((v) => Math.round(v * 255));
        el.style.setProperty('--ag-lg', 'blur(12px) saturate(1.4)');
        el.style.setProperty('--ag-lg-keep', `${s.look.keep ? s.look.keep + ', ' : ''}linear-gradient(rgba(${c}, .82) 0 0)`);
        return;
      }
      const next = lens(s.w, s.h, Math.min(s.look.radius, s.w / 2, s.h / 2), s.target.kind, s.opts);
      if (next === s.lens) return;
      next.used++;
      release(s.lens);
      s.lens = next;
      el.style.setProperty('--ag-lg', `url(#${next.filter.id})`);
    }

    // The theme's own look stays until the lens is ready.
    function dress(el, s) {
      if (!s || !s.opts || s.w < 8 || s.h < 8) {
        if (el) el.removeAttribute(PLAIN);
        return; // too small or hidden, the size observer brings it back
      }
      const v = s.look, set = (name, value) => (value ? el.style.setProperty(name, value) : el.style.removeProperty(name));
      if (s.target.kind === 'wash') {
        const [cr, cg, cb] = v.fill.slice(0, 3).map((c) => Math.round(c * 255));
        set('--ag-lg-keep', `${v.keep ? v.keep + ', ' : ''}linear-gradient(rgba(${cr}, ${cg}, ${cb}, ${(v.fill[3] * 0.3).toFixed(2)}) 0 0)`);
        el.setAttribute('data-ag-lens-wash', '');
        for (const c of s.veils) if (!v.veils.includes(c)) c.removeAttribute('data-ag-lens-veil');
        for (const c of (s.veils = v.veils)) c.setAttribute('data-ag-lens-veil', '');
        el.removeAttribute(PLAIN);
        return;
      }
      set('--ag-lg-keep', v.keep);
      set('--ag-lg-shadow', v.spot === 'self' && v.shadow !== 'none' ? v.shadow : '');
      set('--ag-lg-edge', v.edge);
      set('--ag-lg-inset', v.inset);
      el.setAttribute('data-ag-lens-tone', s.opts.dark ? 'dark' : 'light');
      el.toggleAttribute('data-ag-lens-place', v.spot !== 'self' && v.place);
      const rim = v.edged || v.flush.some(Boolean) ? 'off' : v.sunk ? 'sunk' : '';
      if (rim) el.setAttribute('data-ag-lens-rim', rim); else el.removeAttribute('data-ag-lens-rim');
      if (v.frame) el.setAttribute('data-ag-lens-frame', v.frame); else el.removeAttribute('data-ag-lens-frame');
      for (const c of s.cleared) if (!v.inner.includes(c)) c.removeAttribute('data-ag-lens-clear');
      for (const c of s.over) if (!v.over.includes(c)) c.removeAttribute('data-ag-lens-over');
      for (const c of (s.cleared = v.inner)) c.setAttribute('data-ag-lens-clear', '');
      for (const c of (s.over = v.over)) c.setAttribute('data-ag-lens-over', '');
      fit(el, s);
      el.setAttribute(LENS, v.spot);
      el.removeAttribute(PLAIN);
    }

    // ── Work, a few milliseconds per frame ──────────────────────────────────────────────────────────────────────

    const BUDGET = 6, BATCH = 6;
    let frame = 0;
    function wake() {
      if (!frame && on && !disposed) frame = requestAnimationFrame(() => { frame = 0; if (!disposed && on) pass(); });
    }
    function pass() {
      const end = performance.now() + BUDGET, known = new Map();
      // Holders come first in the page, so what sits inside them sees that they are glass.
      const next = [];
      for (const el of dirty) { const s = live.get(el); if (!s) dirty.delete(el); else if (s.seen) { next.push(el); if (next.length === BATCH) break; } }
      if (next.length) { for (const el of next) dirty.delete(el); restyle(next, known); }
      for (const el of jobs) {
        if (performance.now() >= end) break;
        jobs.delete(el);
        dress(el, live.get(el));
      }
      if (jobs.size) { wake(); return; }
      for (const el of dirty) if (live.get(el)?.seen) { wake(); return; }
    }

    // The maps fill whatever box they are given, so while a size is still changing the current lens just stretches.
    const sizes = new ResizeObserver((entries) => {
      if (disposed) return;
      for (const { target, borderBoxSize: [box] } of entries) {
        const s = live.get(target);
        if (!s) continue;
        s.w = Math.round(box.inlineSize); s.h = Math.round(box.blockSize);
        clearTimeout(s.wait);
        if (s.opts) s.wait = setTimeout(() => { if (!disposed && s.opts) { jobs.add(target); wake(); } }, s.lens ? 90 : 0);
      }
    });
    // Only what is on the screen or close to it is read and gets a lens.
    const views = new IntersectionObserver((entries) => {
      if (disposed) return;
      for (const e of entries) { const s = live.get(e.target); if (s) s.seen = e.isIntersecting; }
      wake();
    }, { rootMargin: '240px' });

    let scanned = 0;
    function scan(all) {
      scanned = performance.now();
      if (disposed || !allowed()) { stop(); return; }
      if (!on) start();
      const found = new Map();
      for (const el of document.querySelectorAll(ALL)) found.set(el, live.get(el)?.target);
      for (const [el, s] of [...live]) if (!found.has(el) || !el.matches(s.target.sel)) { detach(el, s); if (found.has(el)) found.set(el, undefined); }
      const todo = [];
      for (const [el, known] of found) {
        let s = live.get(el);
        if (!s) { live.set(el, (s = { target: known || TARGETS.find((t) => el.matches(t.sel)), seen: false, cleared: [], over: [], veils: [], mark: '', w: 0, h: 0 })); sizes.observe(el); views.observe(el); }
        const mark = el.className + '|' + el.getAttribute('data-state') + el.getAttribute('aria-checked') + el.getAttribute('aria-selected') + el.disabled;
        if (all || s.mark !== mark || dirty.has(el)) { s.mark = mark; todo.push(el); }
      }
      dirty = new Set(todo); // in page order
      wake();
    }

    let timer = 0, due = 0, full = false;
    function queue(all, wait = 0) {
      if (disposed) return;
      full = full || all === true;
      const at = Math.max(performance.now() + wait, scanned + 80);
      if (timer && due <= at) return;
      clearTimeout(timer);
      due = at;
      timer = setTimeout(() => { timer = 0; if (disposed || document.hidden) return; const f = full; full = false; scan(f); }, at - performance.now());
    }

    function start() {
      if (disposed) return;
      on = true;
      if (!document.getElementById('ag-liquid-glass-style')) {
        const style = Object.assign(document.createElement('style'), { id: 'ag-liquid-glass-style', textContent: STYLE });
        (document.head || root).append(style); // after the host's sheets, so its layers are named before these
      }
    }
    function stop() {
      if (!on) return;
      on = false;
      for (const [el, s] of [...live]) detach(el, s);
      for (const c of lenses.values()) c.filter.remove();
      lenses.clear();
      mapCache.clear();
      cancelAnimationFrame(frame);
      frame = 0;
      cancelAnimationFrame(paceRaf);
      paceRaf = 0;
      defs = null;
      document.getElementById('ag-liquid-glass')?.remove();
      document.getElementById('ag-liquid-glass-style')?.remove();
    }

    // ── Load ────────────────────────────────────────────────────────────────────────────────────────────────────
    // Sample frame pacing passively only during real scroll/pointer/resize activity; degrade monotonically and never
    // snap from plain frost (level 2) back to heavy 3-channel refraction (level 0).

    let slow = 0, settled = false, paceRaf = 0, paceLast = 0, activeUntil = 0;
    const paceGaps = [];
    function paceTick(now) {
      paceRaf = 0;
      if (disposed || settled || document.hidden || !on || !live.size || now > activeUntil) {
        paceLast = 0;
        return;
      }
      if (paceLast > 0) {
        const dt = now - paceLast;
        if (dt > 0 && dt <= 120) paceGaps.push(dt);
      }
      paceLast = now;
      if (paceGaps.length >= 32) {
        const sorted = paceGaps.splice(0, paceGaps.length).sort((a, b) => a - b);
        const mid = sorted[sorted.length >> 1];
        slow = mid > 28 ? slow + 1 : 0;
        if (slow >= 3) {
          slow = 0;
          if (level < 2) {
            level++;
            refresh();
          } else {
            settled = true;
          }
        }
      }
      paceRaf = requestAnimationFrame(paceTick);
    }
    function noteActivity() {
      if (disposed || settled || document.hidden || !on || !live.size) return;
      activeUntil = performance.now() + 320;
      if (!paceRaf) {
        paceLast = 0;
        paceRaf = requestAnimationFrame(paceTick);
      }
    }
    function refresh() {
      queue(true);
    }

    const ATTRS = ['class', 'data-state', 'aria-checked', 'aria-selected', 'aria-current', 'data-selected', 'data-active', 'disabled', 'hidden'];
    function touchesGlass(el) {
      if (!el || el.nodeType !== 1) return false;
      if (live.has(el) || el.hasAttribute(LENS) || el.hasAttribute('data-ag-lens-wash') || el.matches(ALL)) return true;
      return el.childElementCount > 0 && el.childElementCount <= 64 && Boolean(el.querySelector(ALL));
    }
    // While a reply streams in, nodes arrive all the time and almost none of them is a control. Filter attribute
    // mutations to glass-relevant elements so streaming prose/spinners do not trigger 12.5 Hz full-DOM scans.
    const nodes = new MutationObserver((list) => {
      if (disposed) return;
      let sawOther = false;
      for (const m of list) {
        if (m.target === defs) continue;
        if (m.type === 'attributes') {
          if (touchesGlass(m.target)) {
            if (live.has(m.target) && m.target.matches(live.get(m.target).target.sel)) {
              dirty.add(m.target);
              wake();
            } else {
              queue();
            }
            return;
          }
          continue;
        }
        for (const n of m.addedNodes) {
          if (n.nodeType === 1) {
            if (n.matches(ALL) || n.querySelector(ALL)) { queue(); return; }
            sawOther = true;
          }
        }
        for (const n of m.removedNodes) {
          if (n.nodeType === 1 && (live.has(n) || n.hasAttribute(LENS))) { queue(); return; }
        }
      }
      if (sawOther) queue(false, 1000);
    });
    let themeTimer = 0;
    const theme = new MutationObserver(() => {
      if (disposed) return;
      queue(true, 60);
      clearTimeout(themeTimer);
      themeTimer = setTimeout(() => { themeTimer = 0; queue(true); }, 600);
    });
    let resizing = 0;
    const again = () => queue(true), shown = () => { if (!document.hidden) queue(full); };
    const resized = () => { noteActivity(); clearTimeout(resizing); resizing = setTimeout(again, 200); };

    function boot25() {
      if (disposed || !document.body) return;
      nodes.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ATTRS });
      theme.observe(root, { attributes: true, attributeFilter: ['data-ag-theme', 'data-ag-theme-mode', 'data-ag-native-theme', 'data-ag-backdrop-style', 'data-ag-see-through'] });
      window.addEventListener('agytheme:backdrop-prefs', again);
      for (const [name, fn] of INPUTS) document.addEventListener(name, fn, { capture: true, passive: true });
      document.addEventListener('scroll', noteActivity, { capture: true, passive: true });
      window.addEventListener('resize', resized);
      document.addEventListener('visibilitychange', shown);
      calm.addEventListener('change', again);
      contrast.addEventListener('change', again);
      queue(true);
    }
    if (document.body) boot25(); else window.addEventListener('DOMContentLoaded', boot25, { once: true });

    window.__ag_cleanup_fns.push(() => {
      disposed = true;
      window.removeEventListener('DOMContentLoaded', boot25);
      nodes.disconnect(); theme.disconnect();
      window.removeEventListener('agytheme:backdrop-prefs', again);
      for (const [name, fn] of INPUTS) document.removeEventListener(name, fn, { capture: true });
      document.removeEventListener('scroll', noteActivity, { capture: true });
      window.removeEventListener('resize', resized);
      document.removeEventListener('visibilitychange', shown);
      calm.removeEventListener('change', again);
      contrast.removeEventListener('change', again);
      clearTimeout(themeTimer); clearTimeout(timer); clearTimeout(resizing);
      cancelAnimationFrame(paceRaf); paceRaf = 0;
      stop();
      sizes.disconnect(); views.disconnect();
      document.getElementById('ag-liquid-glass')?.remove();
      document.getElementById('ag-liquid-glass-style')?.remove();
    });
  })();
