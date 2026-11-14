"""Land-cover classification from radar features with a random forest.

Labels come from ESA WorldCover 2021 (10 m, resampled to the 20 m grid by majority),
grouped into five classes. No NASA land-cover product at 10-30 m is openly available
without an account for this area (MODIS MCD12Q1 is 500 m), which is stated in the app.

Validation is spatially separated: the grid is cut into square blocks and whole blocks go
either to training or to testing, so test pixels are never neighbours of training pixels
inside a block. WorldCover itself has errors and is five years older than the radar, so
the agreement measured here is agreement with WorldCover, not accuracy against the ground.
"""
from __future__ import annotations

import json
import logging
import time
from pathlib import Path

import numpy as np
from scipy.ndimage import uniform_filter
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import cohen_kappa_score, confusion_matrix, precision_recall_fscore_support

from .config import PROCESSED_DIR, REFERENCE_DIR
from .raster import write_cog
from .stack import load_stack

log = logging.getLogger(__name__)

CLASSES = {1: "forest", 2: "mangrove", 3: "built", 4: "water", 5: "bare_low"}
WORLDCOVER_TO_CLASS = {10: 1, 95: 2, 50: 3, 80: 4, 20: 5, 30: 5, 40: 5, 60: 5, 90: 5}
BLOCK_PX = 250          # 5 km blocks
TEST_SHARE = 0.3
PER_CLASS_TRAIN = 25_000
PER_CLASS_TEST = 15_000
TEXTURE_WIN = 5
SEED = 42


def _local_std(a: np.ndarray, win: int) -> np.ndarray:
    m = uniform_filter(a, win, mode="nearest")
    m2 = uniform_filter(a * a, win, mode="nearest")
    return np.sqrt(np.maximum(m2 - m * m, 0)).astype(np.float32)


def feature_names(dates: list[str]) -> list[str]:
    names = []
    for d in dates:
        names += [f"hh_{d}", f"hv_{d}"]
    names += ["hv_mean", "hh_mean", "ratio_mean", "rvi_mean", "hv_temporal_std", "hh_temporal_std",
              f"hv_texture_std{TEXTURE_WIN}", f"hh_texture_std{TEXTURE_WIN}", "hv_mean_9x9"]
    return names


def features(hh: list[np.ndarray], hv: list[np.ndarray]) -> np.ndarray:
    """Stack per-pixel features (dB). Inputs are harmonised arrays of one window."""
    hh_s, hv_s = np.stack(hh), np.stack(hv)
    hh_m, hv_m = hh_s.mean(0), hv_s.mean(0)
    lin_hh, lin_hv = 10 ** (hh_m / 10), 10 ** (hv_m / 10)
    f = [*[x for pair in zip(hh, hv) for x in pair],
         hv_m, hh_m, hv_m - hh_m, 4 * lin_hv / (lin_hh + lin_hv),
         hv_s.std(0), hh_s.std(0),
         _local_std(np.nan_to_num(hv_m, nan=-30), TEXTURE_WIN), _local_std(np.nan_to_num(hh_m, nan=-30), TEXTURE_WIN),
         uniform_filter(np.nan_to_num(hv_m, nan=-30), 9, mode="nearest")]
    return np.stack([x.astype(np.float32) for x in f], axis=-1)


def block_split(shape: tuple[int, int], seed: int = SEED) -> np.ndarray:
    """Boolean test mask made of whole BLOCK_PX x BLOCK_PX blocks."""
    rng = np.random.default_rng(seed)
    nb_r, nb_c = -(-shape[0] // BLOCK_PX), -(-shape[1] // BLOCK_PX)
    test_blocks = rng.random((nb_r, nb_c)) < TEST_SHARE
    return np.kron(test_blocks, np.ones((BLOCK_PX, BLOCK_PX), dtype=bool))[: shape[0], : shape[1]]


def _sample(mask: np.ndarray, labels: np.ndarray, per_class: int, rng) -> np.ndarray:
    idx = []
    for c in CLASSES:
        where = np.flatnonzero(mask & (labels == c))
        if where.size:
            idx.append(rng.choice(where, size=min(per_class, where.size), replace=False))
    return np.concatenate(idx)


def run(out_dir: Path = PROCESSED_DIR, chunk_rows: int = 384, dates: list[str] | None = None) -> dict:
    t0 = time.time()
    if dates is None:
        dates = json.loads((out_dir / "summary.json").read_text())["dates"]
    stack = load_stack(out_dir, suffix="_harmonized", dates=dates)
    import rasterio
    with rasterio.open(REFERENCE_DIR / "worldcover_2021_20m.tif") as src:
        wc = src.read(1)
    labels = np.zeros(wc.shape, dtype=np.uint8)
    for k, v in WORLDCOVER_TO_CLASS.items():
        labels[wc == k] = v
    valid = stack.all_valid() & (labels > 0)

    hh = [stack.hh[d] for d in stack.dates]
    hv = [stack.hv[d] for d in stack.dates]
    names = feature_names(stack.dates)
    H = valid.shape[0]
    halo = 6

    def chunk_features(r0: int, r1: int) -> np.ndarray:
        a0, a1 = max(r0 - halo, 0), min(r1 + halo, H)
        f = features([x[a0:a1] for x in hh], [x[a0:a1] for x in hv])
        return f[r0 - a0: r0 - a0 + (r1 - r0)]

    test_mask = block_split(valid.shape)
    rng = np.random.default_rng(SEED)
    flat_labels = labels.ravel()
    tr = np.sort(_sample((valid & ~test_mask).ravel(), flat_labels, PER_CLASS_TRAIN, rng))
    te = np.sort(_sample((valid & test_mask).ravel(), flat_labels, PER_CLASS_TEST, rng))
    W = valid.shape[1]
    X_tr = np.zeros((tr.size, len(names)), np.float32)
    X_te = np.zeros((te.size, len(names)), np.float32)
    for r0 in range(0, H, chunk_rows):
        r1 = min(r0 + chunk_rows, H)
        lo, hi = r0 * W, r1 * W
        itr = (tr >= lo) & (tr < hi)
        ite = (te >= lo) & (te < hi)
        if not (itr.any() or ite.any()):
            continue
        F = chunk_features(r0, r1).reshape(-1, len(names))
        X_tr[itr] = F[tr[itr] - lo]
        X_te[ite] = F[te[ite] - lo]
    ok_tr, ok_te = np.isfinite(X_tr).all(1), np.isfinite(X_te).all(1)
    X_tr, tr, X_te, te = X_tr[ok_tr], tr[ok_tr], X_te[ok_te], te[ok_te]

    clf = RandomForestClassifier(n_estimators=150, max_depth=20, min_samples_leaf=3, n_jobs=-1,
                                 class_weight="balanced", random_state=SEED)
    clf.fit(X_tr, flat_labels[tr])
    pred_te = clf.predict(X_te)
    y_te = flat_labels[te]
    labels_order = list(CLASSES)
    cm = confusion_matrix(y_te, pred_te, labels=labels_order)
    p, r, f1, n = precision_recall_fscore_support(y_te, pred_te, labels=labels_order, zero_division=0)

    out = np.zeros(valid.shape, dtype=np.uint8)
    base_ok = stack.all_valid()
    for r0 in range(0, H, chunk_rows):
        r1 = min(r0 + chunk_rows, H)
        F = chunk_features(r0, r1)
        m = base_ok[r0:r1] & np.isfinite(F).all(-1)
        if m.any():
            block = out[r0:r1]
            block[m] = clf.predict(F[m])
            out[r0:r1] = block

    write_cog(out_dir / "classification.tif", out, stack.transform, stack.epsg, nodata=0, resampling="mode",
              tags={"classes": CLASSES, "model": "RandomForest 150 trees", "labels": "ESA WorldCover 2021 grouped"})
    write_cog(out_dir / "classification_test_blocks.tif", test_mask.astype(np.uint8), stack.transform, stack.epsg,
              nodata=None, resampling="mode")
    agree_all = float((out[valid] == labels[valid]).mean())
    metrics = {
        "classes": CLASSES,
        "worldcover_mapping": {str(k): CLASSES[v] for k, v in WORLDCOVER_TO_CLASS.items()},
        "labels_source": "ESA WorldCover 2021 v200, 10 m, majority-resampled to 20 m",
        "validation": f"spatial blocks of {BLOCK_PX} px ({BLOCK_PX * 20 / 1000:.0f} km), {int(TEST_SHARE * 100)}% of blocks held out",
        "n_train": int(tr.size), "n_test": int(te.size),
        "n_test_blocks": int(np.unique(np.argwhere(test_mask)[:, :2] // BLOCK_PX, axis=0).shape[0]),
        "overall_agreement": round(float((pred_te == y_te).mean()), 4),
        "kappa": round(float(cohen_kappa_score(y_te, pred_te)), 4),
        "per_class": {CLASSES[c]: {"precision": round(float(p[i]), 4), "recall": round(float(r[i]), 4),
                                   "f1": round(float(f1[i]), 4), "support": int(n[i])} for i, c in enumerate(labels_order)},
        "confusion_matrix": {"rows_reference": [CLASSES[c] for c in labels_order],
                             "cols_predicted": [CLASSES[c] for c in labels_order], "counts": cm.tolist()},
        "agreement_all_valid_pixels_in_sample": round(agree_all, 4),
        "features": names,
        "feature_importance": dict(sorted(((n_, round(float(v), 4)) for n_, v in zip(names, clf.feature_importances_)),
                                          key=lambda kv: -kv[1])),
        "area_km2": {CLASSES[c]: round(float((out == c).sum()) * 400 / 1e6, 2) for c in CLASSES},
        "seconds": round(time.time() - t0, 1),
    }
    (out_dir / "classification_metrics.json").write_text(json.dumps(metrics, indent=2))
    return metrics


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    m = run()
    from .config import FIGURES_DIR
    from .figures import classification_figure
    classification_figure(m, PROCESSED_DIR / "classification.tif", FIGURES_DIR / "03_classification.png")
    print(json.dumps({k: m[k] for k in ("overall_agreement", "kappa", "per_class", "confusion_matrix", "n_train", "n_test", "seconds")}, indent=1))
