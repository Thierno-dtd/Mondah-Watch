"""Checks of the on-demand analysis against the processed rasters (skipped without data)."""
from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from science.config import PROCESSED_DIR  # noqa: E402

pytestmark = pytest.mark.skipif(not (PROCESSED_DIR / "summary.json").exists(), reason="no processed data")


@pytest.fixture(scope="module")
def analysis():
    from api import analysis as a
    return a


def test_point_outside_study_area_is_refused(analysis):
    with pytest.raises(analysis.AnalysisError):
        analysis.point(10.5, 0.4)


def test_point_series_has_one_value_per_date(analysis):
    out = analysis.point(9.45, 0.5)
    assert [s["date"] for s in out["series"]] == analysis.dates()
    assert out["pixel"]["size_m"] == 20.0


def test_polygon_change_matches_alert_area(analysis):
    alerts = json.loads((PROCESSED_DIR / "alerts.geojson").read_text())["features"]
    biggest = max(alerts, key=lambda f: f["properties"]["area_ha"])
    out = analysis.polygon(biggest["geometry"])
    assert out["persistent_change_ha"] == pytest.approx(biggest["properties"]["area_ha"], rel=0.15)


def test_polygon_without_polygons_is_refused(analysis):
    with pytest.raises(analysis.AnalysisError):
        analysis.polygon({"type": "Point", "coordinates": [9.5, 0.5]})


def test_polygon_outside_study_area_is_refused(analysis):
    poly = {"type": "Polygon", "coordinates": [[[11, 1], [11.1, 1], [11.1, 1.1], [11, 1], ]]}
    with pytest.raises(analysis.AnalysisError):
        analysis.polygon(poly)
