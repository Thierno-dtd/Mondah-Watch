"""Per-zone report: figures computed from the rasters and the database, plus a map image."""
from __future__ import annotations

import io
import json

import matplotlib
import numpy as np
import rasterio
from pyproj import Transformer
from rasterio.windows import from_bounds
from shapely.geometry import box, mapping, shape

from science.alerts import reproject_geom
from science.config import BBOX, PROCESSED_DIR

from . import analysis
from .models import Alert, Zone

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

STUDY = "study-area"


def zone_geometry(slug: str):
    if slug == STUDY:
        return "Whole study area", mapping(box(*BBOX)), "Study window lon 9.2-9.8, lat 0.1-0.8"
    z = Zone.objects.get(slug=slug)
    return z.name, z.geometry, z.source


def data(slug: str) -> dict:
    name, geom, source = zone_geometry(slug)
    g = shape(geom)
    a = analysis.polygon(geom)
    alerts = [x for x in Alert.objects.prefetch_related("zones").order_by("-confidence") if shape(x.geometry).intersects(g)]
    summary = json.loads((PROCESSED_DIR / "summary.json").read_text())
    levels = {"high": 0, "medium": 0, "low": 0}
    for x in alerts:
        levels["high" if x.confidence >= 0.7 else "medium" if x.confidence >= 0.4 else "low"] += 1
    status = {s: sum(x.status == s for x in alerts) for s in ("candidate", "confirmed", "rejected", "uncertain")}
    return {
        "slug": slug, "name": name, "source": source, "analysis": a,
        "alerts": [{"id": x.alert_id, "area_ha": x.area_ha, "hv_drop_db": x.hv_drop_db, "confidence": x.confidence,
                    "type": x.type, "tide_sensitive": x.tide_sensitive, "status": x.status, "lat": x.lat, "lon": x.lon}
                   for x in alerts],
        "levels": levels, "status": status,
        "dates": summary["dates"], "products": summary["products"],
        "thresholds": summary["thresholds"], "harmonisation_area_km2": summary["harmonisation"]["stable_area_km2"],
    }


def map_png(slug: str, width_px: int = 1100) -> bytes:
    name, geom, _ = zone_geometry(slug)
    g = shape(geom).intersection(box(*BBOX))
    s = json.loads((PROCESSED_DIR / "summary.json").read_text())
    last = s["dates"][-1]
    with rasterio.open(PROCESSED_DIR / last / "hv_db_harmonized.tif") as src:
        to_utm = Transformer.from_crs(4326, src.crs.to_epsg(), always_xy=True)
        gu = reproject_geom(g, to_utm)
        x0, y0, x1, y1 = gu.buffer(1500).bounds
        win = from_bounds(x0, y0, x1, y1, src.transform).round_offsets().round_lengths()
        step = max(1, int(max(win.width, win.height) // 1400))
        hv = src.read(1, window=win)[::step, ::step]
        wt = src.window_transform(win)
    with rasterio.open(PROCESSED_DIR / "change" / "change_classes.tif") as src:
        cls = src.read(1, window=win)[::step, ::step]
    ext = (wt.c, wt.c + wt.a * win.width, wt.f + wt.e * win.height, wt.f)
    fig, ax = plt.subplots(figsize=(width_px / 100, width_px / 100 * (ext[3] - ext[2]) / (ext[1] - ext[0])), dpi=100)
    ax.imshow(hv, cmap="gray", vmin=-25, vmax=-8, extent=ext, interpolation="nearest")
    over = np.zeros(cls.shape + (4,))
    over[cls == 1] = (0.902, 0, 0.071, 0.9)
    over[cls == 2] = (0.902, 0, 0.071, 0.35)
    ax.imshow(over, extent=ext, interpolation="nearest")
    for poly in getattr(gu, "geoms", [gu]):
        xs, ys = poly.exterior.xy
        ax.plot(xs, ys, color="#111111", lw=1.6, ls=(0, (4, 2)))
    ax.set_xlim(ext[0], ext[1]); ax.set_ylim(ext[2], ext[3])
    ax.set_xticks([]); ax.set_yticks([])
    scale_m = 1000 if (ext[1] - ext[0]) < 20000 else 5000
    sx, sy = ext[0] + (ext[1] - ext[0]) * 0.04, ext[2] + (ext[3] - ext[2]) * 0.05
    ax.plot([sx, sx + scale_m], [sy, sy], color="white", lw=4)
    ax.plot([sx, sx + scale_m], [sy, sy], color="black", lw=2)
    ax.text(sx, sy + (ext[3] - ext[2]) * 0.02, f"{scale_m // 1000} km", color="black", fontsize=9,
            bbox=dict(facecolor="white", edgecolor="none", pad=1))
    fig.subplots_adjust(0, 0, 1, 1)
    buf = io.BytesIO()
    fig.savefig(buf, format="png")
    plt.close(fig)
    return buf.getvalue()
