"""Encode painting + flow assets and emit them as vg_assets.js under .dev/tmp/vangogh/ for packs/vangogh/hook.js (official pack file cap 6 MiB; kept < 2 MiB)."""
import argparse, base64, io, pathlib
from PIL import Image

S = pathlib.Path(__file__).resolve().parent
REPO_ROOT = S.parents[1]
DEFAULT_WORK = REPO_ROOT / '.dev' / 'tmp' / 'vangogh'

def avif_b64(path, q):
    im = Image.open(path).convert('RGB')
    b = io.BytesIO(); im.save(b, 'AVIF', quality=q, speed=4)
    raw = b.getvalue()
    return base64.b64encode(raw).decode('ascii'), len(raw), im.size

def flow_b64(path):
    im = Image.open(path).convert('RGBA')
    w, h = im.size
    r, g, bch, a = im.split()
    top = Image.merge('RGB', (r, g, bch))                   # flow vx, vy, light pulse
    bot = Image.merge('RGB', (a, a, a))                      # sway amplitude
    st = Image.new('RGB', (w, h * 2)); st.paste(top, (0, 0)); st.paste(bot, (0, h))
    b = io.BytesIO(); st.save(b, 'WEBP', lossless=True, method=6)
    raw = b.getvalue()
    return base64.b64encode(raw).decode('ascii'), len(raw)

ap = argparse.ArgumentParser(description='Encode painting + flow assets into .dev/tmp/vangogh/vg_assets.js.')
ap.add_argument('qd', nargs='?', type=int, default=64, help='Dark AVIF quality (default: 64)')
ap.add_argument('ql', nargs='?', type=int, default=56, help='Light AVIF quality (default: 56)')
ap.add_argument('--work-dir', default=str(DEFAULT_WORK), help='Directory holding starry_wide.jpg, crows_wide.jpg, flow_dark.webp, flow_light.webp')
ap.add_argument('--out', default='', help='Output vg_assets.js path (default: <work-dir>/vg_assets.js)')
args = ap.parse_args()

work_dir = pathlib.Path(args.work_dir)
out_path = pathlib.Path(args.out) if args.out else (work_dir / 'vg_assets.js')
out_path.parent.mkdir(parents=True, exist_ok=True)

d, dn, dsz = avif_b64(work_dir / 'starry_wide.jpg', args.qd)
l, ln, lsz = avif_b64(work_dir / 'crows_wide.jpg', args.ql)
fd, fdn = flow_b64(work_dir / 'flow_dark.webp')
fl, fln = flow_b64(work_dir / 'flow_light.webp')
js = ('// Embedded artwork (AVIF) + brushstroke flow maps (lossless WebP, top: flow/light, bottom: sway).\n'
      '// Dark: The Starry Night (Vincent van Gogh, 1889, public domain; Google Art Project scan) widened to 16:9.\n'
      '// Light: Wheatfield with Crows (Vincent van Gogh, 1890, public domain; Google Art Project scan), painted crows removed (animated in the shader), sky lifted for the light theme.\n'
      'var VG_ASSETS = {\n'
      '  dark: { art: "%s", flow: "%s", w: %d, h: %d },\n'
      '  light: { art: "%s", flow: "%s", w: %d, h: %d }\n'
      '};\n') % (d, fd, dsz[0], dsz[1], l, fl, lsz[0], lsz[1])
out_path.write_text(js, encoding='utf-8', newline='\n')
print('dark avif %d KB, light avif %d KB, flows %d/%d KB, js %d KB -> %s' % (dn // 1024, ln // 1024, fdn // 1024, fln // 1024, len(js) // 1024, out_path))
