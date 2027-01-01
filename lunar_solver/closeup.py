from __future__ import annotations

from dataclasses import dataclass

import cv2
import numpy as np

from .dem import load_dem
from .geometry import MoonGeometry, expected_radius_px, pixel_scale_arcsec
from .render import render_illuminated_moon


@dataclass
class CloseupFit:
    matrix: np.ndarray
    ref_cx: float
    ref_cy: float
    ref_radius: float
    rotation_deg: float
    scale: float
    confidence: float
    camera_roll_deg: float


def gradient_map(gray: np.ndarray) -> np.ndarray:
    equalized = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8)).apply(gray)
    blur = cv2.GaussianBlur(equalized, (0, 0), 1.15)
    gx = cv2.Sobel(blur, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(blur, cv2.CV_32F, 0, 1, ksize=3)
    mag = cv2.magnitude(gx, gy)
    mag = cv2.normalize(mag, None, 0, 255, cv2.NORM_MINMAX)
    return mag.astype(np.uint8)


def _detector():
    if hasattr(cv2, "SIFT_create"):
        return cv2.SIFT_create(nfeatures=2500), cv2.NORM_L2
    return cv2.ORB_create(nfeatures=2500), cv2.NORM_HAMMING


def _fit_circle(points: np.ndarray) -> tuple[float, float, float] | None:
    if len(points) < 24:
        return None
    x = points[:, 0]
    y = points[:, 1]
    design = np.c_[2.0 * x, 2.0 * y, np.ones(len(points))]
    rhs = x * x + y * y
    try:
        cx, cy, constant = np.linalg.lstsq(design, rhs, rcond=None)[0]
    except np.linalg.LinAlgError:
        return None
    radius = float(np.sqrt(max(constant + cx * cx + cy * cy, 1.0)))
    if not np.isfinite(radius) or radius < 40.0:
        return None
    residual = np.abs(np.hypot(x - cx, y - cy) - radius)
    if float(np.median(residual)) > 2.0:
        return None
    return float(cx), float(cy), radius


def fit_closeup_limb(gray: np.ndarray) -> tuple[float, float, float] | None:
    """Fit the lunar limb when a close-up frame still shows the sky edge."""
    blur = cv2.GaussianBlur(gray, (0, 0), 1.5)
    _, mask = cv2.threshold(blur, 25, 255, cv2.THRESH_BINARY)
    height, width = gray.shape
    arcs: list[list[tuple[float, float]]] = [[], [], [], []]
    for y in range(height):
        xs = np.flatnonzero(mask[y] > 0)
        if len(xs) == 0:
            continue
        if xs[0] > 2:
            arcs[0].append((float(xs[0]), float(y)))
        if xs[-1] < width - 3:
            arcs[1].append((float(xs[-1]), float(y)))
    for x in range(width):
        ys = np.flatnonzero(mask[:, x] > 0)
        if len(ys) == 0:
            continue
        if ys[0] > 2:
            arcs[2].append((float(x), float(ys[0])))
        if ys[-1] < height - 3:
            arcs[3].append((float(x), float(ys[-1])))

    best: tuple[float, float, float] | None = None
    best_residual = 2.0
    for arc in arcs:
        fitted = _fit_circle(np.asarray(arc, dtype=np.float32))
        if fitted is None:
            continue
        cx, cy, radius = fitted
        points = np.asarray(arc, dtype=np.float32)
        residual = float(np.median(np.abs(np.hypot(points[:, 0] - cx, points[:, 1] - cy) - radius)))
        if residual < best_residual:
            best_residual = residual
            best = fitted
    return best


def _match_features(frame_grad: np.ndarray, ref_grad: np.ndarray) -> tuple[np.ndarray, int] | None:
    detector, norm = _detector()
    kp1, des1 = detector.detectAndCompute(frame_grad, None)
    kp2, des2 = detector.detectAndCompute(ref_grad, None)
    if des1 is None or des2 is None or len(kp1) < 8 or len(kp2) < 8:
        if hasattr(cv2, "SIFT_create"):
            detector, norm = cv2.ORB_create(nfeatures=2500), cv2.NORM_HAMMING
            kp1, des1 = detector.detectAndCompute(frame_grad, None)
            kp2, des2 = detector.detectAndCompute(ref_grad, None)
        if des1 is None or des2 is None or len(kp1) < 8 or len(kp2) < 8:
            return None
    matcher = cv2.BFMatcher(norm)
    pairs = matcher.knnMatch(des1, des2, k=2)
    good = []
    for pair in pairs:
        if len(pair) < 2:
            continue
        first, second = pair
        if first.distance < 0.80 * second.distance:
            good.append(first)
    if len(good) < 12:
        return None
    src = np.float32([kp1[m.queryIdx].pt for m in good])
    dst = np.float32([kp2[m.trainIdx].pt for m in good])
    matrix, mask = cv2.estimateAffinePartial2D(
        src, dst, method=cv2.RANSAC, ransacReprojThreshold=4.5, maxIters=4000
    )
    if matrix is None or mask is None or int(mask.sum()) < 12:
        return None
    return matrix, int(mask.sum())


def _radius_candidates(
    gray: np.ndarray, optics_radius: float, limb_radius: float | None
) -> list[float]:
    """Close-up scale is often unknown, and a short limb arc fits an unstable circle."""
    side = float(max(gray.shape))
    short = float(min(gray.shape))
    values: list[float] = []

    def add(value: float | None) -> None:
        if value is None or not np.isfinite(value):
            return
        radius = float(value)
        if radius < 90.0 or radius > 1400.0:
            return
        if any(abs(radius - previous) / max(previous, 1.0) < 0.08 for previous in values):
            return
        values.append(radius)

    if optics_radius >= 0.42 * short:
        add(optics_radius)
    # A limb radius much smaller than the frame usually comes from a short, nearly straight arc.
    if limb_radius is not None and limb_radius >= 0.55 * short:
        add(limb_radius)
    for factor in (0.78, 1.08, 1.42):
        add(factor * side)
    if not values:
        add(side)
    return values


def _phase_align(frame_grad: np.ndarray, ref_grad: np.ndarray) -> np.ndarray | None:
    ref = ref_grad.astype(np.float32)
    frame = frame_grad.astype(np.float32)
    if frame.shape != ref.shape:
        frame = cv2.resize(frame, (ref.shape[1], ref.shape[0]), interpolation=cv2.INTER_AREA)
    window = cv2.createHanningWindow((ref.shape[1], ref.shape[0]), cv2.CV_32F)
    shift, response = cv2.phaseCorrelate(ref, frame, window)
    if response < 0.08:
        return None
    dx, dy = shift
    # phaseCorrelate(ref, frame) is the shift of frame relative to ref.
    return np.array([[1.0, 0.0, -dx], [0.0, 1.0, -dy]], dtype=np.float64)


def solve_closeup(
    gray: np.ndarray,
    geometry: MoonGeometry,
    pixel_um: float,
    focal_mm: float,
    barlow: float,
    camera_roll_deg: float | None,
    flip_x: bool,
    flip_y: bool,
    dem: np.ndarray | None = None,
) -> CloseupFit | None:
    dem = load_dem() if dem is None else dem
    scale = pixel_scale_arcsec(pixel_um, focal_mm, barlow)
    optics_radius = expected_radius_px(geometry.angular_radius_deg, scale)
    limb = fit_closeup_limb(gray)
    limb_radius = None if limb is None else limb[2]
    roll = 0.0 if camera_roll_deg is None else float(camera_roll_deg)
    frame_grad = gradient_map(gray)

    best: CloseupFit | None = None
    for radius in _radius_candidates(gray, optics_radius, limb_radius):
        render_radius = float(np.clip(radius, 90.0, 1280.0))
        reference, ref_cx, ref_cy = render_illuminated_moon(
            dem, geometry, render_radius, roll, flip_x, flip_y
        )
        ref_grad = gradient_map(reference.astype(np.uint8))
        matched = _match_features(frame_grad, ref_grad)
        if matched is None and camera_roll_deg is not None:
            phase = _phase_align(frame_grad, ref_grad)
            matched = None if phase is None else (phase, 12)
        if matched is None:
            continue
        matrix, inliers = matched
        a, b = float(matrix[0, 0]), float(matrix[0, 1])
        fit_scale = float(np.hypot(a, b))
        rotation = float(np.degrees(np.arctan2(b, a)))
        # A collapsed transform maps the whole frame to one point and is not a registration.
        if fit_scale < 0.35 or fit_scale > 2.8:
            continue
        candidate = CloseupFit(
            matrix=matrix,
            ref_cx=ref_cx,
            ref_cy=ref_cy,
            ref_radius=render_radius,
            rotation_deg=rotation,
            scale=fit_scale,
            confidence=min(0.95, 0.45 + inliers / 120.0),
            camera_roll_deg=roll + rotation,
        )
        if best is None or abs(np.log(fit_scale)) < abs(np.log(best.scale)):
            best = candidate
        if inliers >= 18 and 0.75 <= fit_scale <= 1.35:
            return candidate
    return best


def map_reference_to_frame(matrix: np.ndarray, x: float, y: float) -> tuple[float, float]:
    inverse = cv2.invertAffineTransform(matrix)
    px = inverse[0, 0] * x + inverse[0, 1] * y + inverse[0, 2]
    py = inverse[1, 0] * x + inverse[1, 1] * y + inverse[1, 2]
    return float(px), float(py)


def track_shift(previous: np.ndarray, current: np.ndarray) -> tuple[float, float, float]:
    if previous.shape != current.shape:
        current = cv2.resize(current, (previous.shape[1], previous.shape[0]))
    prev = cv2.GaussianBlur(previous, (0, 0), 1.0).astype(np.float32)
    curr = cv2.GaussianBlur(current, (0, 0), 1.0).astype(np.float32)
    window = cv2.createHanningWindow((prev.shape[1], prev.shape[0]), cv2.CV_32F)
    (dx, dy), response = cv2.phaseCorrelate(prev, curr, window)
    return float(dx), float(dy), float(response)
