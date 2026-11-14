"""Find usable NASA HLS optical scenes near a date for a small area, via NASA GIBS (no key).

GIBS advertises every day for the HLS layers, but a given place is only imaged on some days
and is often cloudy. Each candidate day is fetched as a small transparent PNG; coverage is
the share of non-transparent pixels and the bright share (all bands above 170/255) is a
cloud proxy. The browser then loads the chosen scenes straight from GIBS.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import io
import json
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import requests
from PIL import Image

from science.config import REFERENCE_DIR

WMS = "https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi"
LAYERS = {"S30": "HLS_S30_Nadir_BRDF_Adjusted_Reflectance", "L30": "HLS_L30_Nadir_BRDF_Adjusted_Reflectance"}
SENSORS = {"S30": "Sentinel-2 (HLS S30)", "L30": "Landsat 8/9 (HLS L30)"}
CACHE = REFERENCE_DIR / "optical_cache"


def wms_url(layer: str, bbox, day: str, size: int) -> str:
    lon0, lat0, lon1, lat1 = bbox
    return (f"{WMS}?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS={layer}&CRS=EPSG:4326"
            f"&BBOX={lat0:.5f},{lon0:.5f},{lat1:.5f},{lon1:.5f}&WIDTH={size}&HEIGHT={size}"
            f"&FORMAT=image/png&TRANSPARENT=TRUE&TIME={day}")


def _probe(args):
    key, bbox, day = args
    try:
        r = requests.get(wms_url(LAYERS[key], bbox, day, 64), timeout=30, headers={"User-Agent": "mondah-watch/0.1"})
        r.raise_for_status()
        im = np.asarray(Image.open(io.BytesIO(r.content)).convert("RGBA")).astype(int)
    except Exception:
        return None
    valid = im[..., 3] > 0
    if valid.mean() < 0.5:
        return None
    bright = float(((im[..., :3].min(-1) > 170) & valid).sum() / valid.sum())
    return {"sensor": key, "sensor_label": SENSORS[key], "date": day, "coverage": round(float(valid.mean()), 2),
            "bright_share": round(bright, 2)}


def scenes(bbox, center: str, before: bool | None, days: int = 30, keep: int = 3) -> dict:
    """Best scenes within `days` of `center`; before=True keeps days <= center, False keeps >= center."""
    key = hashlib.sha1(json.dumps([bbox, center, before, days]).encode()).hexdigest()[:16]
    path = CACHE / f"{key}.json"
    if path.exists():
        return json.loads(path.read_text())
    c = dt.date.fromisoformat(center)
    offsets = range(-days, 1) if before else range(0, days + 1) if before is False else range(-days, days + 1)
    jobs = [(k, bbox, (c + dt.timedelta(o)).isoformat()) for o in offsets for k in LAYERS]
    with ThreadPoolExecutor(16) as ex:
        found = [x for x in ex.map(_probe, jobs) if x]
    for f in found:
        f["days_from_radar"] = (dt.date.fromisoformat(f["date"]) - c).days
    found.sort(key=lambda f: (f["bright_share"] > 0.3, f["bright_share"], abs(f["days_from_radar"])))
    for f in found:
        f["url"] = wms_url(LAYERS[f["sensor"]], bbox, f["date"], 384)
    out = {"center": center, "window_days": days, "candidates_checked": len(jobs), "scenes": found[:keep],
           "note": "Bright share counts pixels whose three bands all exceed 170/255; it flags clouds but also bright bare ground."}
    CACHE.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(out))
    return out
