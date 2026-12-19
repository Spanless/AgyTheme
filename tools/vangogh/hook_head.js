// 梵高 (vangogh) — Built-in Autonomous Live WebGL2 Living Painting Engine
// Light: 《麦田群鸦》 (Wheatfield with Crows, Auvers 1890) — lifted sky, lonely scarecrow, brush-painted living crows, wind-driven wheat & sky.
// Dark:  《星月夜》 (The Starry Night, Saint-Rémy 1889) — widened night sky, swirling directional pigment advection, magnified stars & breathing village windows.
// Pure autonomous motion (zero mouse-spotlight brightening, zero bloom).

var STRIP_W = 640;
var STRIP_H = 14;
var STRIP_DPR = 2;

var rootEl = (ctx && ctx.root) || (typeof document !== 'undefined' ? document.documentElement : null);
var doc = (rootEl && rootEl.ownerDocument) || (typeof document !== 'undefined' ? document : null);
var win = (doc && doc.defaultView) || (typeof window !== 'undefined' ? window : null);
var toBlobUrl =
  ctx && typeof ctx.blobUrl === 'function'
    ? ctx.blobUrl
    : typeof agBlobUrl === 'function'
      ? agBlobUrl
      : null;

var STORE_KEY = '__agVanGoghStrips';
var stripStore = win ? (win[STORE_KEY] = win[STORE_KEY] || Object.create(null)) : Object.create(null);
if (ctx && typeof ctx.registerDisposer === 'function') {
  ctx.registerDisposer('vangogh-strips', function (helpers) {
    var st = win && win[STORE_KEY];
    if (st && typeof st === 'object' && helpers && typeof helpers.revoke === 'function') {
      for (var k in st) {
        if (Object.prototype.hasOwnProperty.call(st, k)) helpers.revoke(st[k]);
      }
    }
    if (win) win[STORE_KEY] = null;
  });
}

var appliedStripMode = '';
var stripPending = Object.create(null);
var stripBakeSeq = 0;
var currentStripMode = ctx && (ctx.mode === 'dark' || ctx.mode === 'light') ? ctx.mode : '';
var stripMounted = false;

var STRIP_PIGMENTS = {
  light: [
    [118, 0.34, 0.44],
    [47, 0.86, 0.62],
    [43, 0.88, 0.56],
    [32, 0.80, 0.48],
    [22, 0.78, 0.38],
    [48, 0.86, 0.68]
  ],
  dark: [
    [222, 0.66, 0.28],
    [214, 0.64, 0.40],
    [194, 0.52, 0.44],
    [45, 0.86, 0.58],
    [34, 0.82, 0.54],
    [220, 0.58, 0.32]
  ]
};

function mulberry32(seed) {
  var a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    var t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function hsla(h, s, l, a) {
  return 'hsla(' + (((h % 360) + 360) % 360).toFixed(1) + ',' +
    (clamp(s, 0, 1) * 100).toFixed(1) + '%,' +
    (clamp(l, 0, 1) * 100).toFixed(1) + '%,' + a.toFixed(3) + ')';
}

function paintStripBristle(g, rnd, u, x, y, ang, len, wid, col, alpha, lift) {
  var nb = Math.max(6, Math.round(wid / (0.44 * u)));
  var ca = Math.cos(ang), sa = Math.sin(ang), nx = -sa, ny = ca;
  var curv = (rnd() - 0.5) * 0.28;
  var H0 = col.h + (rnd() - 0.5) * 8;
  var S0 = col.s + (rnd() - 0.5) * 0.06;
  var L0 = col.l + (rnd() - 0.5) * 0.05 + lift;
  var K = 4;
  var segs = [[], [], [], []];
  for (var bi = 0; bi < nb; bi++) {
    var t = (bi / (nb - 1) - 0.5) * wid + (rnd() - 0.5) * (wid / nb) * 0.5;
    var edge = Math.abs(bi / (nb - 1) - 0.5) * 2;
    var l0 = rnd() * 0.14 * len;
    var l1 = len * (0.64 + rnd() * 0.36) * (1 - edge * 0.18);
    for (var k = 0; k < K; k++) {
      var q = k / K;
      if (k > 1 && rnd() < 0.22 * q) continue;
      var dst = segs[k];
      for (var m = 0; m <= 3; m++) {
        var s = l0 + (l1 - l0) * (q + (1 / K) * m / 3 * 1.05);
        var r = s / len;
        var bend = curv * r * r * len;
        dst.push(x + ca * s + nx * (t + bend), y + sa * s + ny * (t + bend));
      }
    }
  }
  g.lineWidth = (wid / nb) * 1.36;
  for (var k = 0; k < K; k++) {
    var arr = segs[k];
    if (!arr.length) continue;
    g.strokeStyle = hsla(H0 + (k - 1.5) * 1.1, S0, L0 + (k === 0 ? 0.03 : k === 3 ? -0.03 : 0), alpha * (1 - k * 0.12));
    g.beginPath();
    for (var i = 0; i < arr.length; i += 8) {
      g.moveTo(arr[i], arr[i + 1]);
      g.lineTo(arr[i + 2], arr[i + 3]);
      g.lineTo(arr[i + 4], arr[i + 5]);
      g.lineTo(arr[i + 6], arr[i + 7]);
    }
    g.stroke();
  }
}

function applyCrestStrip(url, mode) {
  if (!url) {
    clearCrestStrip();
    return;
  }
  if (appliedStripMode === mode) return;
  var resolved = typeof toBlobUrl === 'function' ? toBlobUrl(url, win) : url;
  if (ctx && typeof ctx.setVar === 'function') {
    ctx.setVar('--theme-crest-strip', 'url("' + resolved + '")');
  } else if (rootEl && rootEl.style && typeof rootEl.style.setProperty === 'function') {
    rootEl.style.setProperty('--theme-crest-strip', 'url("' + resolved + '")');
  }
  appliedStripMode = mode;
}

function resolveCurrentMode() {
  if (currentStripMode === 'dark' || currentStripMode === 'light') return currentStripMode;
  if (rootEl && typeof rootEl.getAttribute === 'function') {
    var attrMode = rootEl.getAttribute('data-ag-theme-mode');
    if (attrMode === 'dark' || attrMode === 'light') return attrMode;
  }
  return 'light';
}

function clearCrestStrip() {
  stripMounted = false;
  appliedStripMode = '';
  stripPending = Object.create(null);
  if (ctx && typeof ctx.removeVar === 'function') {
    ctx.removeVar('--theme-crest-strip');
  } else if (rootEl && rootEl.style && typeof rootEl.style.removeProperty === 'function') {
    rootEl.style.removeProperty('--theme-crest-strip');
  }
}

function ensureCrestStrip(mode) {
  var targetMode = mode === 'dark' ? 'dark' : 'light';
  currentStripMode = targetMode;
  var cached = stripStore[targetMode];
  if (cached) {
    applyCrestStrip(cached, targetMode);
    return;
  }
  if (stripPending[targetMode]) return;
  var token = ++stripBakeSeq;
  stripPending[targetMode] = token;
  bakeStripAsync(targetMode, function (url, bakedMode) {
    if (stripPending[targetMode] === token) delete stripPending[targetMode];
    if (!url || bakedMode !== targetMode) return;
    if (win && win[STORE_KEY] !== stripStore) {
      if (url.indexOf('blob:') === 0 && win.URL && typeof win.URL.revokeObjectURL === 'function') {
        try { win.URL.revokeObjectURL(url); } catch (e) {}
      }
      return;
    }
    stripStore[targetMode] = url;
    var st = scene && typeof scene.getStatus === 'function' ? scene.getStatus() : null;
    var mounted = st ? Boolean(st.mounted) : Boolean(rootEl && rootEl.getAttribute('data-ag-theme') === 'vangogh');
    if (stripMounted && mounted && resolveCurrentMode() === targetMode) {
      applyCrestStrip(url, targetMode);
    }
  });
}

function bakeStripAsync(themeMode, done) {
  var modeKey = themeMode === 'dark' ? 'dark' : 'light';
  if (!doc || typeof doc.createElement !== 'function') { done('', modeKey); return; }
  var canvas = doc.createElement('canvas');
  if (!canvas || typeof canvas.getContext !== 'function') { done('', modeKey); return; }
  var g = canvas.getContext('2d');
  if (!g) { done('', modeKey); return; }
  canvas.width = STRIP_W * STRIP_DPR;
  canvas.height = STRIP_H * STRIP_DPR;
  g.setTransform(STRIP_DPR, 0, 0, STRIP_DPR, 0, 0);
  g.lineCap = 'round';
  g.lineJoin = 'round';

  var isDark = modeKey === 'dark';
  var pigments = isDark ? STRIP_PIGMENTS.dark : STRIP_PIGMENTS.light;
  var rand = mulberry32(isDark ? 0x18890619 : 0x18880824);
  var n = pigments.length;
  var ground = g.createLinearGradient(0, 0, STRIP_W, 0);
  for (var k = 0; k < n; k++) {
    var gp = pigments[k];
    ground.addColorStop((k + 0.5) / n, hsla(gp[0], gp[1] * 0.9, gp[2] - 0.05, 1));
  }
  g.fillStyle = ground;
  g.fillRect(0, 0, STRIP_W, STRIP_H);

  function pigAt(t) {
    var p = pigments[clamp(Math.floor(t * n), 0, n - 1)];
    return { h: p[0], s: p[1], l: p[2] };
  }
  for (var i = 0; i < 84; i++) {
    var t = i / 83;
    paintStripBristle(g, rand, 1.35, -12 + t * (STRIP_W + 18), STRIP_H * (0.28 + rand() * 0.44),
      (rand() - 0.5) * 0.16, 20 + rand() * 22, 7.5 + rand() * 5, pigAt(clamp(t + (rand() - 0.5) * 0.06, 0, 0.999)), 0.96, 0);
  }
  for (var j = 0; j < 44; j++) {
    var u = rand();
    paintStripBristle(g, rand, 1.35, u * STRIP_W - 6, STRIP_H * (0.2 + rand() * 0.6),
      (rand() - 0.5) * 0.18, 10 + rand() * 12, 3.6 + rand() * 2.5, pigAt(clamp(u + (rand() - 0.5) * 0.05, 0, 0.999)), 0.98, 0.08);
  }

  function finish(url) {
    try { canvas.width = 0; canvas.height = 0; } catch (e) {}
    done(url, modeKey);
  }
  try {
    if (typeof canvas.toBlob === 'function' && win && win.URL && typeof win.URL.createObjectURL === 'function') {
      canvas.toBlob(function (blob) {
        if (blob && blob.size > 0) {
          try { finish(win.URL.createObjectURL(blob)); return; } catch (e) {}
        }
        try { finish(typeof canvas.toDataURL === 'function' ? canvas.toDataURL('image/png') || '' : ''); } catch (e) { finish(''); }
      }, 'image/png');
      return;
    }
    finish(typeof canvas.toDataURL === 'function' ? canvas.toDataURL('image/png') || '' : '');
  } catch (e) {
    finish('');
  }
}
