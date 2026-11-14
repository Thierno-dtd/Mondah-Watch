"""Load the ingested dates as an in-memory stack on the common grid."""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import rasterio
from affine import Affine

from .config import PROCESSED_DIR


@dataclass
class Stack:
    dates: list[str]
    hh: dict[str, np.ndarray]
    hv: dict[str, np.ndarray]
    valid: dict[str, np.ndarray]
    transform: Affine
    epsg: int
    manifests: dict[str, dict] = field(default_factory=dict)

    @property
    def shape(self) -> tuple[int, int]:
        return next(iter(self.hv.values())).shape

    def all_valid(self) -> np.ndarray:
        out = np.ones(self.shape, dtype=bool)
        for d in self.dates:
            out &= self.valid[d] & np.isfinite(self.hh[d]) & np.isfinite(self.hv[d])
        return out


def processed_dates(root: Path = PROCESSED_DIR) -> list[str]:
    return sorted(p.name for p in Path(root).iterdir() if (p / "manifest.json").exists())


def load_stack(root: Path = PROCESSED_DIR, suffix: str = "", dates: list[str] | None = None) -> Stack:
    """Load processed dates (all by default). suffix="" for filtered, "_harmonized" after harmonisation."""
    root = Path(root)
    dates = sorted(dates) if dates else processed_dates(root)
    hh, hv, valid, manifests = {}, {}, {}, {}
    transform = epsg = None
    for d in dates:
        with rasterio.open(root / d / f"hh_db{suffix}.tif") as src:
            hh[d] = src.read(1)
            transform, epsg = src.transform, src.crs.to_epsg()
        with rasterio.open(root / d / f"hv_db{suffix}.tif") as src:
            hv[d] = src.read(1)
        with rasterio.open(root / d / "valid.tif") as src:
            valid[d] = src.read(1).astype(bool)
        manifests[d] = json.loads((root / d / "manifest.json").read_text())
    return Stack(dates, hh, hv, valid, transform, epsg, manifests)
