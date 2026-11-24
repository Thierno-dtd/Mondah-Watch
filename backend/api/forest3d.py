"""Forest 3D scene data: per-cell ground elevation, canopy height, radar class and change.

Cells are 60 m (3 x 3 radar pixels) or coarser so that a zone never sends more than
MAX_CELLS cells. Only cells that are mostly forest or mangrove in the radar classification
are sent as canopy cells; cells holding a candidate change are flagged whatever their class.
"""
from __future__ import annotations

import json
import math
from functools import lru_cache

import numpy as np
import rasterio
from pyproj import Transformer
from rasterio.features import geometry_mask
from shapely.geometry import box, mapping, shape

from science.alerts import reproject_geom
from science.canopy import CELL_PX
from science.config import BBOX, PROCESSED_DIR, REFERENCE_DIR

from .models import Alert, Zone

MAX_CELLS = 45_000
FOREST, MANGROVE = 1, 2


class Forest3DUnavailable(RuntimeError):
    pass


def _blocks(a: np.ndarray, k: int) -> np.ndarray:
    h, w = (a.shape[0] // k) * k, (a.shape[1] // k) * k
    return a[:h, :w].reshape(h // k, k, w // k, k)


@lru_cache(maxsize=1)
def grids(key: str = "") -> dict:
    canopy_p, dem_p = REFERENCE_DIR / "canopy_height_60m.tif", REFERENCE_DIR / "dem_60m.tif"
    if not canopy_p.exists() or not dem_p.exists():
        raise Forest3DUnavailable("Canopy height or terrain grid missing; run python -m science.canopy")
    with rasterio.open(canopy_p) as s:
        canopy, t60, epsg = s.read(1), s.transform, s.crs.to_epsg()
    with rasterio.open(dem_p) as s:
        dem = s.read(1)
    with rasterio.open(PROCESSED_DIR / "classification.tif") as s:
        cls = s.read(1)
    with rasterio.open(PROCESSED_DIR / "change" / "change_classes.tif") as s:
        chg = s.read(1)
    cb = _blocks(cls, CELL_PX)
    forest = (cb == FOREST).mean(axis=(1, 3))
    mangrove = (cb == MANGROVE).mean(axis=(1, 3))
    xb = _blocks(chg, CELL_PX)
    persistent = (xb == 1).any(axis=(1, 3))
    recent = (xb == 2).any(axis=(1, 3))
    h = min(canopy.shape[0], forest.shape[0])
    w = min(canopy.shape[1], forest.shape[1])
    return {"canopy": canopy[:h, :w], "dem": dem[:h, :w], "forest": forest[:h, :w], "mangrove": mangrove[:h, :w],
            "persistent": persistent[:h, :w], "recent": recent[:h, :w], "transform": t60, "epsg": epsg,
            "meta": json.loads((REFERENCE_DIR / "canopy_height_60m.json").read_text()) if (REFERENCE_DIR / "canopy_height_60m.json").exists() else {}}


def zone_geometry(slug: str):
    if slug == "study-area":
        return box(*BBOX), "Study area"
    z = Zone.objects.get(slug=slug)
    return shape(z.geometry).intersection(box(*BBOX)), z.name


def _select(slug: str) -> dict:
    g = grids(str((REFERENCE_DIR / "canopy_height_60m.tif").stat().st_mtime))
    geom, name = zone_geometry(slug)
    to_utm = Transformer.from_crs(4326, g["epsg"], always_xy=True)
    gu = reproject_geom(geom, to_utm)
    t = g["transform"]
    inside = ~geometry_mask([mapping(gu)], out_shape=g["canopy"].shape, transform=t, all_touched=True)
    n = int(inside.sum())
    k = max(1, math.ceil(math.sqrt(n / MAX_CELLS)))

    def agg(a, how):
        b = _blocks(np.where(inside, a, np.nan).astype(np.float32), k)
        with np.errstate(all="ignore"):
            import warnings
            with warnings.catch_warnings():
                warnings.simplefilter("ignore", RuntimeWarning)
                return np.nanmax(b, axis=(1, 3)) if how == "max" else np.nanmean(b, axis=(1, 3))

    canopy, dem = agg(g["canopy"], "mean"), agg(g["dem"], "mean")
    forest, mangrove = agg(g["forest"], "mean"), agg(g["mangrove"], "mean")
    pers, rec = agg(g["persistent"].astype(np.float32), "max"), agg(g["recent"].astype(np.float32), "max")
    cell_m = abs(t.a) * k
    tk = t * t.scale(k, k)
    rows, cols = np.where(np.isfinite(dem) & ((forest + mangrove >= 0.5) | (pers > 0) | (rec > 0)))
    xs, ys = tk * (cols + 0.5, rows + 0.5)
    return {"g": g, "geom": geom, "name": name, "k": k, "t": t, "canopy": canopy, "dem": dem, "forest": forest, "mangrove": mangrove,
            "pers": pers, "rec": rec, "rows": rows, "cols": cols, "xs": np.asarray(xs), "ys": np.asarray(ys), "cell_m": cell_m}


def scene(slug: str) -> dict:
    sel = _select(slug)
    g, geom, name, k, t = sel["g"], sel["geom"], sel["name"], sel["k"], sel["t"]
    canopy, dem, forest, mangrove, pers, rec = sel["canopy"], sel["dem"], sel["forest"], sel["mangrove"], sel["pers"], sel["rec"]
    rows, cols, xs, ys, cell_m = sel["rows"], sel["cols"], sel["xs"], sel["ys"], sel["cell_m"]
    lon, lat = Transformer.from_crs(g["epsg"], 4326, always_xy=True).transform(xs, ys)
    cls = np.where(mangrove[rows, cols] > forest[rows, cols], MANGROVE, np.where(forest[rows, cols] + mangrove[rows, cols] >= 0.5, FOREST, 0))
    change = np.where(pers[rows, cols] > 0, 1, np.where(rec[rows, cols] > 0, 2, 0))
    ch = canopy[rows, cols]
    pts = [[round(float(a), 5), round(float(b), 5), round(float(e), 1), None if not np.isfinite(c) else round(float(c), 1), int(k_), int(x)]
           for a, b, e, c, k_, x in zip(lon, lat, dem[rows, cols], ch, cls, change)]
    fm, mm = cls == FOREST, cls == MANGROVE
    ha = cell_m * cell_m / 1e4

    def stat(mask):
        v = ch[mask & np.isfinite(ch)]
        return {"cells": int(mask.sum()), "km2": round(float(mask.sum()) * ha / 100, 1),
                "mean_height_m": round(float(v.mean()), 1) if v.size else None, "p90_height_m": round(float(np.percentile(v, 90)), 1) if v.size else None}

    alerts = [a for a in Alert.objects.all() if shape(a.geometry).intersects(geom)]
    elev = dem[np.isfinite(dem)]
    return {
        "zone": slug, "name": name, "cell_m": cell_m, "bbox": [round(v, 5) for v in geom.bounds], "points": pts,
        "stats": {"forest": stat(fm), "mangrove": stat(mm), "persistent_cells": int((change == 1).sum()), "recent_cells": int((change == 2).sum()),
                  "alerts": len(alerts), "alert_ha": round(sum(a.area_ha for a in alerts), 1),
                  "elevation_m": {"min": round(float(elev.min()), 0), "max": round(float(elev.max()), 0)} if elev.size else None},
        "sources": {"canopy": "Meta/WRI High Resolution Canopy Height Maps v1 (c. 2018-2020), CC BY 4.0, systematic sample of the 1 m product",
                    "terrain": "AWS Terrain Tiles", "classes": "Mondah Watch radar classification", "change": "Mondah Watch candidate change"},
        "sampling": g["meta"],
    }


@lru_cache(maxsize=1)
def change_grids(key: str = "") -> dict:
    """Per 60 m cell, over the pixels classed as persistent or recent change only: pixel count,
    mean HV difference for each date pair and the share of those pixels below each threshold."""
    chg_dir = PROCESSED_DIR / "change"
    with rasterio.open(chg_dir / "change_classes.tif") as s:
        cls = s.read(1)
    th = json.loads((PROCESSED_DIR / "summary.json").read_text())["thresholds"]
    changed = (cls == 1) | (cls == 2)
    out = {"n": _blocks(changed, CELL_PX).sum(axis=(1, 3)), "persistent": _blocks(cls == 1, CELL_PX).any(axis=(1, 3))}
    for pair in ("12", "23", "13"):
        with rasterio.open(chg_dir / f"hv_diff_{pair}.tif") as s:
            d = s.read(1)
        ok = changed & np.isfinite(d)
        n_ok = _blocks(ok, CELL_PX).sum(axis=(1, 3))
        total = _blocks(np.where(ok, d, 0.0), CELL_PX).sum(axis=(1, 3))
        below = _blocks(ok & (d < th[f"hv_{pair}"]["value"]), CELL_PX).sum(axis=(1, 3))
        with np.errstate(invalid="ignore", divide="ignore"):
            out[f"d{pair}"] = np.where(n_ok > 0, total / n_ok, np.nan).astype(np.float32)
            out[f"s{pair}"] = np.where(n_ok > 0, below / n_ok, np.nan).astype(np.float32)
    out["thresholds"] = {p: th[f"hv_{p}"]["value"] for p in ("12", "23", "13")}
    out["dates"] = json.loads((PROCESSED_DIR / "summary.json").read_text())["dates"]
    return out


def time_scene(slug: str) -> dict:
    """Change cells of a zone with the values measured at each acquisition. Nothing is
    interpolated: a cell has one value per date pair, read from the processed differences."""
    g = grids(str((REFERENCE_DIR / "canopy_height_60m.tif").stat().st_mtime))
    c = change_grids(str((PROCESSED_DIR / "summary.json").stat().st_mtime))
    geom, name = zone_geometry(slug)
    to_utm = Transformer.from_crs(4326, g["epsg"], always_xy=True)
    t = g["transform"]
    h, w = g["dem"].shape
    inside = ~geometry_mask([mapping(reproject_geom(geom, to_utm))], out_shape=(h, w), transform=t, all_touched=True)
    n = c["n"][:h, :w]
    rows, cols = np.where(inside & (n > 0))
    xs, ys = t * (cols + 0.5, rows + 0.5)
    lon, lat = Transformer.from_crs(g["epsg"], 4326, always_xy=True).transform(xs, ys)

    from shapely import STRtree
    from shapely.geometry import Point
    alerts = [a for a in Alert.objects.all() if shape(a.geometry).intersects(geom)]
    tree = STRtree([shape(a.geometry) for a in alerts]) if alerts else None

    def alert_of(x, y):
        if tree is None:
            return None
        hit = tree.query(Point(x, y), predicate="intersects")
        return int(hit[0]) if len(hit) else None

    def r(v, nd=2):
        return None if not np.isfinite(v) else round(float(v), nd)

    pers = c["persistent"][:h, :w]
    cells = []
    for i, (rr, cc) in enumerate(zip(rows, cols)):
        cells.append([round(float(lon[i]), 5), round(float(lat[i]), 5), round(float(g["dem"][rr, cc]), 1),
                      1 if pers[rr, cc] else 2,
                      r(c["d12"][rr, cc]), r(c["d23"][rr, cc]), r(c["d13"][rr, cc]),
                      r(c["s12"][rr, cc]), r(c["s23"][rr, cc]), r(c["s13"][rr, cc]),
                      int(n[rr, cc]), alert_of(lon[i], lat[i])])
    elev = g["dem"][inside]
    return {
        "zone": slug, "name": name, "cell_m": abs(t.a), "bbox": [round(v, 5) for v in geom.bounds],
        "dates": c["dates"], "thresholds_db": {k: round(v, 3) for k, v in c["thresholds"].items()},
        "top_elevation_m": round(float(np.nanmax(elev)), 0) if elev.size else 0,
        "cells": cells, "alerts": [a.alert_id for a in alerts],
        "stats": {"persistent_cells": sum(1 for x in cells if x[3] == 1), "recent_cells": sum(1 for x in cells if x[3] == 2),
                  "changed_ha": round(sum(x[10] for x in cells) * 0.04, 1)},
        "columns": ["lon", "lat", "ground_m", "class (1 persistent, 2 recent)", "hv_diff_12_db", "hv_diff_23_db", "hv_diff_13_db",
                    "share_below_t12", "share_below_t23", "share_below_t13", "changed_px (20 m)", "alert index"],
    }


def scenario_values(slug: str, hypothesis) -> list:
    """What-if index at each Forest 3D cell centre, in the order of scene(slug)['points']."""
    from science import whatif
    from science.pressure import _key, inputs
    sel = _select(slug)
    if sel["g"]["epsg"] != inputs(_key())["epsg"]:
        raise Forest3DUnavailable("Canopy and pressure grids do not share a projection")
    return whatif.sample(hypothesis, sel["xs"], sel["ys"])
