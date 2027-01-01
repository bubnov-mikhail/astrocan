from __future__ import annotations

import numpy as np

from .dem import MOON_RADIUS_KM, sample_dem
from .geometry import MoonGeometry, inverse_orthographic, unrotate_disk


def render_illuminated_moon(
    dem: np.ndarray,
    geometry: MoonGeometry,
    radius_px: float,
    camera_roll_deg: float = 0.0,
    flip_x: bool = False,
    flip_y: bool = False,
    margin_px: int = 8,
) -> tuple[np.ndarray, float, float]:
    radius = max(float(radius_px), 8.0)
    size = int(np.ceil(radius * 2.0 + margin_px * 2))
    if size % 2:
        size += 1
    cx = cy = (size - 1) / 2.0
    yy, xx = np.mgrid[0:size, 0:size]
    x = (xx - cx) / radius
    y = (yy - cy) / radius
    xi, eta = unrotate_disk(
        x, y, geometry.position_angle_deg, camera_roll_deg, flip_x, flip_y
    )
    lat, lon, visible = inverse_orthographic(
        xi, eta, geometry.sub_obs_lat_deg, geometry.sub_obs_lon_deg
    )
    image = np.zeros((size, size), dtype=np.float32)
    if not np.any(visible):
        return image, cx, cy

    height = sample_dem(dem, lat, lon)
    lat_r = np.radians(lat)
    lon_r = np.radians(lon)
    # Local slopes from a one-pixel DEM step, used for Lambertian shading.
    dlat = 180.0 / max(dem.shape[0] - 1, 1)
    dlon = 360.0 / max(dem.shape[1], 1)
    h_n = sample_dem(dem, lat + dlat, lon)
    h_e = sample_dem(dem, lat, lon + dlon)
    metres_per_deg = MOON_RADIUS_KM * 1000.0 * np.pi / 180.0
    slope_n = (h_n - height) / max(dlat * metres_per_deg, 1.0)
    slope_e = (h_e - height) / np.maximum(dlon * metres_per_deg * np.cos(lat_r), 1.0)
    nx = -slope_e
    ny = -slope_n
    nz = np.ones_like(height)
    norm = np.sqrt(nx * nx + ny * ny + nz * nz)
    nx, ny, nz = nx / norm, ny / norm, nz / norm

    slat = np.radians(geometry.sub_sol_lat_deg)
    slon = np.radians(geometry.sub_sol_lon_deg)
    # Sun vector in local east/north/up.
    dlon_s = slon - lon_r
    sun_e = np.cos(slat) * np.sin(dlon_s)
    sun_n = np.cos(lat_r) * np.sin(slat) - np.sin(lat_r) * np.cos(slat) * np.cos(dlon_s)
    sun_u = np.sin(lat_r) * np.sin(slat) + np.cos(lat_r) * np.cos(slat) * np.cos(dlon_s)
    lambert = np.clip(nx * sun_e + ny * sun_n + nz * sun_u, 0.0, 1.0)

    shadow = _terrain_shadow(dem, lat, lon, height, geometry, visible)
    shade = lambert * shadow
    shade = np.where(visible & (sun_u > 0.0), shade, 0.0)
    image = (shade * 255.0).astype(np.float32)
    image[~visible] = 0.0
    return image, cx, cy


def _terrain_shadow(
    dem: np.ndarray,
    lat: np.ndarray,
    lon: np.ndarray,
    height: np.ndarray,
    geometry: MoonGeometry,
    visible: np.ndarray,
) -> np.ndarray:
    shadow = np.ones_like(height, dtype=np.float32)
    sun_lat = np.radians(geometry.sub_sol_lat_deg)
    sun_lon = np.radians(geometry.sub_sol_lon_deg)
    lat_r = np.radians(lat)
    lon_r = np.radians(lon)
    dlon = sun_lon - lon_r
    east = np.cos(sun_lat) * np.sin(dlon)
    north = np.cos(lat_r) * np.sin(sun_lat) - np.sin(lat_r) * np.cos(sun_lat) * np.cos(dlon)
    horiz = np.hypot(east, north)
    step_deg = 0.35
    for step in range(1, 8):
        dist = step * step_deg
        sample_lat = lat + np.degrees(north / np.maximum(horiz, 1e-6)) * dist
        sample_lon = lon + np.degrees(east / np.maximum(horiz, 1e-6)) * dist / np.maximum(
            np.cos(lat_r), 0.15
        )
        ahead = sample_dem(dem, sample_lat, sample_lon)
        rise = ahead - height
        horizon = np.degrees(np.arctan2(rise, dist * MOON_RADIUS_KM * 1000.0 * np.pi / 180.0))
        sun_alt = np.degrees(
            np.arcsin(
                np.clip(
                    np.sin(lat_r) * np.sin(sun_lat)
                    + np.cos(lat_r) * np.cos(sun_lat) * np.cos(dlon),
                    -1.0,
                    1.0,
                )
            )
        )
        blocked = visible & (horiz > 1e-4) & (horizon > sun_alt + 0.4)
        shadow = np.where(blocked, 0.18, shadow)
    return shadow
