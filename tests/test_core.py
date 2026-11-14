"""Synthetic tests: a known change is injected and the chain must find it, and only it."""
from __future__ import annotations

import numpy as np
import pytest
from affine import Affine

from science.alerts import build_alerts
from science.change import PERSISTENT, RECENT, WATER, detect, robust_threshold, water_mask
from science.config import Params
from science.filters import lee_filter
from science.harmonize import apply_offsets, compute_offsets
from science.indices import ratio_db, rvi_dual
from science.io_h5 import validity
from science.stack import Stack

N = 300
DATES = ["2026-07-02", "2026-09-12", "2026-10-30"]
P = Params()
PERSIST = (slice(50, 70), slice(50, 70))      # 400 px = 16 ha, drop at dates 2 and 3
RECENT_BLOCK = (slice(200, 215), slice(200, 215))  # 225 px, drop at date 3 only
TINY = (slice(150, 153), slice(150, 153))      # 9 px, below the 25 px minimum
OFFSET_HV, OFFSET_HH = 1.5, 0.8                # global shift of the third date


def make_stack(seed: int = 0) -> Stack:
    rng = np.random.default_rng(seed)
    hv, hh = {}, {}
    for i, d in enumerate(DATES):
        hv[d] = (-11.0 + rng.normal(0, 0.5, (N, N))).astype(np.float32)
        hh[d] = (-6.0 + rng.normal(0, 0.5, (N, N))).astype(np.float32)
    for d in DATES[1:]:
        hv[d][PERSIST] -= 4.0
        hv[d][TINY] -= 4.0
        hh[d][PERSIST] -= 3.0
    hv[DATES[2]][RECENT_BLOCK] -= 4.0
    hv[DATES[2]] += OFFSET_HV
    hh[DATES[2]] += OFFSET_HH
    valid = {d: np.ones((N, N), dtype=bool) for d in DATES}
    return Stack(DATES, hh, hv, valid, Affine(20, 0, 500000, 0, -20, 50000), 32632)


def stable_mask() -> np.ndarray:
    s = np.ones((N, N), dtype=bool)
    for block in (PERSIST, RECENT_BLOCK, TINY):
        s[block] = False
    return s


def run_chain():
    st = make_stack()
    stable = stable_mask()
    rep = compute_offsets(st, stable, DATES[0])
    hs = apply_offsets(st, rep)
    no_water = np.zeros((N, N), dtype=bool)
    det = detect([hs.hv[d] for d in DATES], [hs.hh[d] for d in DATES], hs.all_valid(), stable, no_water, P)
    return st, rep, hs, det


def test_harmonisation_recovers_global_offset():
    _, rep, hs, _ = run_chain()
    assert rep["dates"][DATES[2]]["hv"]["offset_db"] == pytest.approx(OFFSET_HV, abs=0.03)
    assert rep["dates"][DATES[2]]["hh"]["offset_db"] == pytest.approx(OFFSET_HH, abs=0.03)
    assert rep["dates"][DATES[1]]["hv"]["offset_db"] == pytest.approx(0.0, abs=0.03)
    assert float(np.median(hs.hv[DATES[2]][stable_mask()] - hs.hv[DATES[0]][stable_mask()])) == pytest.approx(0, abs=0.03)


def test_threshold_is_robust_statistic():
    rng = np.random.default_rng(1)
    diff = rng.normal(0.2, 1.0, 200_000)
    diff[:1000] = -20  # outliers must not move it
    t = robust_threshold(diff, np.ones_like(diff, dtype=bool), k=3)
    assert t.median == pytest.approx(0.2, abs=0.02)
    assert t.sigma == pytest.approx(1.0, abs=0.03)
    assert t.value == pytest.approx(0.2 - 3.0, abs=0.1)


def test_persistent_change_is_found_with_its_extent():
    *_, det = run_chain()
    truth = np.zeros((N, N), dtype=bool)
    truth[PERSIST] = True
    found = det["persistent"]
    iou = (found & truth).sum() / (found | truth).sum()
    assert iou > 0.85
    assert (found & ~truth).sum() < 20, "false positives outside the injected block"


def test_recent_change_is_not_persistent():
    *_, det = run_chain()
    assert not det["persistent"][RECENT_BLOCK].any()
    assert (det["classes"][RECENT_BLOCK] == RECENT).mean() > 0.8


def test_change_below_minimum_area_is_dropped():
    *_, det = run_chain()
    assert not det["persistent"][TINY].any()


def test_alerts_report_area_drop_and_type():
    _, _, hs, det = run_chain()
    wc = np.full((N, N), 10, dtype=np.uint8)
    fc = build_alerts(det["persistent"], det, wc, hs.transform, hs.epsg, DATES, P)
    assert len(fc["features"]) == 1
    p = fc["features"][0]["properties"]
    assert p["area_ha"] == pytest.approx(16.0, rel=0.1)
    assert p["hv_drop_db"] == pytest.approx(-4.0, abs=0.3)
    assert p["type"] == "canopy_loss"
    assert p["tide_sensitive"] is False
    assert 0.5 < p["confidence"] <= 1.0
    assert p["status"] == "candidate"


def test_mangrove_alert_is_tide_sensitive_with_reduced_confidence():
    _, _, hs, det = run_chain()
    forest = build_alerts(det["persistent"], det, np.full((N, N), 10, np.uint8), hs.transform, hs.epsg, DATES, P)
    mangrove = build_alerts(det["persistent"], det, np.full((N, N), 95, np.uint8), hs.transform, hs.epsg, DATES, P)
    pf, pm = forest["features"][0]["properties"], mangrove["features"][0]["properties"]
    assert pm["tide_sensitive"] is True
    assert pm["confidence"] == pytest.approx(pf["confidence"] * P.mangrove_confidence_factor, abs=1e-3)


def test_no_change_gives_no_alert():
    rng = np.random.default_rng(3)
    hv = [(-11 + rng.normal(0, 0.5, (N, N))).astype(np.float32) for _ in DATES]
    hh = [(-6 + rng.normal(0, 0.5, (N, N))).astype(np.float32) for _ in DATES]
    ones = np.ones((N, N), dtype=bool)
    det = detect(hv, hh, ones, ones, ~ones, P)
    assert det["persistent"].sum() == 0


def test_water_mask_fills_ship_holes_but_keeps_islands():
    hv = np.full((N, N), -24.0, dtype=np.float32)
    hh = np.full((N, N), -16.0, dtype=np.float32)
    hv[100:104, 100:110] = -10  # ship: 40 px
    hh[100:104, 100:110] = -2
    hv[200:240, 200:240] = -11  # island: 1600 px
    hh[200:240, 200:240] = -6
    w = water_mask([hh, hh], [hv, hv], P)
    assert w[101, 105]
    assert not w[220, 220]


def test_water_is_excluded_from_change():
    st = make_stack()
    water = np.zeros((N, N), dtype=bool)
    water[PERSIST] = True
    det = detect([st.hv[d] for d in DATES], [st.hh[d] for d in DATES], st.all_valid(), stable_mask(), water, P)
    assert not det["persistent"][PERSIST].any()
    assert (det["classes"][PERSIST] == WATER).all()


def test_lee_filter_preserves_mean_reduces_variance_and_respects_nodata():
    rng = np.random.default_rng(4)
    true = 0.08
    speckle = rng.gamma(shape=4.0, scale=true / 4.0, size=(200, 200)).astype(np.float32)
    valid = np.ones_like(speckle, dtype=bool)
    valid[:, :20] = False
    speckle[:, :20] = np.nan
    out = lee_filter(speckle, valid, window=7, enl=4.0)
    inner = out[10:-10, 30:-10]
    assert np.isnan(out[:, :20]).all()
    assert np.isfinite(inner).all()
    assert inner.mean() == pytest.approx(true, rel=0.03)
    assert inner.var() < speckle[10:-10, 30:-10].var() / 5


def test_validity_uses_only_sample_slip_bit_and_fill():
    hh = np.ones((1, 6), np.float32)
    hv = np.ones((1, 6), np.float32)
    mask = np.array([[1, 1, 1, 0, 255, 1]], np.uint8)
    exc = np.array([[0, 768, 770, 0, 0, 65535]], np.uint16)
    assert validity(mask, exc, hh, hv).tolist() == [[True, True, False, False, False, False]]


def test_indices():
    hh = np.array([-6.0], np.float32)
    hv = np.array([-12.0], np.float32)
    assert ratio_db(hh, hv)[0] == pytest.approx(-6.0)
    lin_hh, lin_hv = 10 ** -0.6, 10 ** -1.2
    assert rvi_dual(hh, hv)[0] == pytest.approx(4 * lin_hv / (lin_hh + lin_hv), rel=1e-5)
