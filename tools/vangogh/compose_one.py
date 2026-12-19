"""Single-pass frame extension: ONE coherent outpaint around the original scan (no stacked rings).
usage: python compose_one.py dark|light <outpaint.jpg> [scarecrow.jpg] [--work-dir <dir>]
dark : crops art/starry_3840.jpg (64, 24, 3768, 3009) in memory -> .dev/tmp/vangogh/starry_wide.jpg + flow_dark.json
light: composites scarecrow into .dev/tmp/vangogh/crows_clean.jpg in memory -> .dev/tmp/vangogh/crows_one.jpg + flow_light.json
Prints the engine `frame` (maps the old coordinate space used by MODES vortices / stars / crows into the new canvas)."""
import argparse
import json
import pathlib
import numpy as np
from PIL import Image

from composite_scarecrow import composite_scarecrow

S = pathlib.Path(__file__).resolve().parent
REPO_ROOT = S.parents[1]
A = S / 'art'
DEFAULT_WORK = REPO_ROOT / '.dev' / 'tmp' / 'vangogh'
STARRY_TRIM_BOX = (64, 24, 3768, 3009)
DEFAULT_SCARECROW = A / 'src' / 'scarecrow_a_v2_1797505788537.jpg'
W, H = 2560, 1440


def main() -> None:
    ap = argparse.ArgumentParser(description='Single-pass 16:9 frame extension into .dev/tmp/vangogh/.')
    ap.add_argument('mode', choices=('dark', 'light'))
    ap.add_argument('outpaint', help='Path to 16:9 outpaint JPEG')
    ap.add_argument('scarecrow', nargs='?', default=str(DEFAULT_SCARECROW), help='Optional scarecrow patch JPEG')
    ap.add_argument('--work-dir', default=str(DEFAULT_WORK), help='Scratch directory for generated intermediates')
    args = ap.parse_args()

    mode, outp = args.mode, args.outpaint
    scarecrow_src = pathlib.Path(args.scarecrow)
    work_dir = pathlib.Path(args.work_dir)
    work_dir.mkdir(parents=True, exist_ok=True)
    k = W / 1344
    if mode == 'dark':
        orig = Image.open(A / 'starry_3840.jpg').convert('RGB').crop(STARRY_TRIM_BOX)
        rect = (336, 107, 671, 541)
    else:
        clean_im = Image.open(work_dir / 'crows_clean.jpg').convert('RGB')
        orig = composite_scarecrow(clean_im, scarecrow_src)
        rect = (141, 124, 1062, 505)

    base_im = Image.open(outp).convert('RGB').resize((W, H), Image.LANCZOS)
    base = np.asarray(base_im, dtype=np.float32) / 255.0
    RX, RY, RW, RH = [v * k for v in rect]
    rw, rh = round(RW), round(RH)
    o = np.asarray(orig.resize((rw, rh), Image.LANCZOS), dtype=np.float32) / 255.0
    g = lambda z: z @ np.array([0.3, 0.59, 0.11], dtype=np.float32)
    og = g(o)[::4, ::4]
    og = (og - og.mean()) / (og.std() + 1e-6)
    best = None
    for dy in range(-12, 13, 2):
        for dx in range(-12, 13, 2):
            x0, y0 = round(RX) + dx, round(RY) + dy
            if x0 < 0 or y0 < 0 or x0 + rw > W or y0 + rh > H:
                continue
            b = g(base[y0:y0 + rh, x0:x0 + rw])[::4, ::4]
            b = (b - b.mean()) / (b.std() + 1e-6)
            s = float((b * og).mean())
            if best is None or s > best[0]:
                best = (s, x0, y0)
    s, x0, y0 = best
    print('placement score %.3f at (%d, %d) size %dx%d' % (s, x0, y0, rw, rh))

    ov = base[y0:y0 + rh, x0:x0 + rw]
    for c in range(3):
        m_o, s_o, m_b, s_b = o[..., c].mean(), o[..., c].std(), ov[..., c].mean(), ov[..., c].std()
        base[..., c] = base[..., c] * 0.4 + ((base[..., c] - m_b) / (s_b + 1e-6) * s_o + m_o) * 0.6
    fe = 56
    yy = np.minimum(np.arange(rh), np.arange(rh)[::-1])[:, None]
    xx = np.minimum(np.arange(rw), np.arange(rw)[::-1])[None, :]
    al = np.clip(np.minimum(yy, xx) / fe, 0, 1)
    al = (al * al * (3 - 2 * al))[..., None]
    base[y0:y0 + rh, x0:x0 + rw] = base[y0:y0 + rh, x0:x0 + rw] * (1 - al) + o * al
    out = work_dir / ('starry_wide.jpg' if mode == 'dark' else 'crows_one.jpg')
    Image.fromarray((np.clip(base, 0, 1) * 255 + 0.5).astype(np.uint8)).save(out, quality=96)

    if mode == 'dark':
        def fwd(x, y):
            U = (x * 2560 - 371) / 1817
            V = y
            Ut = (U * 3840 - 64) / 3704
            Vt = (V * 3041 - 24) / 2985
            return (x0 + Ut * rw) / W, (y0 + Vt * rh) / H

        rs = (3041 / 2985) * rh / H
        src_cfg, dst_cfg = A / 'flow_dark_src.json', work_dir / 'flow_dark.json'
    else:
        def fwd(x, y):
            U = x
            V = (y * 1971 - 152) / 1669
            return (x0 + U * rw) / W, (y0 + V * rh) / H

        rs = (1971 / 1669) * rh / H
        src_cfg, dst_cfg = A / 'flow_light_pb1.json', work_dir / 'flow_light.json'

    fx0, fy0 = fwd(0.0, 0.0)
    fx1, fy1 = fwd(1.0, 1.0)
    frame = (fx0, fy0, fx1 - fx0, fy1 - fy0)
    cfg = json.loads(src_cfg.read_text(encoding='utf-8'))
    mx = lambda x: 0.0 if x <= 0.001 else (1.0 if x >= 0.999 else fwd(x, 0)[0])
    my = lambda y: 0.0 if y <= 0.001 else (1.0 if y >= 0.999 else fwd(0, y)[1])
    cfg['vortices'] = [[*fwd(v[0], v[1]), v[2] * rs, v[3]] for v in cfg['vortices']]
    sl = cfg['skyLine']
    pts = [list(fwd(p[0], p[1])) for p in sl]
    cfg['skyLine'] = [[0.0, pts[0][1]]] + pts + [[1.0, pts[-1][1]]]
    cfg['sway'] = [[mx(b[0]), my(b[1]), mx(b[2]), my(b[3]), b[4], b[5]] for b in cfg.get('sway', [])]
    cfg['swayRegion'] = [[mx(b[0]), my(b[1]), mx(b[2]), my(b[3]), b[4], b[5]] for b in cfg.get('swayRegion', [])]
    if mode == 'light':
        cfg['swayRegion'] = [[0.0, my(0.398), 1.0, 0.86, 0.85, 'top']]
    cfg['lights'] = [[*fwd(l[0], l[1]), l[2] * rs] for l in cfg.get('lights', [])]
    if 'windows' in cfg:
        w = cfg['windows']
        cfg['windows'] = [mx(w[0]), my(w[1]), mx(w[2]), my(w[3])]
    dst_cfg.write_text(json.dumps(cfg, indent=1) + '\n', encoding='utf-8', newline='\n')
    print('saved', out.name, 'and', dst_cfg.name)
    print('ENGINE frame: [%.6f, %.6f, %.6f, %.6f]' % frame)


if __name__ == '__main__':
    main()
