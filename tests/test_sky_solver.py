import cv2
import numpy as np

from lunar_solver.sky import SkyService, _comet_heliocentric_au, _comets


def _frame():
    capture = cv2.VideoCapture("public/debug-media/star-live.mp4")
    capture.set(cv2.CAP_PROP_POS_MSEC, 1000)
    ok, frame = capture.read()
    capture.release()
    assert ok
    return cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)


def test_star_limit_keeps_brightest_first():
    gray = _frame()
    result = SkyService().handle(
        {
            "draw_stars": True,
            "star_limit": 6,
            "draw_nebulae": True,
            "utc_auto": True,
            "lat_deg": 0.0,
            "lon_deg": 0.0,
        },
        gray,
        1.0,
    )
    assert result["ok"]
    assert abs(result["ra_deg"] - 299.77) < 0.05
    assert abs(result["dec_deg"] - 22.80) < 0.05
    stars = [item for item in result["features"] if item["type"] == "star"]
    assert 1 <= len(stars) <= 6
    magnitudes = [item["magnitude"] for item in stars]
    assert magnitudes == sorted(magnitudes)
    names = [item["name"] for item in result["features"]]
    assert any(name.startswith("M27") for name in names)


def test_sky_solve_survives_mirrors():
    gray = _frame()
    request = {
        "draw_stars": False,
        "draw_nebulae": True,
        "utc_auto": True,
        "lat_deg": 0.0,
        "lon_deg": 0.0,
    }
    base = SkyService().handle(request, gray, 1.0)
    mirrored = SkyService().handle(request, np.ascontiguousarray(np.fliplr(gray)), 1.0)
    assert base["ok"] and mirrored["ok"]
    assert abs(base["ra_deg"] - mirrored["ra_deg"]) < 0.05
    assert abs(base["dec_deg"] - mirrored["dec_deg"]) < 0.05
    m27 = next(item for item in base["features"] if item["name"].startswith("M27"))
    m27_mirror = next(item for item in mirrored["features"] if item["name"].startswith("M27"))
    assert abs(m27_mirror["x"] - ((gray.shape[1] - 1) - m27["x"])) < 3
    assert abs(m27_mirror["y"] - m27["y"]) < 3


def _clip_frame(path: str):
    capture = cv2.VideoCapture(path)
    capture.set(cv2.CAP_PROP_POS_MSEC, 1000)
    ok, frame = capture.read()
    capture.release()
    assert ok
    return cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)


def test_moon_and_planet_frames_do_not_crash_or_keep_star_labels():
    request = {
        "draw_stars": True,
        "star_limit": 6,
        "draw_nebulae": True,
        "utc_auto": True,
        "lat_deg": 0.0,
        "lon_deg": 0.0,
    }
    service = SkyService()
    stars = service.handle(request, _frame(), 1.0)
    assert stars["ok"]
    for path in (
        "public/debug-media/moon-close.mp4",
        "public/debug-media/moon-full.mp4",
        "public/debug-media/jupiter.mp4",
        "public/debug-media/saturn-drift.mp4",
        "public/debug-media/mars.mp4",
    ):
        result = service.handle(request, _clip_frame(path), 1.0)
        assert result["ok"] is False
        assert result["features"] == []
        assert result["message"] == "Не удалось определить направление окуляра"


def test_encke_perihelion_distance():
    comet = next(item for item in _comets() if item["name_en"].startswith("2P"))
    perihelion = comet["epoch_jd"] - comet["mean_anomaly_deg"] / comet["mean_motion_deg"]
    radius = float(np.linalg.norm(_comet_heliocentric_au(comet, perihelion)))
    expected = comet["a_au"] * (1.0 - comet["e"])
    assert abs(radius - expected) < 1e-6
