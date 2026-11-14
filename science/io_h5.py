"""Read NISAR L2 GCOV products: metadata and a study-area window, never the full grid."""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import h5py
import numpy as np
from affine import Affine
from pyproj import Transformer

from .config import BBOX, GRID_GROUP, IDENT_GROUP

EXCEPTION_SAMPLE_SLIP = 2


def _str(value) -> str:
    if isinstance(value, bytes):
        return value.decode()
    if isinstance(value, np.ndarray):
        return ",".join(_str(v) for v in value.tolist())
    return str(value)


@dataclass(frozen=True)
class ProductInfo:
    path: Path
    granule_id: str
    date: str               # YYYY-MM-DD of acquisition (UTC)
    start_time: str
    product_doi: str
    status: str             # "provisional" or "validated", from the DOI suffix
    product_version: str
    composite_release: str
    track: int
    frame: int
    pass_direction: str
    epsg: int

    def to_dict(self) -> dict:
        d = self.__dict__.copy()
        d["path"] = self.path.name
        return d


def read_info(path: Path) -> ProductInfo:
    with h5py.File(path, "r") as f:
        ident = f[IDENT_GROUP]
        doi = _str(ident["productDoi"][()])
        start = _str(ident["zeroDopplerStartTime"][()])
        return ProductInfo(
            path=Path(path),
            granule_id=_str(ident["granuleId"][()]),
            date=start[:10],
            start_time=start,
            product_doi=doi,
            status="validated" if doi.endswith("-V1") else "provisional" if doi.endswith("-P1") else "unknown",
            product_version=_str(ident["productVersion"][()]),
            composite_release=_str(ident["compositeReleaseId"][()]),
            track=int(ident["trackNumber"][()]),
            frame=int(ident["frameNumber"][()]),
            pass_direction=_str(ident["orbitPassDirection"][()]),
            epsg=int(f[GRID_GROUP + "/projection"][()]),
        )


@dataclass(frozen=True)
class Window:
    """A pixel window of the frequency-A grid plus its georeferencing."""
    row0: int
    row1: int
    col0: int
    col1: int
    transform: Affine
    epsg: int

    @property
    def shape(self) -> tuple[int, int]:
        return self.row1 - self.row0, self.col1 - self.col0


def compute_window(path: Path, bbox=BBOX) -> Window:
    """Pixel window covering a WGS84 bbox. Coordinates in the file are pixel centres."""
    with h5py.File(path, "r") as f:
        g = f[GRID_GROUP]
        epsg = int(g["projection"][()])
        x = g["xCoordinates"][:]
        y = g["yCoordinates"][:]
    dx, dy = x[1] - x[0], y[1] - y[0]
    t = Transformer.from_crs(4326, epsg, always_xy=True)
    lons = [bbox[0], bbox[2], bbox[0], bbox[2]]
    lats = [bbox[1], bbox[1], bbox[3], bbox[3]]
    xs, ys = t.transform(lons, lats)
    col0 = max(int(np.searchsorted(x, min(xs))), 0)
    col1 = min(int(np.searchsorted(x, max(xs))), len(x))
    row0 = max(int(np.searchsorted(-y, -max(ys))), 0)
    row1 = min(int(np.searchsorted(-y, -min(ys))), len(y))
    transform = Affine(dx, 0.0, x[col0] - dx / 2, 0.0, dy, y[row0] - dy / 2)
    return Window(row0, row1, col0, col1, transform, epsg)


def same_grid(path_a: Path, path_b: Path) -> bool:
    with h5py.File(path_a, "r") as a, h5py.File(path_b, "r") as b:
        ga, gb = a[GRID_GROUP], b[GRID_GROUP]
        return (int(ga["projection"][()]) == int(gb["projection"][()])
                and np.array_equal(ga["xCoordinates"][:], gb["xCoordinates"][:])
                and np.array_equal(ga["yCoordinates"][:], gb["yCoordinates"][:]))


def read_window(path: Path, win: Window) -> dict[str, np.ndarray]:
    """Return linear gamma0 HH and HV (float32) and a boolean validity mask for the window.

    Valid = sub-swath mask in 1..254 (0 is partially focused, 255 outside acquisition),
    finite and positive backscatter in both polarisations, and no sample-slip exception.
    Bit 2 of inputDataExceptionMask is the only exception code; in recent products the
    mask also carries validity bits (256, 512, ...) that must not be read as anomalies.
    """
    sl = (slice(win.row0, win.row1), slice(win.col0, win.col1))
    with h5py.File(path, "r") as f:
        g = f[GRID_GROUP]
        hh = g["HHHH"][sl].astype(np.float32)
        hv = g["HVHV"][sl].astype(np.float32)
        mask = g["mask"][sl]
        exc = g["inputDataExceptionMask"][sl]
    return {"hh": hh, "hv": hv, "valid": validity(mask, exc, hh, hv)}


def validity(mask: np.ndarray, exc: np.ndarray, hh: np.ndarray, hv: np.ndarray) -> np.ndarray:
    return (
        (mask > 0) & (mask < 255)
        & np.isfinite(hh) & np.isfinite(hv) & (hh > 0) & (hv > 0)
        & ((exc.astype(np.uint32) & EXCEPTION_SAMPLE_SLIP) == 0)
        & (exc != np.iinfo(exc.dtype).max)
    )
