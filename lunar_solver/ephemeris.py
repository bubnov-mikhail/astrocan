from __future__ import annotations

from datetime import datetime, timezone
from functools import lru_cache

import numpy as np
from skyfield.api import load, wgs84
from skyfield.planetarylib import PlanetaryConstants

from .dem import MOON_RADIUS_KM
from .geometry import MoonGeometry, wrap_lon
from .paths import data_dir


@lru_cache(maxsize=1)
def _context():
    data = data_dir()
    planets = PlanetaryConstants()
    planets.read_text(open(data / "moon_080317.tf", "rb"))
    planets.read_text(open(data / "pck00011.tpc", "rb"))
    planets.read_binary(open(data / "moon_pa_de421_1900-2050.bpc", "rb"))
    frame = planets.build_frame_named("MOON_PA_DE421")
    eph = load(str(data / "de421.bsp"))
    return planets, frame, eph, load.timescale()


def _parse_utc(utc: str | datetime | None) -> datetime:
    if utc is None or utc == "":
        return datetime.now(timezone.utc)
    if isinstance(utc, datetime):
        if utc.tzinfo is None:
            return utc.replace(tzinfo=timezone.utc)
        return utc.astimezone(timezone.utc)
    text = utc.replace("Z", "+00:00")
    parsed = datetime.fromisoformat(text)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _latlon(vector: np.ndarray) -> tuple[float, float]:
    x, y, z = vector
    lat = float(np.degrees(np.arctan2(z, np.hypot(x, y))))
    lon = float(wrap_lon(np.degrees(np.arctan2(y, x))))
    return lat, lon


def _position_angle(pole_icrf: np.ndarray, moon_icrf: np.ndarray) -> float:
    direction = moon_icrf / np.linalg.norm(moon_icrf)
    north = np.array([0.0, 0.0, 1.0])
    north = north - np.dot(north, direction) * direction
    north_norm = np.linalg.norm(north)
    if north_norm < 1e-9:
        return 0.0
    north /= north_norm
    east = np.cross(direction, north)
    east /= np.linalg.norm(east)
    pole = pole_icrf - np.dot(pole_icrf, direction) * direction
    return float(np.degrees(np.arctan2(np.dot(pole, east), np.dot(pole, north))))


def lunar_geometry(
    utc: str | datetime | None,
    lat_deg: float,
    lon_deg: float,
    elevation_m: float = 0.0,
) -> MoonGeometry:
    _, frame, eph, ts = _context()
    when = _parse_utc(utc)
    t = ts.from_datetime(when)
    observer = eph["earth"] + wgs84.latlon(lat_deg, lon_deg, elevation_m)
    moon = eph["moon"]
    sun = eph["sun"]
    apparent = observer.at(t).observe(moon).apparent()
    distance_km = float(apparent.distance().km)
    angular_radius_deg = float(np.degrees(np.arcsin(MOON_RADIUS_KM / distance_km)))

    obs_vec = (observer - moon).at(t).frame_xyz(frame).km
    sub_obs_lat, sub_obs_lon = _latlon(np.asarray(obs_vec, dtype=float))
    sol_vec = (sun - moon).at(t).frame_xyz(frame).km
    sub_sol_lat, sub_sol_lon = _latlon(np.asarray(sol_vec, dtype=float))

    rotation = frame.rotation_at(t)
    pole_icrf = rotation.T @ np.array([0.0, 0.0, 1.0])
    moon_icrf = apparent.position.au
    return MoonGeometry(
        angular_radius_deg=angular_radius_deg,
        sub_obs_lat_deg=sub_obs_lat,
        sub_obs_lon_deg=sub_obs_lon,
        sub_sol_lat_deg=sub_sol_lat,
        sub_sol_lon_deg=sub_sol_lon,
        position_angle_deg=_position_angle(pole_icrf, np.asarray(moon_icrf, dtype=float)),
    )
