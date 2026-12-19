import argparse
import pathlib

S = pathlib.Path(__file__).resolve().parent
REPO_ROOT = S.parents[1]
TMP_DIR = REPO_ROOT / '.dev' / 'tmp' / 'vangogh'
DEFAULT_HOOK = REPO_ROOT / 'packs' / 'vangogh' / 'hook.js'

ap = argparse.ArgumentParser(description='Assemble packs/vangogh/hook.js and optional standalone preview.')
ap.add_argument('--assets', default=str(TMP_DIR / 'vg_assets.js'), help='Path to generated vg_assets.js (falls back to existing VG_ASSETS in hook.js)')
ap.add_argument('--out', default=str(DEFAULT_HOOK), help='Output hook.js path')
ap.add_argument('--preview', default='', help='Optional path to write standalone preview HTML (e.g. .dev/debug/vangogh/preview.html)')
args = ap.parse_args()

HOOK = pathlib.Path(args.out)
MAX_HOOK_BYTES = 2 * 1024 * 1024


def _load_assets_block(assets_arg: str, hook_path: pathlib.Path) -> str:
    candidate = pathlib.Path(assets_arg)
    if candidate.is_file():
        return candidate.read_text(encoding='utf-8').replace('\r\n', '\n').strip() + '\n'
    fallback_hook = hook_path if hook_path.is_file() else DEFAULT_HOOK
    if not fallback_hook.is_file():
        raise SystemExit(f'Missing {candidate} and no existing {fallback_hook} to extract VG_ASSETS from.')
    existing = fallback_hook.read_text(encoding='utf-8').replace('\r\n', '\n')
    start_marker = '// Embedded artwork'
    if start_marker not in existing:
        start_marker = 'var VG_ASSETS ='
    end_marker = '// ---- Living Painting engine:'
    if start_marker not in existing or end_marker not in existing:
        raise SystemExit(f'Could not locate embedded VG_ASSETS block in {fallback_hook}')
    start_idx = existing.index(start_marker)
    end_idx = existing.index(end_marker, start_idx)
    return existing[start_idx:end_idx].strip() + '\n'


# ---- 1. assemble hook.js: crest-strip head + embedded assets + painting engine ----
head = (S / 'hook_head.js').read_text(encoding='utf-8').replace('\r\n', '\n')
assets = _load_assets_block(args.assets, HOOK)
engine = (S / 'painting_engine.js').read_text(encoding='utf-8').replace('\r\n', '\n')
hook = head.rstrip() + '\n\n' + assets + '\n' + engine.lstrip('\n')
hook_bytes = hook.encode('utf-8')
if len(hook_bytes) >= MAX_HOOK_BYTES:
    raise SystemExit(f'hook.js size {len(hook_bytes)} bytes exceeds 2 MiB target budget ({MAX_HOOK_BYTES} bytes)')
HOOK.write_text(hook, encoding='utf-8', newline='\n')
print('hook.js', len(hook_bytes) // 1024, 'KB')

if not args.preview:
    raise SystemExit(0)

# ---- 2. preview page (no eval: the hook body is inlined as a real function -> CSP-safe) ----
gl_src = (REPO_ROOT / 'core' / 'runtime' / '23-live-scene-gl.js').read_text(encoding='utf-8')
engine_consts = gl_src[gl_src.index('const PACK_VS'):gl_src.index('const PACK_FS')]
html = r'''<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>梵高 · 活的油画</title>
<style>
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:#0b1020;color:#dfe6f2;font:13px/1.5 -apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
#vg-root{padding:14px;display:flex;flex-direction:column;gap:10px}
.bar{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.ttl{font-size:15px;font-weight:600}
.sub{opacity:.62;font-size:12px}
.seg{display:inline-flex;background:rgba(255,255,255,.06);border-radius:9px;padding:3px;gap:2px}
.seg button{all:unset;cursor:pointer;padding:4px 11px;border-radius:7px;font-size:12px;opacity:.7}
.seg button[aria-pressed="true"]{background:rgba(242,214,92,.16);color:#f5dc7a;opacity:1}
.stage{position:relative;width:100%;aspect-ratio:16/9;border-radius:12px;overflow:hidden;background:#091434}
.stage canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.ov{position:absolute;inset:0;pointer-events:none;opacity:0;transition:opacity .35s}
.ov.on{opacity:1}
.ov .side{position:absolute;left:0;top:0;bottom:0;width:11.7%;background:rgba(10,16,30,.80)}
.ov .greet{position:absolute;left:55%;top:31%;transform:translate(-50%,-50%);font-size:clamp(11px,1.9vw,19px);color:#f3f5fa;white-space:nowrap;text-shadow:0 2px 22px rgba(4,8,18,.85)}
.ov .input{position:absolute;left:55%;bottom:3.5%;transform:translateX(-50%);width:46%;height:13%;border-radius:12px;background:rgba(14,20,36,.86)}
.light .ov .greet{color:#2a2418;text-shadow:0 1px 16px rgba(255,250,236,.9)}
.light .ov .side{background:rgba(250,246,234,.82)}
.light .ov .input{background:rgba(252,249,240,.88)}
.meta{font-size:11.5px;opacity:.6}
</style></head>
<body><div id="vg-root">
  <div class="bar">
    <div><div class="ttl">梵高 <span class="sub">活的油画 — 实时 WebGL2</span></div>
    <div class="sub">画面就是原作本身的笔触：颜料沿每一笔的方向像风一样持续流动，漩涡旋转、麦浪与柏树随风、活乌鸦在风中振翅滑翔。</div></div>
    <div style="display:flex;gap:8px">
      <div class="seg"><button id="m-dark" aria-pressed="true">星月夜</button><button id="m-light" aria-pressed="false">麦田群鸦</button></div>
      <div class="seg"><button id="v-art" aria-pressed="true">纯画布</button><button id="v-ui" aria-pressed="false">叠加 UI</button></div>
    </div>
  </div>
  <div class="stage" id="stage"><canvas id="cv"></canvas>
    <div class="ov" id="ov"><div class="side"></div><div class="greet">欢迎回来，今天想创作什么？</div><div class="input"></div></div>
  </div>
  <div class="meta" id="meta">正在解码画作…</div>
</div>
<script>
function vgHookFactory(ctx) {
''' + hook + r'''
}
</script>
<script>
(function(){
'use strict';
''' + engine_consts + r'''
const meta = document.getElementById('meta');
const errors = [];
let spec = null;
const noop = function(){};
const mockCtx = { mode: 'dark', root: document.documentElement, setVar: noop, removeVar: noop, registerDisposer: noop,
  blobUrl: function(u){ return u; }, createLiveScene: function(_c, s){ spec = s; return { mount: noop, update: noop, unmount: noop, getStatus: function(){ return { mounted: true }; } }; } };
let inst = null;
try { inst = vgHookFactory(mockCtx); inst.mount(); } catch (e) { errors.push('hook: ' + e.message); }
const cv = document.getElementById('cv');
const gl = cv.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: true });
const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,3,-1,-1,3]), gl.STATIC_DRAW);
gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
function sh(t, s){ const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; }
function link(vs, fs){ const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); return p; }
function upload(src){ const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); return t; }
const scenes = {};
function prepare(mode){
  if (scenes[mode]) return scenes[mode];
  const built = spec.build(1920, 1080, 1, mode, null);
  const tex = {}; for (const k in built.tex) tex[k] = upload(built.tex[k]);
  const prog = link(VS, HEAD + spec.fragment(mode, 2));
  return (scenes[mode] = { mode, tex, uni: built.uni || {}, prog });
}
function draw(s, t){
  const w = cv.width, h = cv.height; gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h); gl.useProgram(s.prog);
  const U = (n) => gl.getUniformLocation(s.prog, n);
  gl.uniform4f(U('uView'), 0, 0, 1, 1); gl.uniform2f(U('uRes'), w, h); gl.uniform1f(U('uTime'), t); gl.uniform1f(U('uDpr'), 1); gl.uniform2f(U('uMouse'), 0.5, 0.5); gl.uniform1f(U('uAct'), 0); gl.uniform1f(U('uDark'), s.mode === 'dark' ? 1 : 0); gl.uniform1f(U('uQuality'), 2);
  for (const k in s.uni) { const l = U(k); if (l) gl.uniform1f(l, s.uni[k]); }
  let unit = 0; for (const k in s.tex) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, s.tex[k]); gl.uniform1i(U(k), unit++); }
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}
let mode = /m=light/.test(location.search) ? 'light' : 'dark';
let cur = null;
function sizeCanvas(){ const r = cv.getBoundingClientRect(); const dpr = Math.min(2, window.devicePixelRatio || 1); const w = Math.max(320, Math.min(2560, Math.round(r.width * dpr))); const h = Math.round(w * 9 / 16); if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; } }
function activate(m){ mode = m; document.getElementById('stage').classList.toggle('light', m === 'light');
  document.getElementById('m-dark').setAttribute('aria-pressed', m === 'dark'); document.getElementById('m-light').setAttribute('aria-pressed', m === 'light');
  if (!spec) return; try { cur = prepare(m); } catch (e) { errors.push(m + ': ' + e.message); cur = null; }
  meta.textContent = errors.length ? ('错误: ' + errors.join(' | ')) : ('WebGL2 · 原作笔触 + 笔触方向流场 · 画布 ' + cv.width + '×' + cv.height + ' · 交互：无（纯自主运动）');
  window.__VG_PREVIEW_STATUS = { ready: true, errors: errors.slice(), mode: m }; }
document.getElementById('m-dark').onclick = () => activate('dark');
document.getElementById('m-light').onclick = () => activate('light');
const ov = document.getElementById('ov');
document.getElementById('v-art').onclick = () => { ov.classList.remove('on'); document.getElementById('v-art').setAttribute('aria-pressed', true); document.getElementById('v-ui').setAttribute('aria-pressed', false); };
document.getElementById('v-ui').onclick = () => { ov.classList.add('on'); document.getElementById('v-ui').setAttribute('aria-pressed', true); document.getElementById('v-art').setAttribute('aria-pressed', false); };
if (/ui=1/.test(location.search)) document.getElementById('v-ui').onclick();
const T0 = +((location.search.match(/t=([\d.]+)/) || [])[1] || 18);
const t0 = performance.now(); let last = 0;
function loop(now){
  if (!cur && spec) activate(mode);
  if (!spec && inst) { const st = inst.getStatus(); meta.textContent = (st.state === 'failed' ? '画作解码失败：' + st.error : '正在解码画作…'); window.__VG_PREVIEW_STATUS = { ready: false, status: st }; }
  if (!document.hidden && now - last > 32) { last = now; sizeCanvas(); if (cur) { try { draw(cur, T0 + (now - t0) / 1000); } catch (e) { errors.push(e.message); cur = null; } } }
  if (cur && /snap=1/.test(location.search) && !document.getElementById('snap')) { draw(cur, T0); const ta = document.createElement('textarea'); ta.id = 'snap'; ta.style.display = 'none'; ta.textContent = cv.toDataURL('image/png'); document.body.appendChild(ta); }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
})();
</script></body></html>'''
preview_path = pathlib.Path(args.preview)
preview_path.parent.mkdir(parents=True, exist_ok=True)
preview_path.write_text(html, encoding='utf-8', newline='\n')
print('preview', len(html) // 1024, 'KB')
