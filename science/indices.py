"""Radar indicators computed from harmonised gamma0 (dB)."""
from __future__ import annotations

import numpy as np


def ratio_db(hh_db: np.ndarray, hv_db: np.ndarray) -> np.ndarray:
    """HV/HH cross-polarisation ratio in dB (= HV_dB - HH_dB)."""
    return (hv_db - hh_db).astype(np.float32)


def rvi_dual(hh_db: np.ndarray, hv_db: np.ndarray) -> np.ndarray:
    """Dual-polarisation radar vegetation index, RVI = 4 * HV / (HH + HV) in linear power.

    Adaptation to HH/HV of the dual-pol RVI used for Sentinel-1 (4 VH / (VV + VH)).
    The eigen-decomposition DpRVI cannot be computed: the GCOV products here carry only the
    diagonal terms (isFullCovariance = False). Ranges from 0 (bare, specular) towards 1 and
    above for volume scattering; it is an indicator, not a calibrated biomass estimate.
    """
    hh = np.power(10.0, hh_db / 10.0)
    hv = np.power(10.0, hv_db / 10.0)
    with np.errstate(invalid="ignore", divide="ignore"):
        out = 4.0 * hv / (hh + hv)
    return out.astype(np.float32)
