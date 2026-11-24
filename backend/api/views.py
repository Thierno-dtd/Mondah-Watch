import json

from django.db.models import Count, Q, Sum
from django.http import Http404, HttpResponse, JsonResponse
from rest_framework.decorators import api_view

from science.config import PROCESSED_DIR

from . import analysis, layers, optical
from .models import Acquisition, Alert, PipelineRun, Validation, Zone

ORDERING = {"confidence": "-confidence", "area": "-area_ha", "drop": "hv_drop_db", "id": "alert_id"}


def _summary() -> dict:
    path = PROCESSED_DIR / "summary.json"
    return json.loads(path.read_text()) if path.exists() else {}


def alert_feature(a: Alert, detail: bool = False) -> dict:
    props = {
        "id": a.alert_id, "area_ha": a.area_ha, "n_pixels": a.n_pixels, "hv_drop_db": a.hv_drop_db,
        "hv_drop_first_db": a.hv_drop_first_db, "hh_change_db": a.hh_change_db, "type": a.type,
        "confidence": a.confidence, "confidence_parts": a.confidence_parts, "tide_sensitive": a.tide_sensitive,
        "mangrove_share": a.mangrove_share, "landcover_before": a.landcover_before, "period": a.period,
        "status": a.status, "lon": a.lon, "lat": a.lat,
        "zones": [z.slug for z in a.zones.all()],
    }
    if detail:
        props["validations"] = [{"verdict": v.verdict, "note": v.note, "created": v.created.isoformat()}
                                for v in a.validations.all()]
    return {"type": "Feature", "id": a.alert_id, "geometry": a.geometry, "properties": props}


def filtered_alerts(params):
    qs = Alert.objects.prefetch_related("zones")
    if zone := params.get("zone"):
        qs = qs.filter(zones__slug=zone) if zone != "none" else qs.filter(zones__isnull=True)
    if t := params.get("type"):
        qs = qs.filter(type__in=t.split(","))
    if s := params.get("status"):
        qs = qs.filter(status__in=s.split(","))
    if (mc := params.get("min_confidence")) not in (None, ""):
        qs = qs.filter(confidence__gte=float(mc))
    if params.get("tide_sensitive") in ("true", "false"):
        qs = qs.filter(tide_sensitive=params["tide_sensitive"] == "true")
    return qs.order_by(ORDERING.get(params.get("ordering", "confidence"), "-confidence")).distinct()


@api_view(["GET"])
def meta(request):
    summary = _summary()
    acq = [{
        "date": a.date.isoformat(), "granule_id": a.granule_id, "status": a.status, "doi": a.product_doi,
        "product_version": a.product_version, "track": a.track, "frame": a.frame, "pass": a.pass_direction,
        "start_time": a.start_time,
    } for a in Acquisition.objects.all()]
    dates = [a["date"] for a in acq]
    pairs = [{"key": k, "before": dates[i], "after": dates[j]} for k, (i, j) in layers.PAIRS.items()] if len(dates) == 3 else []
    return JsonResponse({
        "acquisitions": acq,
        "pairs": pairs,
        "layers": {k: layers.legend(k) for k in layers.LAYERS
                   if not layers.LAYERS[k].get("context") and (k != "classification" or (PROCESSED_DIR / "classification.tif").exists())},
        "context_layers": {k: layers.legend(k) for k in layers.LAYERS if layers.LAYERS[k].get("context")},
        "summary": {k: summary.get(k) for k in ("harmonisation", "thresholds", "alerts", "water_area_km2",
                                                  "valid_area_km2", "persistent_area_ha", "recent_area_ha",
                                                  "roads", "params")},
        "bbox": [9.2, 0.1, 9.8, 0.8],
        "alert_color": "#%02x%02x%02x" % layers.ALERT_COLOR,
        "known_passes": [{k: p[k] for k in ("date", "stage", "polarization", "usable", "reason", "local")}
                         for p in (json.loads((PROCESSED_DIR / "search.json").read_text())["products"]
                                   if (PROCESSED_DIR / "search.json").exists() else [])],
    })


@api_view(["GET"])
def zones(request):
    feats = []
    for z in Zone.objects.annotate(n_alerts=Count("alerts"), alert_ha=Sum("alerts__area_ha")).order_by("name"):
        feats.append({"type": "Feature", "id": z.slug, "geometry": z.geometry, "properties": {
            "slug": z.slug, "name": z.name, "source": z.source, "derived": z.derived, "area_km2": z.area_km2,
            "n_alerts": z.n_alerts, "alert_area_ha": round(z.alert_ha or 0, 2),
        }})
    outside = Alert.objects.filter(zones__isnull=True)
    return JsonResponse({"type": "FeatureCollection", "features": feats,
                         "outside_zones": {"n_alerts": outside.count(),
                                           "alert_area_ha": round(outside.aggregate(s=Sum("area_ha"))["s"] or 0, 2)},
                         "attribution": "© OpenStreetMap contributors, ODbL"})


@api_view(["GET"])
def alerts(request):
    feats = [alert_feature(a) for a in filtered_alerts(request.GET)]
    return JsonResponse({"type": "FeatureCollection", "features": feats})


@api_view(["GET"])
def alert_detail(request, alert_id):
    try:
        a = Alert.objects.prefetch_related("zones", "validations").get(alert_id=alert_id)
    except Alert.DoesNotExist:
        raise Http404
    return JsonResponse(alert_feature(a, detail=True))


@api_view(["GET"])
def export_alerts(request):
    fc = {"type": "FeatureCollection", "features": [alert_feature(a) for a in filtered_alerts(request.GET)],
          "metadata": {"source": "Mondah Watch, NISAR L2 GCOV (NASA/JPL, ISRO; ASF DAAC)",
                       "note": "Candidate changes from radar only unless status is confirmed by a human."}}
    resp = HttpResponse(json.dumps(fc), content_type="application/geo+json")
    resp["Content-Disposition"] = 'attachment; filename="mondah_watch_alerts.geojson"'
    return resp


def chip(request):
    try:
        layer, key = request.GET.get("layer", "hv"), request.GET["date"]
        bbox = tuple(float(v) for v in request.GET["bbox"].split(","))
        if len(bbox) != 4:
            raise ValueError
        png = layers.render_part(layer, key, bbox, min(int(request.GET.get("size", 384)), 768))
    except (KeyError, ValueError) as e:
        return _bad(f"Give layer, date and bbox=lon0,lat0,lon1,lat1. {e}")
    except FileNotFoundError:
        raise Http404
    resp = HttpResponse(png, content_type="image/png")
    resp["Cache-Control"] = "public, max-age=3600"
    return resp


def tile(request, layer, key, z, x, y):
    if layer not in layers.LAYERS:
        raise Http404
    kind = layers.LAYERS[layer]["kind"]
    if kind == "pair" and key not in layers.PAIRS:
        raise Http404
    if kind == "date" and not (PROCESSED_DIR / key).is_dir():
        raise Http404
    png = layers.render_tile(layer, key, int(z), int(x), int(y))
    resp = HttpResponse(png, content_type="image/png")
    resp["Cache-Control"] = "public, max-age=3600"
    return resp


def _bad(msg, status=400, code=None):
    return JsonResponse({"error": msg, **({"code": code} if code else {})}, status=status)


@api_view(["GET"])
def point(request):
    try:
        lon, lat = float(request.GET["lon"]), float(request.GET["lat"])
    except (KeyError, ValueError):
        return _bad("Give lon and lat as decimal degrees.", code="badPoint")
    try:
        out = analysis.point(lon, lat)
    except analysis.AnalysisError as e:
        return _bad(str(e), 422, e.code)
    from shapely.geometry import Point, shape as shp
    pt = Point(lon, lat)
    out["zones"] = [z.slug for z in Zone.objects.all() if shp(z.geometry).contains(pt)]
    return JsonResponse(out)


@api_view(["POST"])
def analyze(request):
    try:
        out = analysis.polygon(request.data)
    except analysis.AnalysisError as e:
        return _bad(str(e), 422, e.code)
    except (KeyError, TypeError, ValueError, AttributeError) as e:
        return _bad(f"Could not read the geometry: {e}", code="badGeometry")
    from shapely.geometry import shape as shp
    from shapely.ops import unary_union
    payload = request.data
    feats = payload.get("features") if payload.get("type") == "FeatureCollection" else [payload if payload.get("type") == "Feature" else {"geometry": payload}]
    g = unary_union([shp(f["geometry"]) for f in feats if f.get("geometry")])
    hits = [a for a in Alert.objects.prefetch_related("zones") if shp(a.geometry).intersects(g)]
    out["alerts"] = [{"id": a.alert_id, "area_ha": a.area_ha, "confidence": a.confidence, "type": a.type} for a in hits]
    return JsonResponse(out)


_STATS_CACHE: dict = {}


@api_view(["GET"])
def stats(request):
    key = (PROCESSED_DIR / "summary.json").stat().st_mtime
    if _STATS_CACHE.get("key") != key:
        zones_out = []
        for z in Zone.objects.order_by("name"):
            try:
                a = analysis.polygon(z.geometry)
            except analysis.AnalysisError as e:
                zones_out.append({"slug": z.slug, "name": z.name, "error": str(e)})
                continue
            qs = z.alerts.all()
            zones_out.append({
                "slug": z.slug, "name": z.name, "derived": z.derived, "area_km2": z.area_km2,
                "persistent_change_ha": a["persistent_change_ha"], "recent_change_ha": a["recent_change_ha"],
                "valid_ha": a["valid_ha"], "water_ha": a["water_ha"], "worldcover_ha": a["worldcover_ha"],
                "classification_ha": a.get("classification_ha"),
                "alerts": {"count": qs.count(), "area_ha": round(sum(x.area_ha for x in qs), 2),
                           "high": qs.filter(confidence__gte=0.7).count(),
                           "medium": qs.filter(confidence__gte=0.4, confidence__lt=0.7).count(),
                           "low": qs.filter(confidence__lt=0.4).count()},
            })
        summary = _summary()
        confs = list(Alert.objects.values_list("confidence", flat=True))
        hist = [0] * 10
        for c in confs:
            hist[min(int(c * 10), 9)] += 1
        types = {t: Alert.objects.filter(type=t).count() for t, _ in Alert.TYPES}
        _STATS_CACHE.update(key=key, data={
            "zones": zones_out,
            "study_area": {"persistent_change_ha": summary.get("persistent_area_ha"),
                           "recent_change_ha": summary.get("recent_area_ha"),
                           "valid_km2": summary.get("valid_area_km2"), "water_km2": summary.get("water_area_km2")},
            "periods": {"persistent": summary.get("dates", [None])[:2], "recent": summary.get("dates", [None])[1:]},
            "confidence_histogram": {"bins": [round(i / 10, 1) for i in range(11)], "counts": hist},
            "alert_types": types,
            "validation": {v: Alert.objects.filter(status=v).count() for v in ("candidate", "confirmed", "rejected", "uncertain")},
        })
    data = dict(_STATS_CACHE["data"])
    data["validation"] = {v: Alert.objects.filter(status=v).count() for v in ("candidate", "confirmed", "rejected", "uncertain")}
    return JsonResponse(data)


def _alert_or_404(alert_id):
    try:
        return Alert.objects.prefetch_related("zones", "validations").get(alert_id=alert_id)
    except Alert.DoesNotExist:
        raise Http404


def _bbox(geom, min_deg=0.012):
    from shapely.geometry import shape as shp
    x0, y0, x1, y1 = shp(geom).bounds
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    h = max(x1 - x0, y1 - y0, min_deg) * 0.75
    return [round(cx - h, 5), round(cy - h, 5), round(cx + h, 5), round(cy + h, 5)]


@api_view(["GET"])
def alert_optical(request, alert_id):
    import datetime as dt
    a = _alert_or_404(alert_id)
    bbox = _bbox(a.geometry)
    d0, d1, d2 = a.period
    last = dt.date.today().isoformat()
    after_days = (dt.date.fromisoformat(min(last, "2026-12-31")) - dt.date.fromisoformat(d1)).days
    return JsonResponse({
        "bbox": bbox,
        "before": optical.scenes(bbox, d0, before=True, days=45),
        "after": optical.scenes(bbox, d1, before=False, days=max(after_days, 30)),
        "source": "NASA GIBS, HLS L30/S30 Nadir BRDF-Adjusted Reflectance (true colour)",
    })


@api_view(["POST"])
def alert_validate(request, alert_id):
    a = _alert_or_404(alert_id)
    verdict = request.data.get("verdict")
    if verdict not in dict(Validation.VERDICTS):
        return _bad("verdict must be confirmed, rejected or uncertain.", code="badVerdict")
    note = str(request.data.get("note", ""))[:2000]
    Validation.objects.create(alert=a, verdict=verdict, note=note)
    a.status = verdict
    a.save(update_fields=["status"])
    return JsonResponse(alert_feature(Alert.objects.prefetch_related("zones", "validations").get(pk=a.pk), detail=True))


def _wilson(k, n, z=1.96):
    if n == 0:
        return None
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * ((p * (1 - p) / n + z * z / (4 * n * n)) ** 0.5) / d
    return [round(c - h, 3), round(c + h, 3)]


@api_view(["GET"])
def validation_summary(request):
    out = {"by_level": {}}
    levels = {"high": Q(confidence__gte=0.7), "medium": Q(confidence__gte=0.4, confidence__lt=0.7), "low": Q(confidence__lt=0.4)}
    for name, q in [("all", Q())] + list(levels.items()):
        qs = Alert.objects.filter(q)
        c, r, u = (qs.filter(status=s).count() for s in ("confirmed", "rejected", "uncertain"))
        n = c + r
        entry = {"alerts": qs.count(), "confirmed": c, "rejected": r, "uncertain": u, "reviewed": c + r + u,
                 "precision": round(c / n, 3) if n else None, "precision_ci95": _wilson(c, n)}
        if name == "all":
            out["overall"] = entry
        else:
            out["by_level"][name] = entry
    out["method"] = ("Precision = confirmed / (confirmed + rejected) among reviewed alerts; uncertain verdicts are excluded. "
                     "The 95% interval is the Wilson score interval. Reviews are not a random sample unless the reviewer "
                     "picks alerts at random, so the estimate applies to the reviewed alerts.")
    return JsonResponse(out)


@api_view(["GET"])
def classification(request):
    p = PROCESSED_DIR / "classification_metrics.json"
    if not p.exists():
        return JsonResponse({"available": False})
    return JsonResponse({"available": True, **json.loads(p.read_text())})


def _run_json(run, with_log=False):
    def dur(a, b):
        return round((b - a).total_seconds(), 1) if a and b else None
    return {
        "id": run.pk, "trigger": run.trigger, "state": run.state, "started": run.started.isoformat(),
        "finished": run.finished.isoformat() if run.finished else None, "seconds": dur(run.started, run.finished),
        "analysis_dates": run.analysis_dates, "error": run.error,
        "steps": [{"name": s.name, "state": s.state, "message": s.message, "products": s.products, "detail": s.detail,
                   "started": s.started.isoformat() if s.started else None, "seconds": dur(s.started, s.finished),
                   **({"log": s.log[-20000:]} if with_log else {})} for s in run.steps.all()],
    }


@api_view(["GET"])
def pipeline_status(request):
    from science import pipeline as pl
    runs = list(PipelineRun.objects.prefetch_related("steps")[:15])
    search_path = PROCESSED_DIR / "search.json"
    return JsonResponse({
        "credentials": pl.credentials(),
        "running": any(r.state in ("queued", "running") for r in runs),
        "latest": _run_json(runs[0], with_log=True) if runs else None,
        "history": [_run_json(r) for r in runs],
        "search": json.loads(search_path.read_text()) if search_path.exists() else None,
        "steps": __import__("api.runner", fromlist=["STEPS"]).STEPS,
    })


@api_view(["POST"])
def pipeline_search(request):
    from django.utils import timezone

    from science import pipeline as pl
    try:
        found = pl.search()
    except Exception as e:
        return _bad(f"Search failed: {type(e).__name__}: {e}", 502)
    data = {"at": timezone.now().isoformat(), "products": found}
    (PROCESSED_DIR / "search.json").write_text(json.dumps(data, indent=2))
    return JsonResponse(data)


@api_view(["POST"])
def pipeline_run(request):
    from . import runner
    try:
        run = runner.start_in_background("app")
    except RuntimeError as e:
        return _bad(str(e), 409, "pipelineBusy")
    return JsonResponse({"id": run.pk, "state": run.state}, status=202)


def _scenario(request):
    from science.pressure import HORIZONS, Scenario
    g = request.GET
    h = g.get("h", "0")
    days = HORIZONS.get(h, None) if not h.isdigit() else int(h)
    if days is None:
        raise ValueError(f"unknown horizon {h}")
    return Scenario(days, float(g.get("i", 1.0)), float(g.get("s", 0.0)),
                    float(g.get("wr", 0.4)), float(g.get("wb", 0.3)), float(g.get("wc", 0.3))).validate()


@api_view(["GET"])
def scenario_meta(request):
    from science import pressure
    if not (PROCESSED_DIR / "classification.tif").exists():
        return JsonResponse({"available": False, "reason": "The classification has not been run; built-up land is unknown."})
    return JsonResponse({"available": True, **pressure.meta()})


@api_view(["GET"])
def scenario_stats(request):
    from science import pressure
    try:
        return JsonResponse(pressure.stats(_scenario(request)))
    except ValueError as e:
        return _bad(str(e))


@api_view(["GET"])
def scenario_grid(request):
    from science import pressure
    try:
        return JsonResponse(pressure.grid_points(_scenario(request)))
    except ValueError as e:
        return _bad(str(e))


def scenario_image(request):
    import io

    import numpy as np
    from matplotlib import colormaps
    from PIL import Image

    from science import pressure
    try:
        sc = _scenario(request)
    except ValueError as e:
        return _bad(str(e))
    p = pressure.index(sc)
    if request.GET.get("view") == "diff":
        base = pressure.index(pressure.Scenario(w_road=sc.w_road, w_built=sc.w_built, w_change=sc.w_change))
        d = p - base
        rgba = (colormaps["PuOr"](np.clip(0.5 + np.nan_to_num(d, nan=0) / 0.6, 0, 1)) * 255).astype(np.uint8)
    else:
        rgba = (colormaps["BuPu"](0.15 + 0.85 * np.nan_to_num(p, nan=0)) * 255).astype(np.uint8)
    rgba[..., 3] = np.where(np.isfinite(p), 215, 0)
    up = 3
    rgba = np.repeat(np.repeat(rgba, up, axis=0), up, axis=1)
    finite = np.repeat(np.repeat(np.isfinite(p), up, axis=0), up, axis=1)
    if request.GET.get("hatch", "1") == "1":
        yy, xx = np.mgrid[0:rgba.shape[0], 0:rgba.shape[1]]
        line = ((xx + yy) % 9 < 2) & finite
        rgba[line, :3] = (17, 17, 17)
        rgba[line, 3] = 235
    buf = io.BytesIO()
    Image.fromarray(rgba, "RGBA").save(buf, "PNG")
    resp = HttpResponse(buf.getvalue(), content_type="image/png")
    resp["Cache-Control"] = "public, max-age=600"
    return resp


@api_view(["GET"])
def buildings(request):
    from science.reference import osm_buildings_with_height
    try:
        return JsonResponse(osm_buildings_with_height())
    except Exception as e:  # Overpass unreachable: the 3D view falls back to flat footprints
        return _bad(f"Buildings unavailable: {type(e).__name__}", 503, "buildingsUnavailable")


@api_view(["GET"])
def forest3d_scene(request):
    from . import forest3d
    slug = request.GET.get("zone", "mondah")
    try:
        return JsonResponse(forest3d.scene(slug))
    except Zone.DoesNotExist:
        raise Http404
    except forest3d.Forest3DUnavailable as e:
        return _bad(str(e), 503, "forest3dUnavailable")


def _whatif_body(request):
    from science import whatif
    body = request.data if isinstance(request.data, dict) else {}
    return whatif.parse(body)


@api_view(["POST"])
def whatif_run(request):
    """Exploratory exposure under the user's assumptions. Computed on request, never stored."""
    from science import whatif
    if not (PROCESSED_DIR / "classification.tif").exists():
        return _bad("The classification has not been run; built-up land is unknown.", 503, "scenarioUnavailable")
    try:
        return JsonResponse(whatif.run(_whatif_body(request)))
    except whatif.HypothesisError as e:
        return _bad(str(e), 400, e.code)


@api_view(["POST"])
def whatif_forest3d(request):
    from science import whatif
    from . import forest3d
    try:
        h = _whatif_body(request)
        return JsonResponse({"zone": request.data.get("zone", "mondah"), "hypothetical": True,
                             "values": forest3d.scenario_values(request.data.get("zone", "mondah"), h)})
    except whatif.HypothesisError as e:
        return _bad(str(e), 400, e.code)
    except Zone.DoesNotExist:
        raise Http404
    except forest3d.Forest3DUnavailable as e:
        return _bad(str(e), 503, "forest3dUnavailable")


@api_view(["GET"])
def time3d_scene(request):
    from . import forest3d
    try:
        return JsonResponse(forest3d.time_scene(request.GET.get("zone", "mondah")))
    except Zone.DoesNotExist:
        raise Http404
    except forest3d.Forest3DUnavailable as e:
        return _bad(str(e), 503, "forest3dUnavailable")
