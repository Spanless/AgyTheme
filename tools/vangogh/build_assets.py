"""Encode painting + flow assets and emit them as vg_assets.js for packs/vangogh/hook.js (official pack file cap 6 MiB; kept < 2 MiB)."""
import base64, io, json, pathlib, sys
from PIL import Image

S = pathlib.Path(__file__).parent
A = S / 'art'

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

qd = int(sys.argv[1]) if len(sys.argv) > 1 else 64
ql = int(sys.argv[2]) if len(sys.argv) > 2 else 56
d, dn, dsz = avif_b64(A / 'starry_wide.jpg', qd)
l, ln, lsz = avif_b64(A / 'crows_wide.jpg', ql)
fd, fdn = flow_b64(A / 'flow_dark.webp')
fl, fln = flow_b64(A / 'flow_light.webp')
js = ('// Embedded artwork (AVIF) + brushstroke flow maps (lossless WebP, top: flow/light, bottom: sway).\n'
      '// Dark: The Starry Night (Vincent van Gogh, 1889, public domain; Google Art Project scan) widened to 16:9.\n'
      '// Light: Wheatfield with Crows (Vincent van Gogh, 1890, public domain; Google Art Project scan), painted crows removed (animated in the shader), sky lifted for the light theme.\n'
      'var VG_ASSETS = {\n'
      '  dark: { art: "%s", flow: "%s", w: %d, h: %d },\n'
      '  light: { art: "%s", flow: "%s", w: %d, h: %d }\n'
      '};\n') % (d, fd, dsz[0], dsz[1], l, fl, lsz[0], lsz[1])
(S / 'vg_assets.js').write_text(js, encoding='utf-8', newline='\n')
print('dark avif %d KB, light avif %d KB, flows %d/%d KB, js %d KB' % (dn // 1024, ln // 1024, fdn // 1024, fln // 1024, len(js) // 1024))
