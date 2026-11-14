"""Load the science outputs (summary.json, alerts.geojson, zones) into the database.

Idempotent: acquisitions and zones are upserted, alerts are replaced but human validations
of alerts that still exist (same alert_id) are kept.
"""
import json

from django.core.management.base import BaseCommand
from django.db import transaction
from pyproj import Geod
from shapely.geometry import shape

from api.models import Acquisition, Alert, Zone
from science.config import PROCESSED_DIR
from science.zones import fetch_zones

GEOD = Geod(ellps="WGS84")


class Command(BaseCommand):
    help = "Load processed results into the database"

    @transaction.atomic
    def handle(self, *args, **opts):
        summary = json.loads((PROCESSED_DIR / "summary.json").read_text())
        for date, p in summary["products"].items():
            Acquisition.objects.update_or_create(date=date, defaults={
                "granule_id": p["granule_id"], "status": p["status"], "product_doi": p["product_doi"],
                "product_version": p["product_version"], "composite_release": p["composite_release"],
                "track": p["track"], "frame": p["frame"], "pass_direction": p["pass_direction"],
                "start_time": p["start_time"],
            })

        try:
            zones_fc = fetch_zones()
        except Exception as exc:  # OSM unreachable: no zones rather than invented ones
            self.stderr.write(f"Zones unavailable: {exc}")
            zones_fc = {"features": []}
        zone_shapes = {}
        for f in zones_fc["features"]:
            g = shape(f["geometry"])
            z, _ = Zone.objects.update_or_create(slug=f["properties"]["slug"], defaults={
                "name": f["properties"]["name"], "source": f["properties"]["source"],
                "derived": f["properties"]["derived"], "geometry": f["geometry"],
                "area_km2": round(abs(GEOD.geometry_area_perimeter(g)[0]) / 1e6, 2),
            })
            zone_shapes[z.pk] = (z, g)

        alerts = json.loads((PROCESSED_DIR / "alerts.geojson").read_text())["features"]
        keep = {f["properties"]["id"] for f in alerts}
        Alert.objects.exclude(alert_id__in=keep).delete()
        for f in alerts:
            p = f["properties"]
            a, created = Alert.objects.get_or_create(alert_id=p["id"], defaults={"geometry": f["geometry"],
                                                                                 "lon": 0, "lat": 0, "area_ha": 0,
                                                                                 "n_pixels": 0, "hv_drop_db": 0,
                                                                                 "hv_drop_first_db": 0,
                                                                                 "hh_change_db": 0, "type": "other",
                                                                                 "confidence": 0,
                                                                                 "confidence_parts": {},
                                                                                 "tide_sensitive": False,
                                                                                 "mangrove_share": 0,
                                                                                 "landcover_before": "", "period": []})
            for k in ("lon", "lat", "area_ha", "n_pixels", "hv_drop_db", "hv_drop_first_db", "hh_change_db",
                      "type", "confidence", "confidence_parts", "tide_sensitive", "mangrove_share",
                      "landcover_before", "period"):
                setattr(a, k, p[k])
            a.geometry = f["geometry"]
            a.save()
            g = shape(f["geometry"])
            a.zones.set([z for z, zg in zone_shapes.values() if zg.intersects(g)])
        self.stdout.write(f"{Acquisition.objects.count()} acquisitions, {Zone.objects.count()} zones, "
                          f"{Alert.objects.count()} alerts")
