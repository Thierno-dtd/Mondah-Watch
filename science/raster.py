"""GeoTIFF / COG helpers."""
from __future__ import annotations

import json
import shutil
import tempfile
from pathlib import Path

import numpy as np
import rasterio
from affine import Affine
from rasterio.crs import CRS


def write_cog(path: Path, array: np.ndarray, transform: Affine, epsg: int,
              nodata=None, tags: dict | None = None, resampling: str = "average") -> Path:
    """Write a single-band Cloud Optimized GeoTIFF (deflate, internal overviews)."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    if nodata is None:
        nodata = np.nan if np.issubdtype(array.dtype, np.floating) else None
    profile = {
        "driver": "COG", "width": array.shape[1], "height": array.shape[0], "count": 1,
        "dtype": array.dtype.name, "crs": CRS.from_epsg(epsg), "transform": transform,
        "nodata": nodata, "compress": "DEFLATE", "blocksize": 512,
        "overview_resampling": resampling, "BIGTIFF": "IF_SAFER",
    }
    if np.issubdtype(array.dtype, np.floating):
        profile["predictor"] = 3
    tmp = Path(tempfile.mkdtemp()) / path.name
    with rasterio.open(tmp, "w", **profile) as dst:
        dst.write(array, 1)
        if tags:
            dst.update_tags(**{k: json.dumps(v) if not isinstance(v, str) else v for k, v in tags.items()})
    shutil.move(str(tmp), path)
    return path


def read_band(path: Path) -> tuple[np.ndarray, dict]:
    with rasterio.open(path) as src:
        return src.read(1), src.profile


def to_db(linear: np.ndarray) -> np.ndarray:
    out = np.full(linear.shape, np.nan, dtype=np.float32)
    ok = np.isfinite(linear) & (linear > 0)
    out[ok] = 10.0 * np.log10(linear[ok])
    return out
