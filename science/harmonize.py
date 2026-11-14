"""Relative radiometric harmonisation on stable dense forest.

Dates differ by season (dry July/September, wet October) and by processing version, which
shifts the whole scene. We assume that the interior of dense forest, far from any edge or
road, does not change over four months, and remove per date and polarisation the median
offset of these pixels relative to the reference date. Residual offsets per sub-region
are reported to show how far a single constant is from the truth.
"""
from __future__ import annotations

import numpy as np
from scipy.ndimage import distance_transform_edt

from .config import PARAMS, Params
from .stack import Stack

TREE_COVER = 10


def stable_forest_mask(worldcover: np.ndarray, stack: Stack, roads: np.ndarray | None = None,
                       params: Params = PARAMS, pixel_m: float = 20.0) -> np.ndarray:
    """Interior dense forest: WorldCover tree cover at least `stable_min_distance_m` from any
    other class, no-data or road, with HV above `stable_min_hv_db` on every date."""
    forest = worldcover == TREE_COVER
    if roads is not None:
        forest &= ~roads
    dist = distance_transform_edt(forest) * pixel_m
    stable = (dist >= params.stable_min_distance_m) & stack.all_valid()
    for d in stack.dates:
        stable &= stack.hv[d] > params.stable_min_hv_db
    return stable


def _tile_offsets(diff: np.ndarray, stable: np.ndarray, n: int = 3) -> list[dict]:
    rows = np.array_split(np.arange(diff.shape[0]), n)
    cols = np.array_split(np.arange(diff.shape[1]), n)
    out = []
    for i, r in enumerate(rows):
        for j, c in enumerate(cols):
            m = stable[r[0]:r[-1] + 1, c[0]:c[-1] + 1]
            v = diff[r[0]:r[-1] + 1, c[0]:c[-1] + 1][m]
            out.append({"tile_row": i, "tile_col": j, "n": int(v.size),
                        "median_db": round(float(np.median(v)), 3) if v.size >= 500 else None})
    return out


def compute_offsets(stack: Stack, stable: np.ndarray, reference: str) -> dict:
    report = {"reference_date": reference, "n_stable_pixels": int(stable.sum()),
              "stable_area_km2": round(float(stable.sum()) * 400 / 1e6, 2), "dates": {}}
    for d in stack.dates:
        entry = {}
        for pol, arr in (("hh", stack.hh), ("hv", stack.hv)):
            diff = arr[d] - arr[reference]
            v = diff[stable]
            offset = float(np.median(v))
            entry[pol] = {
                "offset_db": round(offset, 3),
                "stable_median_db": round(float(np.median(arr[d][stable])), 3),
                "residual_mad_db": round(float(np.median(np.abs(v - offset)) * 1.4826), 3),
                "tile_offsets_db": _tile_offsets(diff, stable),
            }
            tiles = [t["median_db"] for t in entry[pol]["tile_offsets_db"] if t["median_db"] is not None]
            entry[pol]["tile_spread_db"] = round(max(tiles) - min(tiles), 3) if tiles else None
        report["dates"][d] = entry
    return report


def apply_offsets(stack: Stack, report: dict) -> Stack:
    hh = {d: stack.hh[d] - np.float32(report["dates"][d]["hh"]["offset_db"]) for d in stack.dates}
    hv = {d: stack.hv[d] - np.float32(report["dates"][d]["hv"]["offset_db"]) for d in stack.dates}
    return Stack(stack.dates, hh, hv, stack.valid, stack.transform, stack.epsg, stack.manifests)
