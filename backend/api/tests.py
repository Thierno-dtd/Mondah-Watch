"""API tests on an isolated test database (no real alert is modified)."""
import json

from django.test import TestCase

from .models import Alert

SQUARE = {"type": "Polygon", "coordinates": [[[9.6, 0.4], [9.601, 0.4], [9.601, 0.401], [9.6, 0.401], [9.6, 0.4]]]}


def make_alert(alert_id: str, confidence: float) -> Alert:
    return Alert.objects.create(
        alert_id=alert_id, geometry=SQUARE, lon=9.6005, lat=0.4005, area_ha=1.2, n_pixels=30, hv_drop_db=-3.0,
        hv_drop_first_db=-3.1, hh_change_db=-1.0, type="canopy_loss", confidence=confidence,
        confidence_parts={"magnitude": 1, "persistence": 1, "size": 0}, tide_sensitive=False, mangrove_share=0.0,
        landcover_before="tree_cover", period=["2026-07-02", "2026-09-12", "2026-10-30"],
    )


class ValidationApiTests(TestCase):
    def setUp(self):
        make_alert("T1", 0.9)
        make_alert("T2", 0.8)
        make_alert("T3", 0.5)

    def post(self, alert_id, verdict, note=""):
        return self.client.post(f"/api/alerts/{alert_id}/validate", data=json.dumps({"verdict": verdict, "note": note}),
                                content_type="application/json")

    def test_invalid_verdict_is_refused(self):
        r = self.post("T1", "maybe")
        self.assertEqual(r.status_code, 400)
        self.assertEqual(Alert.objects.get(alert_id="T1").status, "candidate")

    def test_verdict_updates_status_and_keeps_log(self):
        self.post("T1", "rejected", "cloud shadow")
        r = self.post("T1", "confirmed", "visible clearing")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(body["properties"]["status"], "confirmed")
        self.assertEqual(len(body["properties"]["validations"]), 2)

    def test_precision_and_interval(self):
        self.post("T1", "confirmed")
        self.post("T2", "rejected")
        self.post("T3", "uncertain")
        v = self.client.get("/api/validation").json()
        self.assertEqual(v["overall"]["reviewed"], 3)
        self.assertAlmostEqual(v["overall"]["precision"], 0.5)
        lo, hi = v["overall"]["precision_ci95"]
        self.assertLess(lo, 0.5)
        self.assertGreater(hi, 0.5)
        self.assertEqual(v["by_level"]["high"]["confirmed"], 1)
        self.assertIsNone(v["by_level"]["low"]["precision"])

    def test_unknown_alert_is_404(self):
        self.assertEqual(self.post("NOPE", "confirmed").status_code, 404)
