"""Exploratory pressure index and hypothetical future scenarios.

THIS IS NOT A FORECAST. Three acquisitions over four months cannot support a temporal
prediction of forest loss. The index only describes exposure: how close each forest or
mangrove cell is to roads, built-up land and changes already detected. A scenario changes
the assumptions (how strong the pressure is, how far human influence spreads over a chosen
horizon) and shows how the exposure map would look under them. Scenarios are computed on
request and never written to the results, the alerts or the dashboard statistics.

    P = clip( I × Σ_k w_k · exp(−d_k / λ_k(h)), 0, 1 )      for forest and mangrove cells

    d_road   distance to the nearest OpenStreetMap road           w = 0.4, λ0 = 1000 m
    d_built  distance to built-up land (100 m cells at least 30% built-up in the radar classification)
                                                                  w = 0.3, λ0 = 1000 m
    d_change distance to a persistent change already detected     w = 0.3, λ0 = 500 m
    λ_k(h) = λ0_k + s × h / 30        (s: hypothetical spread of influence, m per month)
    I: hypothetical intensity multiplier (1 = current assumptions)

Current observation: h = 0, s = 0, I = 1.
"""
from __future__ import annotations

import json
from dataclasses import dataclass
from functools import lru_cache

import numpy as np
import rasterio
from pyproj import Transformer
from scipy.ndimage import distance_transform_edt

from .config import PROCESSED_DIR, REFERENCE_DIR

CELL_PX = 5                     # 5 x 20 m = 100 m cells
CELL_M = 100.0
WEIGHTS = {"road": 0.4, "built": 0.3, "change": 0.3}
LAMBDA0 = {"road": 1000.0, "built": 1000.0, "change": 500.0}
HORIZONS = {"7d": 7, "15d": 15, "1m": 30, "3m": 91, "6m": 182, "12m": 365}
LEVELS = (0.25, 0.5, 0.75)
FOREST, MANGROVE, BUILT, WATER = 1, 2, 3, 4


@dataclass(frozen=True)
class Scenario:
    horizon_days: int = 0
    intensity: float = 1.0
    spread_m_per_month: float = 0.0
    w_road: float = WEIGHTS["road"]
    w_built: float = WEIGHTS["built"]
    w_change: float = WEIGHTS["change"]

    def weights(self) -> dict:
        return {"road": self.w_road, "built": self.w_built, "change": self.w_change}

    def validate(self) -> "Scenario":
        if not (0 <= self.horizon_days <= 365):
            raise ValueError("horizon must be between 0 and 365 days")
        if not (0.25 <= self.intensity <= 3.0):
            raise ValueError("intensity must be between 0.25 and 3")
        if not (0 <= self.spread_m_per_month <= 1000):
            raise ValueError("spread must be between 0 and 1000 m per month")
        if not all(0 <= w <= 1 for w in self.weights().values()):
            raise ValueError("weights must be between 0 and 1")
        return self


def _block_any(mask: np.ndarray) -> np.ndarray:
    h, w = (mask.shape[0] // CELL_PX) * CELL_PX, (mask.shape[1] // CELL_PX) * CELL_PX
    m = mask[:h, :w].reshape(h // CELL_PX, CELL_PX, w // CELL_PX, CELL_PX)
    return m.any(axis=(1, 3))


def _block_share(mask: np.ndarray) -> np.ndarray:
    h, w = (mask.shape[0] // CELL_PX) * CELL_PX, (mask.shape[1] // CELL_PX) * CELL_PX
    m = mask[:h, :w].reshape(h // CELL_PX, CELL_PX, w // CELL_PX, CELL_PX)
    return m.mean(axis=(1, 3))


@lru_cache(maxsize=1)
def inputs(cache_key: str = "") -> dict:
    """Distances (m) on the 100 m grid, the susceptible mask and georeferencing. Derived from
    the official outputs and only read here."""
    from .reference import osm_roads, rasterize_lines
    from .io_h5 import Window
    with rasterio.open(PROCESSED_DIR / "classification.tif") as src:
        cls = src.read(1)
        transform, epsg = src.transform, src.crs.to_epsg()
    with rasterio.open(PROCESSED_DIR / "change" / "change_classes.tif") as src:
        change = src.read(1) == 1
    win = Window(0, cls.shape[0], 0, cls.shape[1], transform, epsg)
    roads = rasterize_lines(osm_roads(), win)

    built = _block_share(cls == BUILT) >= 0.3
    road = _block_any(roads)
    chg = _block_any(change)
    forest_share = _block_share((cls == FOREST) | (cls == MANGROVE))
    mangrove_share = _block_share(cls == MANGROVE)
    water_share = _block_share(cls == WATER)
    susceptible = (forest_share >= 0.5) & (water_share < 0.5)

    def dist(mask):
        return (distance_transform_edt(~mask) * CELL_M).astype(np.float32) if mask.any() else np.full(mask.shape, np.inf, np.float32)

    t = transform * transform.scale(CELL_PX, CELL_PX)
    rows, cols = susceptible.shape
    to_wgs = Transformer.from_crs(epsg, 4326, always_xy=True)
    corners_xy = [t * (0, 0), t * (cols, 0), t * (cols, rows), t * (0, rows)]
    corners = [list(map(lambda v: round(v, 6), to_wgs.transform(x, y))) for x, y in corners_xy]
    return {
        "d": {"road": dist(road), "built": dist(built), "change": dist(chg)},
        "masks": {"road": road, "built": built, "change": chg},
        "susceptible": susceptible, "mangrove": mangrove_share >= 0.5,
        "transform": t, "epsg": epsg, "corners": corners, "shape": susceptible.shape,
        "counts": {"road_cells": int(road.sum()), "built_cells": int(built.sum()), "change_cells": int(chg.sum())},
    }


def _key() -> str:
    p = PROCESSED_DIR / "summary.json"
    return str(p.stat().st_mtime) if p.exists() else ""


def distances(extra: dict | None = None) -> dict:
    """Distances (m) to each source, with hypothetical sources (100 m boolean masks) added."""
    inp = inputs(_key())
    if not extra:
        return inp["d"]
    out = dict(inp["d"])
    for k, m in extra.items():
        if m is not None and m.any():
            src = inp["masks"][k] | m
            out[k] = (distance_transform_edt(~src) * CELL_M).astype(np.float32)
    return out


def index(sc: Scenario, extra: dict | None = None, lambda_scale: float = 1.0) -> np.ndarray:
    """Pressure in [0, 1] on susceptible cells, NaN elsewhere. `extra` adds hypothetical road or
    built-up cells; `lambda_scale` multiplies every λ0 (used only for the sensitivity range)."""
    sc.validate()
    inp = inputs(_key())
    d = distances(extra)
    total = np.zeros(inp["shape"], np.float32)
    for k, w in sc.weights().items():
        lam = LAMBDA0[k] * lambda_scale + sc.spread_m_per_month * sc.horizon_days / 30.0
        total += w * np.exp(-d[k] / lam)
    p = np.clip(sc.intensity * total, 0, 1)
    return np.where(inp["susceptible"], p, np.nan).astype(np.float32)


def stats(sc: Scenario) -> dict:
    inp = inputs(_key())
    cur = index(Scenario(w_road=sc.w_road, w_built=sc.w_built, w_change=sc.w_change))
    scn = index(sc)
    ha = CELL_M * CELL_M / 1e4
    sus = inp["susceptible"]

    def exposure(p):
        return {f">={lv}": round(float((p[sus] >= lv).sum()) * ha, 0) for lv in LEVELS}

    observed_span = _observed_span_days()
    flags = ["hypothetical"]
    if sc.horizon_days > observed_span:
        flags.append("beyond_observed_period")
    if sc.horizon_days > 0 and sc.spread_m_per_month == 0 and sc.intensity == 1.0:
        flags.append("assumptions_unchanged")
    return {
        "scenario": sc.__dict__,
        "susceptible_ha": round(float(sus.sum()) * ha, 0),
        "mangrove_ha": round(float((sus & inp["mangrove"]).sum()) * ha, 0),
        "exposure_current_ha": exposure(cur),
        "exposure_scenario_ha": exposure(scn),
        "mean_current": round(float(np.nanmean(cur)), 4),
        "mean_scenario": round(float(np.nanmean(scn)), 4),
        "observed_span_days": observed_span,
        "flags": flags,
        "note": "Hectares of forest and mangrove whose exposure index reaches each level under the assumptions. "
                "They are not hectares of predicted loss.",
    }


def _observed_span_days() -> int:
    import datetime as dt
    s = json.loads((PROCESSED_DIR / "summary.json").read_text())
    d = [dt.date.fromisoformat(x) for x in s["dates"]]
    return (d[-1] - d[0]).days


def grid_points(sc: Scenario, cell_factor: int = 5) -> dict:
    """Coarser cells (cell_factor x 100 m) as lon/lat centres with mean index, for 3D columns."""
    p = index(sc)
    inp = inputs(_key())
    h, w = (p.shape[0] // cell_factor) * cell_factor, (p.shape[1] // cell_factor) * cell_factor
    blk = p[:h, :w].reshape(h // cell_factor, cell_factor, w // cell_factor, cell_factor)
    import warnings
    with np.errstate(invalid="ignore"), warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        mean = np.nanmean(blk, axis=(1, 3))
        share = np.isfinite(blk).mean(axis=(1, 3))
    t = inp["transform"]
    to_wgs = Transformer.from_crs(inp["epsg"], 4326, always_xy=True)
    r, c = np.where(np.isfinite(mean) & (share >= 0.3))
    xs, ys = t * ((c + 0.5) * cell_factor, (r + 0.5) * cell_factor)
    lon, lat = to_wgs.transform(xs, ys)
    return {"cell_m": CELL_M * cell_factor,
            "points": [[round(a, 5), round(b, 5), round(float(v), 3)] for a, b, v in zip(lon, lat, mean[r, c])]}


def meta() -> dict:
    inp = inputs(_key())
    return {
        "formula": "P = clip( I × Σ w_k · exp(−d_k / λ_k(h)), 0, 1 ), λ_k(h) = λ0_k + s × h / 30",
        "weights": WEIGHTS, "lambda0_m": LAMBDA0, "cell_m": CELL_M, "levels": LEVELS,
        "horizons": HORIZONS, "corners": inp["corners"], "inputs": inp["counts"],
        "observed_span_days": _observed_span_days(),
        "sources": {"road": "OpenStreetMap roads", "built": "radar classification, built-up class",
                    "change": "persistent changes detected by Mondah Watch",
                    "susceptible": "cells at least half forest or mangrove in the radar classification"},
    }
