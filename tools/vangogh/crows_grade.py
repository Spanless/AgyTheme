"""Light-theme re-creation of Wheatfield with Crows: keep every stroke, lift the storm sky into a luminous
after-rain blue (dark strokes stay relatively darker -> the unrest survives), gently warm the wheat."""
import sys, pathlib, json
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

S = pathlib.Path(__file__).parent
src, dst = sys.argv[1], sys.argv[2]
skyg = float(sys.argv[3]) if len(sys.argv) > 3 else 0.78
im = Image.open(src).convert('RGB')
W0, H0 = im.size
H = 1440; W = round(W0 * H / H0)
im = im.resize((W, H), Image.LANCZOS)
a = np.asarray(im, dtype=np.float32) / 255.0
cfg = json.loads((S / 'art' / 'flow_light.json').read_text(encoding='utf-8'))
xs = np.arange(W) / W
line = np.interp(xs, [p[0] for p in cfg['skyLine']], [p[1] for p in cfg['skyLine']])
ys = (np.arange(H) / H)[:, None]
sky = (ys < line[None, :] + 0.015).astype(np.float32)
sky = ndi.gaussian_filter(sky, 10)[..., None]
# sky: luminance gamma lift, hue nudged toward cerulean, darkest strokes keep their weight
lum = (a @ np.array([0.30, 0.59, 0.11], dtype=np.float32))[..., None]
lift = np.power(np.clip(lum, 1e-4, 1), skyg) / np.maximum(lum, 1e-4)
s = np.clip(a * lift, 0, 1) * np.array([0.97, 1.03, 1.02], dtype=np.float32)
s = np.clip(s, 0, 1)
out = a * (1 - sky) + s * sky
# pigment value lift in OKLab: raise lightness of mids/darks (curve, never pushes highlights to white) and
# add a little chroma so colours read cleaner and brighter like fresh paint -- not an exposure / light effect
vlift = float(sys.argv[4]) if len(sys.argv) > 4 else 0.0
if vlift > 0:
    def to_lin(c): return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    def to_srgb(c): return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(np.clip(c, 0, None), 1 / 2.4) - 0.055)
    M1 = np.array([[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566], [0.0883024619, 0.2817188376, 0.6299787005]])
    M2 = np.array([[0.2104542553, 0.7936177850, -0.0040720468], [1.9779984951, -2.4285922050, 0.4505937099], [0.0259040371, 0.7827717662, -0.8086757660]])
    lab = np.cbrt(to_lin(np.clip(out, 0, 1)) @ M1.T) @ M2.T
    Lk = lab[..., 0]
    Ln = 1 - np.power(np.clip(1 - Lk, 0, 1), 1 + vlift)
    lab[..., 0] = Ln
    lab[..., 1:] *= (1 + vlift * 0.45)
    lms = (lab @ np.linalg.inv(M2).T) ** 3
    out = to_srgb(np.clip(lms @ np.linalg.inv(M1).T, 0, 1))
im = Image.fromarray((np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8))
im.save(dst, quality=95)
print('saved', dst, im.size)
