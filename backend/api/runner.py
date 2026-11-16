"""Pipeline runner: search -> download -> ingest -> harmonise -> detect -> classify -> publish.

Every step is idempotent. Ingestion is cached per product (manifest key); harmonisation,
detection and classification are cached by a key over the three input granules and the
parameters, stored in their output files. Each run and step is recorded in the database
with its state, timing, products and log, so the app can follow a run live.
"""
from __future__ import annotations

import json
import logging
import threading
import traceback

from django.db import close_old_connections
from django.utils import timezone

from science import pipeline as pl
from science.config import FIGURES_DIR, PROCESSED_DIR, RAW_DIR

from .models import PipelineRun, StepRun

STEPS = ["search", "download", "ingest", "harmonise", "detect", "classify", "publish"]
MAX_DOWNLOADS = 2
_lock = threading.Lock()


class _StepLog(logging.Handler):
    def __init__(self, step: StepRun):
        super().__init__(logging.INFO)
        self.step = step
        self.setFormatter(logging.Formatter("%(asctime)s %(name)s %(message)s", "%H:%M:%S"))

    def emit(self, record):
        self.step.log += self.format(record) + "\n"
        StepRun.objects.filter(pk=self.step.pk).update(log=self.step.log)


class Skip(Exception):
    pass


class Cached(Exception):
    pass


def _cached_key(path) -> str | None:
    try:
        return json.loads(path.read_text()).get("pipeline_key")
    except (FileNotFoundError, ValueError):
        return None


def _stamp(path, key: str) -> None:
    data = json.loads(path.read_text())
    data["pipeline_key"] = key
    path.write_text(json.dumps(data, indent=2))


def say(step: StepRun, key: str, text: str, **params) -> str:
    """Record a translatable message key with its parameters next to the English text."""
    step.detail = {**(step.detail or {}), "i18n": {"key": key, "params": params}}
    return text


def is_running() -> bool:
    return PipelineRun.objects.filter(state__in=("queued", "running")).exists()


def create_run(trigger: str = "app") -> PipelineRun:
    run = PipelineRun.objects.create(trigger=trigger)
    for i, name in enumerate(STEPS):
        StepRun.objects.create(run=run, order=i, name=name)
    return run


def start_in_background(trigger: str = "app") -> PipelineRun:
    with _lock:
        if is_running():
            raise RuntimeError("A pipeline run is already in progress.")
        run = create_run(trigger)
    threading.Thread(target=_thread, args=(run.pk,), daemon=True).start()
    return run


def _thread(run_id: int) -> None:
    close_old_connections()
    try:
        execute(PipelineRun.objects.get(pk=run_id))
    finally:
        close_old_connections()


def execute(run: PipelineRun) -> PipelineRun:
    run.state = "running"
    run.save(update_fields=["state"])
    ctx: dict = {}
    root = logging.getLogger()
    root.setLevel(logging.INFO)
    for step in run.steps.all():
        step.state, step.started = "running", timezone.now()
        step.save(update_fields=["state", "started"])
        handler = _StepLog(step)
        root.addHandler(handler)
        try:
            msg = globals()[f"step_{step.name}"](step, ctx)
            step.state, step.message = "done", (msg or "")[:500]
        except Skip as s:
            step.state, step.message = "skipped", str(s)[:500]
        except Cached as c:
            step.state, step.message = "cached", str(c)[:500]
        except Exception as e:  # recorded, then the run stops
            step.state, step.message = "failed", f"{type(e).__name__}: {e}"[:500]
            say(step, "failed", step.message, error=step.message)
            step.log += traceback.format_exc()
            run.state, run.error = "failed", step.message
        finally:
            root.removeHandler(handler)
            step.finished = timezone.now()
            step.save()
        if step.state == "failed" and step.name not in ("search",):
            for later in run.steps.filter(order__gt=step.order):
                later.state, later.message = "skipped", "not run: an earlier step failed"
                later.save(update_fields=["state", "message"])
            break
        if step.state == "failed":
            run.state, run.error = "running", ""
    if run.state != "failed":
        run.state = "done"
    run.finished = timezone.now()
    run.analysis_dates = ctx.get("dates", [])
    run.save()
    return run


def step_search(step: StepRun, ctx: dict) -> str:
    found = pl.search(RAW_DIR)
    ctx["search"] = found
    (PROCESSED_DIR / "search.json").write_text(json.dumps({"at": timezone.now().isoformat(), "products": found}, indent=2))
    usable = [p for p in found if p["usable"]]
    new = [p for p in usable if not p["local"]]
    step.detail = {"found": len(found), "usable": len(usable), "usable_not_local": [p["date"] for p in new]}
    return say(step, "searchDone", f"{len(found)} GCOV products on track {pl.TRACK} frame {pl.FRAME}; {len(usable)} usable; {len(new)} usable not downloaded.",
               found=len(found), track=pl.TRACK, frame=pl.FRAME, usable=len(usable), new=len(new))


def step_download(step: StepRun, ctx: dict) -> str:
    cred = pl.credentials()
    if cred is None:
        raise Skip(say(step, "noCredentials", "No NASA Earthdata credentials (EARTHDATA_TOKEN, EARTHDATA_USERNAME/PASSWORD or .netrc); processing local products only."))
    found = ctx.get("search")
    if found is None:
        raise Skip(say(step, "noSearch", "Search did not run; nothing to download."))
    local_dates = sorted(p["date"] for p in found if p["usable"] and p["local"])
    newest = local_dates[-1] if local_dates else ""
    todo = [p for p in found if p["usable"] and not p["local"] and p["date"] > newest][:MAX_DOWNLOADS]
    if not todo:
        raise Skip(say(step, "nothingNew", "No usable product newer than the local ones."))
    step.products = [p["granule_id"] for p in todo]
    step.save(update_fields=["products"])
    done = pl.download(todo, RAW_DIR)
    return say(step, "downloaded", f"Downloaded {len(done)} product(s) with credentials from {cred['source']}.", n=len(done), source=cred["source"])


def step_ingest(step: StepRun, ctx: dict) -> str:
    from science.ingest import ingest, ingest_key
    from science.io_h5 import compute_window, read_info, same_grid
    paths = []
    for p in sorted(RAW_DIR.glob("*.h5")):
        ok, why = pl.usable(pl.parse_name(p.name))
        if ok:
            paths.append(p)
        else:
            logging.getLogger("pipeline").info("not ingested: %s (%s)", p.name, why)
    if len(paths) < 3:
        raise RuntimeError(f"Need at least three usable products in data/raw, found {len(paths)}.")
    win = compute_window(paths[0])
    n_cached = 0
    for p in paths:
        if not same_grid(paths[0], p):
            raise RuntimeError(f"{p.name} is not on the grid of {paths[0].name}; reprojection is not implemented.")
        info = read_info(p)
        man = PROCESSED_DIR / info.date / "manifest.json"
        if man.exists() and json.loads(man.read_text()).get("key") == ingest_key(info.granule_id, __import__("science.config", fromlist=["PARAMS"]).PARAMS):
            n_cached += 1
        ingest(p, win)
    step.products = [p.stem for p in paths]
    from science.run import analysis_dates
    ctx["dates"] = analysis_dates(PROCESSED_DIR)
    ctx["granules"] = pl.granules_for(ctx["dates"])
    step.detail = {"analysis_dates": ctx["dates"]}
    if n_cached == len(paths):
        raise Cached(say(step, "ingestCached", f"{len(paths)} products already ingested; analysis dates {', '.join(ctx['dates'])}.", n=len(paths), dates=ctx["dates"]))
    return say(step, "ingested", f"{len(paths) - n_cached} product(s) ingested, {n_cached} from cache; analysis dates {', '.join(ctx['dates'])}.",
               n=len(paths) - n_cached, cached=n_cached, dates=ctx["dates"])


def _reference(ctx: dict) -> dict:
    if "ref" not in ctx:
        from science.run import step_reference
        ctx["ref"] = step_reference(RAW_DIR)
    return ctx["ref"]


def step_harmonise(step: StepRun, ctx: dict) -> str:
    from science.run import step_harmonize
    k = pl.key("harmonise", ctx["granules"])
    step.products = ctx["granules"]
    if _cached_key(PROCESSED_DIR / "harmonisation.json") == k and (PROCESSED_DIR / "change" / "stable_forest.tif").exists():
        raise Cached(say(step, "harmoniseCached", "Harmonisation unchanged for these three products."))
    harm = step_harmonize(_reference(ctx), ctx["dates"])
    _stamp(PROCESSED_DIR / "harmonisation.json", k)
    ctx["recomputed"] = True
    offs = ", ".join(f"{d}: HV {v['hv']['offset_db']:+.2f} dB" for d, v in harm["dates"].items())
    return say(step, "harmonised", f"Offsets on {harm['stable_area_km2']} km² of stable forest. {offs}.", km2=harm["stable_area_km2"], offsets=offs)


def step_detect(step: StepRun, ctx: dict) -> str:
    from science.run import step_detect as detect
    k = pl.key("detect", ctx["granules"])
    step.products = ctx["granules"]
    if not ctx.get("recomputed") and _cached_key(PROCESSED_DIR / "summary.json") == k:
        raise Cached(say(step, "detectCached", "Change detection unchanged for these three products."))
    res = detect(_reference(ctx), ctx["dates"])
    _stamp(PROCESSED_DIR / "summary.json", k)
    ctx["recomputed"] = True
    from science.figures import alert_chips_figure, change_figure
    change_figure(res, FIGURES_DIR / "01_change_map.png")
    alert_chips_figure(res, FIGURES_DIR / "02_top_alerts.png")
    a = res["summary"]["alerts"]
    return say(step, "detected", f"{a['count']} alerts, {a['area_ha_total']} ha of persistent change.", n=a["count"], ha=a["area_ha_total"])


def step_classify(step: StepRun, ctx: dict) -> str:
    from science import classify
    from science.figures import classification_figure
    k = pl.key("classify", ctx["granules"])
    path = PROCESSED_DIR / "classification_metrics.json"
    if not ctx.get("recomputed") and _cached_key(path) == k:
        raise Cached(say(step, "classifyCached", "Classification unchanged for these three products."))
    m = classify.run(dates=ctx["dates"])
    _stamp(path, k)
    classification_figure(m, PROCESSED_DIR / "classification.tif", FIGURES_DIR / "03_classification.png")
    return say(step, "classified", f"Agreement with WorldCover on held-out blocks {m['overall_agreement']:.1%}, kappa {m['kappa']:.2f}.",
               agreement=round(m["overall_agreement"] * 100, 1), kappa=round(m["kappa"], 2))


def step_publish(step: StepRun, ctx: dict) -> str:
    from io import StringIO

    from django.core.management import call_command

    from . import analysis, layers, views
    out = StringIO()
    call_command("load_results", stdout=out)
    layers.render_tile.cache_clear()
    analysis.dates.cache_clear()
    analysis.grid.cache_clear()
    views._STATS_CACHE.clear()
    from .models import Acquisition, Alert, Zone
    return say(step, "published", out.getvalue().strip(), acq=Acquisition.objects.count(), zones=Zone.objects.count(), alerts=Alert.objects.count())
