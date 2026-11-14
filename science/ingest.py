"""Ingestion: crop the study window, mask, speckle-filter, convert to dB, write COGs.

Outputs per product, in data/processed/<date>/:
    hh_db.tif, hv_db.tif   filtered gamma0 in dB (float32, NaN = no data)
    valid.tif              1 = valid pixel, 0 = no data (uint8)
    manifest.json          product metadata, window, parameters, statistics
"""
from __future__ import annotations

import hashlib
import json
import logging
import time
from pathlib import Path

import numpy as np

from .config import PARAMS, PROCESSED_DIR, Params
from .filters import lee_filter
from .io_h5 import ProductInfo, Window, compute_window, read_info, read_window
from .raster import to_db, write_cog

log = logging.getLogger(__name__)
INGEST_VERSION = "1"


def ingest_key(granule_id: str, params: Params) -> str:
    """Cache key: changes only when the product or an ingestion parameter changes."""
    blob = json.dumps([INGEST_VERSION, granule_id, params.lee_window, params.enl]).encode()
    return hashlib.sha1(blob).hexdigest()[:12]


def product_dir(info: ProductInfo, root: Path = PROCESSED_DIR) -> Path:
    return Path(root) / info.date


def _stats(a: np.ndarray) -> dict:
    v = a[np.isfinite(a)]
    if v.size == 0:
        return {}
    p = np.percentile(v, [1, 50, 99])
    return {"p01": round(float(p[0]), 3), "median": round(float(p[1]), 3), "p99": round(float(p[2]), 3)}


def ingest(path: Path, win: Window | None = None, params: Params = PARAMS,
           root: Path = PROCESSED_DIR, force: bool = False) -> dict:
    info = read_info(path)
    out = product_dir(info, root)
    manifest_path = out / "manifest.json"
    key = ingest_key(info.granule_id, params)
    if manifest_path.exists() and not force:
        manifest = json.loads(manifest_path.read_text())
        if manifest.get("key") == key:
            log.info("ingest %s: cached", info.date)
            return manifest

    t0 = time.time()
    win = win or compute_window(path)
    raw = read_window(path, win)
    valid = raw["valid"]
    result = {}
    for pol in ("hh", "hv"):
        filt = lee_filter(raw[pol], valid, params.lee_window, params.enl)
        db = to_db(filt)
        result[pol] = {"raw_db": _stats(to_db(np.where(valid, raw[pol], np.nan))), "filtered_db": _stats(db)}
        write_cog(out / f"{pol}_db.tif", db, win.transform, win.epsg,
                  tags={"quantity": f"gamma0 {pol.upper()} [dB]", "filter": f"Lee {params.lee_window}x{params.enl} looks",
                        "granule": info.granule_id})
        del filt, db
    write_cog(out / "valid.tif", valid.astype(np.uint8), win.transform, win.epsg, nodata=None,
              resampling="nearest")

    manifest = {
        "key": key,
        "product": info.to_dict(),
        "window": {"row0": win.row0, "row1": win.row1, "col0": win.col0, "col1": win.col1,
                   "epsg": win.epsg, "transform": list(win.transform)[:6], "shape": list(win.shape)},
        "valid_fraction": round(float(valid.mean()), 5),
        "stats": result,
        "params": params.to_dict(),
        "seconds": round(time.time() - t0, 1),
    }
    manifest_path.write_text(json.dumps(manifest, indent=2))
    log.info("ingest %s: %.1fs", info.date, manifest["seconds"])
    return manifest
