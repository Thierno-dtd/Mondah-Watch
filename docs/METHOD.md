# Method — science core

All numbers below come from `data/processed/summary.json`, written by `python -m science.run`.
Parameters live in `science/config.py`.

## 1. Ingestion (`science/ingest.py`)

1. Window of the study area read by h5py slicing (rows 8754:12623, cols 1561:4899 of the
   20 m frequency-A grid, EPSG:32632). The three products share the grid exactly, which is
   checked at every run (`io_h5.same_grid`); a mismatch stops the chain.
2. Validity: sub-swath `mask` in 1..254, finite and positive HH and HV, no sample-slip bit
   (value 2) in `inputDataExceptionMask`, not the fill value.
3. Lee speckle filter, 7×7 window, in linear power, computed over valid pixels only.
   The equivalent number of looks is **4.0**, measured as mean²/variance of July HV on
   1376 homogeneous 15×15 blocks of interior forest (median 4.1). The nominal
   `numberOfLooks` (8.4) overstates it because looks are spatially correlated.
4. Conversion to dB, `10·log10(gamma0)`, written as COG (deflate, internal overviews).

## 2. Harmonisation (`science/harmonize.py`)

Stable reference: WorldCover 2021 tree cover at least **500 m** from any other class,
no-data or OpenStreetMap road (12 108 ways), with filtered HV above −16 dB on every date.
This leaves **1 401 179 pixels (560 km²)**.

For each date and polarisation the median difference to July over these pixels is removed.

| Date | HH offset | HV offset | Residual robust σ (HH / HV) | Spread of 3×3 sub-region offsets (HH / HV) |
|---|---|---|---|---|
| 2026-09-12 | +0.28 dB | −0.04 dB | 0.51 / 0.49 dB | 0.33 / 0.17 dB |
| 2026-10-30 | +0.67 dB | +0.61 dB | 0.56 / 0.52 dB | 0.44 / 0.20 dB |

October is brighter than the dry-season dates on stable forest, as expected for a wetter
canopy and a different processing version; the offset is removed. The sub-region spread
(up to 0.44 dB in HH) shows that a single constant is an approximation; it stays well
below the detection threshold (about 1.5 dB) but is listed in the limits.

Harmonisation is calibrated on forest. Other land covers do not respond to the season in
the same way: after correction, much of the urban and savanna area of Libreville and Akanda
is still brighter in October (see `docs/figures/01_change_map.png`). This is why change is
only reported as an HV **drop** that persists, never as a rise.

## 3. Indicators (`science/indices.py`)

Per date, from harmonised values: HH and HV (dB), HV/HH ratio (dB) and a dual-pol radar
vegetation index `RVI = 4·HV / (HH + HV)` (linear). The eigen-based DpRVI is not computable:
the products hold only the diagonal covariance terms.

## 4. Change detection (`science/change.py`)

Differences of harmonised HV: July→September (Δ12), September→October (Δ23),
July→October (Δ13). Thresholds are robust statistics of each difference on the stable
pixels: `T = median − k·1.4826·MAD`, k = 3.

| Difference | Median | Robust σ | Threshold |
|---|---|---|---|
| HV Δ12 | 0.00 dB | 0.49 dB | −1.48 dB |
| HV Δ23 | 0.00 dB | 0.52 dB | −1.58 dB |
| HV Δ13 | 0.00 dB | 0.52 dB | −1.56 dB |
| HH Δ13 (rise, for typing) | 0.00 dB | 0.56 dB | +1.67 dB |

- **Persistent change**: Δ12 < T12 **and** Δ13 < T13.
- **Recent change** (separate layer, never an alert): Δ23 < T23 and Δ13 < T13, not persistent.
- **Water mask**: HV < −21.5 dB and HH < −13.5 dB on both dry-season dates (thresholds set
  from filtered July values on WorldCover water, p5–p95 HV −24.8 to −22.5 dB), united with
  WorldCover water, with enclosed land patches under 10 ha filled. The filling removes
  ships, which otherwise appear as HV drops in the estuary; islets under 10 ha are lost.
  Water: 2 405 km² of the 4 998 km² of valid area.
- **Cleaning**: morphological opening (radius 1 pixel), then removal of objects under
  25 pixels (1 ha), 8-connectivity.

## 5. Alerts (`science/alerts.py`)

Each connected persistent-change object becomes a polygon (WGS84, simplified to 10 m)
with area, mean HV drop July→October and July→September, mean HH change, dominant
WorldCover class before the change, a probable type and a confidence score.

**Type**: `new_built_surface` if the mean HH change exceeds the HH rise threshold
(double bounce appears while volume scattering drops); otherwise `canopy_loss` if at least
half the object was vegetation (tree, shrub, wetland, mangrove) in WorldCover; else `other`.

**Confidence** (0 to 1) = 0.4·magnitude + 0.3·persistence + 0.3·size

- magnitude = clip((z − k)/k, 0, 1), z = drop July→October in robust σ units
- persistence = clip(drop July→October / drop July→September, 0, 1)
- size = clip(log10(pixels / 25), 0, 1): 0 at 1 ha, 1 from 10 ha

Alerts that are at least 50 % mangrove are flagged `tide_sensitive` and their confidence is
multiplied by 0.6. Every alert has status `candidate` until a person validates it.

## 6. Result on the three NISAR dates

- 80 544 pixels pass both thresholds before cleaning; **335.2 ha** remain as persistent
  change in **111 alerts** (1.0 to 37.5 ha, median 1.7 ha).
- Types: 104 canopy loss, 1 new built surface, 6 other. 2 tide-sensitive.
- Confidence: median 0.72; 63 alerts ≥ 0.7, 16 below 0.5.
- Recent (September→October only) change: 167.8 ha, shown as a separate layer.
- The alerts cluster east of Libreville (lon 9.60–9.72, lat 0.32–0.43). The chips in
  `docs/figures/02_top_alerts.png` show dark patches appearing or growing in HV between
  July and September and remaining in October.

These are **candidate** changes from radar alone. They have not been checked against
optical imagery or on the ground.

## 7. Tests (`tests/test_core.py`)

Synthetic stacks with Gaussian noise (σ 0.5 dB), a global offset of +1.5 dB HV / +0.8 dB HH
on the third date, a 400-pixel persistent drop of 4 dB, a 225-pixel recent drop and a
9-pixel drop under the minimum area. The tests check that harmonisation recovers the offset
(±0.03 dB), the persistent block is found (IoU > 0.85, < 20 false pixels), the recent and
tiny blocks are not alerts, the alert reports 16 ha and −4 dB, mangrove alerts lose
confidence, pure noise gives no alert, the water mask fills ships but keeps islands, the Lee
filter keeps the mean and respects no-data, and the exception-mask bits are read correctly.
