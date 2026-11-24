"""What-if Lab: the exploratory pressure index under user assumptions.

A lab run compares the reference exposure (published weights, h = 0, I = 1, no hypothetical
infrastructure) with the exposure under the user's assumptions, which may include roads and
built-up areas drawn by the user. Nothing here is a forecast of forest loss and nothing is
stored: every run is computed on request and returned to the caller only.

Uncertainty is shown in two ways, both computed rather than asserted:
- a sensitivity range: the exposed area is recomputed with every λ0 halved and with every λ0
  increased by half, because the decay distances are assumptions, not calibrated values;
- reasons, listed as codes: horizon beyond the observed period, drawn infrastructure, changed
  intensity, spread or weights, and the index never having been calibrated on observed loss.
"""
from __future__ import annotations

import base64
import io
from dataclasses import dataclass, field
from functools import lru_cache

import numpy as np
from pyproj import Transformer
from rasterio.features import rasterize
from shapely.geometry import LineString, Polygon, box, mapping, shape

from .alerts import reproject_geom
from .config import BBOX
from .pressure import CELL_M, LEVELS, WEIGHTS, Scenario, _key, _observed_span_days, index, inputs

MAX_FEATURES = 10
MAX_VERTICES = 200
MAX_POLYGON_KM2 = 25.0
SENSITIVITY = (0.5, 1.5)
EXPOSED = 0.5


class HypothesisError(ValueError):
    def __init__(self, message: str, code: str):
        super().__init__(message)
        self.code = code


@dataclass
class Hypothesis:
    scenario: Scenario
    roads: list = field(default_factory=list)      # LineStrings in WGS84
    built: list = field(default_factory=list)      # Polygons in WGS84


def parse(body: dict) -> Hypothesis:
    try:
        sc = Scenario(int(body.get("horizon_days", 0)), float(body.get("intensity", 1.0)),
                      float(body.get("spread", 0.0)), float(body.get("w_road", WEIGHTS["road"])),
                      float(body.get("w_built", WEIGHTS["built"])), float(body.get("w_change", WEIGHTS["change"])))
        sc.validate()
    except (TypeError, ValueError) as e:
        raise HypothesisError(str(e), "badScenario")
    aoi = box(*BBOX)
    roads, built = [], []
    raw_roads, raw_built = body.get("new_roads") or [], body.get("new_built") or []
    if len(raw_roads) + len(raw_built) > MAX_FEATURES:
        raise HypothesisError(f"At most {MAX_FEATURES} hypothetical features", "tooManyFeatures")
    try:
        for coords in raw_roads:
            if not 2 <= len(coords) <= MAX_VERTICES:
                raise HypothesisError("A road needs 2 to 200 points", "badFeature")
            roads.append(LineString([(float(x), float(y)) for x, y in coords]))
        for ring in raw_built:
            if not 3 <= len(ring) <= MAX_VERTICES:
                raise HypothesisError("A built-up area needs 3 to 200 points", "badFeature")
            poly = Polygon([(float(x), float(y)) for x, y in ring])
            if not poly.is_valid or poly.area == 0:
                raise HypothesisError("A built-up area is not a valid polygon", "badFeature")
            built.append(poly)
    except (TypeError, ValueError) as e:
        if isinstance(e, HypothesisError):
            raise
        raise HypothesisError("Coordinates must be [lon, lat] pairs", "badFeature")
    for g in roads + built:
        if not g.within(aoi):
            raise HypothesisError("Hypothetical features must lie inside the study area", "featureOutside")
    to_utm = Transformer.from_crs(4326, inputs(_key())["epsg"], always_xy=True)
    for p in built:
        if reproject_geom(p, to_utm).area / 1e6 > MAX_POLYGON_KM2:
            raise HypothesisError(f"A built-up area must be under {MAX_POLYGON_KM2:.0f} km²", "featureTooLarge")
    return Hypothesis(sc, roads, built)


def masks(h: Hypothesis) -> dict:
    inp = inputs(_key())
    to_utm = Transformer.from_crs(4326, inp["epsg"], always_xy=True)

    def burn(geoms):
        if not geoms:
            return None
        return rasterize([(reproject_geom(g, to_utm), 1) for g in geoms], out_shape=inp["shape"],
                         transform=inp["transform"], all_touched=True, dtype=np.uint8).astype(bool)
    return {"road": burn(h.roads), "built": burn(h.built)}


@lru_cache(maxsize=1)
def zone_masks(cache_key: str = "") -> dict:
    """Zone masks on the 100 m grid, from the zones table."""
    from api.models import Zone  # imported lazily: the science package also runs without Django
    inp = inputs(_key())
    to_utm = Transformer.from_crs(4326, inp["epsg"], always_xy=True)
    out = {}
    for z in Zone.objects.all():
        g = shape(z.geometry).intersection(box(*BBOX))
        if g.is_empty:
            continue
        m = rasterize([(mapping(reproject_geom(g, to_utm)), 1)], out_shape=inp["shape"], transform=inp["transform"],
                      all_touched=False, dtype=np.uint8).astype(bool)
        out[z.slug] = (z.name, m)
    return out


def _png(p: np.ndarray, kind: str, base: np.ndarray | None = None, hatch: bool = False) -> str:
    from matplotlib import colormaps
    from PIL import Image
    if kind == "diff":
        d = p - base
        rgba = (colormaps["PuOr"](np.clip(0.5 + np.nan_to_num(d, nan=0) / 0.6, 0, 1)) * 255).astype(np.uint8)
    else:
        rgba = (colormaps["BuPu"](0.15 + 0.85 * np.nan_to_num(p, nan=0)) * 255).astype(np.uint8)
    rgba[..., 3] = np.where(np.isfinite(p), 215, 0)
    up = 2 if hatch else 1
    rgba = np.repeat(np.repeat(rgba, up, axis=0), up, axis=1)
    if hatch:
        finite = np.repeat(np.repeat(np.isfinite(p), up, axis=0), up, axis=1)
        yy, xx = np.mgrid[0:rgba.shape[0], 0:rgba.shape[1]]
        line = ((xx + yy) % 6 < 1) & finite
        rgba[line, :3] = (17, 17, 17)
        rgba[line, 3] = 235
    buf = io.BytesIO()
    Image.fromarray(rgba, "RGBA").quantize(colors=64, method=Image.Quantize.FASTOCTREE).save(buf, "PNG", optimize=True)
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


def _grid(cur: np.ndarray, scn: np.ndarray, factor: int = 5) -> dict:
    inp = inputs(_key())
    h, w = (cur.shape[0] // factor) * factor, (cur.shape[1] // factor) * factor
    import warnings
    with np.errstate(invalid="ignore"), warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        bc = np.nanmean(cur[:h, :w].reshape(h // factor, factor, w // factor, factor), axis=(1, 3))
        bs = np.nanmean(scn[:h, :w].reshape(h // factor, factor, w // factor, factor), axis=(1, 3))
        share = np.isfinite(cur[:h, :w]).reshape(h // factor, factor, w // factor, factor).mean(axis=(1, 3))
    r, c = np.where(np.isfinite(bc) & (share >= 0.3))
    xs, ys = inp["transform"] * ((c + 0.5) * factor, (r + 0.5) * factor)
    lon, lat = Transformer.from_crs(inp["epsg"], 4326, always_xy=True).transform(xs, ys)
    return {"cell_m": CELL_M * factor,
            "points": [[round(a, 4), round(b, 4), round(float(u), 2), round(float(v), 2)] for a, b, u, v in zip(lon, lat, bc[r, c], bs[r, c])]}


def run(h: Hypothesis, images: bool = True) -> dict:
    inp = inputs(_key())
    sc = h.scenario
    extra = masks(h)
    reference = Scenario()
    cur = index(reference)
    scn = index(sc, extra)
    sus = inp["susceptible"]
    mangrove = sus & inp["mangrove"]
    forest = sus & ~inp["mangrove"]
    ha = CELL_M * CELL_M / 1e4

    def cover(p, m):
        v = p[m]
        return {"ha": round(float(m.sum()) * ha, 0), "mean": round(float(np.nanmean(v)), 4) if v.size else None,
                "exposed_ha": {f">={lv}": round(float((v >= lv).sum()) * ha, 0) for lv in LEVELS}}

    sens = []
    for k in SENSITIVITY:
        p = index(sc, extra, lambda_scale=k)
        sens.append(round(float((p[sus] >= EXPOSED).sum()) * ha, 0))
    exposed = round(float((scn[sus] >= EXPOSED).sum()) * ha, 0)
    lo, hi = min(sens + [exposed]), max(sens + [exposed])

    span = _observed_span_days()
    reasons = ["not_calibrated"]
    if sc.horizon_days > span:
        reasons.append("beyond_observed_period")
    if h.roads or h.built:
        reasons.append("drawn_infrastructure")
    if sc.intensity != 1.0:
        reasons.append("intensity_changed")
    if sc.spread_m_per_month > 0 and sc.horizon_days > 0:
        reasons.append("spread_changed")
    if sc.weights() != WEIGHTS:
        reasons.append("weights_changed")
    rel = (hi - lo) / exposed if exposed else 0.0
    changed = len(reasons) > 1
    level = "reference" if not changed else ("high" if ("beyond_observed_period" in reasons or "drawn_infrastructure" in reasons or rel > 0.5) else "moderate")

    zones = []
    for slug, (name, zm) in zone_masks(_key()).items():
        m = zm & sus
        if not m.any():
            continue
        zones.append({"slug": slug, "name": name, "susceptible_ha": round(float(m.sum()) * ha, 0),
                      "mangrove_ha": round(float((m & inp["mangrove"]).sum()) * ha, 0),
                      "mean_reference": round(float(np.nanmean(cur[m])), 4), "mean_scenario": round(float(np.nanmean(scn[m])), 4),
                      "exposed_reference_ha": round(float((cur[m] >= EXPOSED).sum()) * ha, 0),
                      "exposed_scenario_ha": round(float((scn[m] >= EXPOSED).sum()) * ha, 0)})

    out = {
        "hypothetical": True,
        "scenario": sc.__dict__,
        "features": {"roads": len(h.roads), "built": len(h.built),
                     "road_cells_added": int(extra["road"].sum()) if extra["road"] is not None else 0,
                     "built_cells_added": int(extra["built"].sum()) if extra["built"] is not None else 0},
        "reference": {"forest": cover(cur, forest), "mangrove": cover(cur, mangrove)},
        "result": {"forest": cover(scn, forest), "mangrove": cover(scn, mangrove)},
        "exposed_threshold": EXPOSED,
        "sensitivity": {"lambda_scales": list(SENSITIVITY), "exposed_ha": sens, "range_ha": [lo, hi], "relative": round(rel, 3)},
        "uncertainty": {"level": level, "reasons": reasons},
        "observed_span_days": span,
        "zones": zones,
        "grid": _grid(cur, scn),
        "corners": inp["corners"],
        "note": "Hectares of forest and mangrove whose exposure index reaches the level under the assumptions. "
                "They are not hectares of predicted loss.",
    }
    if images:
        out["images"] = {"reference": _png(cur, "index"), "scenario": _png(scn, "index", hatch=True),
                         "diff": _png(scn, "diff", base=cur)}
    return out


def sample(h: Hypothesis, xs: np.ndarray, ys: np.ndarray) -> list:
    """Scenario index at UTM points (same CRS as the radar grid); None outside susceptible cells."""
    inp = inputs(_key())
    p = index(h.scenario, masks(h))
    t = inp["transform"]
    c = np.floor((xs - t.c) / t.a).astype(int)
    r = np.floor((ys - t.f) / t.e).astype(int)
    ok = (r >= 0) & (r < p.shape[0]) & (c >= 0) & (c < p.shape[1])
    out = [None] * len(xs)
    for i in np.where(ok)[0]:
        v = p[r[i], c[i]]
        out[i] = round(float(v), 3) if np.isfinite(v) else None
    return out
