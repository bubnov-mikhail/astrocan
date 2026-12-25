#!/usr/bin/env python3
"""Render five Astrocan icon proposals for review."""

from __future__ import annotations

import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

OUT = Path(__file__).resolve().parents[1] / "icon-proposals"
SIZE = 1024
SCALE = 2
W = SIZE * SCALE


def starfield(seed: int, density: int) -> Image.Image:
    rng = random.Random(seed)
    img = Image.new("RGBA", (W, W), (5, 8, 18, 255))
    draw = ImageDraw.Draw(img)
    for y in range(W):
        t = y / W
        draw.line(
            [(0, y), (W, y)],
            fill=(int(8 + 8 * (1 - t)), int(12 + 12 * (1 - t)), int(26 + 22 * (1 - t)), 255),
        )
    for _ in range(density):
        x = rng.randrange(40, W - 40)
        y = rng.randrange(40, W - 40)
        bright = rng.randint(150, 255)
        rad = rng.choice([1, 1, 2, 2, 3])
        draw.ellipse((x - rad, y - rad, x + rad, y + rad), fill=(bright, bright, min(255, bright + 18), 255))
    return img


# Canonical Big Dipper, handle left, bowl right.
DIPPER_SHAPE = [
    (0.00, 0.46),  # Alkaid
    (0.20, 0.24),  # Mizar
    (0.38, 0.30),  # Alioth
    (0.56, 0.22),  # Megrez
    (0.80, 0.08),  # Dubhe
    (0.86, 0.50),  # Merak
    (0.60, 0.58),  # Phecda
]
DIPPERS = {
    "top": (0.10, 0.05, 0.78),
    "right": (0.52, 0.06, 0.44),
    "left": (0.08, 0.06, 0.42),
    "wide": (0.08, 0.04, 0.84),
    "compact": (0.54, 0.05, 0.42),
}


def draw_dipper(base: Image.Image, layout: str, weight: int) -> None:
    ox, oy, scale = DIPPERS[layout]
    pts = [((ox + x * scale) * W, (oy + y * scale) * W) for x, y in DIPPER_SHAPE]
    overlay = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    # handle then bowl
    for a, b in ((0, 1), (1, 2), (2, 3), (3, 4), (4, 5), (5, 6), (6, 3)):
        draw.line([pts[a], pts[b]], fill=(196, 220, 255, 230), width=weight)
    for x, y in pts:
        r = weight * 1.15
        draw.ellipse((x - r * 2.2, y - r * 2.2, x + r * 2.2, y + r * 2.2), fill=(150, 196, 255, 55))
        draw.ellipse((x - r, y - r, x + r, y + r), fill=(240, 247, 255, 255))
    base.alpha_composite(overlay.filter(ImageFilter.GaussianBlur(radius=SCALE)))
    sharp = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    sdraw = ImageDraw.Draw(sharp)
    for a, b in ((0, 1), (1, 2), (2, 3), (3, 4), (4, 5), (5, 6), (6, 3)):
        sdraw.line([pts[a], pts[b]], fill=(210, 228, 255, 240), width=max(3, weight - 2))
    for x, y in pts:
        r = weight * 0.95
        sdraw.ellipse((x - r, y - r, x + r, y + r), fill=(245, 250, 255, 255))
    base.alpha_composite(sharp)


def mask_of(layer: Image.Image) -> Image.Image:
    return layer.split()[-1]


def rim_light(mask: Image.Image, color: tuple[int, int, int], dx: int, blur: int) -> Image.Image:
    shifted = Image.new("L", mask.size, 0)
    shifted.paste(mask, (dx, 0))
    edge = Image.frombytes(
        "L",
        mask.size,
        bytes(max(0, a - b) for a, b in zip(shifted.tobytes(), mask.tobytes())),
    )
    glow = edge.filter(ImageFilter.GaussianBlur(radius=blur))
    layer = Image.new("RGBA", mask.size, color + (0,))
    layer.putalpha(glow.point(lambda p: min(255, int(p * 1.35))))
    core = Image.new("RGBA", mask.size, color + (0,))
    core.putalpha(edge.point(lambda p: min(255, int(p * 0.95))))
    out = Image.new("RGBA", mask.size, (0, 0, 0, 0))
    out.alpha_composite(layer)
    out.alpha_composite(core)
    return out


def shade_tube(draw: ImageDraw.ImageDraw, box: tuple[int, int, int, int]) -> None:
    x0, y0, x1, y1 = box
    draw.rounded_rectangle(box, radius=(y1 - y0) // 2, fill=(176, 184, 194, 255))
    draw.rounded_rectangle((x0 + 8, y0 + 8, x1 - 8, y0 + (y1 - y0) * 0.38), radius=24, fill=(232, 236, 240, 255))
    draw.rounded_rectangle((x0 + 18, y1 - (y1 - y0) * 0.28, x1 - 18, y1 - 10), radius=18, fill=(118, 126, 138, 255))
    draw.rounded_rectangle((x0 + 40, y0 + (y1 - y0) * 0.42, x1 - 30, y0 + (y1 - y0) * 0.52), radius=8, fill=(206, 212, 220, 180))


def telescope_layer(kind: str) -> Image.Image:
    layer = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    specs = {
        "horizontal": dict(tube=(280, 430, 1280, 760), hood=(150, 390, 400, 800), finder=(560, 300, 1040, 430), mount=(700, 760, 1040, 1040)),
        "diagonal": dict(tube=(360, 280, 1420, 600), hood=(220, 230, 470, 650), finder=(680, 150, 1160, 280), mount=(820, 600, 1160, 920)),
        "large": dict(tube=(180, 250, 1500, 640), hood=(40, 200, 320, 690), finder=(560, 110, 1120, 250), mount=(760, 640, 1160, 980)),
        "left": dict(tube=(70, 250, 900, 560), hood=(-20, 210, 200, 600), finder=(260, 140, 640, 260), mount=(340, 560, 680, 860)),
        "high": dict(tube=(300, 250, 1320, 560), hood=(170, 210, 420, 600), finder=(600, 130, 1080, 250), mount=(740, 560, 1080, 860)),
    }[kind]
    tube = specs["tube"]
    hood = specs["hood"]
    finder = specs["finder"]
    mx0, my0, mx1, my1 = specs["mount"]
    draw.polygon([(mx0, my0), (mx1, my0), (mx1 + 40, my1), (mx0 - 40, my1)], fill=(92, 100, 112, 255))
    draw.rectangle((mx0 + 40, my0, mx1 - 40, my0 + 36), fill=(150, 158, 168, 255))
    shade_tube(draw, tube)
    draw.ellipse(hood, fill=(198, 206, 214, 255))
    draw.ellipse((hood[0] + 18, hood[1] + 18, hood[2] - 10, hood[3] - 18), fill=(168, 176, 186, 255))
    draw.ellipse((hood[0] + 48, hood[1] + 52, hood[2] - 42, hood[3] - 52), fill=(22, 28, 40, 255))
    draw.rounded_rectangle(finder, radius=40, fill=(186, 194, 204, 255))
    draw.ellipse((finder[0] - 8, finder[1] + 10, finder[0] + 58, finder[3] - 10), fill=(36, 44, 58, 255))
    draw.rounded_rectangle((finder[0] + 30, finder[1] + 14, finder[2] - 24, finder[1] + 36), radius=8, fill=(230, 234, 238, 220))
    return layer


def camera_layer(kind: str) -> Image.Image:
    layer = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    specs = {
        "front": dict(body=(470, 860, 1600, 1780), grip=(430, 1040, 700, 1740), top=(560, 760, 1500, 900), prism=(860, 620, 1220, 860), mount=(790, 1060, 1290, 1560)),
        "three": dict(body=(560, 880, 1700, 1820), grip=(520, 1060, 800, 1780), top=(660, 780, 1600, 920), prism=(960, 640, 1320, 880), mount=(900, 1100, 1400, 1600)),
        "right": dict(body=(760, 940, 1880, 1880), grip=(720, 1120, 1000, 1840), top=(860, 840, 1780, 980), prism=(1160, 700, 1520, 940), mount=(1100, 1160, 1600, 1660)),
        "large": dict(body=(300, 820, 1760, 1900), grip=(250, 1040, 620, 1840), top=(420, 700, 1640, 860), prism=(780, 520, 1260, 800), mount=(720, 1040, 1360, 1680)),
    }[kind]
    body = specs["body"]
    grip = specs["grip"]
    top = specs["top"]
    prism = specs["prism"]
    mount = specs["mount"]

    draw.rounded_rectangle(grip, radius=78, fill=(12, 13, 17, 255))
    draw.rounded_rectangle((grip[0] + 28, grip[1] + 40, grip[2] - 18, grip[3] - 50), radius=50, fill=(22, 24, 30, 255))
    draw.rounded_rectangle(body, radius=70, fill=(16, 18, 24, 255))
    draw.rounded_rectangle((body[0] + 10, body[1] + 10, body[2] - 10, body[3] - 10), radius=62, outline=(58, 64, 74, 255), width=6)
    draw.rounded_rectangle(top, radius=28, fill=(28, 31, 38, 255))
    draw.polygon(
        [
            (prism[0] + 50, prism[3]),
            (prism[0] + 10, prism[1] + 90),
            ((prism[0] + prism[2]) // 2, prism[1]),
            (prism[2] - 10, prism[1] + 90),
            (prism[2] - 50, prism[3]),
        ],
        fill=(22, 24, 30, 255),
    )
    draw.rounded_rectangle(
        ((prism[0] + prism[2]) // 2 - 46, prism[1] - 18, (prism[0] + prism[2]) // 2 + 46, prism[1] + 28),
        radius=6,
        fill=(40, 44, 52, 255),
    )
    draw.ellipse((top[0] + 36, top[1] + 28, top[0] + 118, top[1] + 110), fill=(34, 38, 46, 255))
    draw.ellipse((top[2] - 150, top[1] + 34, top[2] - 78, top[1] + 106), fill=(42, 46, 54, 255))
    draw.ellipse(mount, fill=(8, 9, 12, 255), outline=(176, 184, 194, 255), width=16)
    draw.ellipse((mount[0] + 28, mount[1] + 28, mount[2] - 28, mount[3] - 28), outline=(70, 78, 90, 255), width=10)
    cx = (mount[0] + mount[2]) / 2
    cy = (mount[1] + mount[3]) / 2
    sw = (mount[2] - mount[0]) * 0.28
    sh = (mount[3] - mount[1]) * 0.19
    sensor = (cx - sw, cy - sh, cx + sw, cy + sh)
    draw.rounded_rectangle((sensor[0] - 16, sensor[1] - 16, sensor[2] + 16, sensor[3] + 16), radius=10, fill=(12, 16, 20, 255))
    draw.rounded_rectangle(sensor, radius=8, fill=(24, 86, 92, 255), outline=(120, 236, 232, 255), width=7)
    draw.rounded_rectangle((sensor[0] + 16, sensor[1] + 14, sensor[2] - 16, sensor[3] - 14), radius=4, fill=(36, 118, 124, 255))
    draw.line((sensor[0] + 24, cy - 8, sensor[2] - 24, cy - 8), fill=(170, 245, 242, 80), width=3)
    return layer


def compose(variant: dict) -> Image.Image:
    canvas = starfield(variant["seed"], variant["stars"])
    draw_dipper(canvas, variant["dipper"], variant["weight"])
    tele = telescope_layer(variant["telescope"])
    cam = camera_layer(variant["camera"])
    canvas.alpha_composite(rim_light(mask_of(tele), (255, 36, 42), -16 * SCALE, 10 * SCALE))
    canvas.alpha_composite(tele)
    canvas.alpha_composite(rim_light(mask_of(cam), (28, 226, 216), 16 * SCALE, 10 * SCALE))
    canvas.alpha_composite(cam)
    return canvas.resize((SIZE, SIZE), Image.Resampling.LANCZOS).convert("RGB")


VARIANTS = [
    {"name": "01-classic", "seed": 11, "stars": 210, "dipper": "top", "weight": 8, "telescope": "horizontal", "camera": "front"},
    {"name": "02-diagonal", "seed": 22, "stars": 190, "dipper": "right", "weight": 8, "telescope": "diagonal", "camera": "front"},
    {"name": "03-cinematic", "seed": 33, "stars": 250, "dipper": "left", "weight": 7, "telescope": "large", "camera": "three"},
    {"name": "04-split", "seed": 44, "stars": 200, "dipper": "wide", "weight": 8, "telescope": "left", "camera": "right"},
    {"name": "05-readable", "seed": 55, "stars": 150, "dipper": "compact", "weight": 12, "telescope": "high", "camera": "large"},
]


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for variant in VARIANTS:
        icon = compose(variant)
        path = OUT / f"{variant['name']}.png"
        icon.save(path, "PNG")
        print(path)


if __name__ == "__main__":
    main()
