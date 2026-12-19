"""Composite the generated scarecrow into the cleaned scan in memory: only the changed region (scarecrow + perched crow)
is taken from the edit; everything else stays the original painting."""
import argparse
import pathlib
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

S = pathlib.Path(__file__).resolve().parent
REPO_ROOT = S.parents[1]
TMP_DIR = REPO_ROOT / '.dev' / 'tmp' / 'vangogh'
DBG_DIR = REPO_ROOT / '.dev' / 'debug' / 'vangogh'
PATCH_BOX = (1815, 500, 2711, 1004)


def composite_scarecrow(orig_full: Image.Image, edit_path: pathlib.Path | str, *, debug: bool = False) -> Image.Image:
    x0, y0, x1, y1 = PATCH_BOX
    rgb_full = orig_full.convert('RGB')
    patch = np.asarray(rgb_full.crop(PATCH_BOX), dtype=np.float32) / 255.0
    h, w, _ = patch.shape
    ed_im = Image.open(edit_path).convert('RGB')
    best = None
    for sc in (0.98, 0.99, 1.0, 1.01, 1.02):
        ew, eh = round(w * sc), round(h * sc)
        e = np.asarray(ed_im.resize((ew, eh), Image.LANCZOS), dtype=np.float32) / 255.0
        for dy in range(-10, 11, 2):
            for dx in range(-10, 11, 2):
                oy = (eh - h) // 2 + dy
                ox = (ew - w) // 2 + dx
                if oy < 0 or ox < 0 or oy + h > eh or ox + w > ew:
                    continue
                c = e[oy:oy + h, ox:ox + w]
                fr = np.ones((h, w), bool)
                fr[int(h * 0.05):int(h * 0.8), int(w * 0.3):int(w * 0.8)] = False
                err = ((c - patch) ** 2).mean(-1)[fr].mean()
                if best is None or err < best[0]:
                    best = (err, sc, dx, dy, c)
    err, sc, dx, dy, ed = best
    print('align err %.5f sc %.2f dx %d dy %d' % (err, sc, dx, dy))
    diff = np.abs(ndi.gaussian_filter(ed, (2, 2, 0)) - ndi.gaussian_filter(patch, (2, 2, 0))).mean(-1)
    box = np.zeros((h, w), bool)
    box[int(h * 0.04):int(h * 0.80), int(w * 0.28):int(w * 0.82)] = True
    m = (diff > 0.10) & box
    m = ndi.binary_closing(m, iterations=4)
    m = ndi.binary_opening(m, iterations=2)
    lab, n = ndi.label(m)
    if n:
        sizes = ndi.sum(m, lab, range(1, n + 1))
        m = np.isin(lab, 1 + np.where(sizes > sizes.max() * 0.08)[0])
    m = ndi.binary_fill_holes(ndi.binary_dilation(m, iterations=5))
    alpha = np.clip(ndi.gaussian_filter(m.astype(np.float32), 3.0) * 1.3, 0, 1)[..., None]
    comp = patch * (1 - alpha) + ed * alpha
    if debug:
        DBG_DIR.mkdir(parents=True, exist_ok=True)
        Image.fromarray((alpha[..., 0] * 255).astype(np.uint8)).save(DBG_DIR / 'scare_mask.png')
        Image.fromarray((np.clip(comp, 0, 1) * 255 + 0.5).astype(np.uint8)).save(DBG_DIR / 'scare_comp.png')
    full = (np.asarray(rgb_full, dtype=np.float32) / 255.0).copy()
    full[y0:y1, x0:x1] = comp
    print('composited scarecrow patch, mask px', int(m.sum()))
    return Image.fromarray((np.clip(full, 0, 1) * 255 + 0.5).astype(np.uint8))


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description='Composite scarecrow patch onto crows_clean.jpg.')
    ap.add_argument('edit', help='Path to scarecrow edit JPEG (art/src/scarecrow_a_v2_1797505788537.jpg)')
    ap.add_argument('out', nargs='?', default='', help='Optional output JPEG path')
    ap.add_argument('--clean', default=str(TMP_DIR / 'crows_clean.jpg'), help='Path to crows_clean.jpg')
    ap.add_argument('--debug', action='store_true', help='Write debug mask/crop PNGs under .dev/debug/vangogh/')
    cli_args = ap.parse_args()
    orig = Image.open(cli_args.clean).convert('RGB')
    result = composite_scarecrow(orig, cli_args.edit, debug=cli_args.debug)
    if cli_args.out:
        out_p = pathlib.Path(cli_args.out)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        result.save(out_p, quality=96)
        print('saved', out_p)
