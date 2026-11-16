"""Canopy height and terrain elevation on a 60 m grid aligned with the radar grid.

Canopy height: Meta / World Resources Institute "High Resolution Canopy Height Maps"
(Tolan et al. 2024, CC BY 4.0), 1 m, derived from Maxar imagery of about 2018-2020 and
calibrated with GEDI lidar. It is not a NISAR product and predates the radar dates. The
source COGs are stored as full-width row strips without overviews, so the whole area is
not downloaded: every 10th row and every 2nd column is read (a systematic sample; the median
cell of 60 m gets 125 one-metre pixels at this latitude) and averaged per cell.

Terrain: AWS Terrain Tiles (Terrarium encoding, zoom 12, about 38 m), mosaicked and
resampled to the same 60 m grid. Elevation is ground height, never tree height.
"""
from __future__ import annotations

import io
import json
import logging
import math
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import rasterio
import requests
from affine import Affine
from PIL import Image
from pyproj import Transformer
from rasterio.crs import CRS
from rasterio.warp import Resampling, reproject
from rasterio.windows import Window

from .config import BBOX, PROCESSED_DIR, REFERENCE_DIR
from .raster import write_cog

log = logging.getLogger(__name__)

META = "https://dataforgood-fb-data.s3.amazonaws.com/forests/v1/alsgedi_global_v6_float"
CELL_PX = 3            # 3 x 20 m radar pixels = 60 m
ROW_STEP, COL_STEP = 10, 2
TERRARIUM = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"


def target_grid() -> tuple[Affine, int, tuple[int, int]]:
    with rasterio.open(PROCESSED_DIR / "change" / "change_classes.tif") as src:
        t, epsg, (h, w) = src.transform, src.crs.to_epsg(), src.shape
    return t * Affine.scale(CELL_PX, CELL_PX), epsg, (h // CELL_PX, w // CELL_PX)


def _tiles_over_bbox() -> list[str]:
    from shapely.geometry import box, shape
    idx = requests.get(f"{META}/tiles.geojson", timeout=120).json()
    aoi = box(*BBOX)
    return [f["properties"]["tile"] for f in idx["features"] if shape(f["geometry"]).intersects(aoi)]


def build_canopy(out: Path | None = None, threads: int = 16) -> dict:
    out = Path(out or REFERENCE_DIR / "canopy_height_60m.tif")
    t0 = time.time()
    transform, epsg, shape = target_grid()
    inv = ~transform
    sums = np.zeros(shape[0] * shape[1], np.float64)
    counts = np.zeros(shape[0] * shape[1], np.int64)
    lock = threading.Lock()
    to_utm = Transformer.from_crs(3857, epsg, always_xy=True)
    to_3857 = Transformer.from_crs(4326, 3857, always_xy=True)
    bx0, by0 = to_3857.transform(BBOX[0], BBOX[1])
    bx1, by1 = to_3857.transform(BBOX[2], BBOX[3])
    local = threading.local()
    tiles = _tiles_over_bbox()
    n_rows = 0

    for tile in tiles:
        url = f"/vsicurl/{META}/chm/{tile}.tif"
        with rasterio.open(url) as src:
            st, W, H = src.transform, src.width, src.height
            c0 = max(int((bx0 - st.c) / st.a), 0)
            c1 = min(int((bx1 - st.c) / st.a) + 1, W)
            r0 = max(int((by1 - st.f) / st.e), 0)
            r1 = min(int((by0 - st.f) / st.e) + 1, H)
        if r1 <= r0 or c1 <= c0:
            continue
        cols = np.arange(c0, c1, COL_STEP)
        xs = st.c + (cols + 0.5) * st.a

        def work(r: int):
            ds = getattr(local, "ds", None)
            if ds is None or ds.name != url:
                local.ds = ds = rasterio.open(url)
            row = ds.read(1, window=Window(0, r, W, 1))[0, cols]
            y = st.f + (r + 0.5) * st.e
            ux, uy = to_utm.transform(xs, np.full(xs.shape, y))
            cc, rr = inv * (ux, uy)
            cc, rr = np.floor(cc).astype(np.int64), np.floor(rr).astype(np.int64)
            ok = (cc >= 0) & (cc < shape[1]) & (rr >= 0) & (rr < shape[0]) & (row < 255)
            flat = rr[ok] * shape[1] + cc[ok]
            with lock:
                np.add.at(sums, flat, row[ok].astype(np.float64))
                np.add.at(counts, flat, 1)

        with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", VSI_CACHE="FALSE"):
            with ThreadPoolExecutor(threads) as ex:
                rows = range(r0, r1, ROW_STEP)
                n_rows += len(rows)
                list(ex.map(work, rows))
        log.info("canopy tile %s: %d rows in %.0fs", tile, len(rows), time.time() - t0)

    mean = np.full(shape[0] * shape[1], np.nan, np.float32)
    has = counts >= 20
    mean[has] = (sums[has] / counts[has]).astype(np.float32)
    mean = mean.reshape(shape)
    write_cog(out, mean, transform, epsg, tags={
        "source": "Meta/WRI High Resolution Canopy Height Maps v1 (Tolan et al. 2024), CC BY 4.0",
        "sampling": f"every {ROW_STEP}th row and {COL_STEP}nd column of the 1 m product, mean per 60 m cell, cells with fewer than 20 samples left empty",
        "unit": "m"})
    meta = {"tiles": tiles, "rows_read": n_rows, "seconds": round(time.time() - t0, 1),
            "median_samples_per_cell": int(np.median(counts[counts > 0])) if (counts > 0).any() else 0}
    (out.with_suffix(".json")).write_text(json.dumps(meta, indent=2))
    return meta


def _tile_xy(lon: float, lat: float, z: int) -> tuple[int, int]:
    n = 2 ** z
    return int((lon + 180) / 360 * n), int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)


def build_dem(out: Path | None = None, z: int = 12) -> Path:
    out = Path(out or REFERENCE_DIR / "dem_60m.tif")
    x0, y0 = _tile_xy(BBOX[0], BBOX[3], z)
    x1, y1 = _tile_xy(BBOX[2], BBOX[1], z)
    nx, ny = x1 - x0 + 1, y1 - y0 + 1
    mosaic = np.zeros((ny * 256, nx * 256), np.float32)

    def fetch(xy):
        x, y = xy
        r = requests.get(TERRARIUM.format(z=z, x=x, y=y), timeout=60)
        r.raise_for_status()
        im = np.asarray(Image.open(io.BytesIO(r.content)).convert("RGB")).astype(np.float32)
        return xy, im[..., 0] * 256 + im[..., 1] + im[..., 2] / 256 - 32768

    with ThreadPoolExecutor(12) as ex:
        for (x, y), elev in ex.map(fetch, [(x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)]):
            mosaic[(y - y0) * 256:(y - y0 + 1) * 256, (x - x0) * 256:(x - x0 + 1) * 256] = elev
    world = 2 * math.pi * 6378137
    res = world / (256 * 2 ** z)
    src_t = Affine(res, 0, -world / 2 + x0 * 256 * res, 0, -res, world / 2 - y0 * 256 * res)
    transform, epsg, shape = target_grid()
    dst = np.zeros(shape, np.float32)
    reproject(mosaic, dst, src_transform=src_t, src_crs=CRS.from_epsg(3857), dst_transform=transform,
              dst_crs=CRS.from_epsg(epsg), resampling=Resampling.bilinear)
    write_cog(out, dst, transform, epsg, tags={"source": "AWS Terrain Tiles (Mapzen Terrarium), zoom 12", "unit": "m"})
    return out


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    print(build_dem())
    print(build_canopy())
