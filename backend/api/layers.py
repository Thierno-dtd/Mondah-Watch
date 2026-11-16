"""Raster layer catalogue and XYZ tile rendering from the COGs in data/processed.

Each layer states its file, physical quantity, unit, display range and colour map, so the
legend shown in the app is built from the same definition that colours the tiles.
"""
from __future__ import annotations

import io
from functools import lru_cache

import matplotlib
import numpy as np
from PIL import Image
from rio_tiler.errors import TileOutsideBounds
from rio_tiler.io import Reader

from science.config import PROCESSED_DIR, REFERENCE_DIR

matplotlib.use("Agg")
from matplotlib import colormaps  # noqa: E402

ALERT_COLOR = (230, 0, 18)      # the single alert colour, also used in the UI
RECENT_COLOR = (230, 0, 18, 110)
WATER_COLOR = (0, 0, 0, 0)

PAIRS = {"12": (0, 1), "23": (1, 2), "13": (0, 2)}

LAYERS = {
    "hh": {"label": "HH backscatter", "file": "{date}/hh_db_harmonized.tif", "unit": "dB", "quantity": "gamma0 HH",
           "range": [-20.0, 0.0], "cmap": "gray", "kind": "date"},
    "hv": {"label": "HV backscatter", "file": "{date}/hv_db_harmonized.tif", "unit": "dB", "quantity": "gamma0 HV",
           "range": [-25.0, -8.0], "cmap": "gray", "kind": "date"},
    "ratio": {"label": "HV/HH ratio", "file": "{date}/ratio_db.tif", "unit": "dB", "quantity": "HV - HH",
              "range": [-14.0, -2.0], "cmap": "cividis", "kind": "date"},
    "rvi": {"label": "Radar vegetation index", "file": "{date}/rvi.tif", "unit": "", "quantity": "4 HV / (HH + HV)",
            "range": [0.0, 1.0], "cmap": "cividis", "kind": "date"},
    "rgb": {"label": "Colour composite", "files": ["{date}/hh_db_harmonized.tif", "{date}/hv_db_harmonized.tif",
                                                   "{date}/ratio_db.tif"],
            "unit": "dB", "quantity": "R = HH, G = HV, B = HH/HV",
            "ranges": [[-20.0, 0.0], [-25.0, -8.0], [2.0, 14.0]], "invert_b": True, "kind": "date"},
    "change": {"label": "HV change", "file": "change/hv_diff_{pair}.tif", "unit": "dB", "quantity": "HV(after) - HV(before)",
               "range": [-4.0, 4.0], "cmap": "BrBG", "kind": "pair"},
    "classification": {"label": "Land cover (radar)", "file": "classification.tif", "unit": "", "quantity": "random forest class",
                       "categories": {"1": ["Forest", "#0b6b2e"], "2": ["Mangrove", "#3fbf9f"], "3": ["Built-up", "#c2185b"],
                                      "4": ["Water", "#2a78d6"], "5": ["Bare or low vegetation", "#e0a020"]},
                       "kind": "static"},
    "lc_forest": {"label": "Forest cover", "file": "@ref/worldcover_2021_20m.tif", "unit": "", "quantity": "ESA WorldCover 2021, tree cover",
                  "categories": {"10": ["Tree cover", "#0b6b2e"]}, "kind": "static", "context": True},
    "lc_mangrove": {"label": "Mangroves", "file": "@ref/worldcover_2021_20m.tif", "unit": "", "quantity": "ESA WorldCover 2021, mangroves",
                    "categories": {"95": ["Mangroves", "#3fbf9f"]}, "kind": "static", "context": True},
    "lc_water": {"label": "Water and wetlands", "file": "@ref/worldcover_2021_20m.tif", "unit": "", "quantity": "ESA WorldCover 2021, water and herbaceous wetland",
                 "categories": {"80": ["Permanent water", "#2a78d6"], "90": ["Herbaceous wetland", "#7fb3e6"]}, "kind": "static", "context": True},
    "lc_urban": {"label": "Urban areas", "file": "@ref/worldcover_2021_20m.tif", "unit": "", "quantity": "ESA WorldCover 2021, built-up",
                 "categories": {"50": ["Built-up", "#c2185b"]}, "kind": "static", "context": True},
    "lc_bare": {"label": "Bare soil and low vegetation", "file": "@ref/worldcover_2021_20m.tif", "unit": "", "quantity": "ESA WorldCover 2021, bare, grass, shrub, crops",
                "categories": {"60": ["Bare / sparse", "#e0a020"], "30": ["Grassland", "#e8c060"], "20": ["Shrubland", "#e8c060"], "40": ["Cropland", "#e8c060"]},
                "kind": "static", "context": True},
    "alerts": {"label": "Candidate change", "file": "change/change_classes.tif", "unit": "", "quantity": "class",
               "classes": {"1": "Persistent HV drop (alert)", "2": "Recent HV drop (Sep to Oct only)"},
               "kind": "static"},
}

EMPTY_PNG: bytes


def _empty_png() -> bytes:
    buf = io.BytesIO()
    Image.new("RGBA", (256, 256), (0, 0, 0, 0)).save(buf, "PNG")
    return buf.getvalue()


EMPTY_PNG = _empty_png()


def _encode(rgba: np.ndarray) -> bytes:
    buf = io.BytesIO()
    Image.fromarray(rgba, "RGBA").save(buf, "PNG", optimize=False, compress_level=3)
    return buf.getvalue()


def _read(path, x, y, z, resampling="bilinear"):
    with Reader(str(path)) as src:
        img = src.tile(x, y, z, tilesize=256, resampling_method=resampling)
    data = img.data[0].astype(np.float32)
    valid = (img.mask > 0) & np.isfinite(data)
    return data, valid


def _scale(data, lo, hi):
    return np.clip((data - lo) / (hi - lo), 0, 1)


@lru_cache(maxsize=8192)
def render_tile(layer: str, key: str, z: int, x: int, y: int) -> bytes:
    spec = LAYERS[layer]
    try:
        if layer == "rgb":
            chans, valid = [], None
            for i, f in enumerate(spec["files"]):
                d, v = _read(PROCESSED_DIR / f.format(date=key), x, y, z)
                if i == 2 and spec.get("invert_b"):
                    d = -d
                chans.append((_scale(d, *spec["ranges"][i]) * 255).astype(np.uint8))
                valid = v if valid is None else valid & v
            rgba = np.dstack(chans + [np.where(valid, 255, 0).astype(np.uint8)])
            return _encode(rgba)
        if "categories" in spec:
            path = (REFERENCE_DIR / spec["file"][5:]) if spec["file"].startswith("@ref/") else PROCESSED_DIR / spec["file"]
            if not path.exists():
                return EMPTY_PNG
            d, v = _read(path, x, y, z, resampling="nearest")
            rgba = np.zeros(d.shape + (4,), np.uint8)
            for code, (_, hexcol) in spec["categories"].items():
                rgb = tuple(int(hexcol[i:i + 2], 16) for i in (1, 3, 5))
                rgba[(d == int(code)) & v] = (*rgb, 200 if spec.get("context") else 255)
            return _encode(rgba)
        if layer == "alerts":
            d, v = _read(PROCESSED_DIR / spec["file"], x, y, z, resampling="nearest")
            rgba = np.zeros(d.shape + (4,), np.uint8)
            rgba[(d == 1) & v] = (*ALERT_COLOR, 255)
            rgba[(d == 2) & v] = RECENT_COLOR
            return _encode(rgba)
        path = PROCESSED_DIR / spec["file"].format(date=key, pair=key)
        d, v = _read(path, x, y, z)
        rgba = (colormaps[spec["cmap"]](_scale(d, *spec["range"])) * 255).astype(np.uint8)
        rgba[..., 3] = np.where(v, 255, 0)
        return _encode(rgba)
    except TileOutsideBounds:
        return EMPTY_PNG


def render_part(layer: str, key: str, bbox: tuple[float, float, float, float], size: int = 384) -> bytes:
    """A georeferenced chip (WGS84 bbox) of a date layer, for side-by-side or swipe views."""
    from rasterio.crs import CRS
    spec = LAYERS[layer]
    if spec["kind"] != "date" or "file" not in spec:
        raise ValueError("chips are available for single-date layers")
    path = PROCESSED_DIR / spec["file"].format(date=key)
    if not path.exists():
        raise FileNotFoundError(key)
    with Reader(str(path)) as src:
        img = src.part(bbox, dst_crs=CRS.from_epsg(4326), bounds_crs=CRS.from_epsg(4326),
                       width=size, height=size, resampling_method="bilinear")
    d = img.data[0].astype(np.float32)
    v = (img.mask > 0) & np.isfinite(d)
    rgba = (colormaps[spec["cmap"]](_scale(d, *spec["range"])) * 255).astype(np.uint8)
    rgba[..., 3] = np.where(v, 255, 0)
    return _encode(rgba)


def legend(layer: str) -> dict:
    spec = LAYERS[layer]
    out = {k: v for k, v in spec.items() if k not in ("file", "files")}
    if "cmap" in spec:
        cm = colormaps[spec["cmap"]]
        out["stops"] = ["#%02x%02x%02x" % tuple(int(c * 255) for c in cm(t)[:3]) for t in np.linspace(0, 1, 9)]
    if "categories" in spec:
        out["classes"] = {k: v[0] for k, v in spec["categories"].items()}
        out["colors"] = {k: v[1] for k, v in spec["categories"].items()}
        out.pop("categories", None)
    if layer == "alerts":
        out["colors"] = {"1": "#%02x%02x%02x" % ALERT_COLOR, "2": "#%02x%02x%02x" % RECENT_COLOR[:3]}
    return out
