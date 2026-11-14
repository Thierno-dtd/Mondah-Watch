"""Decimated HV quicklook of the study window for the three dates (visual sanity check only)."""
import glob
import h5py
import numpy as np
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from pyproj import Transformer

G = "/science/LSAR/GCOV/grids/frequencyA"
R0, R1, C0, C1, STEP = 8754, 12623, 1561, 4899, 6
files = sorted(glob.glob("data/raw/*.h5"))
fig, axes = plt.subplots(1, 4, figsize=(22, 7), constrained_layout=True)
t = Transformer.from_crs(32632, 4326, always_xy=True)
for ax, p in zip(axes, files):
    with h5py.File(p, "r") as f:
        x = f[G + "/xCoordinates"][C0:C1:STEP]; y = f[G + "/yCoordinates"][R0:R1:STEP]
        hv = f[G + "/HVHV"][R0:R1:STEP, C0:C1:STEP]
        date = f["/science/LSAR/identification/zeroDopplerStartTime"][()].decode()[:10]
        if p is files[-1]:
            m = f[G + "/mask"][R0:R1:STEP, C0:C1:STEP]
    lon0, lat0 = t.transform(x[0], y[-1]); lon1, lat1 = t.transform(x[-1], y[0])
    im = ax.imshow(10 * np.log10(hv), cmap="gray", vmin=-28, vmax=-8, extent=(lon0, lon1, lat0, lat1))
    ax.set_title(f"HV gamma0 (dB) {date}"); ax.set_xlabel("lon"); ax.set_ylabel("lat")
fig.colorbar(im, ax=axes[:3], shrink=0.7, label="HV gamma0 [dB]")
axes[3].imshow(m, cmap="viridis", extent=(lon0, lon1, lat0, lat1), interpolation="nearest")
axes[3].set_title("Oct mask (0 partial focus, 1 valid, 255 outside)")
fig.savefig("docs/figures/00_quicklook_hv.png", dpi=80)
