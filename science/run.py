"""Run the science chain end to end on the products in data/raw.

    python -m science.run            # ingest (cached), harmonise, indices, change, alerts, figure
    python -m science.run --force    # recompute ingestion too
"""
from __future__ import annotations

import argparse
import json
import logging
import time
from pathlib import Path

import numpy as np

from . import reference
from .alerts import build_alerts
from .change import detect, water_mask
from .config import FIGURES_DIR, PARAMS, PROCESSED_DIR, RAW_DIR, Params
from .harmonize import apply_offsets, compute_offsets, stable_forest_mask
from .indices import ratio_db, rvi_dual
from .ingest import ingest
from .io_h5 import compute_window, read_info, same_grid
from .raster import write_cog
from .stack import load_stack, processed_dates

log = logging.getLogger("science")
WORLDCOVER_WATER = 80


def step_ingest(raw_dir: Path = RAW_DIR, force: bool = False, params: Params = PARAMS) -> list[dict]:
    paths = sorted(Path(raw_dir).glob("*.h5"))
    if len(paths) < 3:
        raise RuntimeError(f"Need at least three products in {raw_dir}, found {len(paths)}")
    for p in paths[1:]:
        if not same_grid(paths[0], p):
            raise RuntimeError(f"{p.name} is not on the grid of {paths[0].name}; reprojection required")
    win = compute_window(paths[0])
    return [ingest(p, win, params, force=force) for p in paths]


def step_reference(raw_dir: Path = RAW_DIR) -> dict:
    paths = sorted(Path(raw_dir).glob("*.h5"))
    win = compute_window(paths[0])
    wc = reference.worldcover_on_grid(win)
    try:
        roads_fc = reference.osm_roads()
        roads = reference.rasterize_lines(roads_fc, win)
        roads_status = f"{len(roads_fc['features'])} OSM ways"
    except Exception as exc:  # Overpass is a public, often saturated service
        log.warning("OSM roads unavailable, stable areas use WorldCover only: %s", exc)
        roads, roads_status = None, f"unavailable ({type(exc).__name__})"
    return {"worldcover": wc, "roads": roads, "roads_status": roads_status, "window": win}


def analysis_dates(out: Path = PROCESSED_DIR) -> list[str]:
    """The three acquisitions the change rules run on: ANALYSIS_DATES (comma list) or the latest three."""
    import os
    env = os.environ.get("ANALYSIS_DATES")
    available = processed_dates(out)
    if env:
        dates = sorted(d.strip() for d in env.split(","))
        missing = [d for d in dates if d not in available]
        if missing:
            raise RuntimeError(f"ANALYSIS_DATES not ingested: {missing}")
    else:
        dates = available[-3:]
    if len(dates) != 3:
        raise RuntimeError(f"Change rules need three acquisitions, found {dates}")
    return dates


def step_harmonize(ref: dict, dates: list[str], params: Params = PARAMS, out: Path = PROCESSED_DIR) -> dict:
    stack = load_stack(out, dates=dates)
    wc = ref["worldcover"]
    stable = stable_forest_mask(wc, stack, ref["roads"], params)
    reference = params.reference_date if params.reference_date in dates else dates[0]
    harm = compute_offsets(stack, stable, reference)
    hs = apply_offsets(stack, harm)
    T, E = hs.transform, hs.epsg
    for d in hs.dates:
        write_cog(out / d / "hh_db_harmonized.tif", hs.hh[d], T, E)
        write_cog(out / d / "hv_db_harmonized.tif", hs.hv[d], T, E)
        write_cog(out / d / "ratio_db.tif", ratio_db(hs.hh[d], hs.hv[d]), T, E)
        write_cog(out / d / "rvi.tif", rvi_dual(hs.hh[d], hs.hv[d]), T, E)
    write_cog(out / "change" / "stable_forest.tif", stable.astype(np.uint8), T, E, nodata=None, resampling="mode")
    harm["roads"] = ref["roads_status"]
    (out / "harmonisation.json").write_text(json.dumps(harm, indent=2))
    return harm


def step_detect(ref: dict, dates: list[str], params: Params = PARAMS, out: Path = PROCESSED_DIR) -> dict:
    import rasterio
    t0 = time.time()
    hs = load_stack(out, suffix="_harmonized", dates=dates)
    harm = json.loads((out / "harmonisation.json").read_text())
    with rasterio.open(out / "change" / "stable_forest.tif") as src:
        stable = src.read(1).astype(bool)
    wc = ref["worldcover"]
    T, E = hs.transform, hs.epsg
    d0, d1, d2 = hs.dates
    valid = hs.all_valid()
    water = water_mask([hs.hh[d0], hs.hh[d1]], [hs.hv[d0], hs.hv[d1]], params,
                       reference_water=(wc == WORLDCOVER_WATER)) & valid
    det = detect([hs.hv[d] for d in hs.dates], [hs.hh[d] for d in hs.dates], valid, stable, water, params)

    cdir = out / "change"
    write_cog(cdir / "hv_diff_12.tif", np.where(valid, det["d12"], np.nan).astype(np.float32), T, E)
    write_cog(cdir / "hv_diff_23.tif", np.where(valid, det["d23"], np.nan).astype(np.float32), T, E)
    write_cog(cdir / "hv_diff_13.tif", np.where(valid, det["d13"], np.nan).astype(np.float32), T, E)
    write_cog(cdir / "hh_diff_13.tif", np.where(valid, det["hh13"], np.nan).astype(np.float32), T, E)
    write_cog(cdir / "change_classes.tif", det["classes"], T, E, nodata=255, resampling="mode")

    alerts = build_alerts(det["persistent"], det, wc, T, E, hs.dates, params)
    (out / "alerts.geojson").write_text(json.dumps(alerts))

    props = [f["properties"] for f in alerts["features"]]
    px_area_ha = 0.04
    summary = {
        "dates": hs.dates,
        "products": {d: hs.manifests[d]["product"] for d in hs.dates},
        "params": params.to_dict(),
        "roads": harm.get("roads"),
        "harmonisation": {k: v for k, v in harm.items() if k != "roads"},
        "thresholds": {k: v.to_dict() for k, v in det["thresholds"].items()},
        "water_area_km2": round(float(water.sum()) * 400 / 1e6, 2),
        "valid_area_km2": round(float(valid.sum()) * 400 / 1e6, 2),
        "persistent_px_before_cleaning": det["persistent_raw_px"],
        "persistent_area_ha": round(float(det["persistent"].sum()) * px_area_ha, 1),
        "recent_area_ha": round(float(det["recent"].sum()) * px_area_ha, 1),
        "alerts": {
            "count": len(props),
            "by_type": {t: sum(p["type"] == t for p in props) for t in ("canopy_loss", "new_built_surface", "other")},
            "tide_sensitive": sum(p["tide_sensitive"] for p in props),
            "area_ha_total": round(sum(p["area_ha"] for p in props), 1),
            "confidence_median": round(float(np.median([p["confidence"] for p in props])), 3) if props else None,
        },
        "seconds": round(time.time() - t0, 1),
    }
    (out / "summary.json").write_text(json.dumps(summary, indent=2))
    return {"summary": summary, "stack": hs, "det": det, "water": water, "stable": stable, "alerts": alerts}


def step_science(ref: dict, params: Params = PARAMS, out: Path = PROCESSED_DIR) -> dict:
    dates = analysis_dates(out)
    step_harmonize(ref, dates, params, out)
    return step_detect(ref, dates, params, out)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--no-figure", action="store_true")
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    step_ingest(force=args.force)
    ref = step_reference()
    res = step_science(ref)
    if not args.no_figure:
        from .figures import alert_chips_figure, change_figure
        change_figure(res, FIGURES_DIR / "01_change_map.png")
        alert_chips_figure(res, FIGURES_DIR / "02_top_alerts.png")
    print(json.dumps(res["summary"]["alerts"], indent=2))


if __name__ == "__main__":
    main()
