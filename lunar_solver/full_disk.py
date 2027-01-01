from __future__ import annotations

from dataclasses import dataclass

import cv2
import numpy as np

from .geometry import MoonGeometry, orthographic, rotate_disk


@dataclass
class DiskFit:
    cx: float
    cy: float
    radius_px: float
    inliers: int
    camera_roll_deg: float


def _limb_points(gray: np.ndarray) -> np.ndarray:
    blur = cv2.GaussianBlur(gray, (0, 0), 1.4)
    _, mask = cv2.threshold(blur, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    if mask.mean() > 127:
        mask = 255 - mask
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, kernel)
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    if not contours:
        return np.zeros((0, 2), dtype=np.float32)
    contour = max(contours, key=cv2.contourArea).reshape(-1, 2).astype(np.float32)
    if len(contour) < 30:
        return np.zeros((0, 2), dtype=np.float32)

    moments = cv2.moments(mask, binaryImage=True)
    if moments["m00"] <= 0:
        return np.zeros((0, 2), dtype=np.float32)
    bright = np.array(
        [moments["m10"] / moments["m00"], moments["m01"] / moments["m00"]],
        dtype=np.float32,
    )
    center = contour.mean(axis=0)
    radial = contour - center
    outward = contour - bright
    # The illuminated limb faces away from the bright centroid; the terminator faces it.
    keep = np.sum(radial * outward, axis=1) > 0
    limb = contour[keep]
    if len(limb) < 20:
        limb = contour
    return limb


def _ransac_circle(points: np.ndarray, iterations: int = 180) -> tuple[float, float, float, int] | None:
    if len(points) < 12:
        return None
    rng = np.random.default_rng(7)
    best = None
    best_count = 0
    for _ in range(iterations):
        sample = points[rng.choice(len(points), 3, replace=False)]
        circle = _circle_from_three(sample)
        if circle is None:
            continue
        cx, cy, radius = circle
        if radius < 8:
            continue
        dist = np.abs(np.hypot(points[:, 0] - cx, points[:, 1] - cy) - radius)
        count = int(np.count_nonzero(dist < max(2.2, radius * 0.015)))
        if count > best_count:
            best_count = count
            best = (cx, cy, radius, count)
    if best is None or best_count < 12:
        return None
    cx, cy, radius, _ = best
    dist = np.abs(np.hypot(points[:, 0] - cx, points[:, 1] - cy) - radius)
    inliers = points[dist < max(2.2, radius * 0.015)]
    if len(inliers) >= 8:
        refined = _fit_circle(inliers)
        if refined is not None:
            cx, cy, radius = refined
            dist = np.abs(np.hypot(points[:, 0] - cx, points[:, 1] - cy) - radius)
            best_count = int(np.count_nonzero(dist < max(2.2, radius * 0.015)))
    return cx, cy, radius, best_count


def _circle_from_three(points: np.ndarray) -> tuple[float, float, float] | None:
    (x1, y1), (x2, y2), (x3, y3) = points
    d = 2 * (x1 * (y2 - y3) + x2 * (y3 - y1) + x3 * (y1 - y2))
    if abs(d) < 1e-6:
        return None
    ux = (
        (x1 * x1 + y1 * y1) * (y2 - y3)
        + (x2 * x2 + y2 * y2) * (y3 - y1)
        + (x3 * x3 + y3 * y3) * (y1 - y2)
    ) / d
    uy = (
        (x1 * x1 + y1 * y1) * (x3 - x2)
        + (x2 * x2 + y2 * y2) * (x1 - x3)
        + (x3 * x3 + y3 * y3) * (x2 - x1)
    ) / d
    radius = float(np.hypot(x1 - ux, y1 - uy))
    return float(ux), float(uy), radius


def _fit_circle(points: np.ndarray) -> tuple[float, float, float] | None:
    x = points[:, 0]
    y = points[:, 1]
    a = np.column_stack([2 * x, 2 * y, np.ones(len(points))])
    b = x * x + y * y
    try:
        cx, cy, c = np.linalg.lstsq(a, b, rcond=None)[0]
    except np.linalg.LinAlgError:
        return None
    radius = float(np.sqrt(max(c + cx * cx + cy * cy, 0.0)))
    return float(cx), float(cy), radius


def estimate_roll(
    gray: np.ndarray,
    fit_cx: float,
    fit_cy: float,
    radius: float,
    geometry: MoonGeometry,
    flip_x: bool,
    flip_y: bool,
) -> float:
    blur = cv2.GaussianBlur(gray, (0, 0), 2.0)
    yy, xx = np.mgrid[0 : gray.shape[0], 0 : gray.shape[1]]
    disk = (xx - fit_cx) ** 2 + (yy - fit_cy) ** 2 <= (radius * 0.92) ** 2
    weights = np.where(disk, blur.astype(np.float32), 0.0)
    total = float(weights.sum())
    if total < 1:
        return 0.0
    bright_x = float((weights * xx).sum() / total)
    bright_y = float((weights * yy).sum() / total)
    observed = np.array([bright_x - fit_cx, bright_y - fit_cy], dtype=float)
    if np.linalg.norm(observed) < radius * 0.04:
        return 0.0
    observed /= np.linalg.norm(observed)
    xi, eta, _ = orthographic(
        geometry.sub_sol_lat_deg,
        geometry.sub_sol_lon_deg,
        geometry.sub_obs_lat_deg,
        geometry.sub_obs_lon_deg,
    )
    predicted_x, predicted_y = rotate_disk(
        np.asarray(xi),
        np.asarray(eta),
        geometry.position_angle_deg,
        0.0,
        flip_x,
        flip_y,
    )
    predicted = np.array([float(predicted_x), float(predicted_y)])
    if np.linalg.norm(predicted) < 1e-4:
        return 0.0
    predicted /= np.linalg.norm(predicted)
    cross = predicted[0] * observed[1] - predicted[1] * observed[0]
    dot = float(np.clip(np.dot(predicted, observed), -1.0, 1.0))
    return float(np.degrees(np.arctan2(cross, dot)))


def fit_full_disk(
    gray: np.ndarray,
    geometry: MoonGeometry,
    camera_roll_deg: float | None,
    flip_x: bool,
    flip_y: bool,
) -> DiskFit | None:
    points = _limb_points(gray)
    circle = _ransac_circle(points)
    if circle is None:
        return None
    cx, cy, radius, inliers = circle
    height, width = gray.shape
    if radius < min(width, height) * 0.18:
        return None
    if cx < -radius * 0.15 or cy < -radius * 0.15:
        return None
    if cx > width + radius * 0.15 or cy > height + radius * 0.15:
        return None
    # The disk must fit: centre inside and most of the radius on the frame.
    margin = min(cx, cy, width - cx, height - cy)
    if margin < radius * 0.55:
        return None
    roll = (
        float(camera_roll_deg)
        if camera_roll_deg is not None
        else estimate_roll(gray, cx, cy, radius, geometry, flip_x, flip_y)
    )
    return DiskFit(cx=cx, cy=cy, radius_px=radius, inliers=inliers, camera_roll_deg=roll)
