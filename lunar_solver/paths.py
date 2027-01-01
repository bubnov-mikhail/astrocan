from __future__ import annotations

import os
from pathlib import Path


def data_dir() -> Path:
    override = os.environ.get("ASTROCAN_LUNAR_DATA")
    if override:
        return Path(override)
    here = Path(__file__).resolve().parent.parent / "data"
    if (here / "de421.bsp").exists():
        return here
    return here
