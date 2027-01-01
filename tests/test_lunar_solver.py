import math

import cv2
import numpy as np

from lunar_solver.closeup import map_reference_to_frame, solve_closeup
from lunar_solver.dem import load_dem
from lunar_solver.geometry import MoonGeometry
from lunar_solver.render import render_illuminated_moon


def _angle_error(measured: float, expected: float) -> float:
    delta = (measured - expected + 180.0) % 360.0 - 180.0
    return abs(delta)


def test_closeup_recovers_shifted_rotated_fragment():
    geometry = MoonGeometry(
        angular_radius_deg=0.26,
        sub_obs_lat_deg=4.5,
        sub_obs_lon_deg=-2.0,
        sub_sol_lat_deg=1.2,
        sub_sol_lon_deg=-38.0,
        position_angle_deg=12.0,
    )
    dem = load_dem()
    radius = 210.0
    reference, cx, cy = render_illuminated_moon(dem, geometry, radius, camera_roll_deg=0.0)
    reference_u8 = np.clip(reference, 0, 255).astype(np.uint8)

    crop_w, crop_h = 220, 180
    origin_x, origin_y = 168, 196
    fragment = reference_u8[origin_y : origin_y + crop_h, origin_x : origin_x + crop_w].copy()
    assert fragment.shape == (crop_h, crop_w)

    angle = 7.5
    center = (crop_w / 2.0, crop_h / 2.0)
    rotation = cv2.getRotationMatrix2D(center, angle, 1.0)
    rotated = cv2.warpAffine(
        fragment,
        rotation,
        (crop_w, crop_h),
        flags=cv2.INTER_LINEAR,
        borderMode=cv2.BORDER_REFLECT,
    )
    rng = np.random.default_rng(3)
    noisy = rotated.astype(np.float32) + rng.normal(0.0, 7.0, rotated.shape)
    noisy = cv2.GaussianBlur(np.clip(noisy, 0, 255).astype(np.uint8), (0, 0), 1.1)

    # Pixel scale chosen so the solver renders the same disk radius as the source image.
    pixel_um = 5.2
    pixel_scale = geometry.angular_radius_deg * 3600.0 / radius
    focal_mm = 206.265 * pixel_um / pixel_scale
    fit = solve_closeup(
        noisy,
        geometry,
        pixel_um=pixel_um,
        focal_mm=focal_mm,
        barlow=1.0,
        camera_roll_deg=None,
        flip_x=False,
        flip_y=False,
        dem=dem,
    )
    assert fit is not None

    frag_cx = crop_w / 2.0
    frag_cy = crop_h / 2.0
    mapped_x = fit.matrix[0, 0] * frag_cx + fit.matrix[0, 1] * frag_cy + fit.matrix[0, 2]
    mapped_y = fit.matrix[1, 0] * frag_cx + fit.matrix[1, 1] * frag_cy + fit.matrix[1, 2]
    expected_x = origin_x + frag_cx
    expected_y = origin_y + frag_cy
    center_error = math.hypot(mapped_x - expected_x, mapped_y - expected_y)
    # The fragment was rotated in place, so the recovered rotation should undo that angle.
    angle_error = min(
        _angle_error(fit.rotation_deg, angle),
        _angle_error(fit.rotation_deg, -angle),
    )

    # Also confirm the inverse map sends the known reference centre back near the fragment centre.
    back_x, back_y = map_reference_to_frame(fit.matrix, expected_x, expected_y)
    inverse_error = math.hypot(back_x - frag_cx, back_y - frag_cy)

    assert center_error <= 3.0, f"center error {center_error:.2f}px"
    assert inverse_error <= 3.0, f"inverse center error {inverse_error:.2f}px"
    assert angle_error <= 0.5, f"angle error {angle_error:.2f}deg"
    assert cx > 0 and cy > 0


def test_closeup_debug_frame_registers_from_visible_limb():
    from pathlib import Path

    from lunar_solver.closeup import fit_closeup_limb
    from lunar_solver.ephemeris import lunar_geometry

    clip = Path(__file__).resolve().parents[1] / "public" / "debug-media" / "moon-close.mp4"
    capture = cv2.VideoCapture(str(clip))
    ok, frame = capture.read()
    capture.release()
    assert ok and frame is not None
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    scale = min(1.0, 720.0 / max(gray.shape))
    if scale < 1.0:
        gray = cv2.resize(
            gray,
            (round(gray.shape[1] * scale), round(gray.shape[0] * scale)),
            interpolation=cv2.INTER_AREA,
        )
    limb = fit_closeup_limb(gray)
    assert limb is not None
    assert limb[2] > min(gray.shape)

    geometry = lunar_geometry("2012-07-26T20:00:15Z", 47.6409, 6.8652)
    # Optics radius is intentionally wrong: the close-up matcher must recover the scale.
    fit = solve_closeup(
        gray,
        geometry,
        pixel_um=5.19,
        focal_mm=900.0,
        barlow=1.0,
        camera_roll_deg=None,
        flip_x=False,
        flip_y=False,
    )
    assert fit is not None
    assert 0.35 <= fit.scale <= 2.8


def _closeup_sample(frame_index: int) -> np.ndarray:
    from pathlib import Path

    clip = Path(__file__).resolve().parents[1] / "public" / "debug-media" / "moon-close.mp4"
    capture = cv2.VideoCapture(str(clip))
    capture.set(cv2.CAP_PROP_POS_FRAMES, frame_index)
    ok, frame = capture.read()
    capture.release()
    assert ok and frame is not None
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    scale = min(1.0, 720.0 / max(gray.shape))
    if scale < 1.0:
        gray = cv2.resize(
            gray,
            (round(gray.shape[1] * scale), round(gray.shape[0] * scale)),
            interpolation=cv2.INTER_AREA,
        )
    ok, encoded = cv2.imencode(".jpg", gray, [int(cv2.IMWRITE_JPEG_QUALITY), 84])
    assert ok
    decoded = cv2.imdecode(encoded, cv2.IMREAD_GRAYSCALE)
    assert decoded is not None
    return decoded


def test_closeup_debug_clip_registers_across_frames():
    from lunar_solver.ephemeris import lunar_geometry

    geometry = lunar_geometry("2012-07-26T20:00:15Z", 47.6409, 6.8652)
    for frame_index in (0, 30, 105, 140):
        fit = solve_closeup(
            _closeup_sample(frame_index),
            geometry,
            pixel_um=5.19,
            focal_mm=900.0,
            barlow=1.0,
            camera_roll_deg=None,
            flip_x=False,
            flip_y=False,
        )
        assert fit is not None, f"frame {frame_index} was not registered"
        assert 0.35 <= fit.scale <= 2.8


def test_closeup_debug_frame_projects_visible_craters():
    import base64

    from lunar_solver.service import LunarService

    gray = _closeup_sample(30)
    ok, encoded = cv2.imencode(".jpg", gray, [int(cv2.IMWRITE_JPEG_QUALITY), 84])
    assert ok
    service = LunarService()
    result = service.handle(
        {
            "frame_jpeg_b64": base64.b64encode(encoded.tobytes()).decode(),
            "frame_scale": 720.0 / 960.0,
            "frame_width": 960,
            "photo_width": 4272,
            "pixel_um": 5.19,
            "focal_mm": 900.0,
            "barlow": 1.0,
            "lat_deg": 47.6409,
            "lon_deg": 6.8652,
            "utc": "2012-07-26T20:00:15Z",
            "utc_auto": False,
            "flip_x": False,
            "flip_y": False,
            "crop_active": False,
            "draw_maria": True,
            "draw_craters": True,
            "draw_mountains": False,
        }
    )
    assert result["ok"] is True
    names = {feature["name"] for feature in result["features"]}
    assert names & {"Theophilus", "Langrenus", "Fracastorius", "Catharina", "Cyrillus"}
    assert "Deslandres" in names or "Mare Nectaris" in names
