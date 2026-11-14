"""Search and download of NISAR GCOV products (asf_search), and cache keys for each step.

Credentials for NASA Earthdata are read, in this order, from the environment
(EARTHDATA_TOKEN, or EARTHDATA_USERNAME + EARTHDATA_PASSWORD) or from the user's .netrc entry
for urs.earthdata.nasa.gov. They are never written to disk or logged. Without credentials the
download step is skipped and the chain processes whatever is already in data/raw.
"""
from __future__ import annotations

import hashlib
import json
import logging
import netrc
import os
import re
from pathlib import Path

from .config import PARAMS, PROCESSED_DIR, RAW_DIR

log = logging.getLogger(__name__)

TRACK, FRAME = 94, 88
NAME_RE = re.compile(
    r"NISAR_L2_(?P<stage>[A-Z]{2})_GCOV_(?P<cycle>\d{3})_(?P<track>\d{3})_(?P<dir>[AD])_(?P<frame>\d{3})_\d{4}_"
    r"(?P<pol>[A-Z]{4})_[A-Z]_(?P<start>\d{8}T\d{6})_\d{8}T\d{6}_(?P<crid>[A-Z]\d{5})_[A-Z]_(?P<coverage>[A-Z])_"
)


def parse_name(name: str) -> dict:
    m = NAME_RE.search(name)
    if not m:
        return {}
    d = m.groupdict()
    s = d["start"]
    d["date"] = f"{s[:4]}-{s[4:6]}-{s[6:8]}"
    return d


def usable(info: dict) -> tuple[bool, str]:
    """The change rules need HH and HV (dual-pol DHDH) over the full frame."""
    if not info:
        return False, "unrecognised name"
    if info["pol"] != "DHDH":
        return False, f"{info['pol']}: no HV channel"
    if info["coverage"] != "F":
        return False, "partial frame"
    return True, "dual-pol HH+HV, full frame"


def stage_of(collection: str) -> str:
    c = collection.upper()
    return "beta" if "BETA" in c else "provisional" if "PROVISIONAL" in c else "validated" if c else "unknown"


def local_granules(raw_dir: Path = RAW_DIR) -> set[str]:
    return {p.stem for p in Path(raw_dir).glob("*.h5")}


def search(raw_dir: Path = RAW_DIR) -> list[dict]:
    import asf_search as asf
    results = asf.search(dataset=asf.DATASET.NISAR, relativeOrbit=TRACK, frame=FRAME, processingLevel="GCOV", maxResults=500)
    local = local_granules(raw_dir)
    out = []
    for r in results:
        p = r.properties
        info = parse_name(p["fileID"])
        ok, why = usable(info)
        h5 = [v["bytes"] for k, v in (p.get("bytes") or {}).items() if k.endswith(".h5") and "QA" not in k]
        out.append({
            "granule_id": p["fileID"], "date": info.get("date", p["startTime"][:10]), "collection": p.get("collectionName", ""),
            "stage": stage_of(p.get("collectionName", "")),
            "release": info.get("crid", ""), "polarization": info.get("pol", ""), "usable": ok, "reason": why,
            "size_gb": round(h5[0] / 1e9, 2) if h5 else None, "url": p.get("url"), "local": p["fileID"] in local,
        })
    return sorted(out, key=lambda x: x["date"])


def credentials() -> dict | None:
    """Return a description of the available credential source, never the secret itself."""
    if os.environ.get("EARTHDATA_TOKEN"):
        return {"source": "EARTHDATA_TOKEN"}
    if os.environ.get("EARTHDATA_USERNAME") and os.environ.get("EARTHDATA_PASSWORD"):
        return {"source": "EARTHDATA_USERNAME/PASSWORD"}
    try:
        if netrc.netrc().authenticators("urs.earthdata.nasa.gov"):
            return {"source": ".netrc"}
    except (FileNotFoundError, netrc.NetrcParseError, OSError):
        pass
    return None


def _session():
    import asf_search as asf
    s = asf.ASFSession()
    if os.environ.get("EARTHDATA_TOKEN"):
        return s.auth_with_token(os.environ["EARTHDATA_TOKEN"])
    if os.environ.get("EARTHDATA_USERNAME"):
        return s.auth_with_creds(os.environ["EARTHDATA_USERNAME"], os.environ["EARTHDATA_PASSWORD"])
    host = netrc.netrc().authenticators("urs.earthdata.nasa.gov")
    return s.auth_with_creds(host[0], host[2])


def download(products: list[dict], raw_dir: Path = RAW_DIR) -> list[str]:
    import asf_search as asf
    session = _session()
    done = []
    for p in products:
        log.info("downloading %s (%s GB)", p["granule_id"], p["size_gb"])
        asf.download_url(url=p["url"], path=str(raw_dir), session=session)
        done.append(p["granule_id"])
    return done


def key(*parts) -> str:
    return hashlib.sha1(json.dumps([*parts, PARAMS.to_dict()], sort_keys=True, default=str).encode()).hexdigest()[:12]


def granules_for(dates: list[str], out: Path = PROCESSED_DIR) -> list[str]:
    return [json.loads((out / d / "manifest.json").read_text())["product"]["granule_id"] for d in dates]
