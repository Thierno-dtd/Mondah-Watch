"""Control figures for visual checks of the change map."""
from __future__ import annotations

from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from matplotlib.colors import ListedColormap
from pyproj import Transformer
from shapely.geometry import shape

STEP = 3


def _extent(transform, shape_, epsg):
    t = Transformer.from_crs(epsg, 4326, always_xy=True)
    x0, y0 = transform.c, transform.f
    x1, y1 = x0 + transform.a * shape_[1], y0 + transform.e * shape_[0]
    lon0, lat1 = t.transform(x0, y0)
    lon1, lat0 = t.transform(x1, y1)
    return lon0, lon1, lat0, lat1


def change_figure(res: dict, out: Path) -> Path:
    st, det, summ = res["stack"], res["det"], res["summary"]
    d0, d1, d2 = st.dates
    ext = _extent(st.transform, st.shape, st.epsg)
    t13 = det["thresholds"]["hv_13"]

    fig, ax = plt.subplots(2, 2, figsize=(16, 15), constrained_layout=True)
    a = ax[0, 0]
    im = a.imshow(st.hv[d0][::STEP, ::STEP], cmap="gray", vmin=-25, vmax=-8, extent=ext)
    a.set_title(f"HV gamma0 {d0} (filtered, reference date)")
    fig.colorbar(im, ax=a, shrink=0.8, label="dB")

    a = ax[0, 1]
    im = a.imshow(det["d13"][::STEP, ::STEP], cmap="PuOr_r", vmin=-4, vmax=4, extent=ext)
    a.set_title(f"HV change {d0} -> {d2} after harmonisation (dB)")
    fig.colorbar(im, ax=a, shrink=0.8, label="dB (purple = drop)")

    a = ax[1, 0]
    cls = det["classes"][::STEP, ::STEP].astype(float)
    cls[cls == 255] = np.nan
    cmap = ListedColormap(["#d9d9d9", "#c0392b", "#e6a23c", "#3a6ea5"])
    a.imshow(cls, cmap=cmap, vmin=-0.5, vmax=3.5, extent=ext, interpolation="nearest")
    for f in res["alerts"]["features"]:
        g = shape(f["geometry"])
        for poly in getattr(g, "geoms", [g]):
            xs, ys = poly.exterior.xy
            a.plot(xs, ys, color="black", lw=0.6)
    n = summ["alerts"]["count"]
    a.set_title(f"Persistent (red, {n} alerts) / recent (amber) candidate change, water (blue)")

    a = ax[1, 1]
    stable = res["stable"]
    v = det["d13"][stable]
    a.hist(v, bins=200, range=(-6, 6), color="#7f7f7f", density=True, label="stable forest")
    allv = det["d13"][np.isfinite(det["d13"]) & ~res["water"]]
    a.hist(allv, bins=200, range=(-6, 6), histtype="step", color="black", density=True, label="all land")
    a.axvline(t13.value, color="#c0392b", ls="--", label=f"threshold {t13.value:.2f} dB")
    a.axvline(t13.median, color="black", lw=0.8)
    a.set_yscale("log")
    a.set_xlabel(f"HV {d0} -> {d2} (dB)")
    a.legend()
    a.set_title(f"median {t13.median:.2f}, robust sigma {t13.sigma:.2f} dB, k = {summ['params']['mad_k']}")
    for a in ax.flat[:3]:
        a.set_xlabel("lon")
        a.set_ylabel("lat")
    out.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(out, dpi=70)
    plt.close(fig)
    return out


def alert_chips_figure(res: dict, out: Path, n: int = 6, half_px: int = 60) -> Path:
    """HV chips (2.4 km wide) at the three dates around the n most confident alerts."""
    st = res["stack"]
    feats = res["alerts"]["features"][:n]
    t = Transformer.from_crs(4326, st.epsg, always_xy=True)
    inv = ~st.transform
    fig, ax = plt.subplots(len(st.dates), max(len(feats), 1), figsize=(3 * max(len(feats), 1), 9.5),
                           constrained_layout=True, squeeze=False)
    for j, f in enumerate(feats):
        p = f["properties"]
        col, row = inv * t.transform(p["lon"], p["lat"])
        r, c = int(row), int(col)
        r0, c0 = max(r - half_px, 0), max(c - half_px, 0)
        for i, d in enumerate(st.dates):
            a = ax[i, j]
            a.imshow(st.hv[d][r0:r + half_px, c0:c + half_px], cmap="gray", vmin=-22, vmax=-7)
            a.set_xticks([]); a.set_yticks([])
            if i == 0:
                a.set_title(f"{p['id']}  {p['area_ha']} ha\n{p['hv_drop_db']} dB  conf {p['confidence']}", fontsize=9)
            if j == 0:
                a.set_ylabel(f"HV {d}")
    fig.suptitle("Most confident persistent-change candidates (harmonised HV, -22 to -7 dB, 2.4 km chips)")
    fig.savefig(out, dpi=80)
    plt.close(fig)
    return out
