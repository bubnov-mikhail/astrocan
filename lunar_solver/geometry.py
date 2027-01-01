from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .dem import MOON_RADIUS_KM


@dataclass
class MoonGeometry:
    angular_radius_deg: float
    sub_obs_lat_deg: float
    sub_obs_lon_deg: float
    sub_sol_lat_deg: float
    sub_sol_lon_deg: float
    position_angle_deg: float


def wrap_lon(lon_deg: float | np.ndarray) -> float | np.ndarray:
    return (np.asarray(lon_deg) + 180.0) % 360.0 - 180.0


def orthographic(
    lat_deg: np.ndarray | float,
    lon_deg: np.ndarray | float,
    sub_lat_deg: float,
    sub_lon_deg: float,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    lat = np.radians(lat_deg)
    lon = np.radians(lon_deg)
    lat0 = np.radians(sub_lat_deg)
    lon0 = np.radians(sub_lon_deg)
    dlon = lon - lon0
    zeta = np.sin(lat0) * np.sin(lat) + np.cos(lat0) * np.cos(lat) * np.cos(dlon)
    xi = np.cos(lat) * np.sin(dlon)
    eta = np.cos(lat0) * np.sin(lat) - np.sin(lat0) * np.cos(lat) * np.cos(dlon)
    return xi, eta, zeta


def inverse_orthographic(
    xi: np.ndarray,
    eta: np.ndarray,
    sub_lat_deg: float,
    sub_lon_deg: float,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    rho = np.hypot(xi, eta)
    visible = rho <= 1.0 + 1e-6
    rho_safe = np.clip(rho, 1e-9, 1.0)
    lat0 = np.radians(sub_lat_deg)
    lon0 = np.radians(sub_lon_deg)
    c = np.arcsin(np.clip(rho_safe, 0.0, 1.0))
    lat = np.arcsin(
        np.clip(
            np.cos(c) * np.sin(lat0) + eta * np.sin(c) * np.cos(lat0) / rho_safe,
            -1.0,
            1.0,
        )
    )
    lon = lon0 + np.arctan2(
        xi * np.sin(c),
        rho_safe * np.cos(lat0) * np.cos(c) - eta * np.sin(lat0) * np.sin(c),
    )
    lat = np.where(rho < 1e-9, lat0, lat)
    lon = np.where(rho < 1e-9, lon0, lon)
    return np.degrees(lat), wrap_lon(np.degrees(lon)), visible


def rotate_disk(
    xi: np.ndarray,
    eta: np.ndarray,
    position_angle_deg: float,
    camera_roll_deg: float,
    flip_x: bool,
    flip_y: bool,
) -> tuple[np.ndarray, np.ndarray]:
    angle = np.radians(position_angle_deg + camera_roll_deg)
    cos_a = np.cos(angle)
    sin_a = np.sin(angle)
    # Image y grows downward, so lunar north (eta) points toward -y when roll is 0.
    x = xi * cos_a + eta * sin_a
    y = xi * sin_a - eta * cos_a
    if flip_x:
        x = -x
    if flip_y:
        y = -y
    return x, y


def unrotate_disk(
    x: np.ndarray,
    y: np.ndarray,
    position_angle_deg: float,
    camera_roll_deg: float,
    flip_x: bool,
    flip_y: bool,
) -> tuple[np.ndarray, np.ndarray]:
    if flip_x:
        x = -x
    if flip_y:
        y = -y
    angle = np.radians(position_angle_deg + camera_roll_deg)
    cos_a = np.cos(angle)
    sin_a = np.sin(angle)
    xi = x * cos_a + y * sin_a
    eta = x * sin_a - y * cos_a
    return xi, eta


def project_point(
    lat_deg: float,
    lon_deg: float,
    geometry: MoonGeometry,
    cx: float,
    cy: float,
    radius_px: float,
    camera_roll_deg: float,
    flip_x: bool,
    flip_y: bool,
) -> tuple[float, float] | None:
    xi, eta, zeta = orthographic(
        lat_deg, lon_deg, geometry.sub_obs_lat_deg, geometry.sub_obs_lon_deg
    )
    if float(zeta) <= 0.02:
        return None
    x, y = rotate_disk(
        np.asarray(xi),
        np.asarray(eta),
        geometry.position_angle_deg,
        camera_roll_deg,
        flip_x,
        flip_y,
    )
    return float(cx + x * radius_px), float(cy + y * radius_px)


def incidence_cosine(lat_deg: float, lon_deg: float, geometry: MoonGeometry) -> float:
    lat = np.radians(lat_deg)
    lon = np.radians(lon_deg)
    slat = np.radians(geometry.sub_sol_lat_deg)
    slon = np.radians(geometry.sub_sol_lon_deg)
    return float(
        np.sin(lat) * np.sin(slat) + np.cos(lat) * np.cos(slat) * np.cos(lon - slon)
    )


def pixel_scale_arcsec(pixel_um: float, focal_mm: float, barlow: float) -> float:
    focal = max(focal_mm, 1e-3) * max(barlow, 1e-3)
    return 206.265 * pixel_um / focal


def expected_radius_px(angular_radius_deg: float, pixel_scale: float) -> float:
    return angular_radius_deg * 3600.0 / max(pixel_scale, 1e-6)


def moon_radius_km() -> float:
    return MOON_RADIUS_KM
