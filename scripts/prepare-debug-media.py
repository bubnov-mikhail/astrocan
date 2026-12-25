#!/usr/bin/env python3
"""Download openly licensed source clips and prepare looped debug videos for Astrocan."""

from __future__ import annotations

import math
import random
import shutil
import subprocess
import urllib.request
from pathlib import Path

from PIL import Image, ImageChops, ImageEnhance, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "debug-media"
SRC = Path("/tmp/astrocan-src")

SOURCES = {
    "moon-close.webm": "https://upload.wikimedia.org/wikipedia/commons/f/fe/Moon_Close_Up_%28Free_to_Use_Stock_Video_Footage%29.webm",
    "jupiter.webm": "https://upload.wikimedia.org/wikipedia/commons/5/5e/Jupiter-HubbleSpaceTelescope-Animation-20190823.webm",
    "saturn-hst-2019-full.jpg": "https://upload.wikimedia.org/wikipedia/commons/5/53/Saturn_-_HST_2019-06-20_full_size.jpg",
    "mars-2016.webm": "https://upload.wikimedia.org/wikipedia/commons/a/a9/Mars_at_Closest_Approach_2016.webm",
}

MOON_DURATION = 13.0

W, H, FPS = 960, 640, 15
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AstrocanDebugMedia/1.0"


def run(args: list[str]) -> None:
    subprocess.run(args, check=True)


def download() -> None:
    SRC.mkdir(parents=True, exist_ok=True)
    candidates = SRC / "candidates"
    for name, url in SOURCES.items():
        dest = SRC / name
        if dest.exists() and dest.stat().st_size > 1000:
            continue
        cached = candidates / name
        if cached.exists() and cached.stat().st_size > 1000:
            shutil.copy2(cached, dest)
            continue
        print(f"download {name}")
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        try:
            with urllib.request.urlopen(req) as response, dest.open("wb") as out:
                shutil.copyfileobj(response, out)
        except Exception:
            subprocess.run(
                ["curl", "-L", "--fail", "-A", UA, "-o", str(dest), url],
                check=True,
            )


def extract(src: Path, dest: Path, start: float, duration: float, vf: str) -> None:
    dest.mkdir(parents=True, exist_ok=True)
    for old in dest.glob("*.png"):
        old.unlink()
    run(
        [
            "ffmpeg",
            "-y",
            "-ss",
            str(start),
            "-t",
            str(duration),
            "-i",
            str(src),
            "-vf",
            f"{vf},fps={FPS}",
            str(dest / "%04d.png"),
        ]
    )


def encode(frames: Path, dest: Path, crf: int = 20) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    run(
        [
            "ffmpeg",
            "-y",
            "-framerate",
            str(FPS),
            "-i",
            str(frames / "%04d.png"),
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-crf",
            str(crf),
            "-movflags",
            "+faststart",
            str(dest),
        ]
    )


def smoothstep(edge0: float, edge1: float, x: float) -> float:
    if edge0 == edge1:
        return 0.0 if x < edge0 else 1.0
    t = min(1.0, max(0.0, (x - edge0) / (edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)


def moon_sigma(t: float) -> float:
    """Two 1.5 s sharpness peaks; every other moment is a smooth ramp."""
    sharp = 0.2
    soft = 9.0
    keys = (
        (0.0, soft),
        (3.5, sharp),
        (5.0, sharp),
        (7.0, soft),
        (9.0, sharp),
        (10.5, sharp),
        (MOON_DURATION, soft),
    )
    for (t0, s0), (t1, s1) in zip(keys, keys[1:]):
        if t0 <= t <= t1:
            if s0 == s1:
                return s0
            return s0 + (s1 - s0) * smoothstep(t0, t1, t)
    return soft


def punch_black(img: Image.Image, threshold: int = 14) -> Image.Image:
    rgba = img.convert("RGBA")
    pixels = rgba.load()
    width, height = rgba.size
    seen: set[tuple[int, int]] = set()
    stack = [(0, 0), (width - 1, 0), (0, height - 1), (width - 1, height - 1)]
    while stack:
        x, y = stack.pop()
        if (x, y) in seen or not (0 <= x < width and 0 <= y < height):
            continue
        seen.add((x, y))
        r, g, b, _a = pixels[x, y]
        if max(r, g, b) >= threshold:
            continue
        pixels[x, y] = (0, 0, 0, 0)
        stack.extend(((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)))
    return rgba


def add_sensor_noise(img: Image.Image, amount: float = 18.0, seed: int = 0) -> Image.Image:
    rng = random.Random(seed)
    noise = Image.effect_noise(img.size, amount)
    noise = noise.point(lambda v: int(128 + (v - 128) * 0.85))
    noise_rgb = Image.merge("RGB", (noise, noise, noise))
    noisy = ImageChops.add(img.convert("RGB"), noise_rgb, scale=1.0, offset=-128)
    # Keep a few hot pixels like a live sensor.
    pixels = noisy.load()
    width, height = noisy.size
    for _ in range(18):
        x = rng.randrange(width)
        y = rng.randrange(height)
        pixels[x, y] = (rng.randint(170, 255), rng.randint(170, 255), rng.randint(180, 255))
    return noisy


def seeing_warp(img: Image.Image, t: float, amp: float = 1.6) -> Image.Image:
    """Cheap atmospheric shimmer: row and column shifts plus a soft blur."""
    src = img.convert("RGBA")
    width, height = src.size
    out = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    src_px = src.load()
    out_px = out.load()
    for y in range(height):
        dx = int(round(amp * math.sin(t * 7.3 + y * 0.11) + 0.6 * math.sin(t * 13.1 + y * 0.27)))
        for x in range(width):
            sx = min(width - 1, max(0, x + dx))
            dy = int(round(0.7 * amp * math.sin(t * 5.7 + x * 0.09)))
            sy = min(height - 1, max(0, y + dy))
            out_px[x, y] = src_px[sx, sy]
    return out.filter(ImageFilter.GaussianBlur(radius=0.7 + 0.35 * abs(math.sin(t * 3.4))))


def moon_centroid(img: Image.Image, threshold: int = 28) -> tuple[float, float]:
    gray = img.convert("L")
    width, height = gray.size
    pixels = gray.load()
    sx = sy = count = 0
    for y in range(height):
        for x in range(width):
            if pixels[x, y] > threshold:
                sx += x
                sy += y
                count += 1
    if count == 0:
        return width / 2, height / 2
    return sx / count, sy / count


def process_moon() -> None:
    frames = SRC / "moon-frames"
    extract(
        SRC / "moon-close.webm",
        frames,
        start=0,
        duration=MOON_DURATION,
        vf="scale=-2:720",
    )
    files = sorted(frames.glob("*.png"))
    out = SRC / "moon-focus"
    out.mkdir(exist_ok=True)
    for old in out.glob("*.png"):
        old.unlink()
    for i, path in enumerate(files):
        t = i / FPS
        img = Image.open(path).convert("RGB")
        cx, cy = moon_centroid(img)
        # Keep the lunar disk centered while the source clip slowly drifts.
        canvas = Image.new("RGB", (img.width, img.height), (0, 0, 0))
        canvas.paste(img, (int(round(img.width / 2 - cx)), int(round(img.height / 2 - cy))))
        crop_h = img.height
        crop_w = int(round(crop_h * W / H))
        left = max(0, (img.width - crop_w) // 2)
        top = 0
        framed = canvas.crop((left, top, left + crop_w, top + crop_h)).resize(
            (W, H), Image.Resampling.LANCZOS
        )
        sigma = moon_sigma(t)
        if sigma > 0.35:
            framed = framed.filter(ImageFilter.GaussianBlur(radius=sigma))
        framed.save(out / path.name)
    encode(out, OUT / "moon-focus.mp4", crf=18)


def process_jupiter() -> None:
    frames = SRC / "jupiter-frames"
    extract(
        SRC / "jupiter.webm",
        frames,
        start=0,
        duration=15,
        vf="crop=900:900:510:90,scale=188:188",
    )
    files = sorted(frames.glob("*.png"))
    out = SRC / "jupiter-comp"
    out.mkdir(exist_ok=True)
    rng = random.Random(7)
    moons = [(-118, -36, 3), (132, 28, 2)]
    for i, path in enumerate(files):
        t = i / FPS
        canvas = Image.new("RGB", (W, H), (7, 9, 18))
        planet = punch_black(Image.open(path), threshold=16)
        planet = seeing_warp(planet, t, amp=1.5)
        planet = planet.filter(ImageFilter.GaussianBlur(radius=1.7))
        jx = int(2 * math.sin(t * 2.1) + rng.uniform(-1.0, 1.0))
        jy = int(2 * math.cos(t * 1.7) + rng.uniform(-1.0, 1.0))
        p = i / max(len(files) - 1, 1)
        margin = 28
        start_x = margin
        end_x = W - planet.width - margin
        x = int(start_x + p * (end_x - start_x) + jx)
        y = (H - planet.height) // 2 + jy
        x = min(max(4, x), W - planet.width - 4)
        y = min(max(4, y), H - planet.height - 4)
        canvas.paste(planet, (x, y), planet)
        moon_layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        for mx, my, radius in moons:
            blob = Image.new("L", (radius * 6, radius * 6), 0)
            cx = cy = radius * 3
            for yy in range(blob.size[1]):
                for xx in range(blob.size[0]):
                    d = math.hypot(xx - cx, yy - cy)
                    blob.putpixel((xx, yy), max(0, int(255 * (1 - d / (radius + 1.4)))))
            sprite = Image.new("RGBA", blob.size, (230, 232, 220, 0))
            sprite.putalpha(blob)
            moon_layer.paste(
                sprite,
                (x + planet.width // 2 + mx, y + planet.height // 2 + my),
                sprite,
            )
        canvas = Image.alpha_composite(canvas.convert("RGBA"), moon_layer).convert("RGB")
        canvas = ImageEnhance.Brightness(canvas).enhance(0.92)
        canvas = add_sensor_noise(canvas, amount=14, seed=1000 + i)
        canvas.save(out / path.name)
    encode(out, OUT / "jupiter.mp4", crf=23)


def process_saturn() -> None:
    still = punch_black(Image.open(SRC / "saturn-hst-2019-full.jpg"), threshold=12)
    # Keep the full ring span, with a little padding so tips never clip.
    bbox = still.getbbox()
    if bbox is None:
        raise SystemExit("Saturn mask is empty")
    pad = 18
    left = max(0, bbox[0] - pad)
    top = max(0, bbox[1] - pad)
    right = min(still.width, bbox[2] + pad)
    bottom = min(still.height, bbox[3] + pad)
    planet = still.crop((left, top, right, bottom))
    target_w = 248
    target_h = max(1, int(planet.height * (target_w / planet.width)))
    planet = planet.resize((target_w, target_h), Image.Resampling.LANCZOS)

    out = SRC / "saturn-comp"
    out.mkdir(exist_ok=True)
    for old in out.glob("*.png"):
        old.unlink()
    duration = 12.0
    count = int(duration * FPS)
    rng = random.Random(11)
    max_x = W - planet.width - 24
    max_y = H - planet.height - 24
    for i in range(count):
        t = i / FPS
        p = i / max(count - 1, 1)
        canvas = Image.new("RGB", (W, H), (2, 3, 6))
        warped = seeing_warp(planet, t, amp=1.9)
        warped = warped.filter(ImageFilter.GaussianBlur(radius=0.85))
        x = int(24 + p * max_x + 2.4 * math.sin(t * 3.3) + rng.uniform(-1.1, 1.1))
        y = int(max_y - p * (max_y - 24) + 2.0 * math.cos(t * 2.6) + rng.uniform(-1.0, 1.0))
        x = min(max(8, x), W - warped.width - 8)
        y = min(max(8, y), H - warped.height - 8)
        canvas.paste(warped, (x, y), warped)
        canvas = add_sensor_noise(canvas, amount=15, seed=2000 + i)
        canvas.save(out / f"{i + 1:04d}.png")
    encode(out, OUT / "saturn-drift.mp4", crf=23)


def process_mars() -> None:
    frames = SRC / "mars-frames"
    # Real 2016 opposition footage from a small telescope. Crop author overlays.
    extract(
        SRC / "mars-2016.webm",
        frames,
        start=3,
        duration=18,
        vf="crop=1440:900:0:100,scale=960:600,pad=960:640:0:20:black",
    )
    files = sorted(frames.glob("*.png"))
    out = SRC / "mars-drift"
    out.mkdir(exist_ok=True)
    for old in out.glob("*.png"):
        old.unlink()
    margin = 16
    for i, path in enumerate(files):
        planet = punch_black(Image.open(path), threshold=10)
        bbox = planet.getbbox()
        if bbox is None:
            raise SystemExit(f"Mars mask is empty in {path.name}")
        disk_w = bbox[2] - bbox[0]
        p = i / max(len(files) - 1, 1)
        start_x = margin
        end_x = W - disk_w - margin
        target_left = start_x + p * (end_x - start_x)
        shift_x = int(round(target_left - bbox[0]))
        canvas = Image.new("RGBA", (W, H), (0, 0, 0, 255))
        canvas.paste(planet, (shift_x, 0), planet)
        canvas.convert("RGB").save(out / path.name)
    encode(out, OUT / "mars.mp4", crf=18)


def main() -> None:
    if not shutil.which("ffmpeg"):
        raise SystemExit("ffmpeg is required")
    download()
    OUT.mkdir(parents=True, exist_ok=True)
    process_moon()
    process_jupiter()
    process_saturn()
    process_mars()
    old_mars = OUT / "mars-stars.mp4"
    if old_mars.exists():
        old_mars.unlink()
    print("wrote", OUT)


if __name__ == "__main__":
    main()
