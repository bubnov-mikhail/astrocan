from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image

from .paths import data_dir

MOON_RADIUS_KM = 1737.4


def load_dem(path: Path | None = None) -> np.ndarray:
    """Return height in metres on an equirectangular grid, north at row 0."""
    dem_path = path or (data_dir() / "moon_dem_2048x1024.png")
    raw = np.array(Image.open(dem_path))
    if raw.ndim == 3:
        raw = raw[..., 0]
    return raw.astype(np.float32) * 0.5 - 10000.0


def sample_dem(dem: np.ndarray, lat_deg: np.ndarray, lon_deg: np.ndarray) -> np.ndarray:
    height, width = dem.shape
    lon = np.mod(lon_deg + 180.0, 360.0)
    x = lon / 360.0 * width
    y = (90.0 - lat_deg) / 180.0 * (height - 1)
    x0 = np.floor(x).astype(np.int32) % width
    x1 = (x0 + 1) % width
    y0 = np.clip(np.floor(y).astype(np.int32), 0, height - 1)
    y1 = np.clip(y0 + 1, 0, height - 1)
    wx = (x - np.floor(x)).astype(np.float32)
    wy = (y - np.floor(y)).astype(np.float32)
    top = dem[y0, x0] * (1.0 - wx) + dem[y0, x1] * wx
    bottom = dem[y1, x0] * (1.0 - wx) + dem[y1, x1] * wx
    return top * (1.0 - wy) + bottom * wy
