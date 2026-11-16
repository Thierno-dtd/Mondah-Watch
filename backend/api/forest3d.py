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


def scene(slug: str) -> dict:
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
