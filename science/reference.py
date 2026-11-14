"""External reference layers resampled onto the study grid.

- ESA WorldCover 2021 v200 (10 m), read by HTTP range requests from the public AWS bucket
  (only the study window is transferred), resampled to the 20 m grid with the mode.
- OpenStreetMap roads from the Overpass API, stored as GeoJSON.
"""
from __future__ import annotations

import json
import logging
from pathlib import Path

import numpy as np
import rasterio
import requests
from rasterio.crs import CRS
from rasterio.features import rasterize
from rasterio.warp import Resampling, reproject
from pyproj import Transformer
from shapely.geometry import LineString, mapping, shape

from .config import BBOX, REFERENCE_DIR
from .io_h5 import Window
from .alerts import reproject_geom
from .raster import write_cog

log = logging.getLogger(__name__)

WORLDCOVER_URL = (
    "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/"
    "ESA_WorldCover_10m_2021_v200_N00E009_Map.tif"
)
OVERPASS_URLS = (
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
)
ROAD_CLASSES = ("motorway", "trunk", "primary", "secondary", "tertiary", "unclassified",
                "residential", "service", "track")


def worldcover_on_grid(win: Window, out: Path | None = None) -> np.ndarray:
    out = Path(out or REFERENCE_DIR / "worldcover_2021_20m.tif")
    if out.exists():
        with rasterio.open(out) as src:
            return src.read(1)
    dst = np.zeros(win.shape, dtype=np.uint8)
    with rasterio.open("/vsicurl/" + WORLDCOVER_URL) as src:
        w = src.window(BBOX[0] - 0.02, BBOX[1] - 0.02, BBOX[2] + 0.02, BBOX[3] + 0.02)
        data = src.read(1, window=w)
        reproject(
            data, dst, src_transform=src.window_transform(w), src_crs=src.crs,
            dst_transform=win.transform, dst_crs=CRS.from_epsg(win.epsg),
            resampling=Resampling.mode, src_nodata=0, dst_nodata=0,
        )
    write_cog(out, dst, win.transform, win.epsg, nodata=0, resampling="nearest",
              tags={"source": WORLDCOVER_URL, "resampling": "mode 10 m -> 20 m"})
    return dst


def osm_roads(out: Path | None = None) -> dict:
    """Fetch OSM roads in the study bbox (cached GeoJSON in WGS84)."""
    out = Path(out or REFERENCE_DIR / "osm_roads.geojson")
    if out.exists():
        return json.loads(out.read_text())
    s, w, n, e = BBOX[1], BBOX[0], BBOX[3], BBOX[2]
    query = (f'[out:json][timeout:120];way["highway"~"^({"|".join(ROAD_CLASSES)})$"]'
             f"({s},{w},{n},{e});out geom;")
    payload = overpass(query)
    feats = []
    for el in payload.get("elements", []):
        geom = el.get("geometry")
        if el.get("type") != "way" or not geom or len(geom) < 2:
            continue
        feats.append({
            "type": "Feature",
            "properties": {"osm_id": el["id"], "highway": el.get("tags", {}).get("highway")},
            "geometry": mapping(LineString([(p["lon"], p["lat"]) for p in geom])),
        })
    fc = {"type": "FeatureCollection", "features": feats,
          "attribution": "© OpenStreetMap contributors, ODbL"}
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(fc))
    return fc


def overpass(query: str) -> dict:
    """POST a query to the first Overpass mirror that answers."""
    errors = []
    for url in OVERPASS_URLS:
        try:
            r = requests.post(url, data={"data": query}, timeout=180,
                              headers={"User-Agent": "mondah-watch/0.1"})
            r.raise_for_status()
            return r.json()
        except (requests.RequestException, ValueError) as exc:
            log.warning("Overpass %s failed: %s", url, exc)
            errors.append(f"{url}: {exc}")
    raise RuntimeError("All Overpass mirrors failed: " + "; ".join(errors))


def rasterize_lines(fc: dict, win: Window) -> np.ndarray:
    """Burn WGS84 line features onto the grid (True where a road crosses a pixel)."""
    t = Transformer.from_crs(4326, win.epsg, always_xy=True)
    shapes = [(reproject_geom(shape(f["geometry"]), t), 1) for f in fc["features"]]
    if not shapes:
        return np.zeros(win.shape, dtype=bool)
    return rasterize(shapes, out_shape=win.shape, transform=win.transform,
                     all_touched=True, dtype=np.uint8).astype(bool)
