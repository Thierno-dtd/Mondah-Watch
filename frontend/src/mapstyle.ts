import type maplibregl from "maplibre-gl";
import type { StyleSpecification, LayerSpecification } from "maplibre-gl";
import { tileUrl } from "./api";

export type BaseMap = "satellite" | "map" | "none";
export const LC_KEYS = ["lc_forest", "lc_mangrove", "lc_water", "lc_urban", "lc_bare"] as const;
export type LcKey = (typeof LC_KEYS)[number];

export type Context = {
  base: BaseMap;
  labels: boolean;
  hillshade: boolean;
  lc: Record<LcKey, boolean>;
  radar: boolean;
  changes: boolean;
  alerts: boolean;
  alertStyle: "level" | "confidence";
  zones: boolean;
};

export const CONTEXT_DEFAULT: Context = {
  base: "satellite",
  labels: true,
  hillshade: true,
  lc: { lc_forest: false, lc_mangrove: false, lc_water: false, lc_urban: false, lc_bare: false },
  radar: false,
  changes: false,
  alerts: true,
  alertStyle: "level",
  zones: true,
};

export const SOURCES = {
  satellite: {
    name: "Sentinel-2 cloudless 2023",
    attribution:
      '<a href="https://s2maps.eu">Sentinel-2 cloudless 2023</a> by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2023), CC BY-NC-SA 4.0',
  },
  map: { name: "OpenStreetMap vector map", attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/">OpenMapTiles</a> data © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' },
  terrain: { name: "AWS Terrain Tiles", attribution: 'Terrain: <a href="https://registry.opendata.aws/terrain-tiles/">AWS Terrain Tiles</a> (Mapzen; SRTM, GMTED2010, ETOPO1)' },
  nisar: "NISAR L2 GCOV: NASA/JPL, ISRO, ASF DAAC · ESA WorldCover 2021",
};

const OFM = "https://tiles.openfreemap.org/planet";
const FONT = ["Noto Sans Regular"];
const FONT_B = ["Noto Sans Bold"];

export const CONFIDENCE_RAMP = ["#fde0c5", "#f6a46d", "#e8613c", "#c2241b", "#7f0000"];

export function vectorBaseLayers(): LayerSpecification[] {
  return [
    { id: "v-bg", type: "background", paint: { "background-color": "#eef0e6" } },
    { id: "v-landcover-wood", type: "fill", source: "ofm", "source-layer": "landcover", filter: ["==", ["get", "class"], "wood"], paint: { "fill-color": "#a7c58f", "fill-opacity": 0.9 } },
    { id: "v-landcover-grass", type: "fill", source: "ofm", "source-layer": "landcover", filter: ["in", ["get", "class"], ["literal", ["grass", "farmland", "scrub"]]], paint: { "fill-color": "#d4e2b4", "fill-opacity": 0.8 } },
    { id: "v-landcover-wet", type: "fill", source: "ofm", "source-layer": "landcover", filter: ["==", ["get", "class"], "wetland"], paint: { "fill-color": "#b9d8c8", "fill-opacity": 0.85 } },
    { id: "v-landuse-res", type: "fill", source: "ofm", "source-layer": "landuse", filter: ["in", ["get", "class"], ["literal", ["residential", "commercial", "industrial"]]], paint: { "fill-color": "#dcd6cf", "fill-opacity": 0.8 } },
    { id: "v-park", type: "fill", source: "ofm", "source-layer": "park", paint: { "fill-color": "#8db87a", "fill-opacity": 0.35 } },
    { id: "v-water", type: "fill", source: "ofm", "source-layer": "water", paint: { "fill-color": "#9ec3df" } },
    { id: "v-waterway", type: "line", source: "ofm", "source-layer": "waterway", paint: { "line-color": "#7fb0d6", "line-width": ["interpolate", ["linear"], ["zoom"], 9, 0.5, 14, 2] } },
    { id: "v-building", type: "fill", source: "ofm", "source-layer": "building", minzoom: 14, paint: { "fill-color": "#c9c1b8", "fill-outline-color": "#ada49a" } },
  ];
}

export function labelLayers(): LayerSpecification[] {
  return [
    {
      id: "l-roads", type: "line", source: "ofm", "source-layer": "transportation",
      filter: ["in", ["get", "class"], ["literal", ["motorway", "trunk", "primary", "secondary", "tertiary"]]],
      paint: {
        "line-color": "rgba(255,255,255,0.85)",
        "line-width": ["interpolate", ["linear"], ["zoom"], 8, 0.4, 12, 1.2, 15, 3],
      },
    },
    {
      id: "l-water-name", type: "symbol", source: "ofm", "source-layer": "water_name",
      layout: { "text-field": ["coalesce", ["get", "name:latin"], ["get", "name"]], "text-font": FONT, "text-size": 11, "text-letter-spacing": 0.1 },
      paint: { "text-color": "#1d4f7a", "text-halo-color": "rgba(255,255,255,0.85)", "text-halo-width": 1.2 },
    },
    {
      id: "l-place", type: "symbol", source: "ofm", "source-layer": "place",
      filter: ["in", ["get", "class"], ["literal", ["city", "town", "village", "suburb"]]],
      layout: {
        "text-field": ["coalesce", ["get", "name:latin"], ["get", "name"]],
        "text-font": ["match", ["get", "class"], ["city", "town"], ["literal", FONT_B], ["literal", FONT]],
        "text-size": ["match", ["get", "class"], "city", 15, "town", 13, 11],
      },
      paint: { "text-color": "#111111", "text-halo-color": "rgba(255,255,255,0.9)", "text-halo-width": 1.5 },
    },
  ];
}

export function levelExpr(levelColors: Record<string, string>, high: number, medium: number): maplibregl.ExpressionSpecification {
  return ["case", [">=", ["get", "confidence"], high], levelColors.high, [">=", ["get", "confidence"], medium], levelColors.medium, levelColors.low];
}

export function confidenceExpr(): maplibregl.ExpressionSpecification {
  return ["interpolate", ["linear"], ["get", "confidence"], 0, CONFIDENCE_RAMP[0], 0.25, CONFIDENCE_RAMP[1], 0.5, CONFIDENCE_RAMP[2], 0.75, CONFIDENCE_RAMP[3], 1, CONFIDENCE_RAMP[4]];
}

export function buildStyle(radarTiles: string, opacity: number): StyleSpecification {
  const lc = Object.fromEntries(LC_KEYS.map((k) => [k, { type: "raster" as const, tiles: [tileUrl(k, "all")], tileSize: 256, minzoom: 7, maxzoom: 16, bounds: [9.2, 0.1, 9.8, 0.8] as [number, number, number, number] }]));
  return {
    version: 8,
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    sources: {
      sat: {
        type: "raster", tileSize: 256, maxzoom: 15, attribution: SOURCES.satellite.attribution,
        tiles: ["https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2023_3857/default/g/{z}/{y}/{x}.jpg"],
      },
      ofm: { type: "vector", url: OFM, attribution: SOURCES.map.attribution },
      dem: {
        type: "raster-dem", encoding: "terrarium", tileSize: 256, maxzoom: 13, attribution: SOURCES.terrain.attribution,
        tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"],
      },
      ...lc,
      changes: { type: "raster", tiles: [tileUrl("alerts", "all")], tileSize: 256, minzoom: 7, maxzoom: 16, bounds: [9.2, 0.1, 9.8, 0.8] },
      radar: { type: "raster", tiles: [radarTiles], tileSize: 256, minzoom: 7, maxzoom: 16, bounds: [9.2, 0.1, 9.8, 0.8], attribution: SOURCES.nisar },
      zones: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
      alerts: { type: "geojson", data: { type: "FeatureCollection", features: [] }, promoteId: "id" },
    },
    layers: [
      ...vectorBaseLayers(),
      { id: "sat", type: "raster", source: "sat", paint: { "raster-fade-duration": 150 } },
      { id: "hillshade", type: "hillshade", source: "dem", paint: { "hillshade-exaggeration": 0.35, "hillshade-shadow-color": "#2b3a2b", "hillshade-highlight-color": "#ffffff", "hillshade-accent-color": "#3f4f3f" } },
      ...LC_KEYS.map((k) => ({ id: k, type: "raster" as const, source: k, layout: { visibility: "none" as const }, paint: { "raster-opacity": 0.75, "raster-resampling": "nearest" as const } })),
      { id: "radar", type: "raster", source: "radar", paint: { "raster-opacity": opacity, "raster-resampling": "linear", "raster-fade-duration": 120 } },
      { id: "changes", type: "raster", source: "changes", layout: { visibility: "none" }, paint: { "raster-resampling": "nearest" } },
      ...labelLayers(),
      { id: "zones-line", type: "line", source: "zones", paint: { "line-color": "#111111", "line-width": 1.2, "line-dasharray": [3, 2], "line-opacity": 0.9 } },
    ],
  };
}

const VECTOR_IDS = vectorBaseLayers().map((l) => l.id);
const LABEL_IDS = labelLayers().map((l) => l.id);

export function applyContext(m: maplibregl.Map, c: Context, alertsAllowed: boolean, colorExprs: { level: maplibregl.ExpressionSpecification; confidence: maplibregl.ExpressionSpecification }) {
  const vis = (id: string, on: boolean) => { if (m.getLayer(id)) m.setLayoutProperty(id, "visibility", on ? "visible" : "none"); };
  VECTOR_IDS.forEach((id) => vis(id, c.base === "map" || (id === "v-bg")));
  if (m.getLayer("v-bg")) m.setPaintProperty("v-bg", "background-color", c.base === "none" ? "#f2f2f2" : "#eef0e6");
  vis("sat", c.base === "satellite");
  vis("hillshade", c.hillshade);
  LC_KEYS.forEach((k) => vis(k, c.lc[k]));
  vis("radar", c.radar);
  vis("changes", c.changes);
  LABEL_IDS.forEach((id) => vis(id, c.labels));
  vis("zones-line", c.zones);
  const showA = c.alerts && alertsAllowed;
  ["alerts-fill", "alerts-line", "alerts-point"].forEach((id) => vis(id, showA));
  const color = c.alertStyle === "confidence" ? colorExprs.confidence : colorExprs.level;
  if (m.getLayer("alerts-fill")) m.setPaintProperty("alerts-fill", "fill-color", color);
  if (m.getLayer("alerts-point")) m.setPaintProperty("alerts-point", "circle-color", color);
  if (m.getLayer("alerts-3d")) m.setPaintProperty("alerts-3d", "fill-extrusion-color", color);
  if (m.getLayer("alerts-line")) m.setPaintProperty("alerts-line", "line-color", ["case", ["boolean", ["feature-state", "selected"], false], "#111111", color]);
}
