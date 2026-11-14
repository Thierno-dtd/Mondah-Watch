"""The exploratory pressure index: behaviour under assumptions, and no side effects."""
from __future__ import annotations

import numpy as np
import pytest

from science.config import PROCESSED_DIR

pytestmark = pytest.mark.skipif(not (PROCESSED_DIR / "classification.tif").exists(), reason="no processed data")


@pytest.fixture(scope="module")
def pr():
    from science import pressure
    return pressure


def test_index_is_bounded_and_only_on_forest(pr):
    p = pr.index(pr.Scenario())
    v = p[np.isfinite(p)]
    assert v.size > 0 and v.min() >= 0 and v.max() <= 1
    assert np.isnan(p[~pr.inputs(pr._key())["susceptible"]]).all()


def test_unchanged_assumptions_do_not_depend_on_horizon(pr):
    a = pr.index(pr.Scenario(0, 1.0, 0))
    b = pr.index(pr.Scenario(365, 1.0, 0))
    assert np.array_equal(np.nan_to_num(a), np.nan_to_num(b))
    assert "assumptions_unchanged" in pr.stats(pr.Scenario(365, 1.0, 0))["flags"]


def test_spread_and_intensity_raise_exposure(pr):
    base = np.nanmean(pr.index(pr.Scenario(91, 1.0, 0)))
    spread = np.nanmean(pr.index(pr.Scenario(91, 1.0, 200)))
    strong = np.nanmean(pr.index(pr.Scenario(91, 1.5, 0)))
    assert spread > base and strong > base


def test_horizon_beyond_observation_is_flagged(pr):
    s = pr.stats(pr.Scenario(182, 1.0, 100))
    assert "beyond_observed_period" in s["flags"] and "hypothetical" in s["flags"]


def test_out_of_range_assumptions_are_refused(pr):
    with pytest.raises(ValueError):
        pr.Scenario(400, 1.0, 0).validate()
    with pytest.raises(ValueError):
        pr.Scenario(30, 5.0, 0).validate()


def test_scenarios_never_write_results(pr):
    files = sorted(p for p in PROCESSED_DIR.rglob("*") if p.is_file())
    before = {p: p.stat().st_mtime_ns for p in files}
    for h in (7, 91, 365):
        pr.stats(pr.Scenario(h, 1.8, 400))
        pr.grid_points(pr.Scenario(h, 1.8, 400))
    after = {p: p.stat().st_mtime_ns for p in sorted(q for q in PROCESSED_DIR.rglob("*") if q.is_file())}
    assert before == after
