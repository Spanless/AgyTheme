"""Build the per-painting flow/mask map that drives the brush-preserving animation.

Output RGBA (image space, y down), 480x270:
  R,G : stroke-aligned flow direction * motion weight, encoded *0.5+0.5
        (structure-tensor orientation of the actual brushstrokes, sign resolved against a reference flow)
  B   : light-pulse weight (star / moon / sun halos, lit windows)
  A   : sway weight (cypress, olive trees, foliage) -- 0.5 = no sway... stored directly 0..1
"""
import sys, json, pathlib
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

S = pathlib.Path(__file__).resolve().parent
REPO_ROOT = S.parents[1]
DBG_DIR = REPO_ROOT / '.dev' / 'debug' / 'vangogh'

def poly_below(xs, ys, W, H, pts):
    """mask = 1 above (smaller y than) the polyline pts [(x,y)...] in fractions."""
    px = np.array([p[0] for p in pts]); py = np.array([p[1] for p in pts])
    line = np.interp(xs, px, py)
    return (ys < line).astype(np.float32), line

def build(cfg, img_path, out_path, W=480, H=270, aw=1280, debug=False):
    im = Image.open(img_path).convert('RGB')
    ah = round(aw * im.height / im.width)
    a = np.asarray(im.resize((aw, ah), Image.LANCZOS), dtype=np.float32) / 255.0
    L = a[..., 0] * 0.3 + a[..., 1] * 0.59 + a[..., 2] * 0.11
    gx = ndi.sobel(L, axis=1); gy = ndi.sobel(L, axis=0)
    sig = cfg.get('tensorSigma', 5.0)
    Jxx = ndi.gaussian_filter(gx * gx, sig); Jyy = ndi.gaussian_filter(gy * gy, sig); Jxy = ndi.gaussian_filter(gx * gy, sig)
    th = 0.5 * np.arctan2(2 * Jxy, Jxx - Jyy) + np.pi / 2       # stroke direction (perpendicular to gradient)
    tr = Jxx + Jyy; det = np.sqrt((Jxx - Jyy) ** 2 + 4 * Jxy ** 2)
    coh = np.clip(det / (tr + 1e-6), 0, 1)
    ox, oy = np.cos(th), np.sin(th)
    yy, xx = np.mgrid[0:ah, 0:aw].astype(np.float32)
    xs = xx / aw; ys = yy / ah                                    # fractions, y down
    asp = aw / ah
    # reference flow: base + vortices (cw / ccw in image space, y down)
    rx = np.full_like(xs, cfg['base'][0]); ry = np.full_like(xs, cfg['base'][1])
    for v in cfg['vortices']:
        cx, cy, rad, sgn = v
        dx = (xs - cx) * asp; dy = ys - cy
        r2 = dx * dx + dy * dy
        w = np.exp(-r2 / (2 * rad * rad)) * 2.2
        tx, ty = (-dy, dx) if sgn > 0 else (dy, -dx)
        n = np.sqrt(tx * tx + ty * ty) + 1e-6
        rx += w * tx / n; ry += w * ty / n
    rn = np.sqrt(rx * rx + ry * ry) + 1e-6
    ux, uy = rx / rn, ry / rn
    cosang = ox * ux + oy * uy
    sgn = np.sign(cosang); sgn[sgn == 0] = 1
    vx = ox * sgn; vy = oy * sgn
    # follow the strokes only where they are coherent AND roughly agree with the wind/vortex reference;
    # elsewhere fall back to the reference -> no sign flips, no stagnation seams, a continuous wind field
    k = np.clip((coh - 0.08) / 0.35, 0, 1)
    agree = np.clip((np.abs(cosang) - 0.35) / 0.40, 0, 1)
    k = k * agree * agree * (3 - 2 * agree)
    vx = vx * k + ux * (1 - k)
    vy = vy * k + uy * (1 - k)
    # motion mask
    sky, line = poly_below(xs[0], ys, aw, ah, cfg['skyLine'])
    sky = ndi.gaussian_filter(sky, 6)
    motion = sky * 1.0 + (1 - sky) * cfg.get('groundMotion', 0.0)
    # sway mask: dark foliage inside polygons
    sway = np.zeros_like(L)
    for box in cfg.get('sway', []):
        x0, y0, x1, y1, lmax, amt = box
        inb = (xs >= x0) & (xs <= x1) & (ys >= y0) & (ys <= y1)
        dark = (L < lmax) & inb
        dark = ndi.binary_closing(dark, iterations=3)
        dark = ndi.binary_opening(dark, iterations=2)
        lab, n = ndi.label(dark)
        if n:
            sizes = ndi.sum(dark, lab, range(1, n + 1))
            keep = np.isin(lab, 1 + np.where(sizes > sizes.max() * 0.15)[0])
            prof = np.clip((y1 - ys) / (y1 - y0), 0, 1) ** 1.3
            sway = np.maximum(sway, ndi.gaussian_filter(keep.astype(np.float32), 4) * amt * (0.15 + 0.85 * prof))
    for box in cfg.get('swayRegion', []):                       # whole-region sway (e.g. sunflower field)
        x0, y0, x1, y1, amt, profile = box
        reg = ((xs >= x0) & (xs <= x1) & (ys >= y0) & (ys <= y1)).astype(np.float32)
        reg = ndi.gaussian_filter(reg, 10) * amt
        if profile == 'bottom':
            prof = 0.35 + 0.65 * np.clip((ys - y0) / (y1 - y0), 0, 1)
        else:
            prof = 0.15 + 0.85 * np.clip((y1 - ys) / (y1 - y0), 0, 1) ** 1.3
        sway = np.maximum(sway, reg * prof)
    motion = motion * (1 - np.clip(sway * 3.0, 0, 1))
    # light pulse mask
    lp = np.zeros_like(L)
    for s in cfg.get('lights', []):
        cx, cy, rad = s
        d = np.sqrt(((xs - cx) * asp) ** 2 + (ys - cy) ** 2)
        lp = np.maximum(lp, np.clip(1 - d / rad, 0, 1) ** 0.7)
    if 'windows' in cfg:
        x0, y0, x1, y1 = cfg['windows']
        inb = (xs >= x0) & (xs <= x1) & (ys >= y0) & (ys <= y1)
        warm = (a[..., 0] > 0.62) & (a[..., 1] > 0.52) & (a[..., 2] < 0.42) & ((a[..., 0] - a[..., 2]) > 0.32) & inb
        lp = np.maximum(lp, ndi.gaussian_filter(warm.astype(np.float32), 1.5) * 3.0)
    lp = np.clip(lp, 0, 1)
    # keep the moon / star / sun bodies still: only their halos turn (advecting a crescent would ghost its shape)
    core = np.zeros_like(L)
    for s in cfg.get('lights', []):
        cx, cy, rad = s
        d = np.sqrt(((xs - cx) * asp) ** 2 + (ys - cy) ** 2)
        core = np.maximum(core, np.clip((rad * 0.55 - d) / (rad * 0.25), 0, 1))
    motion = motion * (1 - core)
    vx *= motion; vy *= motion
    vx = ndi.gaussian_filter(vx, 2.5); vy = ndi.gaussian_filter(vy, 2.5)
    mag = np.sqrt(vx * vx + vy * vy)
    sc = np.where(mag > 1, 1 / mag, 1)
    vx *= sc; vy *= sc
    rgba = np.stack([vx * 0.5 + 0.5, vy * 0.5 + 0.5, lp, np.clip(sway, 0, 1)], -1)
    u8 = (np.clip(rgba, 0, 1) * 255 + 0.5).astype(np.uint8)
    # resize channels independently: Pillow premultiplies RGBA on resize, which zeroes RGB wherever sway (alpha) == 0
    chans = [Image.fromarray(u8[..., i], 'L').resize((W, H), Image.LANCZOS) for i in range(4)]
    out_p = pathlib.Path(out_path)
    out_p.parent.mkdir(parents=True, exist_ok=True)
    out = Image.merge('RGBA', chans)
    out.save(out_p, 'WEBP', lossless=True, method=6, exact=True)   # exact: keep RGB where alpha == 0
    if debug:
        DBG_DIR.mkdir(parents=True, exist_ok=True)
        dbg = np.stack([vx * 0.5 + 0.5, vy * 0.5 + 0.5, np.maximum(lp, sway)], -1)
        Image.fromarray((np.clip(dbg, 0, 1) * 255).astype(np.uint8)).resize((W * 2, H * 2)).save(DBG_DIR / f'{out_p.stem}_dbg.png')
    print('flow map', out_p, out_p.stat().st_size // 1024, 'KB')

if __name__ == '__main__':
    dbg_flag = '--debug' in sys.argv[4:]
    cfg = json.loads(pathlib.Path(sys.argv[1]).read_text(encoding='utf-8'))
    build(cfg, sys.argv[2], sys.argv[3], debug=dbg_flag)
