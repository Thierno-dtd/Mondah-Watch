"""Turn the persistent-change mask into alert polygons with attributes and a confidence score.

Confidence (0-1) = 0.4 * magnitude + 0.3 * persistence + 0.3 * size, then multiplied by
`mangrove_confidence_factor` when the alert lies mostly in mangrove (tide-sensitive):

    magnitude   = clip((z - k) / k, 0, 1), z = -(mean HV drop July->Oct - median) / sigma
                  (1 when the drop reaches 2k robust standard deviations)
    persistence = clip(mean drop July->Oct / mean drop July->Sep, 0, 1)
                  (share of the first drop still present at the last date)
    size        = clip(log10(area_px / min_area_px), 0, 1)
                  (0 at the 1 ha minimum, 1 from 10 ha)

Probable type, from the HH response over the same pixels:
    new_built_surface  mean HH change July->Oct above the robust HH rise threshold
                       (double bounce from new structures while volume scattering drops)
    canopy_loss        pre-existing vegetation (WorldCover tree, mangrove, shrub, wetland)
    other              anything else
"""
from __future__ import annotations

import numpy as np
from affine import Affine
from pyproj import Transformer
from rasterio.features import shapes
from scipy import ndimage
from shapely.geometry import mapping, shape
import shapely
from shapely.ops import unary_union

from .config import PARAMS, WORLDCOVER, Params

VEGETATION = {10, 20, 90, 95}


def reproject_geom(geom, transformer: Transformer):
    return shapely.transform(geom, lambda c: np.column_stack(transformer.transform(c[:, 0], c[:, 1])))
MANGROVE = 95


def build_alerts(persistent: np.ndarray, det: dict, worldcover: np.ndarray, transform: Affine,
                 epsg: int, dates: list[str], params: Params = PARAMS, pixel_area_m2: float = 400.0) -> dict:
    labels, n = ndimage.label(persistent, structure=np.ones((3, 3), dtype=int))
    if n == 0:
        return {"type": "FeatureCollection", "features": []}
    idx = np.arange(1, n + 1)
    count = ndimage.sum(np.ones_like(labels), labels, idx)
    d12 = ndimage.mean(det["d12"], labels, idx)
    d13 = ndimage.mean(det["d13"], labels, idx)
    hh13 = ndimage.mean(det["hh13"], labels, idx)
    mangrove_share = ndimage.mean((worldcover == MANGROVE).astype(np.float32), labels, idx)
    veg_share = ndimage.mean(np.isin(worldcover, list(VEGETATION)).astype(np.float32), labels, idx)
    slices = ndimage.find_objects(labels)

    t13 = det["thresholds"]["hv_13"]
    hh_rise = det["thresholds"]["hh_13_rise"]
    k = params.mad_k

    polys: dict[int, list] = {}
    for geom, val in shapes(labels.astype(np.int32), mask=labels > 0, transform=transform, connectivity=8):
        polys.setdefault(int(val), []).append(shape(geom))
    tr = Transformer.from_crs(epsg, 4326, always_xy=True)

    features = []
    for i in range(n):
        lab = i + 1
        sl = slices[i]
        wc_vals = worldcover[sl][labels[sl] == lab]
        dominant = int(np.bincount(wc_vals).argmax()) if wc_vals.size else 0
        z = -(d13[i] - t13.median) / t13.sigma if t13.sigma > 0 else 0.0
        magnitude = float(np.clip((z - k) / k, 0, 1))
        persistence = float(np.clip(d13[i] / d12[i], 0, 1)) if d12[i] < 0 else 0.0
        size = float(np.clip(np.log10(count[i] / params.min_area_px), 0, 1))
        confidence = 0.4 * magnitude + 0.3 * persistence + 0.3 * size
        tide_sensitive = bool(mangrove_share[i] >= 0.5)
        if tide_sensitive:
            confidence *= params.mangrove_confidence_factor
        if hh13[i] > hh_rise.value:
            kind = "new_built_surface"
        elif veg_share[i] >= 0.5:
            kind = "canopy_loss"
        else:
            kind = "other"
        geom = reproject_geom(unary_union(polys[lab]).simplify(10.0), tr)
        c = geom.representative_point()
        features.append({
            "type": "Feature",
            "geometry": mapping(geom),
            "properties": {
                "id": f"A{lab:05d}",
                "area_ha": round(float(count[i]) * pixel_area_m2 / 1e4, 2),
                "n_pixels": int(count[i]),
                "hv_drop_db": round(float(d13[i]), 2),
                "hv_drop_first_db": round(float(d12[i]), 2),
                "hh_change_db": round(float(hh13[i]), 2),
                "type": kind,
                "confidence": round(float(confidence), 3),
                "confidence_parts": {"magnitude": round(magnitude, 3), "persistence": round(persistence, 3),
                                     "size": round(size, 3)},
                "tide_sensitive": tide_sensitive,
                "mangrove_share": round(float(mangrove_share[i]), 2),
                "landcover_before": WORLDCOVER.get(dominant, "unknown"),
                "status": "candidate",
                "period": [dates[0], dates[1], dates[2]],
                "lon": round(c.x, 6), "lat": round(c.y, 6),
            },
        })
    features.sort(key=lambda f: -f["properties"]["confidence"])
    return {"type": "FeatureCollection", "features": features}
