"""Change detection on harmonised HV (and HH) backscatter.

A *persistent change* is an HV drop that appears between the first and second date and is
still present at the third date: (HV2 - HV1) < T12 and (HV3 - HV1) < T13.
A *recent change* is an HV drop between the second and third date only:
(HV3 - HV2) < T23 and (HV3 - HV1) < T13, not persistent. It rests on a single new date and
is shown as a separate, lower-grade layer, never as an alert.

Thresholds are robust: T = median - k * 1.4826 * MAD of the difference on stable forest.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy import ndimage
from skimage.morphology import disk, remove_small_holes, remove_small_objects

from .config import PARAMS, Params

NO_CHANGE, PERSISTENT, RECENT, WATER, NODATA = 0, 1, 2, 3, 255


@dataclass
class Threshold:
    median: float
    sigma: float          # 1.4826 * MAD
    value: float          # median - k * sigma (drop) or median + k * sigma (rise)
    n: int

    def to_dict(self) -> dict:
        return {k: round(float(v), 4) if isinstance(v, float) else v for k, v in self.__dict__.items()}


def robust_threshold(diff: np.ndarray, stable: np.ndarray, k: float, direction: str = "drop") -> Threshold:
    v = diff[stable & np.isfinite(diff)]
    if v.size < 100:
        raise ValueError(f"Not enough stable pixels to derive a threshold ({v.size})")
    med = float(np.median(v))
    sigma = float(1.4826 * np.median(np.abs(v - med)))
    value = med - k * sigma if direction == "drop" else med + k * sigma
    return Threshold(med, sigma, value, int(v.size))


def water_mask(hh_dry: list[np.ndarray], hv_dry: list[np.ndarray], params: Params = PARAMS,
               reference_water: np.ndarray | None = None) -> np.ndarray:
    """Permanent water: low HV and low HH on every dry-season date, united with a reference
    water layer (WorldCover) when given. Holes smaller than `water_max_hole_px` are filled:
    ships and buoys are bright on one date and absent on the next, which would otherwise
    read as an HV drop."""
    m = np.ones(hh_dry[0].shape, dtype=bool)
    for hh, hv in zip(hh_dry, hv_dry):
        m &= (hv < params.water_hv_db) & (hh < params.water_hh_db)
    m = ndimage.binary_opening(m, iterations=1)
    if reference_water is not None:
        m |= reference_water
    return remove_small_holes(m, max_size=params.water_max_hole_px)


def clean(mask: np.ndarray, params: Params = PARAMS) -> np.ndarray:
    if params.opening_radius_px > 0:
        mask = ndimage.binary_opening(mask, structure=disk(params.opening_radius_px))
    return remove_small_objects(mask, max_size=params.min_area_px - 1, connectivity=2)


def detect(hv: list[np.ndarray], hh: list[np.ndarray], valid: np.ndarray, stable: np.ndarray,
           water: np.ndarray, params: Params = PARAMS) -> dict:
    """hv, hh: three harmonised dB arrays in date order. Returns diffs, thresholds, masks."""
    d12, d23, d13 = hv[1] - hv[0], hv[2] - hv[1], hv[2] - hv[0]
    h13 = hh[2] - hh[0]
    k = params.mad_k
    t12 = robust_threshold(d12, stable, k)
    t23 = robust_threshold(d23, stable, k)
    t13 = robust_threshold(d13, stable, k)
    th_hh_rise = robust_threshold(h13, stable, k, "rise")

    usable = valid & ~water
    persistent_raw = usable & (d12 < t12.value) & (d13 < t13.value)
    recent_raw = usable & (d23 < t23.value) & (d13 < t13.value) & ~persistent_raw
    persistent = clean(persistent_raw, params)
    recent = clean(recent_raw, params) & ~persistent

    classes = np.full(valid.shape, NO_CHANGE, dtype=np.uint8)
    classes[recent] = RECENT
    classes[persistent] = PERSISTENT
    classes[water & valid] = WATER
    classes[~valid] = NODATA
    return {
        "d12": d12.astype(np.float32), "d23": d23.astype(np.float32), "d13": d13.astype(np.float32),
        "hh13": h13.astype(np.float32),
        "thresholds": {"hv_12": t12, "hv_23": t23, "hv_13": t13, "hh_13_rise": th_hh_rise},
        "persistent": persistent, "recent": recent, "classes": classes,
        "persistent_raw_px": int(persistent_raw.sum()),
    }
