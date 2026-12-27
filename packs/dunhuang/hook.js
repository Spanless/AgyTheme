// 敦煌 (Dunhuang) runtime hook — compiled into THEME_HOOKS["dunhuang"] = function(ctx) { ... }
// Standing under a cave ceiling and looking up: a caisson (藻井) of turned squares and circles steps back towards
// an opening of light, a lotus turns around it, and six apsaras circle the well.
// build(): paints the ornament, the lotus, the ring of apsaras and two bolts of silk on 2D canvases, the way the
// caves were painted: iron-wire contour, flat mineral colour, stepped gradation (叠晕), gold line.
// live:    the ceiling itself is real space. Every storey is a plane or a wall met by the eye's ray, so it slides,
//          narrows and shades like architecture; daylight falls from the opening and gold answers it. No bitmap is shipped.
// Every sheet is painted twice, in pigment and in relief, so that the light meets carved petals, laid gold and glazed
// pearls and not a flat print of them.

var TAU = Math.PI * 2;
function mix(a, b, t) { return a + (b - a) * t; }
function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
function ease(a, b, x) { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); }
function rnd(s) { return function () { s = (s + 0x6D2B79F5) | 0; var t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function rgb(h) { return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]; }
function tint(a, b, t, al) { a = rgb(a); b = rgb(b); return 'rgba(' + [0, 1, 2].map(function (i) { return Math.round(mix(a[i], b[i], t)); }).join(',') + ',' + (al === undefined ? 1 : al) + ')'; }
function fade(h, a) { return tint(h, h, 0, a); }
// one run of pigment let down with another, step by step
function letdown(P, Q, t) { return P.map(function (h, i) { var a = rgb(h), b = rgb(Q[i]); return '#' + a.map(function (v, j) { return ('0' + Math.round(mix(v, b[j], t)).toString(16)).slice(-2); }).join(''); }); }

// pigments: each a run from deep to pale, so gradation is a matter of stepping along it
var PIGMENT = {
  light: {
    ground: '#9a6b4c', jade: '#44786a',
    malachite: ['#2c5a4e', '#5b9581', '#9ac2ab', '#dfe9d6'], azurite: ['#29486a', '#4c789e', '#93b4c8', '#dde7e8'], cinnabar: ['#7a2d1e', '#b4502f', '#d9967a', '#f4ddc8'],
    ochre: ['#7e5229', '#b8884a', '#dcc08c', '#f4e8cc'], shell: ['#b9a488', '#ddcfb7', '#f1e8d8', '#fdf8ee'], rose: ['#7b4148', '#b27478', '#dab0a6', '#f5e5da'], dawn: ['#bd8069', '#e2ae92', '#f3d6bf', '#fef3e6'], umber: ['#3c2318', '#74452c', '#a9774f', '#dcbd94'],
    skin: '#fbe9d8', blush: '#dc8763', wire: '#8a4030', ink: '#3a2018', hair: '#2a2229', lock: '#6a5a62', gold: '#bd8633', leaf: '#efd193', edge: '#7d5a3a', shade: '#4a2a1c', veil: '#fffaf0', nail: '#fff6ee', pearl: ['#b9a994', '#ddd0bc', '#f3ebdd', '#fffaf0'], sky: ['#7fa5a8', '#94b7b5', '#bcd3c9', '#e3ece0'], field: ['#dccfb2', '#e9dfc8', '#f0e8d6', '#faf4e8'], plate: ['#d9a58c', '#e8c2aa', '#f2dcc8', '#fbf0e2']
  },
  dark: {
    dark: true, ground: '#24130f', jade: '#0b3a36',
    malachite: ['#0b3a36', '#1d6c61', '#5aa793', '#c4e6d3'], azurite: ['#0e2450', '#27518f', '#6a98c6', '#cbdded'], cinnabar: ['#54170f', '#a03722', '#d5704d', '#f6c9a6'],
    ochre: ['#573415', '#a87133', '#dbae69', '#f8e2b6'], shell: ['#8f7c72', '#cbb8a3', '#f0e2cc', '#fff7e6'], rose: ['#4d2434', '#93505f', '#cf8f8c', '#f5d2c6'], dawn: ['#98655a', '#d29f88', '#f2d1b6', '#fff2de'], umber: ['#24130f', '#55301f', '#94623c', '#d3a871'],
    skin: '#fce0c4', blush: '#cb6d4c', wire: '#83382a', ink: '#1a0d12', hair: '#1b151f', lock: '#77646a', gold: '#dca650', leaf: '#ffe5aa', edge: '#c99348', shade: '#0d0610', veil: '#fff3dc', nail: '#fff6ee', pearl: ['#8d7d74', '#c4b4a4', '#eadfd0', '#fff6e8'], sky: ['#0c2a63', '#143a7c', '#2f62a4', '#5a8cc4'], field: ['#08183a', '#10305c', '#2a5a8c', '#7fa9c9'], plate: ['#3a0f0c', '#5e1a12', '#9a3a24', '#dd8a5e']
  }
};
var Z = null; // the pigments in use
// The palette for the second painting. A "colour" here is a height (red and blue) and a substance (green): nothing for matt
// mineral, up to .42 for silk, lacquer and glaze, 1 for metal. m is how far the pigments themselves shine.
function carved(m) {
  function g(h, a) { function x(v) { return ('0' + Math.round(v).toString(16)).slice(-2); } return '#' + x(h) + x(a * 255) + x(h); }
  function run(a, b, c, d, k) { return [g(a, k), g(b, k), g(c, k), g(d, k)]; }
  var p = run(84, 122, 156, 186, m), l = run(66, 74, 84, 98, m * .5);
  return {
    relief: true, ground: g(62, m), jade: g(66, m), malachite: p, azurite: p, cinnabar: run(84, 122, 156, 186, m + .07), ochre: p, shell: p, rose: p, dawn: p, umber: run(56, 74, 100, 130, m),
    skin: g(178, .07), blush: g(160, .07), wire: g(70, m), ink: g(110, .07), hair: g(140, .21), lock: g(182, .25), gold: g(214, 1), leaf: g(246, 1), edge: g(72, m), shade: g(20, m), veil: g(206, .24), nail: g(196, .35), pearl: run(150, 196, 230, 255, .42), sky: l, field: l, plate: l
  };
}

// ---------------------------------------------------------------- brushes
// a smooth run through points of any number of components
function sweep(P, n, closed) {
  var out = [], K = P.length, m = closed ? K : K - 1, k, i, j;
  for (k = 0; k < m; k++) {
    var a = P[closed ? (k - 1 + K) % K : Math.max(0, k - 1)], b = P[k], c = P[(k + 1) % K], d = P[closed ? (k + 2) % K : Math.min(K - 1, k + 2)];
    for (i = 0; i < n; i++) { var t = i / n, q = []; for (j = 0; j < b.length; j++) q.push(.5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t * t * t)); out.push(q); }
  }
  if (!closed) out.push(P[K - 1].slice());
  return out;
}
function path(c, Q, closed) { c.beginPath(); for (var i = 0; i < Q.length; i++) { if (i) c.lineTo(Q[i][0], Q[i][1]); else c.moveTo(Q[i][0], Q[i][1]); } if (closed) c.closePath(); }
function fill(c, Q, col) { path(c, Q, true); c.fillStyle = col; c.fill(); }
function wire(c, Q, w, col, closed) { path(c, Q, closed); c.lineWidth = w; c.strokeStyle = col; c.lineJoin = c.lineCap = 'round'; c.stroke(); }
function disc(c, x, y, r, col) { c.beginPath(); c.arc(x, y, r, 0, TAU); c.fillStyle = col; c.fill(); }
// a brushed line: enters fine, swells, lifts off. a, b are the widths at its ends
function ink(c, Q, w, col, a, b) {
  var N = Q.length, L = [], R = [], i; if (N < 2) return; a = a === undefined ? .25 : a; b = b === undefined ? .15 : b;
  for (i = 0; i < N; i++) {
    var p = Q[Math.max(0, i - 1)], q = Q[Math.min(N - 1, i + 1)], dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy) || 1, t = i / (N - 1), h = w * .5 * mix(a, 1, ease(0, .3, t)) * mix(b, 1, ease(1, .45, t));
    L.push([Q[i][0] - dy / l * h, Q[i][1] + dx / l * h]); R.push([Q[i][0] + dy / l * h, Q[i][1] - dx / l * h]);
  }
  fill(c, L.concat(R.reverse()), col);
}
function stroke(c, P, w, col, a, b, n) { ink(c, sweep(P, n || 8), w, col, a, b); }
// a limb: centre line with a half width on either side. Returns both flanks and the closed outline (round tip when tip is set)
function limb(Q, tip) {
  var N = Q.length, L = [], R = [], i, T;
  for (i = 0; i < N; i++) { var p = Q[Math.max(0, i - 1)], q = Q[Math.min(N - 1, i + 1)], dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy) || 1, r = Q[i][3] === undefined ? Q[i][2] : Q[i][3]; T = [dx / l, dy / l]; L.push([Q[i][0] + T[1] * Q[i][2], Q[i][1] - T[0] * Q[i][2]]); R.push([Q[i][0] - T[1] * r, Q[i][1] + T[0] * r]); }
  var cap = []; if (tip) { var e = Q[N - 1], a = Math.atan2(-T[0], T[1]); for (i = 1; i < 14; i++) cap.push([e[0] + Math.cos(a + i / 14 * Math.PI) * e[2], e[1] + Math.sin(a + i / 14 * Math.PI) * e[2]]); }
  return { L: L, R: R, all: L.concat(cap, R.slice().reverse()) };
}
// stepped gradation along one flank of the current clip: three washes, each narrower and denser
function wash(c, Q, w, col, al, n) { n = n || 3; for (var i = 0; i < n; i++) ink(c, Q, w * 2 * (1 - i / n), fade(col, al), 0, 0); }
function clipped(c, Q, f) { c.save(); path(c, Q, true); c.clip(); f(); c.restore(); }
function pearls(c, Q, r, gap, col, hi) {
  var s = 0, next = r, i; for (i = 1; i < Q.length; i++) { var dx = Q[i][0] - Q[i - 1][0], dy = Q[i][1] - Q[i - 1][1], l = Math.hypot(dx, dy); while (next <= s + l && l > 0) { var t = (next - s) / l, x = Q[i - 1][0] + dx * t, y = Q[i - 1][1] + dy * t; disc(c, x, y, r, col || Z.gold); disc(c, x - r * .25, y - r * .3, r * .42, hi || Z.leaf); next += gap; } s += l; }
}
function gem(c, x, y, r, P) { disc(c, x, y, r * 1.3, Z.gold); if (Z.relief) return dome(c, x, y, r, Z.pearl); disc(c, x, y, r, P[0]); disc(c, x, y, r * .78, P[1]); disc(c, x - r * .22, y - r * .26, r * .34, P[3]); }
// anything round and polished: in relief a true half sphere, in pigment only a soft body tone, for the light does the rest
function dome(c, x, y, r, P) {
  var g = c.createRadialGradient(x, y, 0, x, y, r), i, t; if (Z.relief) for (i = 0; i <= 8; i++) { t = i / 8; g.addColorStop(t, tint(P[0], P[3], Math.sqrt(1 - t * t))); }
  else [[1, tint(P[0], P[1], .5)], [.86, P[1]], [.60, P[2]], [.20, tint(P[2], P[3], .7)], [0, P[3]]].forEach(function (k) { g.addColorStop(k[0], k[1]); });
  disc(c, x, y, r, g);
}
// a blossom of cupped petals in three whorls, seen from above and slightly tilted
function blossom(c, x, y, r, P, rot, sq) {
  c.save(); c.translate(x, y); c.rotate(rot || 0); c.scale(1, sq || 1);
  [[1, 9, 0], [.72, 7, .3], [.44, 5, .1]].forEach(function (w, n) { for (var i = 0; i < w[1]; i++) { c.save(); c.rotate((i + w[2]) / w[1] * TAU); var R = r * w[0], q = sweep([[0, 0], [R * .5, -R * .30], [R * .86, -R * .20], [R * 1.04, 0], [R * .86, R * .20], [R * .5, R * .30]], 4, true); wire(c, q, r * .07, Z.wire, true); fill(c, q, P[Math.min(3, n === 0 ? 2 : 3)]); clipped(c, q, function () { disc(c, 0, 0, R * .52, fade(P[1], .55)); disc(c, 0, 0, R * .34, fade(P[1], .6)); }); c.restore(); } });
  disc(c, 0, 0, r * .17, Z.gold); for (var i = 0; i < 7; i++) disc(c, Math.cos(i / 7 * TAU) * r * .24, Math.sin(i / 7 * TAU) * r * .24, r * .035, Z.leaf); c.restore();
}

// ---------------------------------------------------------------- cloth
// p: [x, y, half width, twist]. The twist turns the band about its own length: past a quarter turn its back shows.
// o: { face, back: pigment runs, motif, gap, folds, seed, sway: [at start, at end], view, line, wire }
function ribbon(c, p, o) {
  var len = 0, i, j, k; for (i = 1; i < p.length; i++) len += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
  var Q = sweep(p, o.n || clamp(Math.round(len / (p.length - 1) / 7), 6, 40)), N = Q.length, view = o.view || [.10, .34], E = [], S = [0], sg = [], r = rnd(o.seed || 7);
  for (i = 0; i < N; i++) {
    var a = Q[Math.max(0, i - 1)], b = Q[Math.min(N - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, cs = Math.cos(Q[i][3]), sn = Math.sin(Q[i][3]), w = Math.max(Q[i][2], .2);
    var ex = (dy / l * cs + view[0] * sn) * w, ey = (-dx / l * cs + view[1] * sn) * w; E.push([ex, ey]); sg.push((dx * ey - dy * ex) / l / w < 0 ? 1 : -1); if (i) S.push(S[i - 1] + Math.hypot(Q[i][0] - Q[i - 1][0], Q[i][1] - Q[i - 1][1]));
  }
  function at(i, s) { return [Q[i][0] + E[i][0] * s, Q[i][1] + E[i][1] * s]; }
  function strip(a, b, s0, s1) { var A = [], B = []; for (var i = a; i <= b; i++) { A.push(at(i, typeof s0 === 'function' ? s0(i) : s0)); B.push(at(i, typeof s1 === 'function' ? s1(i) : s1)); } return A.concat(B.reverse()); }
  function line(a, b, s) { var A = []; for (var i = a; i <= b; i++) A.push(at(i, typeof s === 'function' ? s(i) : s)); return A; }
  var seg = [], st = 0; for (i = 1; i <= N; i++) if (i === N || sg[i] !== sg[st]) { seg.push([Math.max(0, st - 1), Math.min(N - 1, i), sg[st]]); st = i; }
  seg.forEach(function (q) {
    var a = q[0], b = q[1], P = q[2] > 0 ? o.face : o.back, all = strip(a, b, -1, 1), wm = 0, L = S[b] - S[a]; for (i = a; i <= b; i++) wm = Math.max(wm, Math.hypot(E[i][0], E[i][1])); if (b - a < 1) return;
    var lw = o.line || clamp(wm * .034, .7, 1.7);
    { c.globalCompositeOperation = 'source-atop'; for (j = 0; j < 3; j++) wire(c, all, lw * (2.4 + j * 3.4), fade(Z.shade, .07), true); c.globalCompositeOperation = 'source-over'; }
    fill(c, all, P[1]);
    // stepped tone across the width: deep at one selvedge, pale at the other
    if (wm > 7) [[-.98, -.66, tint(P[0], P[1], .40)], [-.66, -.40, tint(P[0], P[1], .72)], [-.10, .98, tint(P[1], P[2], .28)], [.14, .98, tint(P[1], P[2], .52)], [.36, .98, tint(P[1], P[2], .78)], [.56, .98, tint(P[2], P[3], .10)], [.76, .98, tint(P[2], P[3], .42)]].forEach(function (t) { fill(c, strip(a, b, t[0], t[1]), t[2]); });
    else fill(c, strip(a, b, .1, 1), P[2]);
    // folds: long tapering wedges that follow the run of the cloth
    var nf = o.folds === undefined ? (wm > 12 ? 5 : 2) : o.folds;
    for (k = 0; k < nf; k++) {
      var s = -.86 + 1.72 * (k + .2 + .6 * r()) / nf, t0 = r() * .5, t1 = Math.min(1, t0 + .30 + r() * .45), ia = Math.round(mix(a, b, t0)), ib = Math.round(mix(a, b, t1)), dr = (r() - .5) * .34, wd = .10 + .14 * r(); if (ib - ia < 3) continue;
      (function (s, dr, wd, ia, ib) { function c0(i) { return clamp(s + dr * (i - ia) / (ib - ia), -.96, .96); } fill(c, strip(ia, ib, c0, function (i) { return clamp(c0(i) + wd * Math.sin((i - ia) / (ib - ia) * Math.PI), -.97, .97); }), fade(P[0], .30)); fill(c, strip(ia, ib, function (i) { return clamp(c0(i) - wd * .55 * Math.sin((i - ia) / (ib - ia) * Math.PI), -.97, .97); }, c0), fade(P[3], .30)); ink(c, line(ia, ib, c0), lw * .9, fade(o.wire || Z.edge, .8), .1, .1); })(s, dr, wd, ia, ib);
    }
    // where the band turns edge-on it falls into its own shade, in three steps
    [[a, 1, a > 0], [b, -1, b < N - 1]].forEach(function (e) { if (e[2]) [.34, .20, .09].forEach(function (f) { var m = Math.round(e[0] + e[1] * (b - a) * f), lo = Math.min(e[0], m), hi = Math.max(e[0], m); if (hi > lo) fill(c, strip(lo, hi, function (i) { return -1; }, function (i) { return 1 - 1.3 * Math.pow(Math.abs(i - e[0]) / Math.max(1, hi - lo), 1.6); }), fade(P[0], .26)); }); });
    if (o.motif && wm > 9) for (var d = o.gap, x = Math.ceil((S[a] + wm * .5) / d) * d; x < S[b] - wm * .4; x += d) {
      for (i = a; i < b && S[i] < x; i++); var i2 = Math.min(N - 1, i + 1), i1 = Math.max(0, i - 1), h = Math.hypot(E[i][0], E[i][1]); if (h < Q[i][2] * .34) continue;
      var tx = (Q[i2][0] - Q[i1][0]) / (S[i2] - S[i1] || 1), ty = (Q[i2][1] - Q[i1][1]) / (S[i2] - S[i1] || 1); c.save(); c.transform(tx * Q[i][2], ty * Q[i][2], -E[i][0], -E[i][1], Q[i][0], Q[i][1]); o.motif(c); c.restore();
    }
    if (wm > 5) [-.84, .84].forEach(function (e) { ink(c, line(a, b, e), lw * .75, Z.gold, .3, .3); });
    ink(c, line(a, b, -1), lw * 1.15, o.wire || Z.edge, .5, .35); ink(c, line(a, b, 1), lw * 1.15, o.wire || Z.edge, .5, .35);
  });
  if (o.sway && ribbon.map) { var m = ribbon.map; for (i = 1; i < N; i++) { var f = mix(o.sway[0], o.sway[1], i / N), v = Math.round(255 * clamp(f, 0, 1)); m.beginPath(); m.moveTo(Q[i - 1][0], Q[i - 1][1]); m.lineTo(Q[i][0], Q[i][1]); m.lineWidth = Q[i][2] * 2.1 + 8; m.lineCap = 'round'; var th = 2 * Math.atan2(Q[i][1] - Q[i - 1][1], Q[i][0] - Q[i - 1][0]); m.strokeStyle = 'rgb(' + v + ',' + Math.round(127.5 + 127.5 * Math.cos(th)) + ',' + Math.round(127.5 + 127.5 * Math.sin(th)) + ')'; m.stroke(); } }
}
ribbon.map = null;
function still(f) { if (ribbon.map) { var m = ribbon.map; m.fillStyle = m.strokeStyle = '#000'; f(m); } } // flesh, wood and stone do not sway
// marks for the middle of a band, drawn in a frame where the half width is 1
var MOTIF = {
  quatre: function (c) { for (var i = 0; i < 4; i++) { c.save(); c.rotate(i * TAU / 4); fill(c, sweep([[.05, 0], [.14, -.10], [.30, 0], [.14, .10]], 4, true), Z.gold); c.restore(); } disc(c, 0, 0, .07, Z.leaf); }
};

// ---------------------------------------------------------------- figures
// Lengths are in head heights. Hands point along +x with the thumb on +y; fingers are [base x, y, bend per joint, lengths, radius].
var HANDS = {
  flow: { f: [[.33, -.085, [-.30, -.52, -.80], [.13, .09, .07], .027], [.365, -.030, [-.14, -.34, -.62], [.165, .11, .08], .031], [.375, .028, [-.02, -.20, -.48], [.18, .12, .085], .033], [.355, .080, [.10, -.06, -.34], [.16, .105, .08], .032]], t: [.10, .085, [.62, .30, .10], [.10, .10, .07], .036] },
  hold: { f: [[.33, -.085, [-.46, -.40, -.22], [.13, .09, .07], .027], [.365, -.030, [-.20, -.02, .20], [.16, .11, .08], .031], [.375, .028, [.30, 1.35, 2.35], [.15, .10, .075], .033], [.355, .080, [.18, .30, .10], [.16, .11, .08], .032]], t: [.10, .085, [.62, .16, -.12], [.11, .11, .08], .036] },
  bear: { f: [[.33, -.060, [.02, -.12, -.30], [.13, .09, .07], .027], [.36, -.020, [.05, -.06, -.22], [.16, .11, .08], .031], [.37, .020, [.08, .00, -.16], [.175, .115, .085], .033], [.35, .062, [.16, .08, -.08], [.155, .105, .08], .032]], t: [.12, .070, [.85, .50, .15], [.10, .09, .07], .036] },
  grip: { f: [[.27, -.090, [.85, 1.9, 2.7], [.11, .085, .06], .028], [.31, -.040, [.75, 1.8, 2.6], [.13, .10, .07], .032], [.32, .020, [.70, 1.7, 2.5], [.135, .105, .07], .034], [.30, .075, [.62, 1.5, 2.3], [.12, .095, .07], .033]], t: [.08, .080, [1.05, .80, .30], [.10, .10, .07], .037] },
  pluck: { f: [[.33, -.085, [-.40, -.20, .02], [.12, .09, .07], .027], [.365, -.030, [-.02, .42, .85], [.15, .11, .08], .031], [.375, .028, [.12, .62, 1.10], [.16, .115, .08], .033], [.355, .080, [.22, .62, .95], [.15, .105, .08], .032]], t: [.10, .085, [.75, .55, .35], [.11, .10, .075], .036] }
};
function hand(c, x, y, H, ang, m, pose, part) {
  var h = HANDS[pose], lw = Math.max(.014, .9 / H); c.save(); c.translate(x, y); c.rotate(ang); c.scale(H * .96, H * .96 * m);
  function finger(f) {
    var P = [[f[0] - .10, f[1] * .8, f[4] * 1.12], [f[0], f[1], f[4] * 1.10]], x = f[0], y = f[1], k; for (k = 0; k < 3; k++) { x += Math.cos(f[2][k]) * f[3][k]; y += Math.sin(f[2][k]) * f[3][k]; P.push([x, y, f[4] * [.98, .84, .56][k]]); }
    var Q = sweep(P, 6).slice(4), L = limb(Q, true); wire(c, L.all, lw * 1.7, Z.wire); fill(c, L.all, Z.skin); clipped(c, L.all, function () { wash(c, L.R, f[4] * 1.1, Z.blush, .14, 2); disc(c, x, y, f[4] * 1.1, fade(Z.blush, .32)); });
    var e = Q[Q.length - 1], g = Q[Q.length - 4], a = Math.atan2(e[1] - g[1], e[0] - g[0]); c.save(); c.translate(e[0], e[1]); c.rotate(a); fill(c, sweep([[-.012, -.012], [.016, -.013], [.030, 0], [.016, .013], [-.012, .012]], 3, true), fade(Z.nail, .85)); c.restore();
  }
  if (part !== 'fingers') {
    var palm = sweep([[-.06, -.070], [.06, -.076], [.18, -.108], [.31, -.120], [.385, -.075], [.405, .02], [.375, .105], [.27, .125], [.13, .122], [.05, .082], [-.06, .072]], 5, true);
    wire(c, palm.slice(0, 22), lw * 2, Z.wire); wire(c, palm.slice(30), lw * 2, Z.wire); fill(c, palm, Z.skin);
  }
  if (part !== 'palm') { h.f.forEach(finger); var pm = sweep([[-.04, -.060], [.10, -.075], [.27, -.098], [.33, -.03], [.325, .05], [.29, .10], [.12, .10], [-.04, .060]], 5, true); if (part !== 'fingers') { fill(c, pm, Z.skin); } }
  if (part !== 'fingers') { finger(h.t); fill(c, sweep([[-.05, -.045], [.08, -.05], [.19, .0], [.17, .075], [.08, .080], [-.05, .045]], 5, true), Z.skin); [[.29, -.055], [.31, 0], [.30, .052]].forEach(function (q) { ink(c, sweep([[q[0], q[1]], [q[0] + .05, q[1] * 1.02]], 4), lw * .9, fade(Z.wire, .55)); }); }
  c.restore();
}
function arm(c, S, E, W, H, o) {
  o = o || {}; var up = [E[0] - S[0], E[1] - S[1]], fo = [W[0] - E[0], W[1] - E[1]], cr = up[0] * fo[1] - up[1] * fo[0] > 0 ? 1 : -1, ln = Math.hypot(up[0], up[1]), nx = up[1] / ln, ny = -up[0] / ln; // n points to the outside of the elbow
  nx *= cr; ny *= cr; function w(a, b) { return cr > 0 ? [a * H, b * H] : [b * H, a * H]; }
  var P = [[S[0], S[1]].concat(w(.165, .165)), [S[0] + up[0] * .30 + nx * H * .020, S[1] + up[1] * .30 + ny * H * .020].concat(w(.158, .150)), [S[0] + up[0] * .68, S[1] + up[1] * .68].concat(w(.126, .130)), [E[0], E[1]].concat(w(.112, .100)), [E[0] + fo[0] * .30, E[1] + fo[1] * .30].concat(w(.120, .116)), [E[0] + fo[0] * .70, E[1] + fo[1] * .70].concat(w(.088, .090)), [W[0], W[1]].concat(w(.066, .066))];
  var Q = sweep(P, 8), L = limb(Q), lw = Math.max(.9, H * .017);
  fill(c, L.all, Z.skin); clipped(c, L.all, function () { wash(c, cr > 0 ? L.R : L.L, H * .15, Z.blush, .10, 5); wash(c, cr > 0 ? L.L : L.R, H * .07, Z.blush, .10, 3); });
  var a = o.open === undefined ? 5 : o.open; ink(c, L.L.slice(a), lw * 1.25, Z.wire, .35, .7); ink(c, L.R.slice(a), lw * 1.25, Z.wire, .35, .7);
  function band(i, r, big) { var q = Q[i], p = Q[i - 1], n = Q[i + 1], an = Math.atan2(n[1] - p[1], n[0] - p[0]); c.save(); c.translate(q[0], q[1]); c.rotate(an); var R = (q[2] + q[3]) / 2; [[-r * 1.5, .8], [0, 1.5], [r * 1.5, .8]].forEach(function (b) { var A = sweep([[b[0] - R * .10, -R * 1.06], [b[0] + R * .20, 0], [b[0] - R * .10, R * 1.06]], 6); wire(c, A, r * b[1] * 1.0, Z.gold); wire(c, A, r * b[1] * .35, Z.leaf); }); if (big) { gem(c, R * .16, 0, r * 2.6, Z.malachite); for (var j = -1; j < 2; j += 2) gem(c, R * .08, j * R * .62, r * 1.4, Z.cinnabar); pearls(c, [[R * .1 - r * 2, -R * .5], [R * .55, -R * .3], [R * .75, 0], [R * .55, R * .3], [R * .1 - r * 2, R * .5]], r * .7, r * 1.9); } c.restore(); }
  still(function (m) { wire(m, [S, E, W, [W[0] + (W[0] - E[0]) * .4, W[1] + (W[1] - E[1]) * .4]], H * .36, '#000'); });
  if (o.band !== 0) band(13, H * .018, true); band(43, H * .020); band(46, H * .014);
  return Q;
}

// The head, three-quarter view facing +x: chin at y .46, crown of the skull at -.56
function head(c, x, y, H, f, tilt, o) {
  o = o || {}; still(function (m) { disc(m, x, y, H * .56, '#000'); disc(m, x - f * H * .15, y - H * .8, H * .42, '#000'); }); c.save(); c.translate(x, y); c.rotate(tilt * f); c.scale(f * H, H); var lw = Math.max(.014, .95 / H), i, k;
  // loose hair and the far ear-side pins sit behind everything
  var tress = [[[-.40, .02], [-.52, .22], [-.62, .44], [-.86, .62], [-1.12, .66]], [[-.36, .10], [-.44, .30], [-.60, .50], [-.72, .76], [-.98, .92]], [[-.42, -.04], [-.60, .12], [-.84, .24], [-1.10, .20], [-1.34, .30]]];
  if (o.tress !== 0) tress.forEach(function (t, n) { var Q = sweep(t.map(function (p, j) { return [p[0], p[1], [.085, .075, .055, .032, .004][j]]; }), 8), L = limb(Q); fill(c, L.all, Z.hair); ink(c, Q, .012, Z.lock); ink(c, L.L, .008, Z.lock); });
  var face = sweep([[.02, -.42], [.20, -.385], [.305, -.27], [.338, -.13], [.322, -.035], [.345, .055], [.338, .165], [.298, .285], [.232, .385], [.155, .450], [.075, .458], [-.03, .415], [-.13, .32], [-.205, .19], [-.24, .02], [-.20, -.2]], 6, true);
  fill(c, face, Z.skin);
  clipped(c, face, function () { // blush washed in from the cheek and the contour, never a cast shadow
    for (i = 0; i < 9; i++) { var r = .185 - i * .016; c.save(); c.translate(.055, .150); c.scale(1, .78); disc(c, 0, 0, r, fade(Z.blush, .05)); c.restore(); c.save(); c.translate(.300, .125); c.scale(.42, .85); disc(c, 0, 0, r, fade(Z.blush, .05)); c.restore(); } wash(c, face.slice(50, 84), .10, Z.blush, .12); });
  ink(c, face.slice(12, 76), lw * 1.5, Z.wire, .3, .3);
  // features: brows like distant hills, eyes lowered, small full mouth
  stroke(c, [[-.075, -.095], [.005, -.150], [.085, -.150], [.150, -.112]], .020, Z.ink, .2, .3); stroke(c, [[.222, -.115], [.262, -.146], [.300, -.138], [.328, -.108]], .017, Z.ink, .4, .2);
  // lids closed: one long falling stroke, a few lashes, the fold above
  stroke(c, [[-.075, -.012], [-.020, .018], [.045, .030], [.105, .020], [.142, -.002]], .024, Z.ink, .15, .5); stroke(c, [[-.045, -.040], [.025, -.022], [.090, -.026], [.130, -.044]], .009, Z.wire, .2, .2); [[-.062, -.004, -.092, .012], [-.040, .010, -.066, .032], [-.012, .022, -.030, .046]].forEach(function (l) { stroke(c, [[l[0], l[1]], [(l[0] + l[2]) / 2 - .002, (l[1] + l[3]) / 2 + .006], [l[2], l[3]]], .009, Z.ink, 1, .1); });
  stroke(c, [[.218, .000], [.250, .024], [.292, .026], [.330, .004]], .020, Z.ink, .5, .2); stroke(c, [[.232, -.034], [.274, -.020], [.316, -.032]], .008, Z.wire, .2, .2);
  stroke(c, [[.196, -.075], [.206, .010], [.232, .078], [.262, .128], [.246, .156], [.212, .158]], .013, Z.wire, .1, .5); stroke(c, [[.160, .118], [.146, .140], [.158, .158], [.176, .154]], .010, Z.wire, .3, .2);
  fill(c, sweep([[.108, .252], [.150, .232], [.182, .240], [.212, .230], [.252, .246], [.212, .262], [.180, .264], [.148, .264]], 5, true), Z.cinnabar[1]); fill(c, sweep([[.118, .256], [.180, .264], [.244, .250], [.224, .290], [.186, .304], [.146, .292]], 5, true), Z.cinnabar[1]); fill(c, sweep([[.160, .276], [.186, .272], [.210, .276], [.186, .290]], 4, true), Z.cinnabar[2]); stroke(c, [[.104, .252], [.150, .260], [.182, .266], [.212, .260], [.256, .246]], .010, Z.cinnabar[0], .3, .3);
  stroke(c, [[.160, .358], [.190, .368], [.216, .358]], .009, Z.wire, .1, .1);
  // forehead flower
  c.save(); c.translate(.182, -.232); c.scale(.82, 1); for (i = 0; i < 5; i++) { c.save(); c.rotate(-Math.PI / 2 + (i - 2) * .62); fill(c, sweep([[.012, 0], [.035, -.018], [.070 - Math.abs(i - 2) * .010, 0], [.035, .018]], 4, true), Z.cinnabar[1]); c.restore(); } disc(c, 0, .004, .013, Z.gold); c.restore();
  // hair, combed back in fine lines from the hairline to the gathering point
  var hair = sweep([[.318, -.235], [.262, -.318], [.150, -.330], [.030, -.262], [-.075, -.150], [-.140, -.010], [-.158, .105], [-.215, .165], [-.285, .285], [-.400, .165], [-.482, -.040], [-.492, -.250], [-.400, -.430], [-.225, -.545], [-.010, -.575], [.170, -.512], [.290, -.385]], 7, true);
  fill(c, hair, Z.hair);
  clipped(c, hair, function () {
    var A = sweep([[.300, -.262], [.150, -.330], [.030, -.262], [-.075, -.150], [-.150, .050], [-.215, .165], [-.285, .285], [-.420, .140], [-.490, -.060]], 5), G = [-.10, -.60];
    for (k = 0; k < A.length; k++) { var a = A[k], m = [mix(a[0], G[0], .52) - .10 * (1 - k / A.length), mix(a[1], G[1], .5) - .03]; stroke(c, [a, m, G], k % 3 ? .0055 : .010, k % 3 ? fade(Z.lock, .75) : Z.lock, .1, .1, 6); }
  });
  ink(c, hair.slice(0, 50), .010, Z.lock, .3, .2); stroke(c, [[-.125, .02], [-.145, .13], [-.115, .25], [-.150, .37]], .014, Z.hair, .8, .05); stroke(c, [[-.150, .06], [-.180, .20], [-.165, .33], [-.21, .42]], .010, Z.hair, .8, .05);
  // ear with a long lobe
  var ear = sweep([[-.175, -.005], [-.225, -.030], [-.268, .010], [-.262, .080], [-.236, .150], [-.210, .185], [-.186, .150], [-.176, .070]], 5, true); fill(c, ear, Z.skin); ink(c, ear.slice(3, 32), lw * 1.2, Z.wire, .4, .4); stroke(c, [[-.196, .020], [-.236, .010], [-.240, .070], [-.212, .100]], .008, Z.wire); disc(c, -.212, .150, .020, fade(Z.blush, .4));
  gem(c, -.212, .215, .022, Z.malachite); pearls(c, [[-.212, .25], [-.212, .36]], .013, .030); fill(c, sweep([[-.212, .355], [-.236, .405], [-.212, .445], [-.188, .405]], 5, true), Z.gold); disc(c, -.216, .400, .010, Z.leaf);
  // two airy loops rising from a coil: the hair of flying immortals
  function loop(P, w) { var Q = sweep(P.map(function (p, j) { return [p[0], p[1], w * [.9, 1, 1.05, 1, .95, .9, .85][j]]; }), 9), L = limb(Q); wire(c, L.all, .016, Z.lock, true); fill(c, L.all, Z.hair); for (var s = -.6; s < .9; s += .4) ink(c, Q.map(function (q, n) { return [mix(L.L[n][0], L.R[n][0], .5 + s * .5), mix(L.L[n][1], L.R[n][1], .5 + s * .5)]; }), .0075, Z.lock, .3, .3); }
  if (o.bun !== 'knot') {
    loop([[-.20, -.52], [-.44, -.70], [-.58, -.98], [-.46, -1.20], [-.27, -1.12], [-.20, -.86], [-.12, -.56]], .055); loop([[-.10, -.54], [-.22, -.82], [-.19, -1.14], [.01, -1.28], [.13, -1.08], [.07, -.80], [-.02, -.54]], .058);
  } else {
    var kn = sweep([[-.27, -.50], [-.40, -.66], [-.38, -.86], [-.24, -1.00], [-.06, -.98], [.05, -.84], [.05, -.66], [-.01, -.52]], 6, true); fill(c, kn, Z.hair); clipped(c, kn, function () { for (k = 0; k < 9; k++) stroke(c, [[-.34 + k * .045, -.46], [-.44 + k * .060, -.70], [-.33 + k * .045, -.94], [-.12 + k * .010, -.96]], .009, Z.lock, .1, .1); });
  }
  var coil = sweep([[-.33, -.47], [-.26, -.57], [-.12, -.62], [.03, -.60], [.12, -.53], [.05, -.49], [-.12, -.50], [-.24, -.45]], 6, true); fill(c, coil, Z.hair); clipped(c, coil, function () { for (k = 0; k < 6; k++) stroke(c, [[-.36, -.46 - k * .025], [-.12, -.52 - k * .025], [.14, -.50 - k * .025]], .008, Z.lock); });
  // crown: a gold band, five leaf plaques, a lotus jewel over the brow, strings of pearls that sway from pins
  var bd = sweep([[-.375, -.395], [-.22, -.475], [-.03, -.500], [.14, -.470], [.262, -.385]], 7); wire(c, bd, .046, Z.edge); wire(c, bd, .036, Z.gold); wire(c, bd, .010, Z.leaf); pearls(c, bd.map(function (p) { return [p[0], p[1] + .034]; }), .012, .030);
  [[-.24, -.470, -.42, .15], [-.09, -.500, -.16, .19], [.085, -.488, .10, .25], [.215, -.420, .42, .15]].forEach(function (q, n) {
    c.save(); c.translate(q[0], q[1]); c.rotate(q[2]); var h = q[3], lf = sweep([[-.030, 0], [-.070, -h * .38], [-.034, -h * .74], [0, -h], [.034, -h * .74], [.070, -h * .38], [.030, 0]], 5, true); wire(c, lf, .012, Z.edge, true); fill(c, lf, Z.gold); fill(c, sweep([[-.018, -h * .10], [-.044, -h * .40], [0, -h * .80], [.044, -h * .40], [.018, -h * .10]], 5, true), n % 2 ? Z.malachite[1] : Z.cinnabar[1]); gem(c, 0, -h * .38, .022, n % 2 ? Z.cinnabar : Z.azurite); disc(c, 0, -h - .012, .013, Z.leaf); c.restore(); });
  function pin(x0, y0, x1, y1, n) { wire(c, [[x0, y0], [x1, y1]], .014, Z.gold); gem(c, x1, y1, .024, Z.cinnabar); for (var s = -1; s < 2; s++) { var q = sweep([[x1 + s * .022, y1 + .03], [x1 + s * .030 - .02, y1 + .03 + n * .5], [x1 + s * .030 - .05, y1 + .03 + n * (s ? .85 : 1)]], 5); pearls(c, q, .0105, .027); var e = q[q.length - 1]; fill(c, sweep([[e[0], e[1]], [e[0] - .018, e[1] + .04], [e[0], e[1] + .062], [e[0] + .018, e[1] + .04]], 4, true), Z.gold); } }
  pin(-.34, -.44, -.56, -.50, .30); pin(.23, -.41, .40, -.47, .22);
  if (o.flower !== 0) { blossom(c, -.285, -.355, .115, o.bloom || Z.rose, .4, .92); blossom(c, -.395, -.235, .070, Z.shell, .1, .9); [[-.40, -.40, -2.5], [-.17, -.33, .5]].forEach(function (l) { c.save(); c.translate(l[0], l[1]); c.rotate(l[2]); var q = sweep([[0, 0], [.05, -.035], [.12, 0], [.05, .035]], 4, true); fill(c, q, Z.malachite[1]); ink(c, [[0, 0], [.11, 0]], .008, Z.gold); c.restore(); }); }
  c.restore();
}

// Torso, clothes and limbs of a flying figure. f: facing (1 right, -1 left)
function figure(c, o) {
  var H = o.H, f = o.f, lw = Math.max(.9, H * .017), hd = o.head, ct = Math.cos(o.tilt * f), st = Math.sin(o.tilt * f);
  function hp(x, y) { x *= f * H; y *= H; return [hd[0] + x * ct - y * st, hd[1] + x * st + y * ct]; }
  function sd(a, b) { return f > 0 ? [a * H, b * H] : [b * H, a * H]; }
  var N = o.neck, B = o.bust, Wa = o.waist, Hi = o.hip, m1 = [mix(N[0], B[0], .5), mix(N[1], B[1], .5)], m2 = [mix(B[0], Wa[0], .55), mix(B[1], Wa[1], .55)];
  var Q = sweep([N.concat(sd(.30, .30)), m1.concat(sd(.43, .42)), B.concat(sd(.49, .41)), m2.concat(sd(.375, .355)), Wa.concat(sd(.300, .300)), Hi.concat(sd(.44, .46))], 8), L = limb(Q), K = Q.length;
  function pt(t, s, bow) { var i = clamp(t, 0, 1) * (K - 1), k = Math.min(K - 2, Math.floor(i)), u = i - k, a = f > 0 ? L.R : L.L, b = f > 0 ? L.L : L.R, h = .5 + s * .5, p = [mix(mix(a[k][0], a[k + 1][0], u), mix(b[k][0], b[k + 1][0], u), h), mix(mix(a[k][1], a[k + 1][1], u), mix(b[k][1], b[k + 1][1], u), h)], d = [Q[k + 1][0] - Q[k][0], Q[k + 1][1] - Q[k][1]], l = Math.hypot(d[0], d[1]) || 1, g = (bow === undefined ? .07 : bow) * H * (1 - s * s); return [p[0] + d[0] / l * g, p[1] + d[1] / l * g]; }
  function rung(t, bow, ext) { var A = [], e = ext || 1; for (var s = -1; s <= 1.001; s += .125) A.push(pt(typeof t === 'function' ? t(s) : t, s * e, bow)); return A; }
  var run = { pt: pt, hp: hp, H: H, f: f };
  if (o.before) o.before(c, run);
  function limbOf(q, front) { if (!q) return; if (q.prop) q.prop(c, run, 'behind'); hand(c, q.w[0], q.w[1], H, q.a, q.m || 1, q.pose, q.wrap ? 'fingers' : 0);  arm(c, q.s, q.e, q.w, H, { open: front ? 7 : 2 }); if (q.prop) q.prop(c, run, 'front'); }
  if (!o.back.over) limbOf(o.back, false);
  if (o.skirt) o.skirt(c, run);
  // bare skin as one silhouette: contour every part, then lay the flesh over all of them
  var nk = hp(-.045, .30), nm = [mix(nk[0], N[0], .55) + f * H * .012, mix(nk[1], N[1], .55)], parts = [limb(sweep([[nk[0], nk[1], .150 * H, .150 * H], [nm[0], nm[1], .138 * H, .138 * H], [N[0], N[1] + H * .02, .20 * H, .20 * H]], 6)).all, L.all];
  [o.front.s, o.back.s].forEach(function (s) { parts.push(limb(sweep([[N[0], N[1] - .02 * H, .12 * H, .15 * H], [mix(N[0], s[0], .5), mix(N[1], s[1], .5) - .015 * H, .135 * H, .15 * H], [s[0], s[1], .162 * H, .162 * H]], 6), true).all); });
  parts.forEach(function (p) { wire(c, p, lw * 2, Z.wire, true); }); parts.forEach(function (p) { fill(c, p, Z.skin); }); if (!o.back.over) arm(c, o.back.s, o.back.e, o.back.w, H, { open: 7 });
  // three rings of the neck, collarbones, the soft shade under the jaw
  clipped(c, parts[0], function () { var j = hp(.03, .42), g; for (g = 0; g < 8; g++) disc(c, j[0], j[1], (.24 - g * .022) * H, fade(Z.blush, .070)); });
  clipped(c, parts[1], function () { wash(c, L.L, H * .17, Z.blush, .075, 5); wash(c, L.R, H * .17, Z.blush, .075, 5); var g = pt(.27, .08, 0); wash(c, sweep([pt(.13, .10, 0), pt(.22, .10, 0), g], 6), H * .05, Z.blush, .07, 4); });
  [.30, .52, .76].forEach(function (t, n) { var x = mix(nk[0], N[0], t), y = mix(nk[1], N[1], t); stroke(c, [[x - .115 * H, y - .02 * H], [x, y + .022 * H], [x + .115 * H, y - .02 * H]], lw * .55, fade(Z.wire, .65), .1, .1); });
  [o.front.s, o.back.s].forEach(function (s) { stroke(c, [[mix(N[0], s[0], .16), mix(N[1], s[1], .16) + .045 * H], [mix(N[0], s[0], .45), mix(N[1], s[1], .45) + .020 * H], [mix(N[0], s[0], .82), mix(N[1], s[1], .82) - .015 * H]], lw * .9, fade(Z.wire, .75), .2, .1); });
  still(function (m) { fill(m, L.all, '#000'); });
  // bodice
  var P = o.bodice, tp = function (s) { return .325 - .030 * Math.cos(s * Math.PI * 1.0) * .8 + .012; }, top = rung(tp, .03, 1.03), bot = rung(.80, .07, 1.05), bd = [], k; for (k = tp(1); k < .80; k += .03) bd.push(pt(k, 1.04, 0)); var bl = []; for (k = .80; k > tp(-1); k -= .03) bl.push(pt(k, -1.04, 0)); var all = top.concat(bd, bot.slice().reverse(), bl);
  fill(c, all, P[1]); clipped(c, all, function () {
    [[.10, .35], [.36, .3], [.62, .28]].forEach(function (g, n) { var q = []; for (k = .2; k < .9; k += .05) q.push(pt(k, g[0], 0)); for (k = .9; k > .2; k -= .05) q.push(pt(k, 1.1, 0)); fill(c, q, tint(P[1], P[2], .3 + n * .3)); }); { q = []; for (k = .2; k < .9; k += .05) q.push(pt(k, -.62, 0)); for (k = .9; k > .2; k -= .05) q.push(pt(k, -1.1, 0)); var q; fill(c, q, tint(P[0], P[1], .4)); }
    for (var r = 0; r < 4; r++) for (var j = 0; j < 7; j++) { var a = pt(.41 + r * .10, -.88 + j * .30 + (r % 2) * .15); c.save(); c.translate(a[0], a[1]); c.scale(H * .10, H * .10); MOTIF.quatre(c); c.restore(); }
    [[-.55, .34, -.30, .62], [-.15, .36, -.05, .60], [.55, .36, .30, .66], [.2, .5, .16, .8], [-.7, .55, -.4, .8]].forEach(function (g) { ink(c, sweep([pt(g[1], g[0]), pt((g[1] + g[3]) / 2, (g[0] + g[2]) / 2 + .04), pt(g[3], g[2])], 6), lw * .9, fade(P[0], .8), .1, .1); });
  });
  ink(c, bd, lw, o.wire || Z.edge, .6, .6); ink(c, bl, lw, o.wire || Z.edge, .6, .6);
  function trim(t0, t1, col) { var a = rung(typeof t0 === 'function' ? t0 : t0, .05, 1.05), b = rung(t1, .05, 1.05); fill(c, a.concat(b.slice().reverse()), col); wire(c, a, lw * .9, Z.gold); wire(c, b, lw * .9, Z.gold); pearls(c, a.map(function (p, i) { return [(p[0] + b[i][0]) / 2, (p[1] + b[i][1]) / 2]; }), H * .013, H * .036); }
  trim(function (s) { return tp(s) - .008; }, function (s) { return tp(s) + .042; }, o.trim[1]);
  if (o.sash) { c.save(); c.beginPath(); parts.forEach(function (p) { p.forEach(function (q, i) { if (i) c.lineTo(q[0], q[1]); else c.moveTo(q[0], q[1]); }); c.closePath(); }); c.clip(); o.sash(c, run); c.restore(); }
  // necklaces
  function strand(w, y0, d, r) { var a = [N[0] - w * H, N[1] + y0 * H], b = [N[0] + w * H, N[1] + y0 * H], q = pt(d, .10, 0); var S = sweep([a, [mix(a[0], q[0], .45), mix(a[1], q[1], .72)], q, [mix(b[0], q[0], .45), mix(b[1], q[1], .72)], b], 8); pearls(c, S, r * H, r * H * 2.5); return q; }
  strand(.155, -.02, .10, .013); strand(.25, -.01, .19, .016); var q = strand(.33, .0, .29, .016); gem(c, q[0], q[1] + .02 * H, .040 * H, Z.cinnabar); [[-.55, .20], [.62, .20]].forEach(function (s) { var g = pt(s[1], s[0] * .6, .1); gem(c, g[0], g[1], .022 * H, Z.malachite); });
  { var d0 = pt(.33, .10, 0), d1 = pt(.46, .08, 0), d2 = pt(.60, .06, 0); pearls(c, sweep([d0, d1, d2], 6), .014 * H, .034 * H); gem(c, d2[0], d2[1], .030 * H, Z.azurite); [-1, 0, 1].forEach(function (s) { wire(c, [[d2[0] + s * .02 * H, d2[1] + .03 * H], [d2[0] + s * .035 * H, d2[1] + .13 * H]], .012 * H, Z.gold); }); }
  if (o.waistband) o.waistband(c, run);
  if (o.back.over) limbOf(o.back, true);
  head(c, hd[0], hd[1], H, f, o.tilt, o.hair);
  if (o.veil) o.veil(c, run);
  limbOf(o.front, true);
  if (o.after) o.after(c, run);
}
// overskirt: a wrapped length of cloth that follows the body; pt(t, s) walks it from girdle to hem
function wrap(c, pt, n, P, lin, H) {
  var i, k, lw = Math.max(.8, H * .012), R = rnd(n * 13 + 5), cut = [-1]; function edge(s) { return 1 - .17 * Math.pow(Math.abs(s + .12), 2.3) + .014 * Math.sin(s * 7.4 + 1); }
  function row(f, a, b) { var A = []; for (var s = a; s <= b + 1e-6; s += .025) A.push(pt(typeof f === 'function' ? f(s) : f, s)); return A; } function off(d) { return row(function (s) { return edge(s) - d; }, -1, 1); }
  // pleats are gathered at the girdle and drift as they fall, no two of a width
  function col(s, a, b, d) { var A = []; for (var k = 0; k <= 16; k++) { var t = mix(a, b, k / 16); A.push(pt(t, clamp(s * (.93 + .07 * t) + (d || 0) * t * t, -1.02, 1.02))); } return A; }
  while (cut[cut.length - 1] < 1) cut.push(cut[cut.length - 1] + (2 / n) * (.55 + 1.0 * R())); cut[cut.length - 1] = 1;
  var hem = row(edge, -1, 1), all = row(0, -1, 1).concat(col(1, 0, edge(1)), hem.slice().reverse(), col(-1, edge(-1), 0)), under = row(function (s) { return edge(s) + .040 + .018 * Math.sin(s * 5 + 2); }, -1, 1); fill(c, row(.5, -1, 1).concat(under.slice().reverse()), lin[0]); wire(c, under, lw * .8, Z.gold);
  fill(c, all, tint(P[1], P[2], .25)); clipped(c, all, function () {
    for (i = 0; i < cut.length - 1; i++) { var s0 = cut[i], w = cut[i + 1] - s0, d = (R() - .5) * .14; [[.70, .12], [.46, .16], [.22, .24]].forEach(function (g) { fill(c, col(s0, 0, 1.1, d).concat(col(s0 + w * g[0], 0, 1.1, d * .4).reverse()), fade(P[0], g[1])); }); fill(c, col(s0 + w * .66, .04, 1.1, d * .3).concat(col(s0 + w * .95, .04, 1.1, d * .1).reverse()), fade(P[3], .16 + .24 * R())); if (i) ink(c, col(s0, .02, edge(s0) + .02, d), lw * (.8 + .9 * R()), fade(Z.edge, .9), .15, .55); }
    // the round of the body under the cloth: light along the crest, deep pigment turning under
    [[.30, .10], [.52, .12], [.74, .16]].forEach(function (g) { fill(c, col(g[0], 0, 1.1).concat(col(1.04, 0, 1.1).reverse()), fade(P[0], g[1])); }); [[-.80, .16], [-.62, .12]].forEach(function (g) { fill(c, col(-1.04, 0, 1.1).concat(col(g[0], 0, 1.1).reverse()), fade(P[0], g[1])); }); fill(c, col(-.52, 0, 1.1).concat(col(-.14, 0, 1.1).reverse()), fade(P[3], .20));
    var b0 = off(.085), b1 = off(.018); fill(c, b0.concat(b1.slice().reverse()), lin[1]); wire(c, b0, lw * .8, Z.gold); wire(c, b1, lw * .8, Z.gold); pearls(c, off(.051), H * .009, H * .034);
  });
  wire(c, hem, lw * 1.1, Z.edge); ink(c, col(1, 0, edge(1)), lw * 1.2, Z.edge, .4, .8); ink(c, col(-1, 0, edge(-1)), lw * 1.2, Z.edge, .4, .8);
}
// walks a centre line of [x, y, half width]
function along(p) { var Q = sweep(p, 12), L = limb(Q), N = Q.length; return function (t, s) { var i = clamp(t, 0, 1) * (N - 1), k = Math.min(N - 2, Math.floor(i)), u = i - k, h = .5 + s * .5, over = Math.max(0, t - 1) * (N - 1); function m(j) { return [mix(L.L[k][j], L.L[k + 1][j], u), mix(L.R[k][j], L.R[k + 1][j], u)]; } var x = m(0), y = m(1), e = Q[N - 1], d = Q[N - 2]; return [mix(x[0], x[1], h) + (e[0] - d[0]) * over, mix(y[0], y[1], h) + (e[1] - d[1]) * over]; }; }
function girdle(c, a, b, H, P) { // a: points along the upper edge, b: lower edge
  fill(c, a.concat(b.slice().reverse()), P[1]); fill(c, a.map(function (p, i) { return [mix(p[0], b[i][0], .5), mix(p[1], b[i][1], .5)]; }).concat(b.slice().reverse()), tint(P[0], P[1], .5)); var lw = Math.max(1, H * .020); wire(c, a, lw, Z.gold); wire(c, b, lw, Z.gold); var mid = a.map(function (p, i) { return [(p[0] + b[i][0]) / 2, (p[1] + b[i][1]) / 2]; }); pearls(c, mid, H * .015, H * .042); var m = mid[Math.floor(mid.length * .56)]; gem(c, m[0], m[1], H * .052, Z.malachite); [-1, 1].forEach(function (s) { var e = mid[clamp(Math.floor(mid.length * .56) + s * 4, 0, mid.length - 1)]; gem(c, e[0], e[1], H * .028, Z.cinnabar); });
}
// head halo: rings of flat colour in stepped tone, pearls, rays
function halo(c, x, y, r, P) {
  still(function (m) { disc(m, x, y, r * 1.12, '#000'); });
  [[1, P[0][0]], [.97, P[0][1]], [.92, P[0][2]], [.86, Z.gold], [.845, P[1][0]], [.80, P[1][1]], [.72, P[1][2]], [.64, Z.gold], [.625, P[2][0]], [.57, P[2][1]], [.49, P[2][2]], [.40, P[2][3]]].forEach(function (k) { disc(c, x, y, r * k[0], k[1]); });
  for (var i = 0; i < 44; i++) { var a = i / 44 * TAU; disc(c, x + Math.cos(a) * r * .915, y + Math.sin(a) * r * .915, r * .020, Z.leaf); } for (i = 0; i < 22; i++) { a = i / 22 * TAU; c.save(); c.translate(x, y); c.rotate(a); fill(c, sweep([[r * .67, 0], [r * .74, -r * .055], [r * .82, 0], [r * .74, r * .055]], 4, true), i % 2 ? Z.gold : P[1][3]); c.restore(); }
  c.beginPath(); c.arc(x, y, r, 0, TAU); c.lineWidth = Math.max(1, r * .018); c.strokeStyle = Z.gold; c.stroke();
}
function sheer(c, p, col, al, w) { // one long breath of gauze: pale body, denser selvedges, threads of light
  var Q = sweep(p, 14), L = limb(Q), N = Q.length, k; function run(t) { return L.L.map(function (q, i) { var u = t + .05 * Math.sin(i * .16 + t * 7) * Math.min(1, i / 20); return [mix(q[0], L.R[i][0], u), mix(q[1], L.R[i][1], u)]; }); }
  fill(c, L.all, fade(col, al)); [[0, .30, .30], [0, .14, .45], [.70, 1, .30], [.86, 1, .45], [.40, .58, .35]].forEach(function (b) { fill(c, run(b[0]).concat(run(b[1]).reverse()), fade(col, al * b[2])); });
  if (!Z.relief) for (k = 1; k < 5; k++) ink(c, run(k / 5), w * .5, fade(Z.gold, .32), .2, .1); // too fine to carve ink(c, L.L, w, Z.gold, .5, .2); ink(c, L.R, w, Z.gold, .5, .2);
}
// ---------------------------------------------------------------- ornament
// a petal lying along +x from r0 to r1, w its half width
function blade(r0, r1, w) { return sweep([[0, -.42], [.26, -.90], [.50, -.97], [.72, -.70], [.88, -.30], [1, 0], [.88, .30], [.72, .70], [.50, .97], [.26, .90], [0, .42]].map(function (p) { return [mix(r0, r1, p[0]), p[1] * w]; }), 5); }
// the same with shoulders, a cloud head (如意)
function cloudhead(r0, r1, w) { return sweep([[0, -.40], [.24, -.92], [.50, -1], [.66, -.70], [.76, -.66], [.92, -.36], [1, 0], [.92, .36], [.76, .66], [.66, .70], [.50, 1], [.24, .92], [0, .40]].map(function (p) { return [mix(r0, r1, p[0]), p[1] * w]; }), 5); }
function petal(c, r0, r1, w, P, lw, heart, shape) {
  var L = r1 - r0, S = shape || blade, q = S(r0, r1, w), i; fill(c, q, P[0]);
  [[.06, P[1]], [.14, tint(P[1], P[2], .5)], [.23, P[2]], [.33, tint(P[2], P[3], .5)], [.45, P[3]]].forEach(function (k) { fill(c, S(r0, r1 - L * k[0], w * (1 - k[0] * 1.3)), k[1]); });
  if (heart) { if (Z.relief) heart = [heart[3], heart[3], heart[3]]; var a = r0 + L * .10, b = r0 + L * .58; fill(c, blade(a, b, w * .40), heart[0]); fill(c, blade(a, b - L * .07, w * .30), heart[1]); fill(c, blade(a, b - L * .15, w * .19), heart[2]); wire(c, blade(a, b, w * .40), lw * .7, Z.gold); disc(c, r0 + L * .69, 0, lw * 1.7, Z.gold); }
  else for (i = -2; i < 3; i++) ink(c, sweep([[r0, i * w * .13], [r0 + L * .45, i * w * .26], [r0 + L * (.86 - Math.abs(i) * .09), i * w * .13]], 6), lw * .75, fade(P[1], .8), .3, .1);
  wire(c, q, lw, Z.gold);
}
function whorl(c, n, off, r0, r1, P, lw, o) { o = o || {}; for (var i = 0; i < n; i++) { c.save(); c.rotate((i + off) / n * TAU); petal(c, r0, r1, mix(r0, r1, .45) * Math.PI / n * (o.fat || 1), P[i % P.length], lw, o.heart, o.shape); c.restore(); } }
// the "precious flower" (宝相花): whorl within whorl
function rosette(c, x, y, r, A, B, C, lw, n) {
  c.save(); c.translate(x, y); n = n || 8; whorl(c, n, .5, r * .50, r, [A], lw, { shape: cloudhead, fat: 1.12 }); whorl(c, n, 0, r * .42, r * .90, [B], lw, { shape: cloudhead, fat: 1.05 });
  disc(c, 0, 0, r * .60, Z.gold); disc(c, 0, 0, r * .585, C[0]); whorl(c, n, .5, r * .16, r * .57, [C], lw * .8, { fat: 1.1 }); disc(c, 0, 0, r * .22, Z.gold); disc(c, 0, 0, r * .195, A[0]); disc(c, 0, 0, r * .12, A[2]); for (var i = 0; i < n; i++) disc(c, Math.cos(i / n * TAU) * r * .155, Math.sin(i / n * TAU) * r * .155, r * .022, Z.leaf); c.restore();
}
// half palmette: lobes fanning off one side of a stem, the unit every scroll is made of
function frond(c, x, y, a, L, P, f, lw, n) {
  c.save(); c.translate(x, y); c.rotate(a); c.scale(1, f); n = n || 6;
  for (var i = n - 1; i >= 0; i--) {
    c.save(); c.rotate(-.22 + i * 2.3 / n); var l = L * (1 - .52 * i / n), q = sweep([[0, 0], [l * .30, -l * .13], [l * .72, -l * .17], [l * .98, -l * .02], [l * .92, l * .10], [l * .62, l * .09], [l * .28, l * .06]], 5);
    [[1, P[0]], [.88, P[1]], [.72, tint(P[1], P[2], .6)], [.52, P[2]]].forEach(function (k) { fill(c, q.map(function (p) { return [p[0] * k[0], p[1] * k[0]]; }), k[1]); }); wire(c, q, lw, Z.gold); c.restore();
  }
  c.restore();
}
function scroll(c, P, w, col) { var Q = sweep(P, 12); ink(c, Q, w * 1.9, Z.gold, .5, .25); ink(c, Q, w * 1.15, col, .5, .2); }

// Bands: 2048 × 256 each, repeating along their length; the narrow ones 2048 × 64. y runs from the viewer's side up.
var BAND = { w: 2048, h: 256, s: 64 };
function every(d, f) { for (var i = -1; i <= BAND.w / d; i++) { f(i * d, (i + 64) % 64); } }
function ruled(c, y, w) { c.fillStyle = Z.gold; c.fillRect(0, y - w / 2, BAND.w, w); }
var BANDS = [
  // 0 valance: pleated silk, two rows of pendants, bells at the tips (垂角幔帷). Hangs from the far edge
  function (c) {
    var y0 = 40; c.fillStyle = Z.ground; c.fillRect(0, 0, BAND.w, 256);
    every(32, function (x, i) { var P = [Z.shell, Z.malachite, Z.shell, Z.rose][i % 4]; for (var k = 0; k < 16; k++) { c.fillStyle = tint(P[0], P[2], .10 + .80 * Math.sin((k + .5) / 16 * Math.PI)); c.fillRect(x + k * 2, y0, 2.4, 164 + 7 * Math.sin((k + .5) / 16 * Math.PI)); } c.fillStyle = Z.gold; c.fillRect(x, y0 + 152, 32, 2.5); });
    function pend(x, w, h, P, Q) { c.save(); c.translate(x, y0); c.rotate(Math.PI / 2); var q = sweep([[0, -w], [h * .40, -w * .86], [h * .74, -w * .34], [h, 0], [h * .74, w * .34], [h * .40, w * .86], [0, w]], 6); [[1, P[0]], [.88, P[1]], [.74, tint(P[1], P[2], .6)], [.60, P[2]], [.45, P[3]]].forEach(function (k) { fill(c, q.map(function (p) { return [p[0] * k[0], p[1] * k[0]]; }), k[1]); }); wire(c, q, 3.2, Z.gold); var d = sweep([[h * .08, 0], [h * .15, -w * .30], [h * .28, -w * .34], [h * .50, 0], [h * .28, w * .34], [h * .15, w * .30]], 6, true); fill(c, d, Z.relief ? Q[3] : Q[0]); clipped(c, d, function () { c.save(); c.scale(.92, .78); fill(c, d, Z.relief ? Q[3] : Q[1]); c.scale(.90, .72); fill(c, d, Z.relief ? Q[3] : Q[2]); c.restore(); }); wire(c, d, 2.6, Z.gold, true); gem(c, h * .24, 0, w * .105, Z.pearl); wire(c, [[h, 0], [h + 14, 0]], 2.4, Z.gold); disc(c, h + 19, 0, 7, Z.gold); disc(c, h + 17, -2, 2.8, Z.leaf); c.restore(); }
    every(128, function (x, i) { pend(x, 50, 128, [Z.malachite, Z.azurite][i % 2], Z.rose); }); every(128, function (x, i) { pend(x + 64, 58, 168, [Z.cinnabar, Z.azurite, Z.cinnabar, Z.malachite][i % 4], [Z.malachite, Z.cinnabar, Z.azurite, Z.cinnabar][i % 4]); });
    c.fillStyle = Z.cinnabar[0]; c.fillRect(0, 0, BAND.w, y0); c.fillStyle = Z.cinnabar[1]; c.fillRect(0, 4, BAND.w, y0 - 10); ruled(c, 3, 5); ruled(c, y0, 5); every(32, function (x) { disc(c, x + 16, 21, 10, Z.gold); dome(c, x + 16, 21, 8, Z.pearl); });
  },
  // 1 half rosettes set head to tail (一整二破)
  function (c) {
    c.fillStyle = Z.jade; c.fillRect(0, 0, BAND.w, 256); every(512, function (x) { frond(c, x + 128, 132, 1.9, 74, Z.ochre, 1, 2.6, 5); frond(c, x + 128, 132, 1.24, 74, Z.ochre, -1, 2.6, 5); frond(c, x + 384, 124, -1.9, 74, Z.ochre, -1, 2.6, 5); frond(c, x + 384, 124, -1.24, 74, Z.ochre, 1, 2.6, 5); });
    every(512, function (x) { rosette(c, x, 256, 168, Z.azurite, Z.rose, Z.cinnabar, 3, 12); rosette(c, x + 256, 0, 168, Z.cinnabar, Z.shell, Z.azurite, 3, 12); }); ruled(c, 4, 8); ruled(c, 252, 8);
  },
  // 2 lotus petals standing round the drum
  function (c) {
    c.fillStyle = Z.azurite[0]; c.fillRect(0, 0, BAND.w, 256);
    function up(x, w, h, P, H) { c.save(); c.translate(x, 254); c.rotate(-Math.PI / 2); petal(c, 0, h, w, P, 3.2, H); c.restore(); }
    every(128, function (x, i) { up(x, 62, 238, [Z.azurite, Z.malachite][i % 2]); }); every(128, function (x, i) { up(x + 64, 66, 208, [Z.malachite, Z.azurite][i % 2], [Z.cinnabar, Z.ochre][i % 2]); }); ruled(c, 251, 9);
  },
  // 3 the sky behind the apsaras: drifting cloud, falling flowers, all in one low key
  function (c) {
    var P = Z.sky, r = rnd(9), i, k; c.fillStyle = P[0]; c.fillRect(0, 0, BAND.w, 256);
    for (i = 0; i < 26; i++) { var x = (i + r() * .7) / 26 * 2048, y = 24 + r() * 208, s = 20 + r() * 26; [-2048, 0, 2048].forEach(function (o) { for (k = 0; k < 4; k++) stroke(c, [[x + o - s * (5.4 - k), y + 6 + k * 7], [x + o - s * 2.4, y - 5 + k * 6], [x + o, y + 3 + k * 5]], 3.4, P[k % 2 ? 1 : 2], .1, .8, 10); for (k = 0; k < 3; k++) { c.beginPath(); c.arc(x + o + (k - 1) * s * .72, y + (k === 1 ? -s * .28 : 0), s * (k === 1 ? .62 : .44), Math.PI * .75, Math.PI * 2.4); c.lineWidth = 3; c.strokeStyle = P[2]; c.stroke(); c.beginPath(); c.arc(x + o + (k - 1) * s * .72, y + (k === 1 ? -s * .28 : 0), s * (k === 1 ? .32 : .22), Math.PI * .6, Math.PI * 2.1); c.stroke(); } }); }
    for (i = 0; i < 30; i++) { c.save(); c.translate((i + .5) / 30 * 2048, 30 + r() * 196); c.rotate(r() * 6); var z = 7 + r() * 8, f = [Z.rose, Z.ochre, Z.malachite, Z.cinnabar][i % 4]; for (k = 0; k < 5; k++) { c.save(); c.rotate(k / 5 * TAU); fill(c, blade(z * .15, z, z * .34), f[2]); c.restore(); } disc(c, 0, 0, z * .22, Z.gold); c.restore(); }
  }
];
var CORDS = [
  function (c) { c.fillStyle = Z.ground; c.fillRect(0, 0, 2048, 64); every(64, function (x) { disc(c, x + 32, 32, 22, Z.gold); dome(c, x + 32, 32, 19, Z.pearl); gem(c, x, 32, 4.4, Z.cinnabar); }); ruled(c, 4, 7); ruled(c, 60, 7); }, // strung pearls (联珠)
  function (c) { c.fillStyle = Z.azurite[0]; c.fillRect(0, 0, 2048, 64); every(128, function (x, i) { [[48, Z.cinnabar[1]], [36, Z.cinnabar[2]], [22, i % 2 ? Z.malachite[1] : Z.azurite[1]], [11, Z.shell[3]]].forEach(function (k, n) { var q = [[x + 64 - k[0], 32], [x + 64, 32 - k[0] * .5], [x + 64 + k[0], 32], [x + 64, 32 + k[0] * .5]]; fill(c, q, k[1]); if (!n) wire(c, q, 3, Z.gold, true); }); disc(c, x, 32, 7, Z.gold); [-1, 1].forEach(function (s) { fill(c, [[x - 18, 32 + s * 26], [x + 18, 32 + s * 26], [x, 32 + s * 13]], Z.malachite[2]); }); }); ruled(c, 4, 7); ruled(c, 60, 7); }, // lozenges (方胜)
  function (c) { c.fillStyle = Z.cinnabar[0]; c.fillRect(0, 0, 2048, 64); every(32, function (x) { stroke(c, [[x - 4, 52], [x + 10, 40], [x + 22, 24], [x + 36, 12]], 15, Z.ochre[1], .5, .5); stroke(c, [[x, 48], [x + 12, 36], [x + 22, 24], [x + 33, 14]], 6, Z.leaf, .3, .3); }); ruled(c, 4, 7); ruled(c, 60, 7); }, // twisted cord
  function (c) { c.fillStyle = Z.jade; c.fillRect(0, 0, 2048, 64); every(64, function (x) { wire(c, [[x, 52], [x, 14], [x + 48, 14], [x + 48, 40], [x + 18, 40], [x + 18, 27], [x + 33, 27]], 5, Z.ochre[2]); wire(c, [[x, 52], [x + 64, 52]], 5, Z.ochre[2]); }); ruled(c, 3, 5); ruled(c, 61, 5); } // meander
];
function atlas(c, k) { BANDS.forEach(function (f, n) { c.save(); c.scale(k, k); c.translate(0, n * BAND.h); c.beginPath(); c.rect(0, 0, BAND.w, BAND.h); c.clip(); f(c); c.restore(); }); CORDS.forEach(function (f, n) { c.save(); c.scale(k, k); c.translate(0, BANDS.length * BAND.h + n * BAND.s); c.beginPath(); c.rect(0, 0, BAND.w, BAND.s); c.clip(); f(c); c.restore(); }); }

// The two corner pieces, 1024 square each. Left: half of the great triangle, x along its long side from the middle, y towards the corner.
// Right: one quarter of the plate that turns the square into a circle; its corner is at (1, 1)
function corners(c, k) {
  var G = Z.field, R = Z.plate, i, A = letdown(Z.azurite, G, .30), M = letdown(Z.malachite, G, .22), O = letdown(Z.ochre, G, .25), S = M[1];
  c.save(); c.scale(k, k); c.beginPath(); c.rect(0, 0, 1024, 1024); c.clip(); c.fillStyle = G[0]; c.fillRect(0, 0, 1024, 1024); c.scale(1024, 1024);
  [[.055, G[1], .5], [.12, G[1], .8]].forEach(function (g) { fill(c, [[-.1, g[0]], [1 - g[0] * 2.4, g[0]], [0, 1 - g[0] * 1.42], [-.1, 1 - g[0] * 1.42 + .0]], fade(g[1], g[2])); });
  wire(c, [[-.1, .058], [.862, .058], [-.02, .940]], .0052, Z.gold); wire(c, [[-.1, .074], [.824, .074], [-.02, .918]], .0022, Z.gold);
  // the long scroll out to the sharp corner, and a shorter one up to the right angle
  scroll(c, [[.16, .30], [.30, .19], [.42, .20], [.50, .30], [.44, .36], [.39, .31]], .013, S); scroll(c, [[.36, .185], [.50, .125], [.62, .150], [.66, .220], [.61, .250], [.585, .212]], .011, S); scroll(c, [[.56, .130], [.66, .098], [.75, .120], [.80, .100]], .008, S); scroll(c, [[.12, .56], [.22, .56], [.27, .64], [.21, .69], [.17, .64]], .010, S); scroll(c, [[.06, .64], [.10, .74], [.07, .81], [.03, .79]], .008, S);
  frond(c, .30, .195, -.35, .13, A, -1, .0036, 6); frond(c, .43, .205, .95, .12, M, 1, .0036, 6); frond(c, .50, .128, .05, .10, O, -1, .0034, 5); frond(c, .62, .152, .75, .10, A, 1, .0034, 5); frond(c, .75, .118, -.05, .075, M, 1, .003, 5); frond(c, .26, .235, 1.35, .14, O, 1, .0036, 6); frond(c, .22, .562, .30, .10, M, 1, .0034, 5); frond(c, .13, .565, 1.25, .10, A, -1, .0034, 5); frond(c, .085, .70, .75, .09, O, -1, .003, 5);
  rosette(c, .452, .300, .072, Z.shell, Z.rose, Z.cinnabar, .0030, 8); rosette(c, .625, .212, .046, Z.rose, Z.shell, Z.azurite, .0026, 8); rosette(c, .215, .640, .050, Z.rose, Z.shell, Z.azurite, .0026, 8);
  [[.35, .105, .012], [.86, .078, .009], [.33, .43, .012], [.09, .47, .010], [.56, .345, .010]].forEach(function (g) { gem(c, g[0], g[1], g[2], Z.cinnabar); });
  // the flower in the middle opens towards the corner
  rosette(c, 0, .335, .245, Z.azurite, Z.malachite, Z.cinnabar, .0040, 12); c.save(); c.translate(0, .578); c.rotate(Math.PI / 2); // a lotus just opening, seen from the side
  [[1.22, .115, .026, Z.malachite], [.86, .165, .036, Z.rose], [.46, .190, .040, Z.shell], [0, .205, .044, Z.cinnabar]].forEach(function (q) { (q[0] ? [-1, 1] : [1]).forEach(function (v) { c.save(); c.rotate(v * q[0]); petal(c, -.004, q[1], q[2], q[3], .0034); c.restore(); }); });
  c.restore(); c.restore();

  c.save(); c.scale(k, k); c.translate(1024, 0); c.beginPath(); c.rect(0, 0, 1024, 1024); c.clip(); c.fillStyle = R[0]; c.fillRect(0, 0, 1024, 1024); c.scale(1024, 1024); c.fillStyle = fade(R[1], .7); c.beginPath(); c.arc(1, 1, .42, 0, TAU); c.fill();
  c.translate(1, 1); c.rotate(-Math.PI * .75); // x now runs from the corner to the centre
  [-1, 1].forEach(function (s) { c.save(); c.scale(1, s); scroll(c, [[.20, .05], [.27, .13], [.22, .22], [.27, .33], [.35, .44], [.42, .56]], .010, M[1]); frond(c, .235, .20, .9, .13, letdown(Z.ochre, R, .30), -1, .0034, 6); frond(c, .28, .34, 1.0, .13, Z.malachite, 1, .0034, 6); frond(c, .36, .46, .95, .11, letdown(Z.azurite, R, .25), -1, .0034, 5); frond(c, .24, .12, 1.9, .10, Z.malachite, 1, .0034, 5); rosette(c, .33, .235, .040, Z.shell, Z.rose, Z.azurite, .0024, 8); c.restore(); });
  // the wish-granting jewel (摩尼宝珠) in its flame
  for (i = 0; i < 11; i++) { c.save(); c.translate(.245, 0); c.rotate((i - 5) * .30); petal(c, .05, .195 - Math.abs(i - 5) * .014, .021, i % 2 ? Z.ochre : Z.cinnabar, .0030); c.restore(); }
  disc(c, .245, 0, .080, Z.gold); dome(c, .245, 0, .072, Z.relief ? Z.pearl : Z.azurite); whorl(c, 1, 0, 0, 0, [Z.rose], .001); [-.5, 0, .5].forEach(function (a) { c.save(); c.translate(.165, 0); c.rotate(Math.PI + a); petal(c, -.02, .09, .026, Z.rose, .0030); c.restore(); }); c.restore();
}

// The lotus in two storeys, side by side; unit radius is 500
function lotusSheet(c, k) {
  function open(r) { c.globalCompositeOperation = 'destination-out'; disc(c, 0, 0, r, '#000'); c.globalCompositeOperation = 'source-over'; }
  c.save(); c.scale(k, k); c.translate(512, 512); disc(c, 0, 0, 430, Z.azurite[0]);
  whorl(c, 24, .5, 340, 500, [Z.azurite], 3.2, { fat: 1.20 }); whorl(c, 24, 0, 330, 474, [Z.malachite], 3.2, { fat: 1.16, heart: Z.ochre }); open(380); c.restore();
  c.save(); c.scale(k, k); c.translate(1536, 512); disc(c, 0, 0, 440, Z.cinnabar[0]); whorl(c, 24, .5, 380, 500, [Z.cinnabar], 3.4, { fat: 1.20 }); whorl(c, 24, 0, 376, 478, [Z.shell], 3.4, { fat: 1.16, heart: Z.rose }); whorl(c, 24, .5, 372, 450, [Z.rose], 3, { fat: 1.12 });
  // stamens round the opening
  disc(c, 0, 0, 413, Z.gold); disc(c, 0, 0, 409, Z.umber[1]); for (var i = 0; i < 144; i++) { var a = i / 144 * TAU, r = i % 2 ? 402 : 393; wire(c, [[Math.cos(a) * 380, Math.sin(a) * 380], [Math.cos(a) * r, Math.sin(a) * r]], 2.2, Z.gold); disc(c, Math.cos(a) * r, Math.sin(a) * r, 4.4, Z.leaf); }
  disc(c, 0, 0, 385, Z.gold); disc(c, 0, 0, 381, Z.cinnabar[0]); for (i = 0; i < 84; i++) { a = i / 84 * TAU; disc(c, Math.cos(a) * 374, Math.sin(a) * 374, 5.8, Z.gold); disc(c, Math.cos(a) * 374 - 1.6, Math.sin(a) * 374 - 1.6, 3.2, Z.leaf); }
  open(367); c.restore();
}

// ---------------------------------------------------------------- the company of apsaras
function lotus(c, x, y, r, a, P) { // an opening lotus from the side
  c.save(); c.translate(x, y); c.rotate(a); [[-1.15, .80], [1.15, .80], [-.72, .96], [.72, .96], [-.30, 1.05], [.30, 1.05], [0, 1.08]].forEach(function (q) { c.save(); c.rotate(q[0] * .85); var R = r * q[1], g = sweep([[0, 0], [-R * .30, -R * .42], [-R * .17, -R * .84], [0, -R * 1.04], [R * .17, -R * .84], [R * .30, -R * .42]], 5, true); wire(c, g, r * .06, Z.wire, true); fill(c, g, P[3]); clipped(c, g, function () { [.62, .44, .28].forEach(function (k) { c.save(); c.translate(0, -R * 1.02); c.scale(.62, 1); disc(c, 0, 0, R * k, fade(P[1], .28)); c.restore(); }); }); c.restore(); });
  fill(c, sweep([[-r * .34, -r * .04], [0, r * .14], [r * .34, -r * .04], [0, -r * .16]], 5, true), Z.malachite[1]); c.restore();
}
// one apsara, flying towards +x. o.a bodice, o.b sash, o.c skirt, o.d scarf; o.gift what the leading hand carries
function apsara(c, o) {
  var H = 58, bud = o.gift === 'bud', fling = o.gift === 'scarf';
  figure(c, {
    H: H, f: 1, head: [618, 112], tilt: .02, neck: [593, 154], bust: [562, 174], waist: [520, 194], hip: [482, 214], bodice: o.a, trim: o.b,
    back: { s: [570, 136], e: [520, 104], w: [466, 92], a: -2.75, m: 1, pose: 'flow' },
    front: { s: [604, 182], e: [652, 212], w: bud ? [704, 170] : fling ? [712, 188] : [708, 194], a: bud ? -.62 : fling ? -.35 : -.12, m: -1, pose: bud ? 'hold' : fling ? 'flow' : 'bear', prop: function (c, r, w) {
      if (bud && w === 'behind') { stroke(c, [[712, 178], [738, 152], [752, 112]], 3.6, Z.malachite[1], .8, .8); lotus(c, 754, 118, 27, .25, Z.rose); frond(c, 738, 150, .2, 26, Z.malachite, 1, 1.4, 4); }
      if (fling && w === 'behind') ribbon(c, [[728, 178, 4, .1], [776, 150, 11, .6], [782, 92, 14, 1.4], [716, 50, 14, 2.6], [610, 30, 12, 3.2], [500, 36, 8, 3.5], [410, 14, 1, 4]], { face: o.d, back: o.b, folds: 3, seed: 48 });
      if (!bud && !fling && w === 'front') { fill(c, sweep([[704, 176], [726, 190], [752, 190], [774, 174], [740, 178]], 6, true), Z.gold); wire(c, [[704, 176], [740, 180], [774, 174]], 1.6, Z.edge); [[716, 168, 13], [762, 166, 13], [739, 160, 19]].forEach(function (q, n) { lotus(c, q[0], q[1] + 8, q[2], (n - .5) * .5 * (n < 2 ? 1 : 0), n === 2 ? Z.shell : Z.rose); }); }
    } },
    before: function (c) { halo(c, 620, 104, 54, o.halo || [Z.cinnabar, Z.malachite, Z.ochre]); ribbon(c, [[462, 90, 4, .1], [400, 62, 14, .6], [318, 88, 18, 1.9], [230, 72, 17, 3.0], [130, 48, 11, 3.6], [10, 78, 1, 4]], { face: o.b, back: o.d, folds: 3, seed: 41 }); if (!fling) ribbon(c, [[466, 92, 4, 0], [520, 56, 11, .5], [580, 34, 13, .2], [684, 46, 13, -.3], [724, 108, 11, -.9], [692, 178, 9, -1.6]], { face: o.d, back: o.b, folds: 3, seed: 42 }); },
    skirt: function (c) { ribbon(c, [[484, 222, 12, .1], [430, 272, 19, .8], [350, 292, 20, 2.0], [260, 268, 17, 3.0], [150, 300, 11, 3.4], [30, 272, 1, 3.6]], { face: o.d, back: o.a, folds: 3, seed: 43 }); ribbon(c, [[522, 193, 17, 0], [480, 215, 27, 0], [424, 238, 31, .05], [350, 240, 33, .1], [260, 218, 37, .1], [160, 214, 34, .1], [50, 240, 20, .1], [-60, 224, 1, .1]], { face: o.c, back: o.d, folds: 11, seed: 44, motif: MOTIF.quatre, gap: 44 }); },
    waistband: function (c, r) { wrap(c, along([[522, 194, 18], [482, 216, 28], [440, 233, 31], [406, 238, 31]]), 7, o.b, o.d, H); var a = [], b = []; for (var s = -1; s <= 1.001; s += .125) { a.push(r.pt(.765, s * 1.06)); b.push(r.pt(.865, s * 1.10)); } girdle(c, a, b, H, o.d); },
    veil: function (c, r) { var h = r.hp; sheer(c, [h(.392, .035).concat(3.4, 3.4), h(.355, .03).concat(6.5, 6.5), h(.20, .02).concat(8, 8), h(-.08, .00).concat(9, 9), h(-.42, -.06).concat(10, 10), h(-.95, .06).concat(12, 12), h(-1.6, -.10).concat(11, 11), h(-2.3, .02).concat(7, 7), h(-3.1, -.12).concat(.6, .6)], Z.veil, .52, .9); },
    hair: o.hair || { bloom: Z.rose },
    after: function (c) { ribbon(c, [[640, 200, 7, .1], [656, 226, 10, .3], [628, 268, 12, 1.4], [664, 312, 13, 2.6], [606, 346, 10, 3.6], [550, 330, 1, 4]], { face: o.d, back: o.b, folds: 3, seed: 46 }); }
  });
}
// The ring unrolled: x is the angle, y the logarithm of the radius, so nobody is stretched when it is bent round. Heads to the centre
var RING = { n: 6, w: 3072, h: 339 };
function ringSheet(kit, c, k) {
  var O = [
    { a: Z.malachite, b: Z.cinnabar, c: Z.shell, d: Z.ochre, gift: 'tray' }, { a: Z.cinnabar, b: Z.azurite, c: Z.malachite, d: Z.rose, gift: 'scarf', hair: { bun: 'knot', bloom: Z.cinnabar } },
    { a: Z.azurite, b: Z.malachite, c: Z.cinnabar, d: Z.ochre, gift: 'bud', halo: [Z.azurite, Z.ochre, Z.cinnabar] }
  ], step = RING.w / RING.n, s = .86, i, m = 80; // three dancers, each painted once and seen twice
  O = O.map(function (o) { var p = sheet(kit, (m + 830) * s * k, RING.h * k); p.x.scale(k, k); p.x.translate(m * s, RING.h * .5 - 180 * s); p.x.scale(s, s); apsara(p.x, o); return p.c; });
  for (i = -1; i <= RING.n; i++) c.drawImage(O[(i + 6) % 3], Math.round(((i + .5) * step - (455 + m) * s) * k), Math.round((i % 2 ? 5 : -5) * k));
  O.forEach(function (p) { p.width = p.height = 1; });
}

// ---------------------------------------------------------------- the ceiling
var COMMON = `
float sst(float a,float b,float x){ return smoothstep(a,b,x); }
`;
// Plaster, baked once: x grain, y soft mottling, z where the paint has gone, w hairline cracks
var GROUND = `
vec4 plaster(vec2 uv){ vec2 p=uv*vec2(uRes.x/uRes.y,1.); float a=fbm(p*7.+4.), w=fbm(p*23.+a*3.), b=.45*vn(mat2(.80,.60,-.60,.80)*p*430.)+.33*vn(mat2(.45,-.893,.893,.45)*p*233.+7.)+.22*vn(mat2(.96,.28,-.28,.96)*p*97.+3.); // each turned its own way, or their grids would show as a weave
  vec2 q=p*9.+vec2(w,a)*.9, i=floor(q), f=fract(q); float d1=9., d2=9.; for(int y=-1;y<2;y++) for(int x=-1;x<2;x++){ vec2 g=vec2(x,y), o=g+h22(i+g)-f; float d=dot(o,o); if(d<d1){ d2=d1; d1=d; } else d2=min(d2,d); }
  return vec4(b,a,sst(.63,.68,w)*sst(.46,.60,a),sst(.030,.004,sqrt(d2)-sqrt(d1))*sst(.44,.60,fbm(p*3.1+8.))); }
`;
var LIVE = `
uniform sampler2D uAtlas,uCorner,uLotus,uRing,uSilk,uVeil,uSway,uAtlasR,uCornerR,uLotusR,uRingR,uSilkR;
vec4 base(vec2 uv);
// The plaster lent to the clouds has edges, and drifting carries them across the opening: two takes half a sheet apart, each gone where it ends
float drift(vec2 u){ u.y=1.-abs(1.-mod(u.y,2.)); float x=fract(u.x); return mix(base(vec2(x,u.y)).y,base(vec2(fract(x+.5),u.y)).y,sst(.5,1.,abs(x-.5)*2.)); }
#define tex(s,u) textureLod(s,u,0.) // no mip levels here, and without screen derivatives a branch not taken costs nothing
// The eye stands a little to one side under the well and looks straight up; z is height above it, the axis of the well is x = y = 0.
// Design pixels: 1920 x 1080, y down. F is the focal length, VP where straight up falls on the picture.
const float F=1000.; const vec2 VP=vec2(1085.,172.), EYE=vec2(0.,-.30);
const float ZA=1., ZB=1.16, ZC=1.32, ZD=1.52, ZE=1.68, ZT=1.94; // storeys; the opening is at ZT
const float SA=.880, SB=.622, RC=.616, RD=.560, RE=.505;            // half widths of the holes
const float ZR=1.27, R0=.318, RL=.72;                            // the ring of apsaras: height, inner radius, log of outer over inner
const vec3 DN=vec3(0.,0.,-1.);                                   // ceilings face down
vec2 cam, dir; float K, GL;
vec2 at(float z){ return cam+dir*z; }
float cov(float d,float z){ return clamp(d*F*K/z+.5,0.,1.); }
vec3 lin(vec3 c){ return c*c*(c*.2+.8); }
vec4 pig(vec2 q){ return base(abs(fract(q*.5)*2.-1.)); }
float sq(vec2 p){ p=abs(p); return max(p.x,p.y); }
vec2 turn(vec2 p){ return vec2(p.x+p.y,p.y-p.x)*.70710678; }
vec3 back(vec2 p){ return vec3(p.x-p.y,p.x+p.y,0.)*.70710678; }
vec2 rot(vec2 p,float a){ float c=cos(a),s=sin(a); return vec2(c*p.x-s*p.y,s*p.x+c*p.y); }
float drum(float R){ float a=dot(dir,dir), b=dot(cam,dir), c=dot(cam,cam)-R*R; return (-b+sqrt(max(b*b-a*c,0.)))/max(a,1e-5); }

// A sample of a painted sheet: colour, relief (height, substance, hollow) and the slope of the relief along the sheet's own axes
vec3 tA, tR; vec2 tG;
void take(sampler2D c,sampler2D r,vec2 u,vec2 u2,vec2 f,vec2 y){ // f: reach of the filter, in texels; y: the strip it must not reach out of
  vec2 p=(1.5+f)/vec2(textureSize(r,0)), h=.7*f/vec2(textureSize(c,0)); vec3 a=tex(r,u2+vec2(p.x,0.)).rgb, b=tex(r,u2-vec2(p.x,0.)).rgb, d=tex(r,vec2(u2.x,max(u2.y-p.y,y.x))).rgb, e=tex(r,vec2(u2.x,min(u2.y+p.y,y.y))).rgb;
  tG=vec2(a.r-b.r,d.r-e.r); tR=tex(r,u2).rgb*.44+(a+b+d+e)*.14; tA=(tex(c,vec2(u.x+h.x,min(u.y+h.y,y.y))).rgb+tex(c,vec2(u.x-h.x,max(u.y-h.y,y.x))).rgb)*.5; }
void take(sampler2D c,sampler2D r,vec2 u,vec2 u2,vec2 f){ take(c,r,u,u2,f,vec2(-1.,2.)); }
// places on the sheet of borders: the broad bands, and under them the narrow cords. The third number is the filter's reach across
vec3 band(float n,float u,float v,float f){ return vec3(fract(u),1.-(n+clamp(v,.006,.994))*.2,f); }
vec3 cord(float n,float u,float v){ return vec3(fract(u),.2-(n+clamp(v,.065,.935))*.05,.8); } // stops in the middle of the gold: a mere thread of its dark outline would break into dots
void border(vec3 q){ float h=q.y>.2?.2:.05, m=.8/float(textureSize(uAtlasR,0).y); take(uAtlas,uAtlasR,q.xy,q.xy,vec2(.55,q.z),floor(q.y/h)*h+vec2(m,h-m)); }
void bare(vec3 c,float g){ tA=c; tR=vec3(.4,g,.5); tG=vec2(0.); }

// The storey in hand: put() turns it to its place, rim() lays a gilt moulding along its edge, lay() sets it before all that is
// further off. What the eye's ray has met is gathered in g... and lit once, at the end.
vec3 tF, tN; float tK, tL, tS;
vec3 gA, gN, gE; vec4 gU, gV; float gS, gW, gX; vec2 gQ; // gU: metal, gloss, hollow, key light; gV: true normal across, height, sky light
void put(vec3 F0,vec3 T,vec3 B,float s,float k,float a){ s*=1.-sst(.46,.80,tR.g)*sst(2.,1.,K)*.62; tF=F0; tN=normalize(F0-(T*tG.x+B*tG.y)*s); // a gold line two pixels wide cannot show both its flanks
  tK=k; tL=a; tS=1.; }
void rim(float d,float w,vec3 B,float k,float a){ float p=1.4/(F*K), m=sst(w+p*.6,w-p,d); tS*=mix(1.-.5*sst(w*2.4,w,d),1.,m); tA=mix(tA,vec3(.86,.65,.31),m); tR=mix(tR,vec3(.9,1.,.5),m); tN=mix(tN,normalize(DN+B*(clamp(d/w,0.,1.)*2.-1.)*1.3),m); vec2 l=mix(vec2(tK,tL),vec2(k,a),m); tK=l.x; tL=l.y; } // half round, d in from the edge, B away from the hole
void lay(float e,float z,vec2 q){ float m=sst(.46,.80,tR.g); gA=mix(gA,lin(tA),e); gN=mix(gN,tN,e); gU=mix(gU,vec4(m,min(tR.g*2.4,1.)*(1.-m),tR.b-.5,tK),e); gV.xyw=mix(gV.xyw,vec3(tF.xy,tL),e); gS=mix(gS,tS,e); gX=mix(gX,1.,e); gE*=1.-e; gW*=1.-e; if(e>.36){ gQ=q; gV.z=z; } } // a height half way between two storeys would lie in the shadow of the nearer; gauze (about a half) must fall clearly on one side
// daylight from the opening on a wall point: inward normal n, a little stronger on the side the sun reaches
float key(vec3 P,vec2 n){ vec3 L=vec3(-P.xy,ZT+.10-P.z); float d2=dot(L,L); return max(dot(vec3(n,0.),L),0.)/sqrt(d2)/(.10+d2*1.5)*(1.+.45*dot(normalize(P.xy+1e-4),vec2(.62,.78))); }
vec2 pq(vec2 X,float z){ return X*vec2(.52,.93)/z; }

float petals(vec2 X,float a,float r,int n,out vec3 T,out vec3 B){ X=clamp(rot(X,a)/r*.488+.5,.002,.998); vec2 u=vec2((X.x+float(n))*.5,1.-X.y), w=vec2(u.x,.5+u.y*.5); float m=tex(uLotus,w-vec2(0.,.5)).r; T=vec3(cos(a),-sin(a),0.); B=vec3(sin(a),cos(a),0.); if(m>.002){ take(uLotus,uLotusR,w,u,vec2(.5)); tA/=max(m,.02); tG*=sst(.35,1.,m); } return m; }
float petalShade(vec2 X,float a,float r,int n){ X=clamp(rot(X,a)/r*.488+.5,.002,.998); return tex(uLotus,vec2((X.x+float(n))*.5,.5-X.y*.5)).r; }
vec2 ringAt(vec2 X){ float r=length(X), v=log(max(r,1e-4)/R0)/RL, u=atan(X.y,X.x)/6.2831853; u=u-uTime*.0042; v+=.010*sin(u*18.85+uTime*.42)+.004*sin(u*75.4-uTime*.9)*v; return vec2(fract(u),clamp(v,.004,.996)); }

float slant(float z){ return z/(max(length(dir),.02)*F*K); }
void far(vec3 c,float m){ tA=mix(tA,c,m); tR=mix(tR,vec3(.5,.42,.5),m); tG*=1.-m; }
float ggx(float d,float r){ r*=r; r*=r; d=d*d*(r-1.)+1.; return r/(3.1416*d*d); }
// what a polished thing sees: the dark cave, the bright doorway behind us, a cool answer from the far wall
vec3 room(vec3 R){ float a=max(dot(R,vec3(-.47,-.58,-.665)),0.), b=max(dot(R,vec3(.62,.36,-.697)),0.); a*=a; a*=a; b*=b; b*=b;
  return mix(vec3(.62,.60,.57)+vec3(1.15,1.08,.95)*a*a+vec3(.18,.24,.34)*b,vec3(.20,.155,.125)+vec3(2.5,1.75,1.05)*a*a+vec3(.26,.40,.80)*b*b,uDark); }
// How much of a light standing at Q arrives at P past the rims of the storeys in between and past the dancers. g: how broad the light is
float arrive(vec3 P,vec3 Q,float g){ const vec4 H=vec4(ZA,ZB,ZC,ZD); float dz=max(P.z-Q.z,.05); vec2 D=P.xy-Q.xy; vec4 t=(H-Q.z)/dz, w=max(P.z-H,0.)*g+.005;
  vec4 d=vec4(sq(Q.xy+D*t.x)-SA,sq(turn(Q.xy+D*t.y))-SB,length(Q.xy+D*t.z)-RC,length(Q.xy+D*t.w)-RD), m=1.-smoothstep(-w,w,d)*step(H+.004,vec4(P.z)); float r=m.x*m.y*m.z*m.w;
  if(P.z>ZR+.01){ vec2 q=ringAt(Q.xy+D*((ZR-Q.z)/dz)); r*=1.-tex(uRing,vec2(q.x,.5-q.y*.5)).b*mix(.55,.86,uDark); } return r; }
vec3 shade(vec2 s){
  const vec4 W=vec4(.62,0.,-.8,-.8); const vec2 d=vec2(1.3/1920.,1.3/1080.); float gM=gU.x, gG=gU.y, gC=gU.z, gK=gU.w, gL=gV.w; vec3 gP=vec3(at(gV.z),gV.z); vec4 g=pig(gQ); float h=dot(g,W); vec2 b=vec2(dot(pig(gQ+vec2(d.x,0.)),W),dot(pig(gQ+vec2(0.,d.y)),W))-h;
  vec3 V=-normalize(vec3(dir,1.)), F0=vec3(gV.xy,-1.+dot(gV.xy,gV.xy)); float cv=clamp(gC*3.4,0.,1.), up=clamp(-gC*3.2,0.,1.); float mat=(1.-gM)*(1.-sst(.10,.40,gG)); // bare mineral, neither metal nor glazed nor cloth
  // gold was laid in small squares that never lie quite flat, and is rubbed through to the red bole
  vec2 lq=gQ*vec2(52.,29.)+(g.yy-.5)*.6, li=floor(lq), lf=abs(fract(lq)-.5); float rub=sst(.60,.86,g.y+(g.x-.5)*.30+gC*.5-up*.14)*mix(.42,.62,uDark), M=gM*(1.-rub);
  vec3 N=normalize(normalize(gN)-vec3(b*(1.5*mat+.8*gM),0.)+vec3((h22(li)-.5)*.17,0.)*gM);
  // the paint itself: grain, uneven washes, cracks, places where it has let go, soot in the hollows and wear on the heights
  vec3 A=gA; A*=mix(1.,mix(.66,1.30,g.x),.35+.65*mat)*mix(1.,mix(.72,1.24,g.y),.25+.75*mat); A=mix(A,mix(vec3(.74,.65,.50),vec3(.20,.135,.095),uDark)*mix(.8,1.1,g.x),g.z*mat*mix(.45,.70,uDark)); A*=1.-.62*g.w*mat; A*=mix(vec3(1.),vec3(.42,.33,.28),cv*mix(.75,.85,uDark)); A=mix(A,A*1.22+.012,up*mat);
  A=mix(A,vec3(.30,.075,.030)*mix(.7,1.3,g.x),gM*rub);
  // light: day from the opening, the sky of the cave, and a lamp carried about underneath
  vec3 L=vec3(-gP.xy,ZT+.10-gP.z); L=F0.z<-.5?normalize(vec3(L.xy/(length(L.xy)+.10),-.44)):normalize(L); vec3 U=vec3(-.42,-.60,-.68);
  // the lamp stands low and well to one side, so every rim throws a long shadow; left alone it walks slowly round the well
  float lw=2.55+uTime*.021; vec3 Q=vec3(vec2(cos(lw),sin(lw)*.86)*mix(1.34,.62,uAct)+(uMouse-.5)*vec2(2.3,-1.9)*uAct,.26); float sh=arrive(gP,Q,mix(.20,.10,uDark)); Q-=gP; float q2=dot(Q,Q); Q/=sqrt(q2); float li2=mix(4.6,4.3,uDark)/(mix(2.6,1.7,uDark)+q2)*sh;
  float kd=clamp(dot(N,L)/max(dot(F0,L),.30),0.,2.6)*gK, sd=.30+.70*(.5+.5*dot(N,U)); sd/=.30+.70*(.5+.5*dot(F0,U)); sd*=sd; sd*=sd; float ld=max(dot(N,Q),0.)*li2, ao=1.-cv*.55;
  vec3 cw=mix(vec3(1.,.94,.80)*.80,vec3(.58,.78,1.10)*1.75,uDark), cs=mix(vec3(.88,.95,1.04),mix(vec3(1.02,.66,.42),vec3(.46,.70,1.18),sst(ZA,ZD,gP.z)),uDark), cl=mix(vec3(1.16,.96,.70),vec3(1.30,.78,.40),uDark); // moon above, lamplight below
  float pe=sst(.80,.97,gG)*(1.-gM); vec3 c=A*(1.-M)*(cw*kd+cs*gL*(min(sd,1.9)+pe*mix(.55,.35,uDark))+cl*ld)*ao; // pearl glows a little from within
  // what shines; where the slope turns faster than the pixels can follow, the gleam spreads instead of breaking into dots
  vec3 nx=dFdx(N), ny=dFdy(N); float va=min(.42*(dot(nx,nx)+dot(ny,ny)),.45), r=mix(mix(.66,.24,gG),mix(.30,.42,g.x),M); r=sqrt(sqrt(r*r*r*r+va)); float nv=max(dot(N,V),0.), fr=pow(1.-nv,5.); vec3 f0=mix(vec3(.035+.02*gG),vec3(1.,.66,.27),M);
  vec3 sp=cw*kd*ggx(max(dot(N,normalize(L+V)),0.),r)*.55+cl*ld*ggx(max(dot(N,normalize(Q+V)),0.),r)*1.3; vec3 en=mix(room(reflect(-V,N)),mix(vec3(.92,.88,.80),vec3(.52,.42,.38),uDark),min(va*2.,.75))*(gL*mix(.80,1.9,uDark)+gK*.55)*mix(1.,.72+.36*GL,M);
  c+=(f0+(1.-f0)*fr*gG*.22)*(sp+en*mix(.35+2.2*gG,1.,M))*ao*mix(1.,.55+.9*g.x,mat);
  // ground azurite and malachite are crystals: a few of them always catch the light
  { float mi=clamp((max(A.g,A.b)-A.r)*5.,0.,1.)*mat; vec2 q=gQ*vec2(1180.,664.), i=floor(q); float k=h12(i); c+=mix(vec3(.5),vec3(.55,.75,1.),uDark)*mi*step(.955,k)*sst(.5,.1,length(fract(q)-.5))*pow(.5+.5*sin(k*900.+uTime*.7+dot(V.xy,vec2(60.,47.))),10.)*(gL*.9+gK*.5+ld*2.); }
  // cloth hanging close: satin, its light drawn out in streaks along the thread, the folds dropping into deep colour
  if(gW>.01){ vec2 t=tex(uSway,vec2(s.x/1920.,1.-s.y/1080.)).gb*2.-1.; float a=atan(t.y,t.x)*.5; vec2 e=vec2(cos(a),sin(a)), y=vec2(dot(s,e),dot(s,vec2(-e.y,e.x))); float st=.45+.75*vn(vec2(y.y*.55,y.x*.010))+.45*vn(vec2(y.y*1.7,y.x*.022+5.)), we=1.+.10*sin(y.y*2.9)*sin(y.x*2.5), nh=max(dot(N,normalize(U+V)),0.), l=gL*mix(.75,2.6,uDark)+gK*.6;
    c=mix(c,c*we*(mix(.62,.34,uDark)+.86*nh*nh*nh),gW); c+=gW*(A*2.6+.02)*l*st*(.55*pow(nh,14.)+.9*pow(nh,70.)); }
  return c*gS; }

vec2 gO; // turns about the opening, and the logarithm of the distance from it over a turn
float motes(float n,float sp,float z,float seed,out float tw){ // dust drifting out of the opening towards the eye
  vec2 q=gO*n+uTime*sp*vec2(.5,-1.); vec2 i=floor(q), f=fract(q)-.5; i.x=mod(i.x,n); vec2 h=h22(i+seed); float k=h12(i+seed*3.1), e=length(f-(h-.5)*.7); tw=.3+.7*pow(.5+.5*sin(uTime*(.5+1.6*h.x)+k*40.),3.); return step(.60,k)*sst(z*(.3+k*k),z*.10,e); }
// flowers strewn by the dancers (天雨散花): single petals tumbling down past the eye, larger and softer the nearer they come
vec4 strewn(float r,float n,float sp,float seed){ float sc=r*6.2831853/n; vec2 q=gO*n+uTime*sp*vec2(.4,-1.), i=floor(q), f=fract(q)-.5; i.x=mod(i.x,n); vec2 h=h22(i+seed); float k=h12(i+seed*1.7); if(k<.74) return vec4(0.);
  f=rot(f-(h-.5)*.42,h.x*6.28+uTime*(.18+.3*h.y)*sign(h.x-.5)); float z=.105+.075*h.y, fl=cos(uTime*(.45+.5*h.x)+h.y*20.); f/=z; f.y+=.16*(f.x*f.x-.5)*fl; f.y/=max(abs(fl),.40); float b=1.3/(F*K*sc*z)+.10*sst(.70,1.2,r), w=.70*sqrt(max(1.-f.x*f.x,0.))*(1.+.42*f.x)*(1.-.22*sst(.75,1.,f.x)*sst(.20,.0,abs(f.y))); float a=sst(b,-b,(abs(f.y)-w)*.75)*sst(1.+b,1.-b,abs(f.x))*sst(.20,.33,r);
  float t=clamp(f.x*.5+.5,0.,1.), y=f.y/max(w,.05), vn1=abs(sin((y*(1.-.35*t))*9.5)); vec3 c=mix(vec3(1.,.93,.82),vec3(.95,.66,.62),sst(.05,.70,t)); c=mix(c,vec3(.80,.24,.22),sst(.55,1.,t)*.85); c=mix(c,vec3(1.,.94,.84),sst(.55,1.,h.x)*.55);
  c*=(1.-.20*sst(.30,.0,vn1)*sst(1.,.35,t))*(1.-.22*sst(.10,.0,abs(y)))*(.80+.34*sst(-1.,1.,y*sign(fl)))*(fl>0.?1.:.78); c=mix(c,vec3(.93,.70,.34),sst(.085+b*.6,.03,abs(abs(f.y)-w+.05))*sst(1.02,.9,abs(f.x))); return vec4(lin(c),a); }
vec3 live(vec2 uv0){
  K=uRes.y/1080.; vec2 s=vec2(uv0.x*1920.,(1.-uv0.y)*1080.); vec2 mv=vec2(sin(uTime*.071),.8*sin(uTime*.053+1.))*.014+clamp(uMouse-.5,-.5,.5)*uAct*vec2(.075,-.055);
  cam=EYE+mv; dir=(s-VP)/F-mv/1.75; // turn about the opening, so it stays under the greeting
  vec2 o=s-vec2(1085.,VP.y+172.); float rs=length(o)/540.+.002, an=atan(o.y,o.x); gO=vec2(an,log(rs*.54))/6.2831853; vec2 rq=ringAt(at(ZR));
  // light walking over the gold: slow spokes, and now and then a ripple out from the opening
  { float rip=fract(uTime*.052)*2.6-.2; GL=.30+1.1*pow(.5+.5*cos(an*2.-uTime*.17+rs*1.4),6.)+.7*pow(.5+.5*cos(an*3.+uTime*.11-rs*2.),10.)+1.7*exp(-pow((rs-rip)*5.5,2.)); }
  float amb=mix(.50,.125,uDark)*mix(1.,1./(1.+rs*rs*2.3),mix(.16,.80,uDark)); vec2 X; float e; vec3 T, B; gQ=vec2(0.); gW=gX=0.; gS=1.; gA=vec3(0.); gN=DN; gU=vec4(0.); gV=vec4(0.,0.,ZT,0.);
  // the opening
  X=at(ZT); float r=length(X)/.520;
  { float w=.68*drift(uv0*.42+vec2(uTime*.0009,0.))+.32*drift(uv0*1.3+vec2(uTime*.0016,.3)), mw=exp(-pow((X.x*.80+X.y*.60+.05+.10*(w-.5))*6.5,2.)); vec3 night=mix(vec3(.012,.034,.105),vec3(.006,.016,.058),sst(0.,1.,r))+vec3(.016,.034,.066)*mw*sst(.25,.75,w);
    { vec2 q=X*56., i=floor(q); float h=h12(i); night+=mix(vec3(1.,.86,.66),vec3(.72,.86,1.),h22(i).y)*step(.84-.10*mw,h)*exp(-dot(fract(q)-.5-(h22(i)-.5)*.6,fract(q)-.5-(h22(i)-.5)*.6)*mix(260.,90.,step(.985,h)))*(.30+1.1*pow(.5+.5*sin(uTime*(.6+h)+h*60.),3.)); }
    vec2 l=X-vec2(.150,-.232); float md=length(l), px=1.5*ZT/(F*K); night+=vec3(1.05,.98,.80)*sst(.034+px,.034-px,md)*sst(.034-px,.034+px,length(l-vec2(-.017,-.010)))*1.6+vec3(.10,.15,.26)*exp(-md*15.)+vec3(.050,.105,.215)*pow(clamp(r,0.,1.1),5.);
    vec3 day=mix(vec3(.50,.76,.94),vec3(1.06,1.03,.98),sst(.34,.62,w+.30*X.y/.520)); day=mix(day,vec3(1.14,1.05,.90),sst(.55,1.1,r)); gE=mix(day,night,uDark); }
  // the lotus: a single row of petals behind a beaded rim
  X=at(ZE); e=cov(length(X)-RE,ZE); if(e>0.){ bare(mix(vec3(.30,.47,.50),vec3(.050,.105,.220),uDark),0.); put(DN,DN,DN,0.,mix(.30,.85,uDark)*sst(RD,RE,length(X)),amb*.8); lay(e,ZE,pq(X,ZE)); }
  X=at(ZE-.09); if(length(X)<.60){ float R=length(X)/.585; gS*=1.-.62*petalShade(at(ZE-.05),-uTime*.016,.585,1)*sst(.728,.78,R); e=petals(X,-uTime*.016,.585,1,T,B); if(e>.002) put(DN,T,B,3.4,mix(1.30,.32,sst(.71,1.,R)),amb*mix(.80,1.2,uDark)); lay(e,ZE-.09,pq(X,ZE)); }
  // its well, then the field the apsaras fly over
  X=at(ZE); e=cov(length(X)-RD,ZE); if(e>0.){ float z=clamp(drum(RD),ZD,ZE), v=(z-ZD)/(ZE-ZD); vec2 P=at(z), n=-normalize(P); float a=atan(P.y,P.x)/6.2831853; { float w=slant(z)/((ZE-ZD)*.5); vec3 q=v<.5?cord(2.,a*2.,1.-v*2.):cord(0.,a,(1.-v)*2.); q.z=max(.8,w*30.); border(q); far(mix(vec3(.62,.36,.17),vec3(.52,.40,.29),step(.5,v)),sst(.07,.17,w)); } put(vec3(n,0.),vec3(n.y,-n.x,0.),DN,3.,key(vec3(P,z),n),amb*.8*mix(1.,.55,v)); lay(e,z,vec2(a*1.5,z)); }
  X=at(ZD); e=cov(length(X)-RD,ZD); if(e>0.){ float R=length(X), a=atan(X.y,X.x)/6.2831853, k=mix(.22,.05,uDark)*exp(-(R-RD)*11.), m=amb*mix(1.,2.3,uDark)*mix(.62,1.,sst(RC,RC-.05,R)); vec3 n=vec3(X/R,0.); border(band(3.,a*2.+uTime*.0012,1.-(R-RD)/(RC-RD)*.98,.6)); put(DN,vec3(-n.y,n.x,0.),-n,3.,k,m); rim(R-RD,.0095,n,.9,amb); lay(e,ZD,pq(X,ZD)); }
  // the drum with its standing petals
  X=at(ZD); e=cov(length(X)-RC,ZD); if(e>0.){ float z=clamp(drum(RC),ZC,ZD), v=(z-ZC)/(ZD-ZC); vec2 P=at(z), n=-normalize(P); float a=atan(P.y,P.x)/6.2831853; border(band(2.,a*2.,1.-v,max(1.1,slant(z)/(ZD-ZC)*90.))); put(vec3(n,0.),vec3(n.y,-n.x,0.),DN,3.,key(vec3(P,z),n)*mix(1.15,.80,uDark),amb*.85*mix(1.,.45,v*v)); lay(e,z,vec2(a*2.,z)); }
  X=at(ZC); e=cov(length(X)-RC,ZC); if(e>0.){ vec2 Y=turn(X), A=abs(Y)/SB, g=sign(Y); bool h=abs(Y.x)>abs(Y.y); float R=length(X), k=.20*exp(-(R-RC)*10.), w=SB-sq(Y); vec3 n=vec3(X/R,0.);
    if(R<RC+.036||w<.030){ if(R<RC+.036){ T=vec3(-n.y,n.x,0.); B=n; } else { T=back(h?vec2(0.,1.):vec2(1.,0.)); B=-back(h?vec2(g.x,0.):vec2(0.,g.y)); } border(R<RC+.036?cord(0.,atan(X.y,X.x)/6.2831853*4.,(R-RC-.008)/.028):cord(2.,(h?Y.y:Y.x)*1.04,w/.030)); } else { vec2 u=vec2(.5+min(A.x,.998)*.5,1.-min(A.y,.998)); take(uCorner,uCornerR,u,u,vec2(.6)); T=back(vec2(g.x,0.)); B=back(vec2(0.,g.y)); }
    vec2 j=(A-.82676)/.071; float jj=dot(j,j); if(jj<1.05){ float m=sst(1.05,.93,jj); tG=mix(tG,-j*.42/sqrt(max(1.05-jj,.05)),m); tR=mix(tR,vec3(.8,.42,.50+.10*sst(.6,1.,jj)),m); tA=mix(tA,mix(vec3(.10,.27,.46),vec3(.05,.20,.50),uDark)*(.72+.4*sst(-.7,1.,dot(j,vec2(-.6,-.6)))),m); } // the wish-granting jewel, a ball of glass
    put(DN,T,B,3.2,k*(R<RC+.036?2.:1.),amb*mix(.55,1.,sst(0.,.07,w))); rim(R-RC,.0100,n,.75,amb); lay(e,ZC,pq(X,ZC));
    if(jj<1.){ float lens=sst(-.05,1.05,dot(j,vec2(.72,.72)))*sst(1.,.45,jj), win=sst(.30,.22,length(j+vec2(.36,.36)))*mix(1.,sst(.20,.27,length(j+vec2(.46,.30))),uDark); gE+=mix(vec3(.05,.24,.42),vec3(.02,.17,.42),uDark)*lens*1.2+mix(vec3(.42,.46,.48),vec3(.34,.52,.86),uDark)*win*.55; } } // the opening mirrored on its near side, light gathered on its far side
  // the company goes round; its shadow lies on everything above it
  { X=at(ZR); vec2 q=rq; vec4 m=tex(uRing,vec2(q.x,.5-q.y*.5)); float m2=tex(uRing,vec2(q.x-.0035,.5-min(q.y+.030,.996)*.5)).b; gS*=1.-m2*mix(.34,.42,uDark); if(q.y<=.0041||q.y>=.9959) m.r=0.;
    if(m.r>.002){ float R=length(X); vec3 n=vec3(X/R,0.); take(uRing,uRingR,vec2(q.x,1.-q.y*.5),vec2(q.x,1.-q.y),vec2(.35)); tA/=max(m.r,.02); tG*=sst(.35,1.,m.r); put(DN,vec3(-n.y,n.x,0.),n,3.6,mix(.46,.72,uDark)*exp(-(R-R0)*2.4)*(1.+.35*dot(n.xy,vec2(.62,.78))),amb*mix(.98,1.45,uDark)); lay(m.r,ZR,pq(X,ZR)); } }
  // the turned square
  X=turn(at(ZC)); e=cov(sq(X)-SB,ZC); if(e>0.){ vec2 D=turn(dir), C=turn(cam), z2=(sign(D)*SB-C)/D; bool hx=z2.x<z2.y; float z=clamp(min(z2.x,z2.y),ZB,ZC), v=(z-ZB)/(ZC-ZB); vec2 P=C+D*z; float u=hx?P.y:P.x; vec3 n=back(hx?vec2(-sign(D.x),0.):vec2(0.,-sign(D.y))), Pw=back(P); Pw.z=z;
    float ao=sst(0.,.10,SB-abs(u)); border(band(1.,u/(2.*SB),1.-v,max(1.,slant(z)/(ZC-ZB)*90.))); put(n,back(hx?vec2(0.,1.):vec2(1.,0.)),DN,3.,key(Pw,n.xy)*mix(1.35,.72,uDark)*mix(.6,1.,ao),amb*.80*mix(.45,1.,ao)*mix(1.,.5,v*v)); lay(e,z,vec2(u*.5,z)); }
  X=turn(at(ZB)); e=cov(sq(X)-SB,ZB); if(e>0.){ vec2 W=at(ZB), A=abs(W), g=sign(W); bool hx=A.x>A.y; float L=SA*1.41421356-SB, h=(A.x+A.y)*.70710678-SB, l=abs(A.x-A.y)*.70710678, w=SA-sq(W), k=.13*exp(-h*5.); vec3 n=vec3(g,0.)*.70710678, a=vec3(g.x,-g.y,0.)*.70710678;
    if(w<.036||h<.044){ if(w<.036){ T=hx?vec3(0.,1.,0.):vec3(1.,0.,0.); B=hx?vec3(-g.x,0.,0.):vec3(0.,-g.y,0.); } else { T=a; B=n; } border(w<.036?cord(0.,(hx?W.y:W.x)*.87,w/.036):cord(1.,(A.x-A.y)*.70710678*.92,(h-.010)/.034)); } else { vec2 u=vec2(min(l/L,.998)*.5,1.-clamp(h/L,.002,.998)); take(uCorner,uCornerR,u,u,vec2(.5)); T=a*(hx?1.:-1.); B=n; }
    put(DN,T,B,3.4,k*(h<.044?2.2:1.),amb*mix(.45,1.,sst(0.,.10,w))); rim(h,.0110,n,.6,amb); lay(e,ZB,pq(W,ZB)); }
  // the outer square hangs a valance
  X=at(ZB); e=cov(sq(X)-SA,ZB); if(e>0.){ vec2 z2=(sign(dir)*SA-cam)/dir; bool hx=z2.x<z2.y; float z=clamp(min(z2.x,z2.y),ZA,ZB), v=(z-ZA)/(ZB-ZA); vec2 P=at(z); float u=hx?P.y:P.x; vec3 n=hx?vec3(-sign(dir.x),0.,0.):vec3(0.,-sign(dir.y),0.); float ao=sst(0.,.12,SA-abs(u)); border(band(0.,(u/(2.*SA)+.5)*1.25,1.-v,max(.7,slant(z)/(ZB-ZA)*90.))); put(n,hx?vec3(0.,1.,0.):vec3(1.,0.,0.),DN,3.,key(vec3(P,z),n.xy)*mix(1.2,.62,uDark)*mix(.6,1.,ao),amb*mix(1.,.85,uDark)*mix(.5,1.,ao)); lay(e,z,vec2(u*.5,z)); }
  X=at(ZA); e=cov(sq(X)-SA,ZA); if(e>0.){ bool hx=abs(X.x)>abs(X.y); float w=sq(X)-SA, u=hx?X.y:X.x; T=hx?vec3(0.,1.,0.):vec3(1.,0.,0.); B=hx?vec3(sign(X.x),0.,0.):vec3(0.,sign(X.y),0.); border(w<.056?cord(1.,u*.62,(w-.008)/.048):band(1.,u/1.2,(w-.062)/.150,.5)); put(DN,T,B,3.,0.,amb*mix(.8,1.5,uDark)); rim(abs(w-.058),.005,B,.3,amb); rim(w,.0115,B,.4,amb); lay(e,ZA,pq(X,ZA)); }
  // silk passing close by
  { vec2 u=uv0+clamp(uMouse-.5,-.5,.5)*uAct*vec2(-.010,-.008); float a=tex(uSway,u).r, p=u.x*1.78; vec2 wv=vec2(sin(u.y*7.+p*3.1-uTime*.42)+.6*sin(p*9.-uTime*.31+2.),sin(p*6.3-u.y*2.2+uTime*.50)+.6*sin(p*11.+u.y*4.+uTime*.37)); u+=wv*a*vec2(.0026,.0060); vec4 m=tex(uVeil,u); gS*=1.-tex(uVeil,u+vec2(-.014,.030)).b*mix(.30,.56,uDark);
    if(m.r>.002){ take(uSilk,uSilkR,u,u,vec2(.35)); tA/=max(m.r,.02); tG*=sst(.35,1.,m.r); put(DN,vec3(1.,0.,0.),vec3(0.,1.,0.),5.,mix(.25,.70,uDark)*exp(-rs*.9)*(1.+.35*a*wv.y),amb*mix(1.05,1.7,uDark)); tN.xy+=wv.yx*a*.05; lay(m.r,.9,u*vec2(1.,-1.)); gW=m.r; } }
  vec3 c=shade(s)*gX+gE; // the sky takes no lamplight
  // the deeper storeys stand in lit air
  c=mix(c,mix(vec3(.98,.96,.88),vec3(.030,.062,.135),uDark),mix(.10,.26,uDark)*sst(ZB,ZE,gV.z)*step(gV.z,ZE+.01)*(1.-gW));
  // beams out of the opening; whoever flies through them throws a shadow down the air
  { vec2 q=rq, w=o/(rs*540.); float oc=0.; for(int i=1;i<5;i++) oc+=tex(uRing,vec2(q.x,.5-q.y*float(i)*.115)).b; float n=.62*vn(w*4.3+vec2(uTime*.045,3.))+.38*vn(w*12.-vec2(uTime*.06,0.)), m=(.22+1.5*sst(.40,.78,n))*exp(-max(rs-.36,0.)*mix(1.9,1.55,uDark))*sst(.385,.50,rs)*(1.-.88*min(oc*.33,1.));
    c*=1.+m*mix(.10,.22,uDark); c+=mix(vec3(.170,.145,.090),vec3(.030,.052,.105),uDark)*m; }
  float tw; vec3 dc=mix(vec3(.62,.36,.10),vec3(1.,.62,.24),uDark); float calm=1.-.8*sst(.30,.16,length((s-vec2(1080.,346.))*vec2(1.,1.9))/540.);
  float D=motes(40.,.10,.060,1.,tw)*tw; float D2=motes(84.,.13,.085,5.,tw)*tw*.7; if(uDark>.5) c+=dc*(D+D2)*.75*calm*sst(.05,.35,rs); else c=mix(c,dc*(1.+.6*tw),clamp((D+D2)*.42*calm,0.,.7));
  { vec4 f=strewn(rs*.54,17.,.052,3.); c=mix(c,f.rgb*mix(vec3(.98,.95,.90),mix(vec3(1.,.72,.48),vec3(.72,.84,1.1),exp(-rs*1.6))*(.50+.70*exp(-rs*.9)),uDark),f.a); }
  float vg=length((uv0-vec2(.565,.46))*vec2(1.,.92)); c*=1.-mix(.12,.45,uDark)*sst(.30,.78,vg);
  c*=1.+(h12(gl_FragCoord.xy+floor(uTime*12.)*3.7)-.5)*.014;
  if(uDark>.5){ c*=1.04; c=clamp((c*(2.51*c+.03))/(c*(2.43*c+.59)+.14),0.,1.); } else { c*=1.24; c=mix(c,c*c*(3.-2.*min(c,1.)),.34); c=mix(vec3(dot(c,vec3(.30,.59,.11))),c,.97); c=c/(1.+max(c-.66,0.)*.60); }
  // One place is lit and the rest stands back: whatever lies beyond the ring of flyers (seen from below, its near side is .72 out) loses contrast and colour, like a wall
  // seen through dusty air by day and out of the lamplight by night. The strip under the composer is held back once more.
  { float fo=sst(.70,1.16,rs), fe=sst(.80,2.1,rs); vec2 b=(s-vec2(1085.,955.))/vec2(640.,150.); float dk=exp(-dot(b,b)*1.4)*fo, y=dot(c,vec3(.30,.59,.11));
    c=mix(c,vec3(y),mix(.36,.34,uDark)*fo); c=uDark>.5?c*(1.-.64*fo-.16*fe)*(1.-.50*dk)+vec3(.004,.007,.020)*fo:mix(c,vec3(.900,.840,.725),clamp(.50*fo+.12*fe+.20*dk,0.,1.)); }
  return c; }
void main(){ o=vec4(outLin(live(vUv)),1.); }
`;
function staticFs() { return COMMON + GROUND + 'void main(){ o=plaster(vUv); }'; }
function liveFs() { return 'uniform sampler2D uStatic;\n' + COMMON + LIVE + 'vec4 base(vec2 uv){ return textureLod(uStatic,uv,0.); }'; }
// Gallery cards draw in one pass, where the full plaster would be inlined at every surface and take seconds to compile
function singleFs() { return COMMON + LIVE + 'vec4 base(vec2 uv){ return vec4(.42+.24*vn(uv*vec2(530.,300.)),.3+.4*vn(uv*vec2(12.,7.)+4.),0.,0.); }'; }

// ---------------------------------------------------------------- painting
function sheet(kit, w, h) { var c = kit.canvas(Math.round(w), Math.round(h)), x = c.getContext('2d'); return { c: c, x: x, w: c.width, h: c.height }; }
// Colour goes out over black with its coverage beside or below it (red: cover, blue: the same, softened, for shadows),
// so no transparent pixel ever has to survive an upload.
function split(kit, src, out, x, y, mx, my, blur) {
  var t = sheet(kit, src.w, src.h), g = t.x; g.drawImage(src.c, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = '#f00'; g.fillRect(0, 0, t.w, t.h); out.x.drawImage(src.c, x, y); my.x.drawImage(t.c, mx, blur.y || 0);
  g.globalCompositeOperation = 'source-in'; g.fillStyle = '#00f'; g.fillRect(0, 0, t.w, t.h); my.x.globalCompositeOperation = 'lighter'; my.x.filter = 'blur(' + blur.r + 'px)'; my.x.drawImage(t.c, mx, blur.y || 0); my.x.filter = 'none'; my.x.globalCompositeOperation = 'source-over'; t.c.width = t.c.height = 1;
}
// Turns a sheet painted with carved() into the relief the shader reads. Red: height, a crisp edge over a broad swell, so that a
// petal is both cut and full. Green: substance. Blue: how far a point lies below its surroundings, where soot settles.
// tiles: [x, y, w, h, mode, swell, reach]; mode 'wrap' repeats sideways, 'mirror' reflects, so no seam shows after the blur
function emboss(kit, src, tiles) {
  var out = sheet(kit, src.w, src.h), g = out.x, t = sheet(kit, src.w, src.h), x = t.x; g.fillStyle = '#000'; g.fillRect(0, 0, out.w, out.h); g.globalCompositeOperation = 'lighter';
  // as drawn, softened by half a texel: half the height, all of the substance
  [[0, 0], [1, 1], [1, 0], [0, 1]].forEach(function (d, i) { x.globalAlpha = 1 / (i + 1); x.drawImage(src.c, d[0], d[1]); }); x.globalAlpha = 1; x.globalCompositeOperation = 'multiply'; x.fillStyle = '#80ff80'; x.fillRect(0, 0, t.w, t.h); g.drawImage(t.c, 0, 0);
  // blue so far holds half the height; turn it over, so that adding half the surroundings gives the difference about the middle
  g.globalCompositeOperation = 'difference'; g.fillStyle = '#00007f'; g.fillRect(0, 0, out.w, out.h); g.globalCompositeOperation = 'lighter'; t.c.width = t.c.height = 1;
  // the broad parts are smooth, so they are blurred small and stretched back
  [[5, 2, '#7f0000'], [6, 4, '#000080']].forEach(function (p) {
    var d = p[1], m = sheet(kit, src.w / d, src.h / d), y = m.x; y.fillStyle = '#000'; y.fillRect(0, 0, m.w, m.h);
    tiles.forEach(function (q) {
      var X = Math.round(q[0] / d), Y = Math.round(q[1] / d), w = Math.round(q[2] / d), h = Math.round(q[3] / d), b = q[p[0]] / d, e = Math.min(w, h, Math.ceil(b * 3) + 1), n = sheet(kit, w + 2 * e, h + 2 * e), z = n.x;
      function part(sx, sy) { var f = q[4] === 'wrap' && sx; z.setTransform(sx && !f ? -1 : 1, 0, 0, sy ? -1 : 1, e + (f ? sx * w : sx > 0 ? 2 * w : 0), e + (sy > 0 ? 2 * h : 0)); z.drawImage(src.c, X * d, Y * d, w * d, h * d, 0, 0, w, h); }
      part(-1, 0); part(1, 0); part(0, -1); part(0, 1); part(0, 0);
      y.save(); y.beginPath(); y.rect(X, Y, w, h); y.clip(); y.filter = 'blur(' + b + 'px)'; y.drawImage(n.c, X - e, Y - e); y.restore(); n.c.width = n.c.height = 1;
    });
    y.globalCompositeOperation = 'multiply'; y.fillStyle = p[2]; y.fillRect(0, 0, m.w, m.h); g.imageSmoothingQuality = 'high'; g.drawImage(m.c, 0, 0, out.w, out.h); m.c.width = m.c.height = 1;
  });
  return out.c;
}
// Two bolts that leave the ring small and far off and come round past the eye, one up the left side, one down the right
function silks(c) {
  ribbon(c, [[1068, 846, 1, .1], [930, 884, 5, .4], [790, 880, 10, .9], [660, 826, 15, 1.9], [560, 730, 20, 2.9], [492, 600, 25, 3.2], [470, 450, 30, 3.6], [508, 300, 34, 4.6], [600, 170, 39, 5.7], [690, 40, 46, 6.3], [740, -110, 54, 6.5]], { face: Z.cinnabar, back: Z.ochre, folds: 9, seed: 11, sway: [.05, 1], motif: MOTIF.quatre, gap: 120, view: [.18, .42] });
  ribbon(c, [[1100, -6, 1, .1], [1250, -2, 5, .4], [1390, 34, 10, .9], [1520, 100, 15, 1.9], [1626, 200, 20, 2.9], [1698, 330, 25, 3.2], [1722, 480, 30, 3.6], [1690, 640, 34, 4.6], [1604, 780, 39, 5.7], [1530, 930, 46, 6.3], [1500, 1130, 54, 6.5]], { face: Z.malachite, back: Z.dawn, folds: 9, seed: 23, sway: [.05, 1], motif: MOTIF.quatre, gap: 120, view: [.18, .42] });
}
// The sheets do not depend on each other: with part, only that one is painted, so several workers can share the job.
var PARTS = ['Ring', 'Atlas', 'Silk', 'Lotus', 'Corner'];
function build(w, h, dpr, mode, kit, part) {
  var q = typeof kit.quality === 'number' ? kit.quality : 2, k = w < 1200 || q < 1 ? .5 : q > 2 ? 1 : .75, W = Math.round(w * (q > 2 ? 1.4 : 1)), H = Math.round(h * (q > 2 ? 1.4 : 1)), tex = {};
  var paint = PIGMENT[mode === 'dark' ? 'dark' : 'light'], stone = carved(.02), cloth = carved(.21), black = '#000', bed = '#4e004e';
  // one sheet, painted in both palettes. f draws it, cover: its coverage goes under it (true) or onto a sheet of its own
  function both(name, cw, ch, relief, f, tiles, cover, blur) {
    if (part && part !== name) return;
    var a = sheet(kit, cw, ch), b = sheet(kit, cw, ch); if (!a.x || !b.x) return; Z = paint;
    if (!cover) { a.x.fillStyle = black; a.x.fillRect(0, 0, a.w, a.h); f(a.x); tex['u' + name] = a.c; }
    else {
      f(a.x); var under = cover === true, m = under ? sheet(kit, a.w, a.h * 2) : sheet(kit, a.w, a.h), v = under ? m : sheet(kit, a.w, a.h); [m, v].forEach(function (s) { s.x.fillStyle = black; s.x.fillRect(0, 0, s.w, s.h); });
      a.x.setTransform(1, 0, 0, 1, 0, 0); split(kit, a, m, 0, 0, 0, v, { r: blur, y: under ? a.h : 0 }); tex['u' + name] = m.c; if (!under) tex[cover] = v.c; a.c.width = a.c.height = 1;
    }
    Z = relief; b.x.fillStyle = cover ? bed : black; b.x.fillRect(0, 0, b.w, b.h); b.x.save(); f(b.x); b.x.restore(); b.x.setTransform(1, 0, 0, 1, 0, 0); b.x.globalCompositeOperation = 'destination-over'; b.x.fillStyle = bed; b.x.fillRect(0, 0, b.w, b.h); tex['u' + name + 'R'] = emboss(kit, b, tiles); b.c.width = b.c.height = 1; Z = paint;
  }
  var A = [], i, n = k / .75; for (i = 0; i < 4; i++) A.push([0, i * 256 * k, 2048 * k, 256 * k, 'wrap', 5 * n, 14 * n]); for (i = 0; i < 4; i++) A.push([0, (1024 + i * 64) * k, 2048 * k, 64 * k, 'wrap', 1.6 * n, 6 * n]);
  try {
    both('Atlas', 2048 * k, 1280 * k, stone, function (c) { atlas(c, k); }, A);
    both('Corner', 2048 * k, 1024 * k, stone, function (c) { corners(c, k); }, [[0, 0, 1024 * k, 1024 * k, 'mirror', 5 * n, 13 * n], [1024 * k, 0, 1024 * k, 1024 * k, 'mirror', 5 * n, 13 * n]]);
    both('Lotus', 2048 * k, 1024 * k, stone, function (c) { lotusSheet(c, k); }, [[0, 0, 2048 * k, 1024 * k, 'mirror', 4 * n, 11 * n]], true, 6 * k);
    both('Ring', RING.w * n, RING.h * n, cloth, function (c) { ringSheet(kit, c, n); }, [[0, 0, RING.w * n, RING.h * n, 'wrap', 1.8 * n, 6 * n]], true, 9 * k);
    if (part && part !== 'Silk') return { tex: tex };
    var Y = sheet(kit, 640, 360), first = true; Y.x.fillStyle = black; Y.x.fillRect(0, 0, 640, 360); Y.x.scale(1 / 3, 1 / 3);
    both('Silk', W, H, cloth, function (c) { ribbon.map = first ? Y.x : null; first = false; c.scale(W / 1920, H / 1080); silks(c); ribbon.map = null; }, [[0, 0, W, H, 'mirror', 4.5 * H / 1080, 15 * H / 1080]], 'uVeil', 18 * H / 1080);
    Y.x.setTransform(1, 0, 0, 1, 0, 0); Y.x.filter = 'blur(3px)'; Y.x.drawImage(Y.c, 0, 0); Y.x.filter = 'none'; tex.uSway = Y.c;
  } catch (e) { ribbon.map = null; if (typeof console !== 'undefined') console.warn(String(e && e.stack || e)); }
  return { tex: tex };
}

return ctx.createLiveScene(ctx, {
  id: 'dunhuang',
  canonicalSize: { w: 1920, h: 1080 },
  framing: { minAspect: 16 / 9, maxAspect: 16 / 9, focalX: 0.4, focalY: 0.35 },
  idleMs: 50,
  fragment: singleFs, staticFragment: staticFs, liveFragment: liveFs,
  build: build, parts: PARTS
});
