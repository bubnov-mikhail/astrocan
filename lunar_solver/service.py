from __future__ import annotations

import base64
import json
import time
from datetime import datetime, timezone

import cv2
import numpy as np

from .catalog import load_catalog
from .closeup import solve_closeup, track_shift
from .dem import load_dem
from .ephemeris import lunar_geometry
from .full_disk import fit_full_disk
from .geometry import expected_radius_px, pixel_scale_arcsec
from .project import Viewport, project_lunar_features
from .sky import SkyService


class LunarService:
    def __init__(self) -> None:
        self.catalog = load_catalog()
        self.dem = load_dem()
        self.solution: dict | None = None
        self.last_gray: np.ndarray | None = None
        self.last_full_at = 0.0

    def handle(self, request: dict) -> dict:
        if request.get("cmd") == "reset":
            self.solution = None
            self.last_gray = None
            self.last_full_at = 0.0
            return {"ok": True}

        gray, scale = _decode_frame(request)
        pixel_um = float(request.get("pixel_um") or 0.0)
        photo_w = float(request.get("photo_width") or 0.0)
        frame_w = float(request.get("frame_width") or 0.0)
        if pixel_um > 0 and photo_w > 0 and frame_w > 0:
            pixel_um *= photo_w / frame_w
        if scale > 0:
            pixel_um /= scale
        geometry = lunar_geometry(
            None if request.get("utc_auto", True) else request.get("utc"),
            float(request.get("lat_deg", 0.0)),
            float(request.get("lon_deg", 0.0)),
        )
        flip_x = bool(request.get("flip_x", False))
        flip_y = bool(request.get("flip_y", False))
        roll = request.get("camera_roll_deg")
        roll = None if roll is None else float(roll)
        crop_active = bool(request.get("crop_active", False))
        focal_mm = float(request.get("focal_mm") or 0.0)
        barlow = float(request.get("barlow") or 1.0)
        now = time.monotonic()

        tracked = self._try_track(gray, now)
        if tracked is None:
            solved = self._solve(
                gray,
                geometry,
                flip_x,
                flip_y,
                roll,
                crop_active,
                pixel_um,
                focal_mm,
                barlow,
            )
            if solved is not None:
                self.solution = solved
                self.last_full_at = now
            elif not self._hold_track(gray):
                self.solution = None
        self.last_gray = gray

        if self.solution is None:
            return {
                "ok": False,
                "message": "Не удалось привязать кадр к Луне",
                "features": [],
            }

        viewport = Viewport(width=gray.shape[1], height=gray.shape[0])
        features = project_lunar_features(
            self.solution,
            self.catalog,
            viewport,
            {
                "maria": bool(request.get("draw_maria", False)),
                "craters": bool(request.get("draw_craters", False)),
                "mountains": bool(request.get("draw_mountains", False)),
            },
        )
        payload = []
        for feature in features:
            payload.append(
                {
                    "name": feature.name,
                    "type": feature.type,
                    "x": feature.x / scale,
                    "y": feature.y / scale,
                    "lat_deg": feature.lat_deg,
                    "lon_deg": feature.lon_deg,
                    "diameter_km": feature.diameter_km,
                    "illuminated": feature.illuminated,
                    "usgs_id": feature.usgs_id,
                    "origin": feature.origin,
                }
            )
        return {
            "ok": True,
            "mode": self.solution["mode"],
            "confidence": self.solution.get("confidence", 0.0),
            "utc": datetime.now(timezone.utc).isoformat(),
            "geometry": {
                "angularRadiusDeg": geometry.angular_radius_deg,
                "subObsLatDeg": geometry.sub_obs_lat_deg,
                "subObsLonDeg": geometry.sub_obs_lon_deg,
                "subSolLatDeg": geometry.sub_sol_lat_deg,
                "subSolLonDeg": geometry.sub_sol_lon_deg,
                "positionAngleDeg": geometry.position_angle_deg,
            },
            "features": payload,
            "visible": [
                {
                    "name": item["name"],
                    "type": item["type"],
                    "x": item["x"],
                    "y": item["y"],
                    "lat_deg": item["lat_deg"],
                    "lon_deg": item["lon_deg"],
                    "diameter_km": item["diameter_km"],
                }
                for item in payload
            ],
        }

    def _try_track(self, gray: np.ndarray, now: float) -> dict | None:
        if self.solution is None or self.last_gray is None:
            return None
        if now - self.last_full_at >= 1.5:
            return None
        dx, dy, response = track_shift(self.last_gray, gray)
        if response < 0.12:
            self.solution = None
            return None
        self._apply_track(dx, dy)
        return self.solution

    def _hold_track(self, gray: np.ndarray) -> bool:
        if self.solution is None or self.last_gray is None:
            return False
        dx, dy, response = track_shift(self.last_gray, gray)
        if response < 0.12:
            return False
        self._apply_track(dx, dy)
        return True

    def _apply_track(self, dx: float, dy: float) -> None:
        if self.solution is None:
            return
        self.solution["track_dx"] = float(self.solution.get("track_dx", 0.0)) + dx
        self.solution["track_dy"] = float(self.solution.get("track_dy", 0.0)) + dy
        if self.solution["mode"] == "full_disk":
            self.solution["cx"] += dx
            self.solution["cy"] += dy

    def _solve(
        self,
        gray: np.ndarray,
        geometry,
        flip_x: bool,
        flip_y: bool,
        roll: float | None,
        crop_active: bool,
        pixel_um: float,
        focal_mm: float,
        barlow: float,
    ) -> dict | None:
        use_closeup = crop_active
        if not use_closeup and pixel_um > 0 and focal_mm > 0:
            radius = expected_radius_px(
                geometry.angular_radius_deg, pixel_scale_arcsec(pixel_um, focal_mm, barlow)
            )
            if radius * 2.0 > min(gray.shape) * 1.02:
                use_closeup = True

        if not use_closeup:
            fit = fit_full_disk(gray, geometry, roll, flip_x, flip_y)
            if fit is not None:
                return {
                    "mode": "full_disk",
                    "geometry": geometry,
                    "cx": fit.cx,
                    "cy": fit.cy,
                    "radius_px": fit.radius_px,
                    "camera_roll_deg": fit.camera_roll_deg,
                    "flip_x": flip_x,
                    "flip_y": flip_y,
                    "track_dx": 0.0,
                    "track_dy": 0.0,
                    "confidence": min(1.0, fit.inliers / 80.0),
                }

        if pixel_um <= 0 or focal_mm <= 0:
            return None
        closeup = solve_closeup(
            gray,
            geometry,
            pixel_um,
            focal_mm,
            barlow,
            roll,
            flip_x,
            flip_y,
            self.dem,
        )
        if closeup is None:
            return None
        # Label size follows the matched disk, which can differ from the mount optics.
        radius = closeup.ref_radius / max(closeup.scale, 1e-6)
        return {
            "mode": "closeup",
            "geometry": geometry,
            "closeup": closeup,
            "radius_px": radius,
            "camera_roll_deg": closeup.camera_roll_deg,
            "camera_roll_known": roll is not None,
            "flip_x": flip_x,
            "flip_y": flip_y,
            "track_dx": 0.0,
            "track_dy": 0.0,
            "confidence": closeup.confidence,
        }


def _decode_frame(request: dict) -> tuple[np.ndarray, float]:
    raw = base64.b64decode(request["frame_jpeg_b64"])
    data = np.frombuffer(raw, dtype=np.uint8)
    image = cv2.imdecode(data, cv2.IMREAD_GRAYSCALE)
    if image is None:
        raise ValueError("frame decode failed")
    scale = float(request.get("frame_scale") or 1.0)
    return image, scale


def serve() -> None:
    service = LunarService()
    sky = SkyService()
    while True:
        try:
            line = input()
        except EOFError:
            break
        if not line:
            continue
        try:
            request = json.loads(line)
            if request.get("cmd") == "reset":
                service.solution = None
                service.last_gray = None
                service.last_full_at = 0.0
                sky.reset()
                response = {"ok": True}
            elif request.get("target") == "sky":
                gray, scale = _decode_frame(request)
                response = sky.handle(request, gray, scale)
            else:
                response = service.handle(request)
        except Exception as exc:  # noqa: BLE001 - the host needs a JSON error, not a crash
            response = {"ok": False, "message": str(exc), "features": []}
        print(json.dumps(response, ensure_ascii=False), flush=True)
