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
    "moon-full-src.webm": "https://upload.wikimedia.org/wikipedia/commons/7/77/2022-09-11_LJUBLJANA_doma_Luna_3.webm",
    "moon-close-src.ogv": "https://upload.wikimedia.org/wikipedia/commons/e/ec/2012-07-26_22-00-15-moon.ogv",
    "jupiter.webm": "https://upload.wikimedia.org/wikipedia/commons/5/5e/Jupiter-HubbleSpaceTelescope-Animation-20190823.webm",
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


def disk_center(img: Image.Image) -> tuple[float, float, float]:
    gray = img.convert("L")
    width, height = gray.size
    pixels = gray.load()
    sx = sy = count = 0
    points: list[tuple[int, int]] = []
    for y in range(0, height, 2):
        for x in range(0, width, 2):
            if pixels[x, y] > 28:
                sx += x
                sy += y
                count += 1
                points.append((x, y))
    if count < 40:
        raise SystemExit("Full-disk moon frame has no bright disk")
    cx, cy = sx / count, sy / count
    radii = sorted(((x - cx) ** 2 + (y - cy) ** 2) ** 0.5 for x, y in points)
    radius = radii[min(len(radii) - 1, int(len(radii) * 0.98))]
    return cx, cy, radius


def disk_bbox(img: Image.Image, threshold: int = 40) -> tuple[int, int, int, int]:
    gray = img.convert("L")
    width, height = gray.size
    pixels = gray.load()
    xs: list[int] = []
    ys: list[int] = []
    for y in range(height):
        for x in range(width):
            if pixels[x, y] > threshold:
                xs.append(x)
                ys.append(y)
    if len(xs) < 400:
        raise SystemExit("Full-disk moon frame has no bright disk")
    return min(xs), min(ys), max(xs), max(ys)


def process_moon_full() -> None:
    # The source handheld clip keeps the whole disk inside the frame only briefly.
    frames = SRC / "moon-full-frames"
    extract(SRC / "moon-full-src.webm", frames, start=9.5, duration=2.05, vf="scale=-2:1080")
    out = SRC / "moon-full"
    out.mkdir(exist_ok=True)
    for old in out.glob("*.png"):
        old.unlink()
    for i, path in enumerate(sorted(frames.glob("*.png")), 1):
        img = Image.open(path).convert("RGB")
        left, top, right, bottom = disk_bbox(img)
        if left <= 2 or top <= 2 or right >= img.width - 3 or bottom >= img.height - 3:
            raise SystemExit(f"Full-disk limb touches the frame edge in {path.name}")
        cx, cy, radius = disk_center(img)
        side_h = int(round(radius * 2.45))
        side_w = int(round(side_h * W / H))
        canvas = Image.new("RGB", (side_w, side_h), (0, 0, 0))
        canvas.paste(img, (int(round(side_w / 2 - cx)), int(round(side_h / 2 - cy))))
        canvas.resize((W, H), Image.Resampling.LANCZOS).save(out / f"{i:04d}.png")
    encode(out, OUT / "moon-full.mp4", crf=18)


def require_cv2():
    try:
        import cv2
        import numpy as np
    except ImportError as exc:
        raise SystemExit(
            "OpenCV and NumPy are required to stabilize the close-up Moon clip"
        ) from exc
    return cv2, np


def process_moon_close() -> None:
    cv2, np = require_cv2()
    frames = SRC / "moon-close-frames"
    extract(SRC / "moon-close-src.ogv", frames, start=22.0, duration=10.0, vf="scale=-2:1080")
    files = sorted(frames.glob("*.png"))
    images = [cv2.imread(str(path), cv2.IMREAD_COLOR) for path in files]
    if any(image is None for image in images):
        raise SystemExit("Could not read close-up frames")
    reference = cv2.cvtColor(images[0], cv2.COLOR_BGR2GRAY).astype(np.float32)
    height, width = reference.shape
    criteria = (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 100, 1e-6)
    warps = []
    previous = np.eye(2, 3, dtype=np.float32)
    for image in images:
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY).astype(np.float32)
        warp = previous.copy()
        correlation, warp = cv2.findTransformECC(
            reference,
            gray,
            warp,
            cv2.MOTION_TRANSLATION,
            criteria,
            None,
            5,
        )
        if correlation < 0.9:
            raise SystemExit("Close-up stabilization lost the lunar surface")
        warps.append(warp)
        previous = warp
    mask = np.full((height, width), 255, np.uint8)
    valid = np.full((height, width), 255, np.uint8)
    for warp in warps:
        warped = cv2.warpAffine(
            mask,
            warp,
            (width, height),
            flags=cv2.INTER_NEAREST | cv2.WARP_INVERSE_MAP,
            borderMode=cv2.BORDER_CONSTANT,
        )
        valid = cv2.bitwise_and(valid, warped)
    ys, xs = np.where(valid > 0)
    if len(xs) < 200 or len(ys) < 160:
        raise SystemExit("Close-up stabilization left too little overlap")
    x0, x1 = int(xs.min()) + 3, int(xs.max()) - 2
    y0, y1 = int(ys.min()) + 3, int(ys.max()) - 2
    if valid[y0:y1, x0:x1].min() == 0:
        raise SystemExit("Close-up overlap is not rectangular")
    avail_w, avail_h = x1 - x0, y1 - y0
    if avail_w / avail_h > W / H:
        crop_h = avail_h
        crop_w = int(crop_h * W / H)
    else:
        crop_w = avail_w
        crop_h = int(crop_w * H / W)
    crop_x = x0 + (avail_w - crop_w) // 2
    crop_y = y0 + (avail_h - crop_h) // 2
    out = SRC / "moon-close-stable"
    out.mkdir(exist_ok=True)
    for old in out.glob("*.png"):
        old.unlink()
    for i, (image, warp) in enumerate(zip(images, warps), 1):
        aligned = cv2.warpAffine(
            image,
            warp,
            (width, height),
            flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP,
            borderMode=cv2.BORDER_CONSTANT,
        )
        crop = aligned[crop_y : crop_y + crop_h, crop_x : crop_x + crop_w]
        if crop.shape[1] != crop_w or crop.shape[0] != crop_h:
            raise SystemExit("Close-up crop reached the stabilized border")
        framed = cv2.resize(crop, (W, H), interpolation=cv2.INTER_AREA)
        cv2.imwrite(str(out / f"{i:04d}.png"), framed)
    encode(out, OUT / "moon-close.mp4", crf=18)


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
    process_moon_full()
    process_moon_close()
    process_jupiter()
    process_mars()
    saturn = OUT / "saturn-drift.mp4"
    if not saturn.exists() or saturn.stat().st_size < 1000:
        raise SystemExit("Saturn debug clip is missing: public/debug-media/saturn-drift.mp4")
    moon_region = OUT / "moon-region.mp4"
    if not moon_region.exists() or moon_region.stat().st_size < 1000:
        raise SystemExit("Moon region debug clip is missing: public/debug-media/moon-region.mp4")
    old_mars = OUT / "mars-stars.mp4"
    if old_mars.exists():
        old_mars.unlink()
    print("wrote", OUT)


if __name__ == "__main__":
    main()
