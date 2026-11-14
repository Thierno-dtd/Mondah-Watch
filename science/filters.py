"""Speckle filtering."""
from __future__ import annotations

import numpy as np
from scipy.ndimage import uniform_filter


def lee_filter(intensity: np.ndarray, valid: np.ndarray, window: int = 7, enl: float = 8.4) -> np.ndarray:
    """Lee (1980) adaptive filter on linear intensity.

    Local statistics are computed only over valid pixels (normalised convolution), so
    no-data never leaks into the result. Weight w = 1 - Cu^2 / Ci^2, clipped to [0, 1],
    with Cu^2 = 1 / ENL the speckle variation coefficient and Ci the local one.
    Invalid pixels are returned as NaN.
    """
    x = np.where(valid, intensity, 0.0).astype(np.float64)
    m = valid.astype(np.float64)
    n = uniform_filter(m, window, mode="constant")
    with np.errstate(invalid="ignore", divide="ignore"):
        mean = uniform_filter(x, window, mode="constant") / n
        mean_sq = uniform_filter(x * x, window, mode="constant") / n
        var = np.maximum(mean_sq - mean * mean, 0.0)
        ci2 = var / (mean * mean)
        cu2 = 1.0 / enl
        w = np.clip(1.0 - cu2 / ci2, 0.0, 1.0)
    out = mean + w * (x - mean)
    out = np.where(valid & (n > 0) & np.isfinite(out), out, np.nan)
    return out.astype(np.float32)
