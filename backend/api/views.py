import json

from django.db.models import Count, Q, Sum
from django.http import Http404, HttpResponse, JsonResponse
from rest_framework.decorators import api_view

from science.config import PROCESSED_DIR

from . import layers
from .models import Acquisition, Alert, Zone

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
        "layers": {k: layers.legend(k) for k in layers.LAYERS},
        "summary": {k: summary.get(k) for k in ("harmonisation", "thresholds", "alerts", "water_area_km2",
                                                  "valid_area_km2", "persistent_area_ha", "recent_area_ha",
                                                  "roads", "params")},
        "bbox": [9.2, 0.1, 9.8, 0.8],
        "alert_color": "#%02x%02x%02x" % layers.ALERT_COLOR,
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
