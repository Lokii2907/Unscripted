"""Procedural blister-pack generator for MarundhuMitra.

Every image is drawn with Pillow and contains NO text, letters or numbers, so it
is safe to show inside the zero-text patient view.

Each medicine gets a distinct "style": colour-coded card + foil tint, pill shape
(round / oval / capsule), pill colours and a blister grid. The style also carries a
`color_key` that the backend uses to refer to the strip in spoken Tamil/Hindi.
"""
from __future__ import annotations

import base64
import hashlib
import io
import math
import random
from dataclasses import dataclass, asdict
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

W, H = 640, 400          # final size
SS = 2                   # supersampling factor


# --------------------------------------------------------------------------- styles
@dataclass(frozen=True)
class StripStyle:
    color_key: str       # spoken colour name key (used by Tamil/Hindi templates)
    card: tuple          # backing card colour
    card_dark: tuple
    foil: tuple          # foil tint (metallic)
    shape: str           # round | oval | capsule
    pill_a: tuple
    pill_b: tuple        # second half colour (capsule) / unused otherwise
    cols: int
    rows: int

    def public(self) -> dict:
        d = asdict(self)
        return {
            "color_key": d["color_key"],
            "shape": d["shape"],
            "card": "#%02x%02x%02x" % self.card,
            "foil": "#%02x%02x%02x" % self.foil,
            "pill": "#%02x%02x%02x" % self.pill_a,
            "pill_b": "#%02x%02x%02x" % self.pill_b,
            "cols": self.cols,
            "rows": self.rows,
        }


# Card colours are strong and clearly different so a patient can tell strips apart at a glance.
CARDS = {
    "green":  ((34, 160, 108), (18, 110, 72)),
    "blue":   ((45, 110, 220), (25, 70, 160)),
    "pink":   ((232, 90, 150), (170, 50, 100)),
    "orange": ((240, 140, 40), (185, 95, 15)),
    "purple": ((130, 85, 205), (85, 50, 150)),
    "red":    ((220, 60, 60), (150, 30, 35)),
    "gold":   ((222, 176, 52), (160, 120, 20)),
    "silver": ((120, 135, 155), (80, 92, 110)),
}
FOILS = {
    "silver": (205, 212, 220),
    "gold":   (226, 196, 120),
    "cool":   (196, 214, 226),
}
PILLS = [
    ((250, 250, 246), (250, 250, 246)),   # white
    ((246, 214, 70), (246, 214, 70)),     # yellow
    ((240, 150, 170), (240, 150, 170)),   # pink
    ((120, 190, 235), (120, 190, 235)),   # light blue
    ((150, 205, 120), (150, 205, 120)),   # light green
    ((236, 140, 60), (236, 140, 60)),     # orange
    ((196, 150, 110), (196, 150, 110)),   # tan
]
CAPS = [
    ((236, 90, 90), (250, 250, 246)),     # red / white
    ((70, 150, 220), (250, 250, 246)),    # blue / white
    ((250, 210, 60), (250, 250, 246)),    # yellow / white
    ((120, 190, 120), (230, 235, 90)),    # green / lime
    ((150, 100, 200), (240, 150, 170)),   # purple / pink
    ((250, 160, 60), (250, 250, 246)),    # orange / white
]
SHAPES = ["round", "oval", "capsule"]
COLOR_ORDER = ["green", "blue", "pink", "orange", "purple", "red", "gold", "silver"]
GRIDS = [(5, 2), (4, 2), (5, 2), (6, 2)]

# Familiar looks for common generics (falls back to hash-derived style).
KNOWN = {
    "pantoprazole": ("oval", PILLS[1]),
    "omeprazole": ("capsule", CAPS[4]),
    "metformin": ("round", PILLS[0]),
    "paracetamol": ("oval", PILLS[0]),
    "thiocolchicoside": ("capsule", CAPS[1]),
    "amlodipine": ("round", PILLS[0]),
    "atorvastatin": ("oval", PILLS[0]),
    "telmisartan": ("oval", PILLS[0]),
    "cetirizine": ("oval", PILLS[0]),
    "azithromycin": ("oval", PILLS[2]),
    "amoxicillin": ("capsule", CAPS[3]),
}


def _h(s: str) -> int:
    return int(hashlib.sha1(s.lower().encode("utf-8")).hexdigest()[:8], 16)


def pick_style(name: str, form: str = "tablet", generic: str = "", avoid_colors: set | None = None) -> StripStyle:
    """Deterministic style for a medicine, steering clear of colours already used."""
    avoid_colors = avoid_colors or set()
    seed = _h(name or "x")
    start = seed % len(COLOR_ORDER)
    color_key = COLOR_ORDER[start]
    for k in range(len(COLOR_ORDER)):
        cand = COLOR_ORDER[(start + k) % len(COLOR_ORDER)]
        if cand not in avoid_colors:
            color_key = cand
            break
    card, card_dark = CARDS[color_key]

    shape, (pa, pb) = None, (None, None)
    g = (generic or name or "").lower()
    for key, (shp, pair) in KNOWN.items():
        if key in g:
            shape, (pa, pb) = shp, pair
            break
    if shape is None:
        if form == "capsule":
            shape = "capsule"
        else:
            shape = SHAPES[(seed >> 4) % 2]       # round / oval for tablets
        pool = CAPS if shape == "capsule" else PILLS
        pa, pb = pool[(seed >> 8) % len(pool)]
    if form == "capsule" and shape != "capsule":
        shape = "capsule"
        pa, pb = CAPS[(seed >> 8) % len(CAPS)]

    foil_key = ["silver", "gold", "cool"][(seed >> 12) % 3]
    cols, rows = GRIDS[(seed >> 16) % len(GRIDS)]
    return StripStyle(color_key, card, card_dark, FOILS[foil_key], shape, pa, pb, cols, rows)


# --------------------------------------------------------------------------- drawing helpers
def _lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def _lighten(c, t):
    return _lerp(c, (255, 255, 255), t)


def _darken(c, t):
    return _lerp(c, (0, 0, 0), t)


def _vgrad(size, top, bottom):
    w, h = size
    g = Image.new("RGB", (1, h))
    px = g.load()
    for y in range(h):
        px[0, y] = _lerp(top, bottom, y / max(1, h - 1))
    return g.resize((w, h))


def _sphere(size, color):
    """Shaded ellipse (RGBA) filling `size` with a light source at upper-left."""
    w, h = size
    layer = Image.new("RGBA", size, (0, 0, 0, 0))
    mask = Image.new("L", size, 0)
    ImageDraw.Draw(mask).ellipse([0, 0, w - 1, h - 1], fill=255)
    base = Image.new("RGBA", size, _darken(color, 0.22) + (255,))
    d = ImageDraw.Draw(base)
    steps = 34
    for i in range(steps):
        t = i / steps
        inset_x, inset_y = t * w * 0.42, t * h * 0.42
        shift_x, shift_y = -t * w * 0.10, -t * h * 0.14
        col = _lerp(_darken(color, 0.22), _lighten(color, 0.38), t ** 0.8)
        d.ellipse([inset_x + shift_x + w * 0.08, inset_y + shift_y + h * 0.08,
                   w - inset_x + shift_x - w * 0.06, h - inset_y + shift_y - h * 0.06], fill=col + (255,))
    base = base.filter(ImageFilter.GaussianBlur(max(1, w // 40)))
    layer.paste(base, (0, 0), mask)
    return layer


def _pill_layer(shape, pa, pb, size):
    """Return an RGBA pill image (unrotated, horizontal)."""
    s = size
    if shape == "round":
        w = h = s
        lay = _sphere((w, h), pa)
        d = ImageDraw.Draw(lay)
        d.line([(w * 0.2, h * 0.5), (w * 0.8, h * 0.5)], fill=_darken(pa, 0.28) + (210,), width=max(2, s // 16))
        return lay
    if shape == "oval":
        w, h = int(s * 1.5), int(s * 0.78)
        lay = _sphere((w, h), pa)
        d = ImageDraw.Draw(lay)
        d.line([(w * 0.5, h * 0.18), (w * 0.5, h * 0.82)], fill=_darken(pa, 0.25) + (190,), width=max(2, s // 18))
        return lay
    # capsule
    w, h = int(s * 1.7), int(s * 0.74)
    body = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, w - 1, h - 1], radius=h // 2, fill=255)
    halves = Image.new("RGBA", (w, h))
    hd = ImageDraw.Draw(halves)
    hd.rectangle([0, 0, w // 2, h], fill=pa + (255,))
    hd.rectangle([w // 2, 0, w, h], fill=pb + (255,))
    # vertical shading: light top, dark bottom
    shade = Image.new("RGBA", (w, h))
    sd = ImageDraw.Draw(shade)
    for y in range(h):
        t = y / (h - 1)
        if t < 0.35:
            sd.line([(0, y), (w, y)], fill=(255, 255, 255, int(120 * (1 - t / 0.35))))
        else:
            sd.line([(0, y), (w, y)], fill=(0, 0, 0, int(95 * ((t - 0.35) / 0.65) ** 1.4)))
    halves = Image.alpha_composite(halves, shade)
    body.paste(halves, (0, 0), mask)
    # seam
    ImageDraw.Draw(body).line([(w // 2, h * 0.06), (w // 2, h * 0.94)], fill=(0, 0, 0, 40), width=max(1, s // 22))
    # specular streak
    spec = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ImageDraw.Draw(spec).rounded_rectangle([w * 0.1, h * 0.14, w * 0.9, h * 0.30], radius=h // 8, fill=(255, 255, 255, 130))
    spec = spec.filter(ImageFilter.GaussianBlur(max(1, s // 30)))
    body = Image.alpha_composite(body, spec)
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    out.paste(body, (0, 0), mask)
    return out


def _foil_panel(size, tint, rng):
    w, h = size
    base = _vgrad(size, _lighten(tint, 0.35), _darken(tint, 0.18)).convert("RGBA")
    # crinkle: random translucent strokes, blurred
    crinkle = Image.new("RGBA", size, (0, 0, 0, 0))
    d = ImageDraw.Draw(crinkle)
    for _ in range(90):
        x, y = rng.randint(0, w), rng.randint(0, h)
        dx, dy = rng.randint(-w // 3, w // 3), rng.randint(-h // 3, h // 3)
        light = rng.random() < 0.5
        d.line([(x, y), (x + dx, y + dy)], fill=(255, 255, 255, 46) if light else (40, 50, 70, 34), width=rng.randint(2, 7))
    crinkle = crinkle.filter(ImageFilter.GaussianBlur(5 * SS))
    base = Image.alpha_composite(base, crinkle)
    # brushed sheen band
    sheen = Image.new("RGBA", size, (0, 0, 0, 0))
    ImageDraw.Draw(sheen).polygon([(w * 0.1, 0), (w * 0.32, 0), (w * 0.18, h), (-w * 0.04, h)], fill=(255, 255, 255, 60))
    sheen = sheen.filter(ImageFilter.GaussianBlur(16 * SS))
    return Image.alpha_composite(base, sheen)


def render_strip(style: StripStyle, seed: str = "", popped: int = 0, label_free: bool = True) -> Image.Image:
    rng = random.Random(_h(seed or style.color_key + style.shape))
    sw, sh = W * SS, H * SS
    canvas = Image.new("RGBA", (sw, sh), (0, 0, 0, 0))

    # shadow under the card
    shadow = Image.new("RGBA", (sw, sh), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle([34 * SS, 44 * SS, sw - 22 * SS, sh - 14 * SS], radius=34 * SS, fill=(15, 23, 42, 90))
    canvas = Image.alpha_composite(canvas, shadow.filter(ImageFilter.GaussianBlur(14 * SS)))

    # coloured card
    card_box = [20 * SS, 24 * SS, sw - 36 * SS, sh - 34 * SS]
    card = _vgrad((card_box[2] - card_box[0], card_box[3] - card_box[1]), _lighten(style.card, 0.10), style.card_dark).convert("RGBA")
    cmask = Image.new("L", card.size, 0)
    ImageDraw.Draw(cmask).rounded_rectangle([0, 0, card.size[0] - 1, card.size[1] - 1], radius=30 * SS, fill=255)
    canvas.paste(card, (card_box[0], card_box[1]), cmask)
    d = ImageDraw.Draw(canvas)
    d.rounded_rectangle(card_box, radius=30 * SS, outline=_darken(style.card_dark, 0.25) + (255,), width=2 * SS)

    # decorative band on the card: bold colour stripe + a pill-pictogram row (no text)
    band_h = 36 * SS
    d.rounded_rectangle([card_box[0] + 14 * SS, card_box[1] + 10 * SS, card_box[2] - 14 * SS, card_box[1] + 10 * SS + band_h],
                        radius=14 * SS, fill=_lighten(style.card, 0.28) + (255,))
    for i in range(7):
        cx = card_box[0] + 44 * SS + i * 34 * SS
        cy = card_box[1] + 10 * SS + band_h // 2
        d.ellipse([cx - 9 * SS, cy - 9 * SS, cx + 9 * SS, cy + 9 * SS], fill=style.card_dark + (255,))
        d.ellipse([cx - 5 * SS, cy - 6 * SS, cx - 1 * SS, cy - 2 * SS], fill=_lighten(style.card, 0.5) + (255,))

    # foil panel
    fx0, fy0 = card_box[0] + 14 * SS, card_box[1] + band_h + 24 * SS
    fx1, fy1 = card_box[2] - 14 * SS, card_box[3] - 14 * SS
    fsize = (fx1 - fx0, fy1 - fy0)
    foil = _foil_panel(fsize, style.foil, rng)
    fmask = Image.new("L", fsize, 0)
    ImageDraw.Draw(fmask).rounded_rectangle([0, 0, fsize[0] - 1, fsize[1] - 1], radius=20 * SS, fill=255)
    canvas.paste(foil, (fx0, fy0), fmask)
    d.rounded_rectangle([fx0, fy0, fx1, fy1], radius=20 * SS, outline=_darken(style.foil, 0.35) + (200,), width=2 * SS)

    # blisters
    cols, rows = style.cols, style.rows
    cell_w, cell_h = fsize[0] / cols, fsize[1] / rows
    dome = int(min(cell_w, cell_h) * 0.80)
    popped_idx = set(range(cols * rows - popped, cols * rows)) if popped else set()
    idx = 0
    for r in range(rows):
        for c in range(cols):
            cx = fx0 + cell_w * (c + 0.5)
            cy = fy0 + cell_h * (r + 0.5)
            x0, y0 = int(cx - dome / 2), int(cy - dome / 2)
            # embossed ring shadow
            ring = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
            rd = ImageDraw.Draw(ring)
            rd.ellipse([x0 + 5 * SS, y0 + 7 * SS, x0 + dome + 5 * SS, y0 + dome + 7 * SS], fill=(15, 23, 42, 95))
            canvas = Image.alpha_composite(canvas, ring.filter(ImageFilter.GaussianBlur(5 * SS)))
            d = ImageDraw.Draw(canvas)
            if idx in popped_idx:
                # torn-open blister: dark hollow
                d.ellipse([x0, y0, x0 + dome, y0 + dome], fill=_darken(style.foil, 0.35) + (255,), outline=_darken(style.foil, 0.55) + (255,), width=2 * SS)
                d.ellipse([x0 + dome * 0.14, y0 + dome * 0.14, x0 + dome * 0.86, y0 + dome * 0.86], fill=_darken(style.foil, 0.48) + (255,))
            else:
                # dome base (slightly tinted plastic)
                d.ellipse([x0, y0, x0 + dome, y0 + dome], fill=_lighten(style.foil, 0.2) + (255,), outline=_darken(style.foil, 0.30) + (255,), width=2 * SS)
                # pill inside
                pill_size = int(dome * (0.58 if style.shape == "round" else 0.50))
                pl = _pill_layer(style.shape, style.pill_a, style.pill_b, pill_size)
                angle = [-28, 18, -12, 32, -20][(r * cols + c) % 5] if style.shape != "round" else 0
                if angle:
                    pl = pl.rotate(angle, expand=True, resample=Image.BICUBIC)
                # soft contact shadow
                sh_l = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
                sd = ImageDraw.Draw(sh_l)
                pw, ph = pl.size
                px, py = int(cx - pw / 2), int(cy - ph / 2)
                sd.ellipse([px + 3 * SS, py + ph * 0.55, px + pw - 1 * SS, py + ph + 6 * SS], fill=(15, 23, 42, 105))
                canvas = Image.alpha_composite(canvas, sh_l.filter(ImageFilter.GaussianBlur(4 * SS)))
                canvas.alpha_composite(pl, (px, py))
                # glossy dome highlight over the pill
                gl = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
                gd = ImageDraw.Draw(gl)
                gd.ellipse([x0 + dome * 0.12, y0 + dome * 0.08, x0 + dome * 0.62, y0 + dome * 0.40], fill=(255, 255, 255, 82))
                gd.arc([x0 + 2 * SS, y0 + 2 * SS, x0 + dome - 2 * SS, y0 + dome - 2 * SS], 200, 300, fill=(255, 255, 255, 170), width=3 * SS)
                gd.arc([x0 + 2 * SS, y0 + 2 * SS, x0 + dome - 2 * SS, y0 + dome - 2 * SS], 20, 100, fill=(15, 23, 42, 70), width=3 * SS)
                canvas = Image.alpha_composite(canvas, gl.filter(ImageFilter.GaussianBlur(1 * SS)))
                d = ImageDraw.Draw(canvas)
            idx += 1

    # perforation line between columns (cosmetic)
    mid = fx0 + int(cell_w * (cols // 2))
    for y in range(fy0 + 8 * SS, fy1 - 8 * SS, 14 * SS):
        d.ellipse([mid - 2 * SS, y, mid + 2 * SS, y + 4 * SS], fill=_darken(style.foil, 0.30) + (150,))

    return canvas.resize((W, H), Image.LANCZOS)


# --------------------------------------------------------------------------- public API
def strip_png_bytes(style: StripStyle, seed: str = "", popped: int = 0) -> bytes:
    buf = io.BytesIO()
    render_strip(style, seed, popped).save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def strip_data_url(style: StripStyle, seed: str = "", popped: int = 0) -> str:
    return "data:image/png;base64," + base64.b64encode(strip_png_bytes(style, seed, popped)).decode("ascii")


def write_strip_file(path: Path, style: StripStyle, seed: str = "", popped: int = 1) -> Path:
    """Render one strip PNG to `path` (used for sample/strips/ so demo files match the published visuals)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(strip_png_bytes(style, seed, popped))
    return path
