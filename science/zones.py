"""Named study zones from OpenStreetMap boundaries (cached GeoJSON).

The urban fringe is not an official unit: it is derived as the band within
`FRINGE_BUFFER_M` outside the OSM admin boundary (level 6) of Libreville, and it is
labelled as derived. If OSM cannot be reached, nothing is invented: the zone list is empty
and the API says so.
"""
from __future__ import annotations

import json
import logging
from pathlib import Path

from pyproj import Transformer
from shapely.geometry import LineString, MultiPolygon, Polygon, box, mapping, shape
from shapely.ops import linemerge, polygonize, unary_union

from .alerts import reproject_geom
from .config import BBOX, REFERENCE_DIR
from .reference import overpass

log = logging.getLogger(__name__)

FRINGE_BUFFER_M = 3000.0
ZONES = [
    {"slug": "mondah", "name": "Mondah forest (Raponda Walker Arboretum)", "osm": ("relation", 15705133)},
    {"slug": "akanda", "name": "Akanda National Park", "osm": ("way", 909026589)},
    {"slug": "pongara", "name": "Pongara National Park", "osm": ("relation", 12335051)},
    {"slug": "libreville", "name": "Libreville (OSM admin boundary, level 6)", "osm": ("relation", 20256699)},
]


def _element_polygon(el: dict):
    if el["type"] == "way":
        return Polygon([(p["lon"], p["lat"]) for p in el["geometry"]])
    lines = [LineString([(p["lon"], p["lat"]) for p in m["geometry"]])
             for m in el.get("members", []) if m.get("type") == "way" and m.get("role", "outer") in ("outer", "")
             and m.get("geometry")]
    inner = [LineString([(p["lon"], p["lat"]) for p in m["geometry"]])
             for m in el.get("members", []) if m.get("type") == "way" and m.get("role") == "inner" and m.get("geometry")]
    outer = unary_union(list(polygonize(linemerge(lines))))
    if inner:
        outer = outer.difference(unary_union(list(polygonize(linemerge(inner)))))
    return outer


def fetch_zones(out: Path | None = None) -> dict:
    out = Path(out or REFERENCE_DIR / "zones.geojson")
    if out.exists():
        return json.loads(out.read_text())
    ids = " ".join(f'{kind}({osm_id});' for kind, osm_id in (z["osm"] for z in ZONES))
    payload = overpass(f"[out:json][timeout:120];({ids});out geom;")
    by_id = {(e["type"], e["id"]): e for e in payload["elements"]}
    clip = box(*BBOX)
    to_utm = Transformer.from_crs(4326, 32632, always_xy=True)
    to_wgs = Transformer.from_crs(32632, 4326, always_xy=True)
    features = []
    for z in ZONES:
        el = by_id.get(z["osm"])
        if el is None:
            log.warning("OSM element %s missing for %s", z["osm"], z["slug"])
            continue
        geom = _element_polygon(el).buffer(0)
        features.append({"type": "Feature", "geometry": mapping(geom.intersection(clip)), "properties": {
            "slug": z["slug"], "name": z["name"], "source": f"OpenStreetMap {z['osm'][0]}/{z['osm'][1]}",
            "derived": False, "clipped_to_study_area": not clip.contains(geom),
        }})
        if z["slug"] == "libreville":
            utm = reproject_geom(geom, to_utm)
            ring = utm.buffer(FRINGE_BUFFER_M).difference(utm)
            fringe = reproject_geom(ring, to_wgs).intersection(clip)
            features.append({"type": "Feature", "geometry": mapping(fringe), "properties": {
                "slug": "libreville-fringe", "name": "Libreville urban fringe",
                "source": f"Derived: {FRINGE_BUFFER_M / 1000:.0f} km band outside OpenStreetMap relation/{z['osm'][1]}",
                "derived": True, "clipped_to_study_area": True,
            }})
    fc = {"type": "FeatureCollection", "features": features, "attribution": "© OpenStreetMap contributors, ODbL"}
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(fc))
    return fc
