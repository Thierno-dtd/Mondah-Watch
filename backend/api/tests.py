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


class Forest3DTests(TestCase):
    def setUp(self):
        from science.config import REFERENCE_DIR
        if not (REFERENCE_DIR / "canopy_height_60m.tif").exists() or not (REFERENCE_DIR / "dem_60m.tif").exists():
            self.skipTest("canopy or terrain grid not built (python -m science.canopy)")
        make_alert("F1", 0.9)

    def test_study_area_scene_is_bounded_and_plausible(self):
        from science.config import BBOX
        from .forest3d import MAX_CELLS
        r = self.client.get("/api/forest3d?zone=study-area")
        self.assertEqual(r.status_code, 200)
        d = r.json()
        pts = d["points"]
        self.assertTrue(0 < len(pts) <= MAX_CELLS)
        for lon, lat, elev, h, cls, change in pts:
            self.assertTrue(BBOX[0] <= lon <= BBOX[2] and BBOX[1] <= lat <= BBOX[3])
            self.assertIn(cls, (0, 1, 2))
            self.assertIn(change, (0, 1, 2))
            if h is not None:
                self.assertTrue(0 <= h <= 80)
            if cls == 0:
                self.assertNotEqual(change, 0)
        self.assertEqual(d["stats"]["alerts"], 1)
        self.assertGreaterEqual(d["cell_m"], 60)

    def test_unknown_zone_is_404(self):
        self.assertEqual(self.client.get("/api/forest3d?zone=nowhere").status_code, 404)

    def test_time_scene_holds_only_measured_values(self):
        r = self.client.get("/api/time3d?zone=study-area")
        self.assertEqual(r.status_code, 200)
        d = r.json()
        self.assertEqual(len(d["dates"]), 3)
        self.assertGreater(len(d["cells"]), 0)
        for c in d["cells"]:
            self.assertIn(c[3], (1, 2))
            self.assertGreater(c[10], 0)
            for share in c[7:10]:
                self.assertTrue(share is None or 0 <= share <= 1)
        persistent = [c for c in d["cells"] if c[3] == 1 and c[7] is not None]
        # a persistent cell holds pixels below the first-pair threshold by definition
        self.assertTrue(all(c[7] > 0 for c in persistent))
        self.assertEqual(d["stats"]["persistent_cells"] + d["stats"]["recent_cells"], len(d["cells"]))
