"""Project-wide constants and paths. Every tunable parameter of the science chain lives here
so that the numbers shown in the app can be traced back to a single place."""
from __future__ import annotations

from dataclasses import dataclass, field, asdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAW_DIR = ROOT / "data" / "raw"
PROCESSED_DIR = ROOT / "data" / "processed"
REFERENCE_DIR = ROOT / "data" / "reference"
FIGURES_DIR = ROOT / "docs" / "figures"

# Study area (WGS84): Libreville, Mondah forest, Akanda and Pongara national parks.
BBOX = (9.2, 0.1, 9.8, 0.8)

GRID_GROUP = "/science/LSAR/GCOV/grids/frequencyA"
IDENT_GROUP = "/science/LSAR/identification"

# ESA WorldCover 2021 v200 legend (subset present in the study area).
WORLDCOVER = {
    10: "tree_cover", 20: "shrubland", 30: "grassland", 40: "cropland", 50: "built_up",
    60: "bare_sparse", 70: "snow_ice", 80: "water", 90: "herbaceous_wetland",
    95: "mangroves", 100: "moss_lichen",
}


@dataclass(frozen=True)
class Params:
    # Speckle filter (Lee, applied in linear power).
    lee_window: int = 7
    # Equivalent number of looks of the input, used by the Lee filter.
    # GCOV numberOfLooks has a median of 8.4, but neighbouring looks are correlated:
    # mean^2/var of July HV on 1376 homogeneous 15x15 blocks of interior forest gives 4.1.
    enl: float = 4.0

    # Stable reference areas for harmonisation and thresholds:
    # WorldCover tree cover, at least this far from any non-tree class or OSM road.
    stable_min_distance_m: float = 500.0
    # and HV above this value (dB) on every date, to drop mislabelled pixels.
    stable_min_hv_db: float = -16.0

    # Change detection.
    mad_k: float = 3.0          # threshold = median - k * 1.4826 * MAD (on stable pixels)
    min_area_px: int = 25        # 25 px * 400 m2 = 1 ha
    opening_radius_px: int = 1   # morphological opening before area filtering

    # Water mask: HV and HH both low on the two dry-season dates. Filtered July values on
    # WorldCover water (p5/p50/p95): HV -24.8/-23.8/-22.5 dB, HH -17.0/-15.7/-14.1 dB;
    # on tree cover HV p5 is -14.3 dB, on grassland -22.7 dB.
    water_hv_db: float = -21.5
    water_hh_db: float = -13.5
    # Land patches enclosed in water and smaller than this are treated as water
    # (250 px = 10 ha): removes ships; small islets are lost, which is documented.
    water_max_hole_px: int = 250

    # Confidence reduction for alerts in mangroves (tide-sensitive).
    mangrove_confidence_factor: float = 0.6

    reference_date: str = "2026-07-02"

    def to_dict(self) -> dict:
        return asdict(self)


PARAMS = Params()
