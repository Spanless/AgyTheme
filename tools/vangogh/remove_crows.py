"""Remove the painted crows from Wheatfield with Crows (they become animated brush crows in the shader).
Automatic clone-stamp: each crow blob is replaced by a nearby crow-free patch of the same painting, chosen to match
the blob's surrounding ring, pasted with a feathered edge. Every filled pixel is still Van Gogh's own stroke."""
import argparse, pathlib
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

S = pathlib.Path(__file__).resolve().parent
REPO_ROOT = S.parents[1]
TMP_DIR = REPO_ROOT / '.dev' / 'tmp' / 'vangogh'
DBG_DIR = REPO_ROOT / '.dev' / 'debug' / 'vangogh'
ap = argparse.ArgumentParser(description='Clone-stamp painted crows out of Wheatfield with Crows.')
ap.add_argument('src', nargs='?', default=str(S / 'art' / 'crows_gap.jpg'), help='Input scan JPEG (art/crows_gap.jpg)')
ap.add_argument('dst', nargs='?', default=str(TMP_DIR / 'crows_clean.jpg'), help='Output cleaned JPEG (.dev/tmp/vangogh/crows_clean.jpg)')
ap.add_argument('--debug', action='store_true', help='Write crow_mask.png under .dev/debug/vangogh/')
args = ap.parse_args()
src, dst = pathlib.Path(args.src), pathlib.Path(args.dst)
im = Image.open(src).convert('RGB')
a = np.asarray(im, dtype=np.float32) / 255.0
H, W, _ = a.shape
L = a @ np.array([0.30, 0.59, 0.11], dtype=np.float32)
mx = a.max(-1); mn = a.min(-1)
chroma = mx - mn
# crows are colour-identical to the darkest sky strokes, so restrict detection to hand-located crow boxes
# (coordinates on a 2000 x 951 view of the scan)
BOXES = [(530, 445, 700, 500), (870, 410, 1000, 462), (710, 372, 822, 422), (975, 348, 1072, 397), (825, 308, 952, 357),
         (1295, 450, 1442, 502), (1418, 402, 1522, 437), (1165, 335, 1362, 397), (1258, 288, 1342, 332), (1288, 256, 1392, 288),
         (1388, 238, 1482, 272), (1378, 298, 1452, 327), (1428, 348, 1502, 377), (1448, 288, 1512, 317), (1518, 328, 1642, 372),
         (1553, 252, 1682, 302), (1558, 303, 1622, 327), (1598, 338, 1642, 357), (1648, 228, 1702, 252), (455, 252, 592, 318),
         (688, 312, 732, 337), (1500, 115, 1982, 252), (1800, 62, 1962, 117), (1722, 242, 1762, 270), (1772, 260, 1818, 288)]
sx, sy = W / 2000.0, H / 951.0
inbox = np.zeros((H, W), bool)
for x0, y0, x1, y1 in BOXES:
    inbox[int(y0 * sy):int(y1 * sy), int(x0 * sx):int(x1 * sx)] = True
dark = (L < 0.20) & inbox
dark = ndi.binary_opening(dark, iterations=1)
lab, n = ndi.label(dark)
sizes = ndi.sum(dark, lab, range(1, n + 1))
keep = np.isin(lab, 1 + np.where(sizes > 25)[0])
mask = ndi.binary_dilation(keep, iterations=7)
if args.debug:
    DBG_DIR.mkdir(parents=True, exist_ok=True)
    Image.fromarray((mask * 255).astype(np.uint8)).save(DBG_DIR / 'crow_mask.png')
lab, n = ndi.label(ndi.binary_dilation(mask, iterations=6))
print('crow blobs', n)
out = a.copy()
filled = np.zeros((H, W), bool)
objs = ndi.find_objects(lab)
for i, sl in enumerate(objs):
    if sl is None:
        continue
    y0, y1 = sl[0].start, sl[0].stop; x0, x1 = sl[1].start, sl[1].stop
    pad = 14
    Y0, Y1 = max(0, y0 - pad), min(H, y1 + pad); X0, X1 = max(0, x0 - pad), min(W, x1 + pad)
    m = (lab[Y0:Y1, X0:X1] == i + 1) & mask[Y0:Y1, X0:X1]
    if not m.any():
        continue
    ring = ndi.binary_dilation(m, iterations=10) & ~ndi.binary_dilation(m, iterations=2)
    bh, bw = Y1 - Y0, X1 - X0
    tgt = out[Y0:Y1, X0:X1]
    best = None
    for dy in range(-int(bh * 1.6), int(bh * 1.6) + 1, max(2, bh // 6)):
        for dx in range(-int(bw * 2.2), int(bw * 2.2) + 1, max(2, bw // 8)):
            if abs(dx) < bw * 0.6 and abs(dy) < bh * 0.6:
                continue
            sy0, sx0 = Y0 + dy, X0 + dx
            if sy0 < 0 or sx0 < 0 or sy0 + bh > H or sx0 + bw > W:
                continue
            if (mask[sy0:sy0 + bh, sx0:sx0 + bw] & ndi.binary_dilation(m, iterations=3)).any():
                continue
            srcp = a[sy0:sy0 + bh, sx0:sx0 + bw]
            e = ((srcp[ring] - tgt[ring]) ** 2).mean()
            if best is None or e < best[0]:
                best = (e, sy0, sx0)
    if best is None:
        print('no source for blob', i); continue
    _, sy0, sx0 = best
    srcp = a[sy0:sy0 + bh, sx0:sx0 + bw].copy()
    # match local colour of the ring
    srcp += (tgt[ring].mean(0) - srcp[ring].mean(0)) * 0.8
    alpha = ndi.gaussian_filter(ndi.binary_dilation(m, iterations=3).astype(np.float32), 2.5)
    alpha = np.clip(alpha * 1.4, 0, 1)[..., None]
    out[Y0:Y1, X0:X1] = tgt * (1 - alpha) + srcp * alpha
    filled[Y0:Y1, X0:X1] |= m
dst.parent.mkdir(parents=True, exist_ok=True)
Image.fromarray((np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8)).save(dst, quality=96)
print('saved', dst, 'filled px', int(filled.sum()))
