"""On-demand analysis of a point or a polygon against the processed rasters.

Everything is read from the COGs in data/processed and data/reference, so every number the
app shows for a point or a drawn polygon is computed here, from the same files as the maps.
"""
from __future__ import annotations

import json
from functools import lru_cache

import numpy as np
import rasterio
from pyproj import Geod, Transformer
from rasterio.mask import raster_geometry_mask
from shapely.geometry import box, mapping, shape
from shapely.ops import unary_union

from science.alerts import reproject_geom
from science.config import BBOX, PROCESSED_DIR, REFERENCE_DIR, WORLDCOVER

GEOD = Geod(ellps="WGS84")
MAX_AREA_KM2 = 1500.0
CHANGE_CLASSES = {0: "no_change", 1: "persistent", 2: "recent", 3: "water", 255: "nodata"}


class AnalysisError(ValueError):
    def __init__(self, message: str, code: str = "analysis"):
        super().__init__(message)
        self.code = code


@lru_cache(maxsize=1)
def dates() -> list[str]:
    return sorted(p.name for p in PROCESSED_DIR.iterdir() if (p / "manifest.json").exists())


@lru_cache(maxsize=1)
def grid():
    with rasterio.open(PROCESSED_DIR / "change" / "change_classes.tif") as src:
        return src.transform, src.crs.to_epsg(), src.shape


def _paths() -> dict[str, str]:
    p = {"classes": PROCESSED_DIR / "change" / "change_classes.tif",
         "worldcover": REFERENCE_DIR / "worldcover_2021_20m.tif"}
    for k in ("12", "23", "13"):
        p[f"hv_diff_{k}"] = PROCESSED_DIR / "change" / f"hv_diff_{k}.tif"
    for d in dates():
        for q in ("hh_db_harmonized", "hv_db_harmonized", "ratio_db", "rvi"):
            p[f"{q}:{d}"] = PROCESSED_DIR / d / f"{q}.tif"
    classification = PROCESSED_DIR / "classification.tif"
    if classification.exists():
        p["classification"] = classification
    return {k: str(v) for k, v in p.items()}


def _nan(v) -> float | None:
    v = float(v)
    return None if not np.isfinite(v) else round(v, 3)


def point(lon: float, lat: float) -> dict:
    if not (BBOX[0] <= lon <= BBOX[2] and BBOX[1] <= lat <= BBOX[3]):
        raise AnalysisError("The point is outside the study area (lon 9.2-9.8, lat 0.1-0.8).", "pointOutside")
    transform, epsg, _ = grid()
    x, y = Transformer.from_crs(4326, epsg, always_xy=True).transform(lon, lat)
    paths = _paths()
    values = {}
    for k, path in paths.items():
        with rasterio.open(path) as src:
            values[k] = next(src.sample([(x, y)]))[0]
    series = [{
        "date": d,
        "hh_db": _nan(values[f"hh_db_harmonized:{d}"]),
        "hv_db": _nan(values[f"hv_db_harmonized:{d}"]),
        "ratio_db": _nan(values[f"ratio_db:{d}"]),
        "rvi": _nan(values[f"rvi:{d}"]),
    } for d in dates()]
    wc = int(values["worldcover"])
    out = {
        "lon": lon, "lat": lat,
        "series": series,
        "hv_change_db": {k: _nan(values[f"hv_diff_{k}"]) for k in ("12", "23", "13")},
        "change_class": CHANGE_CLASSES.get(int(values["classes"]), "unknown"),
        "worldcover": WORLDCOVER.get(wc, "nodata") if wc else "nodata",
        "pixel": {"size_m": abs(transform.a), "epsg": epsg, "x": round(x, 1), "y": round(y, 1)},
    }
    if "classification" in values:
        from science.classify import CLASSES
        c = int(values["classification"])
        out["classification"] = CLASSES.get(c) if c else None
    return out


def _parse_geometry(payload) -> object:
    if isinstance(payload, str):
        payload = json.loads(payload)
    t = payload.get("type")
    if t == "FeatureCollection":
        geoms = [shape(f["geometry"]) for f in payload.get("features", []) if f.get("geometry")]
    elif t == "Feature":
        geoms = [shape(payload["geometry"])]
    else:
        geoms = [shape(payload)]
    polys = [g for g in geoms if g.geom_type in ("Polygon", "MultiPolygon")]
    if not polys:
        raise AnalysisError("No polygon found. Draw a polygon or drop a GeoJSON/KML file containing polygons.", "noPolygon")
    g = unary_union(polys).buffer(0)
    clipped = g.intersection(box(*BBOX))
    if clipped.is_empty:
        raise AnalysisError("The polygon does not overlap the study area.", "polygonOutside")
    return g, clipped


def polygon(payload) -> dict:
    full, g = _parse_geometry(payload)
    area_km2 = abs(GEOD.geometry_area_perimeter(g)[0]) / 1e6
    if area_km2 > MAX_AREA_KM2:
        raise AnalysisError(f"The polygon covers {area_km2:.0f} km² of the study area; the limit is {MAX_AREA_KM2:.0f} km².", "polygonTooLarge")
    transform, epsg, shape_ = grid()
    gu = reproject_geom(g, Transformer.from_crs(4326, epsg, always_xy=True))
    paths = _paths()

    with rasterio.open(paths["classes"]) as src:
        outside, _, win = raster_geometry_mask(src, [mapping(gu)], crop=True, all_touched=False)
        inside = ~outside
        classes = src.read(1, window=win)

    def read(key):
        with rasterio.open(paths[key]) as src:
            return src.read(1, window=win)

    px_ha = abs(transform.a * transform.e) / 1e4
    n_inside = int(inside.sum())
    if n_inside == 0:
        raise AnalysisError("The polygon is smaller than one 20 m pixel.", "polygonTooSmall")
    valid = inside & (classes != 255)
    counts = {name: int((valid & (classes == code)).sum()) for code, name in CHANGE_CLASSES.items() if code != 255}

    wc = read("worldcover")
    wc_px = {WORLDCOVER.get(int(c), "nodata"): int(n) for c, n in zip(*np.unique(wc[inside], return_counts=True)) if c}

    series = []
    for d in dates():
        row = {"date": d}
        for q, name in (("hh_db_harmonized", "hh_db"), ("hv_db_harmonized", "hv_db")):
            a = read(f"{q}:{d}")
            v = a[valid & np.isfinite(a)]
            row[name] = round(float(10 * np.log10(np.mean(10 ** (v / 10)))), 3) if v.size else None
        row["n_valid_px"] = int((valid & np.isfinite(read(f"hv_db_harmonized:{d}"))).sum())
        series.append(row)

    land = valid & (classes != 3)
    out = {
        "area_ha": round(area_km2 * 100, 2),
        "clipped_to_study_area": not full.within(box(*BBOX)),
        "pixels": n_inside,
        "valid_ha": round(int(valid.sum()) * px_ha, 2),
        "water_ha": round(counts["water"] * px_ha, 2),
        "persistent_change_ha": round(counts["persistent"] * px_ha, 2),
        "recent_change_ha": round(counts["recent"] * px_ha, 2),
        "persistent_change_share_of_land": round(counts["persistent"] / land.sum(), 5) if land.sum() else None,
        "worldcover_ha": {k: round(v * px_ha, 2) for k, v in sorted(wc_px.items(), key=lambda kv: -kv[1])},
        "series": series,
        "series_note": "Mean of linear gamma0 over valid pixels, expressed in dB, harmonised to the reference date.",
    }
    if "classification" in paths:
        from science.classify import CLASSES
        cl = read("classification")
        out["classification_ha"] = {CLASSES[int(c)]: round(int(n) * px_ha, 2)
                                    for c, n in zip(*np.unique(cl[valid], return_counts=True)) if int(c) in CLASSES}
    return out
