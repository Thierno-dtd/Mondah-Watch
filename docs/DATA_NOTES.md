# Data notes — NISAR L2 GCOV, track 94 / frame 88

Everything below was read from the files themselves (`tools/inspect_h5.py`,
`tools/inspect_coverage.py`), not assumed. Values were checked on all three products
unless stated otherwise.

## 1. Products

| | July | September | October |
|---|---|---|---|
| Granule | `..._024_094_D_088_..._20260702T174044_..._P05023_...` | `..._030_094_D_088_..._20260912T174042_..._P05023_...` | `..._034_094_D_088_..._20261030T174042_..._P05036_...` |
| Acquisition (UTC, zero-Doppler start) | 2026-07-02 17:40:44 | 2026-09-12 17:40:42 | 2026-10-30 17:40:42 |
| Absolute orbit | 4864 | 5902 | 6594 |
| Product DOI | `10.5067/NIL2GCOV-P1` (provisional) | `10.5067/NIL2GCOV-P1` (provisional) | `10.5067/NIL2GCOV-V1` (validated) |
| Composite release / parameter set | P05023 / `05020` | P05023 / `05020` | P05036 / `05036` |
| `productVersion` / spec version | 1.0.11 / 1.5.0 | 1.0.11 / 1.5.0 | 1.0.20 / 1.6.0 |
| RSLC software version | 0.25.16 | 0.25.16 | 0.25.21 |
| Processed on | 2026-07-12 | 2026-09-15 | 2026-11-11 |
| HV calibration `scaleFactor` (freq A) | 30165.98 | 30165.98 | **27830.27** |
| HH calibration `scaleFactor` (freq A) | 27030.05 | 27030.05 | 27030.05 |
| `rfiLikelihood` HH / HV | 0.19 / 0.44 | 0.23 / 0.47 | **0.51 / 0.65** |

Common to all three: track 94, frame 88, descending, left-looking, full frame, JPL,
nominal processing, `hasInputDataException = 0`, incidence angle 33.5° (near range) to
47.2° (far range), centre frequency 1.229 GHz, 20 MHz range bandwidth.

The brief's statement is confirmed: July and September share processing version and
parameter set; October was processed with a newer pipeline and a different HV
calibration constant. The ratio of HV scale factors is 1.084 (0.35 dB if read as a power
ratio). We do not know from the file alone how the constant enters the radiometry, so we
treat it only as evidence that **October is not radiometrically comparable to July and
September without harmonisation**.

## 2. Structure (frequency A, the one we use)

Group `/science/LSAR/GCOV/grids/frequencyA/`:

| Dataset | Shape | Type | Notes |
|---|---|---|---|
| `HHHH`, `HVHV` | 16416 × 16776 | float32, gzip, 512×512 chunks | Linear power, `_FillValue = NaN`, `units = 1` |
| `mask` | same | uint8 | Sub-swath number of valid samples; **0 = partially focused / invalid, 255 = outside acquisition** |
| `inputDataExceptionMask` | same | uint8 (Jul, Sep) / uint16 (Oct) | See §4 — semantics changed in October |
| `numberOfLooks` | same | float32 | Median 8.4 looks in the study area |
| `rtcGammaToSigmaFactor` | same | float32 | Multiply gamma0 by this to get sigma0 |
| `xCoordinates`, `yCoordinates` | 16776, 16416 | float64 | Pixel **centres**, metres |
| `projection` | scalar | uint32 | `32632` |
| `listOfPolarizations` | | | `HH`, `HV` (dual-pol, no VV/VH grids) |

Frequency B (80 m, 5 MHz side band) also exists; we ignore it.

- **Projection**: EPSG:32632 (WGS 84 / UTM 32N). The study area straddles the equator
  slightly north of it, so northings are small positives; the frame extends to negative
  northings (UTM north zone, no false northing).
- **Grid**: 20 m posting, `x0 = 491050`, `y0 = 263510` (first pixel centre), y decreasing.
  Frame bounding box (`ceosAnalysisReadyData/boundingBox`): x 491040–826560, y −64800–263520.
- **The three products are on the identical grid** (`xCoordinates` and `yCoordinates`
  are bit-identical). No reprojection or resampling between dates is needed.
- **Radiometry**: `outputBackscatterNormalizationConvention = gamma0`, terrain-flattened
  (area-based RTC, Shiroma et al. 2022, Copernicus DEM 30 m v1.2), expression convention
  `Linear power`. Decibel formula stated in the file: `10*log10(<GCOV_TERM>)`.
- **Not applied by the producer**: noise correction, RFI mitigation, Faraday rotation
  correction, wet-troposphere correction, shadow masking, post-processing filtering
  (i.e. **no speckle filter** — ours will be the only one).
- **Noise floor** (`metadata/calibrationInformation/frequencyA/noiseEquivalentBackscatter`,
  coarse 329×337 grid): 0.0009–0.0018 linear in the study area, i.e. about **−30 to
  −27.5 dB** for both HH and HV on all dates. Calm water in HV is at or below this floor.

## 3. Study area window

Requested box (WGS 84): lon 9.2–9.8, lat 0.1–0.8.

- Footprint (`identification/boundingPolygon`) covers 100 % of the box in July and
  September, 99.0 % in October. **The box does not need to be reduced.**
- Pixel window in the frequency-A grid: **rows 8754:12623, cols 1561:4899**
  → 3869 × 3338 pixels, 77.4 km × 66.8 km, 12.9 M pixels per band per date
  (≈ 52 MB as float32). Read by h5py slicing only.

| Statistic in the window (raw, unfiltered) | July | September | October |
|---|---|---|---|
| Finite HH pixels | 100.0 % | 100.0 % | 98.9 % |
| `mask = 0` (partially focused) | 2.2 % | 2.2 % | 2.2 % |
| `mask = 255` (outside acquisition) | 0 | 0 | 1.0 % |
| HH dB p1 / median / p99 | −20.3 / −12.3 / −1.5 | −20.3 / −12.3 / −1.0 | −24.4 / **−11.5** / −0.5 |
| HV dB p1 / median / p99 | −28.0 / −20.1 / −7.1 | −28.1 / −20.4 / −7.2 | −29.7 / **−18.6** / −6.6 |

**Whole-scene shift in October: about +0.8 dB in HH and +1.6 dB in HV against July.**
This is a global offset (season, wet soils and canopy, processing version, calibration
constant) and must not be read as land-cover change. It is the main reason for the
relative harmonisation step on stable forest.

Missing data in October: a triangle in the south-west corner of the window
(lat < 0.15, lon < 9.4), entirely over open sea — see `docs/figures/00_quicklook_hv.png`.
These pixels are excluded from every October comparison and reported as "no data",
never filled. No land in the study area is affected.

## 4. Masks

- `mask`: keep only `1` (the only sub-swath present in the window). `0` and `255` are
  excluded. Partially focused pixels (`0`) are a strip along the western edge of the
  window (98 % within the first 300 columns, ≈ 6 km, mostly lat > 0.6), over open sea west
  of Cap Estérias, identical in all three dates.
- `inputDataExceptionMask`:
  - July, September (uint8): only value `0` in the window → no anomaly.
  - October (uint16): the definition was extended. It now ORs validity bits
    (256 = HH fully focused, 512 = HV fully focused, …) with the exception code (2 =
    qFSP-H1 sample slip). Values found: `768` (HH+HV valid, no exception, 96.7 %),
    `0` (2.2 %, matches `mask = 0`), `65535` (fill, 1.0 %). **No sample-slip pixel.**
    A naive `!= 0` test would wrongly flag 97 % of October as anomalous; we test bit 2
    only.

## 5. Implications for the pipeline

1. No reprojection: the three dates share the grid. Ingestion is crop → mask → dB → filter.
2. Speckle: ~8 looks native. A 5×5 refined-Lee or Lee-sigma filter brings the
   equivalent number of looks to a level where a ~1 dB change is detectable on parcels of
   a few hectares; detection will also use a minimum area.
3. Harmonisation is mandatory before any October comparison (offset ≈ +1.6 dB in HV).
4. Water mask: HV within ~2 dB of the noise floor plus low HH, from the dry-season dates;
   water and mangrove alerts are handled separately.
5. Product status must be shown in the UI: July and September are **provisional**
   (`-P1` DOI), October is **validated** (`-V1` DOI).

## 6. Citation

NISAR L2 Geocoded Polarimetric Covariance (GCOV), NASA/JPL and ISRO, distributed by the
Alaska Satellite Facility DAAC. DOIs: provisional `10.5067/NIL2GCOV-P1`,
validated `10.5067/NIL2GCOV-V1`. Static layers are referenced in each file under
`identification/staticLayersDataAccess`.
