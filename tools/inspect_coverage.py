"""Compare the three GCOV products and measure coverage of the study area.

Reads only the study-area window from each file (h5py slicing)."""
import glob
import sys
import numpy as np
import h5py
from pyproj import Transformer
from shapely import wkt
from shapely.geometry import box

BBOX = (9.2, 0.1, 9.8, 0.8)
G = "/science/LSAR/GCOV/grids/frequencyA"
ID = "/science/LSAR/identification"
P = "/science/LSAR/GCOV/metadata/processingInformation/parameters"

def s(f, k):
    v = f[k][()]
    return v.decode() if isinstance(v, bytes) else v

files = sorted(glob.glob("data/raw/*.h5"))
ref_x = ref_y = None
for path in files:
    with h5py.File(path, "r") as f:
        print("=" * 80)
        print(s(f, ID + "/granuleId"))
        for k in ["zeroDopplerStartTime", "compositeReleaseId", "productVersion", "productSpecificationVersion",
                  "processingDateTime", "absoluteOrbitNumber", "trackNumber", "frameNumber",
                  "orbitPassDirection", "lookDirection", "isFullFrame", "hasInputDataException",
                  "processingType"]:
            print(f"  {k}: {s(f, ID + '/' + k)}")
        rc = s(f, P + "/runConfigurationContents")
        print("  parameterSet line:", rc.splitlines()[0][:160])
        for k in ["rfiMitigationApplied", "noiseCorrectionApplied", "radiometricTerrainCorrectionApplied",
                  "rtc/outputBackscatterNormalizationConvention", "wetTroposphericGeolocationCorrectionApplied"]:
            print(f"  {k}: {s(f, P + '/' + k)}")
        sw = "/science/LSAR/GCOV/metadata/sourceData/swaths/frequencyA"
        print("  incidence near/far:", round(float(f[sw + '/nearRangeIncidenceAngle'][()]), 2),
              round(float(f[sw + '/farRangeIncidenceAngle'][()]), 2))
        print("  softwareVersion RSLC:", s(f, "/science/LSAR/GCOV/metadata/sourceData/processingInformation/algorithms/softwareVersion"))
        poly = wkt.loads(s(f, ID + "/boundingPolygon"))
        aoi = box(*BBOX)
        inter = poly.intersection(aoi)
        print(f"  footprint x AOI: {inter.area / aoi.area * 100:.1f}% of AOI ; inter bounds {tuple(round(b, 3) for b in inter.bounds)}")

        epsg = int(f[G + "/projection"][()])
        x = f[G + "/xCoordinates"][:]
        y = f[G + "/yCoordinates"][:]
        if ref_x is None:
            ref_x, ref_y = x, y
        print(f"  EPSG {epsg}; grid {len(y)}x{len(x)}; x0={x[0]} y0={y[0]}; "
              f"same grid as first: {np.array_equal(x, ref_x) and np.array_equal(y, ref_y)}")

        t = Transformer.from_crs(4326, epsg, always_xy=True)
        xs, ys = t.transform([BBOX[0], BBOX[2], BBOX[0], BBOX[2]], [BBOX[1], BBOX[1], BBOX[3], BBOX[3]])
        c0 = int(np.searchsorted(x, min(xs))); c1 = int(np.searchsorted(x, max(xs)))
        r0 = int(np.searchsorted(-y, -max(ys))); r1 = int(np.searchsorted(-y, -min(ys)))
        print(f"  window rows {r0}:{r1} cols {c0}:{c1} -> {r1 - r0}x{c1 - c0} px")
        hh = f[G + "/HHHH"][r0:r1, c0:c1]
        hv = f[G + "/HVHV"][r0:r1, c0:c1]
        m = f[G + "/mask"][r0:r1, c0:c1]
        ex = f[G + "/inputDataExceptionMask"][r0:r1, c0:c1]
        nl = f[G + "/numberOfLooks"][r0:r1, c0:c1]
        valid = np.isfinite(hh) & (hh > 0)
        print(f"  valid HH: {valid.mean() * 100:.1f}% ; mask values {dict(zip(*np.unique(m, return_counts=True)))}")
        print(f"  exception mask nonzero: {(ex != 0).mean() * 100:.2f}%")
        print(f"  looks median {np.nanmedian(nl):.1f}")
        rows = np.where(valid.any(1))[0]; cols = np.where(valid.any(0))[0]
        print(f"  valid extent rows {rows.min()}-{rows.max()} cols {cols.min()}-{cols.max()}")
        for name, a in [("HH", hh), ("HV", hv)]:
            d = 10 * np.log10(a[valid & np.isfinite(a) & (a > 0)])
            print(f"  {name} dB p1/p50/p99: {np.percentile(d, [1, 50, 99]).round(2)}")
        np.save(f"{sys.argv[1]}/{s(f, ID + '/zeroDopplerStartTime')[:10]}_hv.npy", hv[::8, ::8])
        np.save(f"{sys.argv[1]}/{s(f, ID + '/zeroDopplerStartTime')[:10]}_hh.npy", hh[::8, ::8])
