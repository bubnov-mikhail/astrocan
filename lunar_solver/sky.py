from __future__ import annotations

import json
import math
from functools import lru_cache

import numpy as np
import cv2
from PIL import Image
from skyfield.api import wgs84

from .ephemeris import _context, _parse_utc
from .paths import data_dir
from .tetra3 import Tetra3
from .tetra3.tetra3 import _compute_centroids, _compute_vectors, _find_rotation_matrix

PLANETS = (
    ("mercury", "Меркурий", ("mercury", "меркурий"), "mercury"),
    ("venus", "Венера", ("venus", "венера"), "venus"),
    ("mars", "Марс", ("mars", "марс"), "mars"),
    ("jupiter", "Юпитер", ("jupiter", "юпитер"), "jupiter barycenter"),
    ("saturn", "Сатурн", ("saturn", "сатурн"), "saturn barycenter"),
    ("uranus", "Уран", ("uranus", "уран"), "uranus barycenter"),
    ("neptune", "Нептун", ("neptune", "нептун"), "neptune barycenter"),
)

def _radec_vector(ra_deg: float, dec_deg: float) -> np.ndarray:
    ra = math.radians(ra_deg)
    dec = math.radians(dec_deg)
    return np.array(
        [math.cos(dec) * math.cos(ra), math.cos(dec) * math.sin(ra), math.sin(dec)],
        dtype=float,
    )


def _angular_sep_deg(ra1: float, dec1: float, ra2: float, dec2: float) -> float:
    v1 = _radec_vector(ra1, dec1)
    v2 = _radec_vector(ra2, dec2)
    dot = float(np.clip(np.dot(v1, v2), -1.0, 1.0))
    return math.degrees(math.acos(dot))


@lru_cache(maxsize=1)
def _solver() -> Tetra3:
    solver = Tetra3(load_database=None)
    solver.load_database(data_dir() / "tetra3_default_database.npz")
    return solver


@lru_cache(maxsize=1)
def _star_names() -> dict[str, str]:
    path = data_dir() / "sky_star_names.json"
    if not path.exists():
        return {}
    return json.loads(path.read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def _deep_catalog() -> list[dict]:
    path = data_dir() / "sky_deep.json"
    if not path.exists():
        return []
    return json.loads(path.read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def _comets() -> list[dict]:
    path = data_dir() / "sky_comets.json"
    if not path.exists():
        return []
    return json.loads(path.read_text(encoding="utf-8"))


def _kepler_eccentric(mean_anomaly: float, eccentricity: float) -> float:
    anomaly = mean_anomaly
    for _ in range(16):
        anomaly -= (anomaly - eccentricity * math.sin(anomaly) - mean_anomaly) / (
            1.0 - eccentricity * math.cos(anomaly)
        )
    return anomaly


def _comet_heliocentric_au(comet: dict, jd_tdb: float) -> np.ndarray:
    eccentricity = float(comet["e"])
    semi_major = float(comet["a_au"])
    inclination = math.radians(float(comet["i_deg"]))
    node = math.radians(float(comet["node_deg"]))
    peri = math.radians(float(comet["peri_deg"]))
    mean0 = math.radians(float(comet["mean_anomaly_deg"]))
    motion = math.radians(float(comet["mean_motion_deg"]))
    mean = mean0 + motion * (jd_tdb - float(comet["epoch_jd"]))
    mean = (mean + math.pi) % (2.0 * math.pi) - math.pi
    ecc = _kepler_eccentric(mean, eccentricity)
    xv = semi_major * (math.cos(ecc) - eccentricity)
    yv = semi_major * math.sqrt(max(0.0, 1.0 - eccentricity * eccentricity)) * math.sin(ecc)
    cos_p, sin_p = math.cos(peri), math.sin(peri)
    cos_n, sin_n = math.cos(node), math.sin(node)
    cos_i, sin_i = math.cos(inclination), math.sin(inclination)
    x = (cos_n * cos_p - sin_n * sin_p * cos_i) * xv + (-cos_n * sin_p - sin_n * cos_p * cos_i) * yv
    y = (sin_n * cos_p + cos_n * sin_p * cos_i) * xv + (-sin_n * sin_p + cos_n * cos_p * cos_i) * yv
    z = (sin_p * sin_i) * xv + (cos_p * sin_i) * yv
    eps = math.radians(23.4392911)
    return np.array(
        [x, y * math.cos(eps) - z * math.sin(eps), y * math.sin(eps) + z * math.cos(eps)],
        dtype=float,
    )


def _vector_radec(vector: np.ndarray) -> tuple[float, float]:
    x, y, z = vector / np.linalg.norm(vector)
    ra = math.degrees(math.atan2(y, x)) % 360.0
    dec = math.degrees(math.asin(float(np.clip(z, -1.0, 1.0))))
    return ra, dec


def _observer_state(utc, lat_deg: float, lon_deg: float):
    _, _, eph, ts = _context()
    when = _parse_utc(utc)
    t = ts.from_datetime(when)
    observer = eph["earth"] + wgs84.latlon(lat_deg, lon_deg)
    return eph, t, observer


def _planet_radec(planet_id: str, utc, lat_deg: float, lon_deg: float) -> tuple[float, float] | None:
    match = next((item for item in PLANETS if item[0] == planet_id), None)
    if match is None:
        return None
    eph, t, observer = _observer_state(utc, lat_deg, lon_deg)
    apparent = observer.at(t).observe(eph[match[3]]).apparent()
    ra, dec, _ = apparent.radec()
    return float(ra._degrees), float(dec.degrees)


def _comet_radec(comet: dict, utc, lat_deg: float, lon_deg: float) -> tuple[float, float]:
    eph, t, observer = _observer_state(utc, lat_deg, lon_deg)
    heliocentric = _comet_heliocentric_au(comet, float(t.tdb))
    observer_helio = observer.at(t).position.au - eph["sun"].at(t).position.au
    return _vector_radec(heliocentric - observer_helio)


def _solve_gray(gray: np.ndarray) -> dict | None:
    solver = _solver()
    image = Image.fromarray(gray)
    for sigma in (2.0, 1.5, 3.0, 2.5):
        result = solver.solve_from_image(
            image,
            sigma=sigma,
            solve_timeout=1800,
            return_matches=True,
        )
        if result.get("RA") is not None:
            return result
    return None


def _rotation_from_solution(solution: dict, size: tuple[int, int]) -> np.ndarray | None:
    centroids = solution.get("matched_centroids")
    stars = solution.get("matched_stars")
    fov = solution.get("FOV")
    if not centroids or not stars or not fov:
        return None
    image_vectors = _compute_vectors(np.asarray(centroids, dtype=float), size, math.radians(float(fov)))
    catalog = np.array([_radec_vector(float(star[0]), float(star[1])) for star in stars], dtype=float)
    if len(image_vectors) < 3:
        return None
    return _find_rotation_matrix(image_vectors, catalog)


def _project(
    rotation: np.ndarray,
    ra_deg: float,
    dec_deg: float,
    size: tuple[int, int],
    fov_deg: float,
) -> tuple[float, float] | None:
    image_vector = rotation @ _radec_vector(ra_deg, dec_deg)
    if image_vector[0] <= 0.05:
        return None
    centroids = _compute_centroids(
        image_vector[None, :],
        size,
        math.radians(fov_deg),
        trim=False,
    )
    y, x = centroids[0]
    return float(x), float(y)


def _inside(x: float, y: float, width: int, height: int, pad: float = 8.0) -> bool:
    return -pad <= x < width + pad and -pad <= y < height + pad


def _unmap_xy(x: float, y: float, width: int, height: int, flip_x: bool, flip_y: bool) -> tuple[float, float]:
    if flip_x:
        x = (width - 1) - x
    if flip_y:
        y = (height - 1) - y
    return x, y


def _feature(name: str, kind: str, x: float, y: float, ra_deg: float, dec_deg: float, mag: float | None = None) -> dict:
    item = {
        "name": name,
        "type": kind,
        "x": x,
        "y": y,
        "lat_deg": dec_deg,
        "lon_deg": ra_deg,
        "diameter_km": 0.0,
        "illuminated": True,
    }
    if mag is not None:
        item["magnitude"] = mag
    return item


def _same_star_field(previous: np.ndarray, current: np.ndarray) -> bool:
    if previous.shape != current.shape:
        return False
    left = cv2.resize(previous, (160, 90)).astype(np.float32)
    right = cv2.resize(current, (160, 90)).astype(np.float32)
    left -= float(left.mean())
    right -= float(right.mean())
    denom = float(np.linalg.norm(left) * np.linalg.norm(right))
    if denom <= 1e-6:
        return False
    return float(np.dot(left.ravel(), right.ravel()) / denom) >= 0.5


class SkyService:
    def __init__(self) -> None:
        self.pointing: dict | None = None
        self.last_gray: np.ndarray | None = None

    def reset(self) -> None:
        self.pointing = None
        self.last_gray = None

    def handle(self, request: dict, gray: np.ndarray, scale: float) -> dict:
        solved = self._solve_any_orientation(gray)
        if solved is not None:
            self.pointing = solved
            self.last_gray = gray
        elif (
            self.pointing is None
            or self.last_gray is None
            or not _same_star_field(self.last_gray, gray)
        ):
            self.pointing = None
            self.last_gray = None
            return {
                "ok": False,
                "message": "Не удалось определить направление окуляра",
                "features": [],
            }

        pointing = self.pointing
        rotation = pointing["rotation"]
        size = (gray.shape[0], gray.shape[1])
        fov = float(pointing["fov"])
        width, height = gray.shape[1], gray.shape[0]
        features: list[dict] = []

        if request.get("draw_stars"):
            features.extend(
                self._star_labels(
                    rotation,
                    size,
                    fov,
                    int(request.get("star_limit") or 20),
                    width,
                    height,
                    pointing,
                    scale,
                )
            )
        utc = None if request.get("utc_auto", True) else request.get("utc")
        lat = float(request.get("lat_deg") or 0.0)
        lon = float(request.get("lon_deg") or 0.0)
        if request.get("draw_planets"):
            features.extend(self._planet_labels(rotation, size, fov, width, height, pointing, scale, utc, lat, lon))
        if request.get("draw_comets"):
            features.extend(self._comet_labels(rotation, size, fov, width, height, pointing, scale, utc, lat, lon))
        if request.get("draw_galaxies") or request.get("draw_nebulae"):
            features.extend(
                self._deep_labels(
                    rotation,
                    size,
                    fov,
                    width,
                    height,
                    pointing,
                    scale,
                    bool(request.get("draw_galaxies")),
                    bool(request.get("draw_nebulae")),
                )
            )

        guide = None
        search = str(request.get("search_planet") or "").strip().lower()
        if search:
            guide = self._planet_guide(search, rotation, size, fov, width, height, pointing, scale, utc, lat, lon)

        return {
            "ok": True,
            "mode": "sky",
            "ra_deg": pointing["ra"],
            "dec_deg": pointing["dec"],
            "roll_deg": pointing["roll"],
            "fov_deg": fov,
            "features": features,
            "guide": guide,
        }

    def _solve_any_orientation(self, gray: np.ndarray) -> dict | None:
        height, width = gray.shape
        variants = (
            (False, False, gray),
            (True, False, np.ascontiguousarray(np.fliplr(gray))),
            (False, True, np.ascontiguousarray(np.flipud(gray))),
            (True, True, np.ascontiguousarray(np.flipud(np.fliplr(gray)))),
        )
        for flip_x, flip_y, image in variants:
            result = _solve_gray(image)
            if result is None:
                continue
            rotation = _rotation_from_solution(result, (height, width))
            if rotation is None:
                continue
            return {
                "ra": float(result["RA"]),
                "dec": float(result["Dec"]),
                "roll": float(result["Roll"]),
                "fov": float(result["FOV"]),
                "rotation": rotation,
                "flip_x": flip_x,
                "flip_y": flip_y,
                "width": width,
                "height": height,
            }
        return None

    def _map_point(self, x: float, y: float, pointing: dict, scale: float) -> tuple[float, float]:
        x, y = _unmap_xy(x, y, pointing["width"], pointing["height"], pointing["flip_x"], pointing["flip_y"])
        if scale > 0:
            return x / scale, y / scale
        return x, y

    def _star_labels(self, rotation, size, fov, limit, width, height, pointing, scale) -> list[dict]:
        solver = _solver()
        table = solver.star_table
        ids = solver.star_catalog_IDs
        names = _star_names()
        ra0 = pointing["ra"]
        dec0 = pointing["dec"]
        radius = 0.5 * math.hypot(fov, fov * height / max(width, 1)) + 0.4
        candidates = []
        for index, star in enumerate(table):
            ra = math.degrees(float(star[0])) % 360.0
            dec = math.degrees(float(star[1]))
            mag = float(star[5])
            if _angular_sep_deg(ra0, dec0, ra, dec) > radius:
                continue
            projected = _project(rotation, ra, dec, size, fov)
            if projected is None:
                continue
            x, y = projected
            if not _inside(x, y, width, height, pad=0.0):
                continue
            hip = int(ids[index]) if ids is not None else index
            label = names.get(str(hip), f"HIP {hip}")
            candidates.append((mag, label, x, y, ra, dec))
        # Brightest first: smaller or negative magnitude, then larger magnitude.
        candidates.sort(key=lambda item: (item[0], item[1]))
        limit = max(1, min(int(limit), 200))
        labels = []
        for mag, label, x, y, ra, dec in candidates[:limit]:
            mx, my = self._map_point(x, y, pointing, scale)
            labels.append(_feature(label, "star", mx, my, ra, dec, mag))
        return labels

    def _planet_labels(self, rotation, size, fov, width, height, pointing, scale, utc, lat, lon) -> list[dict]:
        labels = []
        for planet_id, name, _aliases, _body in PLANETS:
            radec = _planet_radec(planet_id, utc, lat, lon)
            if radec is None:
                continue
            ra, dec = radec
            projected = _project(rotation, ra, dec, size, fov)
            if projected is None:
                continue
            x, y = projected
            if not _inside(x, y, width, height, pad=0.0):
                continue
            mx, my = self._map_point(x, y, pointing, scale)
            labels.append(_feature(name, "planet", mx, my, ra, dec))
        return labels

    def _comet_labels(self, rotation, size, fov, width, height, pointing, scale, utc, lat, lon) -> list[dict]:
        labels = []
        for comet in _comets():
            ra, dec = _comet_radec(comet, utc, lat, lon)
            projected = _project(rotation, ra, dec, size, fov)
            if projected is None:
                continue
            x, y = projected
            if not _inside(x, y, width, height, pad=0.0):
                continue
            mx, my = self._map_point(x, y, pointing, scale)
            labels.append(_feature(comet["name"], "comet", mx, my, ra, dec))
        return labels

    def _deep_labels(self, rotation, size, fov, width, height, pointing, scale, galaxies, nebulae) -> list[dict]:
        labels = []
        ra0 = pointing["ra"]
        dec0 = pointing["dec"]
        radius = 0.5 * math.hypot(fov, fov * height / max(width, 1)) + 0.6
        for item in _deep_catalog():
            kind = item["type"]
            if kind == "galaxy" and not galaxies:
                continue
            if kind != "galaxy" and not nebulae:
                continue
            ra = float(item["ra_deg"])
            dec = float(item["dec_deg"])
            if _angular_sep_deg(ra0, dec0, ra, dec) > radius:
                continue
            projected = _project(rotation, ra, dec, size, fov)
            if projected is None:
                continue
            x, y = projected
            if not _inside(x, y, width, height, pad=0.0):
                continue
            mx, my = self._map_point(x, y, pointing, scale)
            labels.append(_feature(item["name"], kind, mx, my, ra, dec))
        return labels

    def _planet_guide(self, search, rotation, size, fov, width, height, pointing, scale, utc, lat, lon) -> dict | None:
        planet_id = _match_planet(search)
        if planet_id is None:
            return None
        radec = _planet_radec(planet_id, utc, lat, lon)
        if radec is None:
            return None
        ra, dec = radec
        name = next(item[1] for item in PLANETS if item[0] == planet_id)
        projected = _project(rotation, ra, dec, size, fov)
        cx, cy = width / 2.0, height / 2.0
        if projected is None:
            image_vector = rotation @ _radec_vector(ra, dec)
            dx = float(-image_vector[1])
            dy = float(-image_vector[2])
        else:
            dx = projected[0] - cx
            dy = projected[1] - cy
        if pointing["flip_x"]:
            dx = -dx
        if pointing["flip_y"]:
            dy = -dy
        length = math.hypot(dx, dy) or 1.0
        dx /= length
        dy /= length
        inside = False
        if projected is not None:
            x, y = projected
            inside = _inside(x, y, width, height, pad=0.0)
        if inside and projected is not None:
            mx, my = self._map_point(projected[0], projected[1], pointing, scale)
            return {"name": name, "x": mx, "y": my, "dx": dx, "dy": dy, "outside": False}
        # Place the arrow on the displayed frame edge.
        disp_w = width / scale if scale else width
        disp_h = height / scale if scale else height
        edge_x, edge_y = _edge_point(disp_w, disp_h, dx, dy)
        return {"name": name, "x": edge_x, "y": edge_y, "dx": dx, "dy": dy, "outside": True}


def _match_planet(text: str) -> str | None:
    needle = text.strip().lower()
    if not needle:
        return None
    for planet_id, name, aliases, _body in PLANETS:
        options = (planet_id, name.lower(), *aliases)
        if needle in options or any(option.startswith(needle) for option in options):
            return planet_id
    return None


def _edge_point(width: float, height: float, dx: float, dy: float) -> tuple[float, float]:
    cx, cy = width / 2.0, height / 2.0
    tx = (width / 2.0 - 18.0) / abs(dx) if abs(dx) > 1e-6 else float("inf")
    ty = (height / 2.0 - 18.0) / abs(dy) if abs(dy) > 1e-6 else float("inf")
    scale = min(tx, ty)
    return cx + dx * scale, cy + dy * scale
