from __future__ import annotations

import csv
from dataclasses import dataclass
from pathlib import Path

from .paths import data_dir


@dataclass(frozen=True)
class LunarFeature:
    name: str
    type: str
    lat_deg: float
    lon_deg: float
    diameter_km: float
    usgs_id: str = ""
    origin: str = ""


def load_catalog(path: Path | None = None) -> list[LunarFeature]:
    csv_path = path or (data_dir() / "moon_nomenclature.csv")
    features: list[LunarFeature] = []
    with csv_path.open(newline="", encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            features.append(
                LunarFeature(
                    name=row["name"],
                    type=row["type"],
                    lat_deg=float(row["lat_deg"]),
                    lon_deg=float(row["lon_deg"]),
                    diameter_km=float(row["diameter_km"]),
                    usgs_id=str(row.get("usgs_id") or ""),
                    origin=str(row.get("origin") or ""),
                )
            )
    return features
