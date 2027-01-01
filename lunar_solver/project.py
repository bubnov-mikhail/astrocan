from __future__ import annotations

from dataclasses import dataclass

from .catalog import LunarFeature
from .closeup import CloseupFit, map_reference_to_frame
from .geometry import MoonGeometry, incidence_cosine, project_point


@dataclass
class Viewport:
    width: int
    height: int
    crop_x: float = 0.0
    crop_y: float = 0.0
    crop_w: float | None = None
    crop_h: float | None = None


@dataclass
class ProjectedFeature:
    name: str
    type: str
    x: float
    y: float
    lat_deg: float
    lon_deg: float
    diameter_km: float
    illuminated: bool
    usgs_id: str = ""
    origin: str = ""


TYPE_GROUPS = {
    "maria": {"Mare"},
    "craters": {"Crater"},
    "mountains": {"Mons"},
}


def _min_diameter_km(radius_px: float, requested: float | None) -> float:
    if requested is not None and requested > 0:
        return requested
    # Keep labels from merging: require roughly 16 px of feature diameter.
    moon_diameter_km = 3474.8
    px_per_km = max(radius_px * 2.0 / moon_diameter_km, 1e-6)
    return max(18.0, 16.0 / px_per_km)


def project_lunar_features(
    solution: dict,
    catalog: list[LunarFeature],
    viewport: Viewport,
    filters: dict | None = None,
) -> list[ProjectedFeature]:
    filters = filters or {}
    geometry: MoonGeometry = solution["geometry"]
    enabled = set()
    if filters.get("maria", False):
        enabled |= TYPE_GROUPS["maria"]
    if filters.get("craters", False):
        enabled |= TYPE_GROUPS["craters"]
    if filters.get("mountains", False):
        enabled |= TYPE_GROUPS["mountains"]
    if filters.get("types"):
        enabled = set(filters["types"])
    if not enabled:
        return []

    radius = float(solution.get("radius_px") or 0.0)
    min_diameter = _min_diameter_km(radius, filters.get("min_diameter_km"))
    crop_w = viewport.crop_w if viewport.crop_w is not None else viewport.width
    crop_h = viewport.crop_h if viewport.crop_h is not None else viewport.height

    projected: list[ProjectedFeature] = []
    for feature in catalog:
        if feature.type not in enabled:
            continue
        if feature.diameter_km and feature.diameter_km < min_diameter:
            continue
        point = _project_feature(solution, geometry, feature)
        if point is None:
            continue
        x, y = point
        x -= viewport.crop_x
        y -= viewport.crop_y
        if x < -8 or y < -8 or x > crop_w + 8 or y > crop_h + 8:
            continue
        mu = incidence_cosine(feature.lat_deg, feature.lon_deg, geometry)
        if mu < -0.05:
            continue
        projected.append(
            ProjectedFeature(
                name=feature.name,
                type=feature.type,
                x=x,
                y=y,
                lat_deg=feature.lat_deg,
                lon_deg=feature.lon_deg,
                diameter_km=feature.diameter_km,
                illuminated=mu > 0.12,
                usgs_id=feature.usgs_id,
                origin=feature.origin,
            )
        )
    projected.sort(key=lambda item: (-item.diameter_km, item.name))
    return _declutter(projected)


def _project_feature(solution: dict, geometry: MoonGeometry, feature: LunarFeature):
    mode = solution["mode"]
    if mode == "full_disk":
        return project_point(
            feature.lat_deg,
            feature.lon_deg,
            geometry,
            solution["cx"],
            solution["cy"],
            solution["radius_px"],
            solution["camera_roll_deg"],
            solution["flip_x"],
            solution["flip_y"],
        )
    closeup: CloseupFit = solution["closeup"]
    # The reference disk was rendered with the roll used by the solver.
    ref = project_point(
        feature.lat_deg,
        feature.lon_deg,
        geometry,
        closeup.ref_cx,
        closeup.ref_cy,
        closeup.ref_radius,
        closeup.camera_roll_deg - closeup.rotation_deg,
        solution["flip_x"],
        solution["flip_y"],
    )
    if ref is None:
        return None
    x, y = map_reference_to_frame(closeup.matrix, ref[0], ref[1])
    x += float(solution.get("track_dx", 0.0))
    y += float(solution.get("track_dy", 0.0))
    return x, y


def _declutter(features: list[ProjectedFeature]) -> list[ProjectedFeature]:
    placed: list[ProjectedFeature] = []
    for feature in features:
        candidate = feature
        offsets = [(0, 0), (10, -8), (-10, -8), (12, 10), (-12, 10), (0, 14), (0, -14)]
        accepted = False
        for dx, dy in offsets:
            trial_x = feature.x + dx
            trial_y = feature.y + dy
            if all((trial_x - other.x) ** 2 + (trial_y - other.y) ** 2 >= 46 ** 2 for other in placed):
                candidate = ProjectedFeature(
                    name=feature.name,
                    type=feature.type,
                    x=trial_x,
                    y=trial_y,
                    lat_deg=feature.lat_deg,
                    lon_deg=feature.lon_deg,
                    diameter_km=feature.diameter_km,
                    illuminated=feature.illuminated,
                    usgs_id=feature.usgs_id,
                    origin=feature.origin,
                )
                accepted = True
                break
        if accepted:
            placed.append(candidate)
    return placed
