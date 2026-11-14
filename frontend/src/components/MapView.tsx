import { useEffect, useRef, useState } from "react";
import maplibregl, { type Map as MLMap, type RasterTileSource, type GeoJSONSource, type ImageSource, type StyleSpecification } from "maplibre-gl";
import { MapboxOverlay } from "@deck.gl/mapbox";
import { ColumnLayer } from "@deck.gl/layers";
import type { AlertFeature, ZoneCollection } from "../api";
import { tileUrl } from "../api";
import { LEVEL_COLORS, LEVEL_THRESHOLDS } from "../levels";
import { shortDate } from "../levels";

export type RadarView = { layer: string; key: string };

type Props = {
  bbox: [number, number, number, number];
  primary: RadarView;
  secondary: RadarView | null;
  opacity: number;
  alerts: AlertFeature[];
  zones: ZoneCollection | null;
  selectedId: string | null;
  focus: { id: string; bbox: [number, number, number, number] } | null;
  onSelect: (id: string) => void;
  onCursor: (c: { lon: number; lat: number } | null) => void;
  onZoom: (z: number) => void;
  onTileError: (msg: string | null) => void;
  seamLabels: [string, string] | null;
  drawing: boolean;
  onMapClick: (lon: number, lat: number) => void;
  onDrawn: (poly: GeoJSON.Polygon) => void;
  onDrawCancel: () => void;
  analysis: GeoJSON.Geometry | null;
  inspectPoint: { lon: number; lat: number } | null;
  swipe: { orientation: "vertical" | "horizontal"; resetKey: number };
  scenario: { url: string; corners: number[][]; hatch: boolean } | null;
  columns: { points: [number, number, number][]; cellM: number } | null;
  threeD: boolean;
  showAlerts: boolean;
};

export const BUPU = ["#f7fcfd", "#e0ecf4", "#bfd3e6", "#9ebcda", "#8c96c6", "#8c6bb1", "#88419d", "#810f7c", "#4d004b"];

function bupu(v: number): [number, number, number] {
  const t = Math.min(1, Math.max(0, 0.15 + 0.85 * v)) * (BUPU.length - 1);
  const i = Math.min(BUPU.length - 2, Math.floor(t));
  const f = t - i;
  const a = BUPU[i], b = BUPU[i + 1];
  const c = (h: string, k: number) => parseInt(h.slice(1 + 2 * k, 3 + 2 * k), 16);
  return [0, 1, 2].map((k) => Math.round(c(a, k) + (c(b, k) - c(a, k)) * f)) as [number, number, number];
}

function hatchImage(): ImageData {
  const n = 12;
  const data = new Uint8ClampedArray(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const on = (x + y) % n < 2;
    const i = (y * n + x) * 4;
    data[i] = 17; data[i + 1] = 17; data[i + 2] = 17; data[i + 3] = on ? 150 : 0;
  }
  return new ImageData(data, n, n);
}

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

function draftData(v: [number, number][]): GeoJSON.FeatureCollection {
  const feats: GeoJSON.Feature[] = v.map((c) => ({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: c } }));
  if (v.length > 1) feats.push({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: v.length > 2 ? [...v, v[0]] : v } });
  return { type: "FeatureCollection", features: feats };
}

function geomBbox(g: GeoJSON.Geometry): [number, number, number, number] {
  let b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  const walk = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === "number") {
      const [x, y] = c as number[];
      b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)];
    } else if (Array.isArray(c)) c.forEach(walk);
  };
  if (g.type === "GeometryCollection") g.geometries.forEach((x) => walk((x as GeoJSON.Polygon).coordinates));
  else walk((g as GeoJSON.Polygon).coordinates);
  return b;
}

const BASE_ATTR =
  '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · NISAR L2 GCOV: NASA/JPL, ISRO, ASF DAAC · WorldCover 2021: ESA';

function levelExpr(): maplibregl.ExpressionSpecification {
  return [
    "case",
    [">=", ["get", "confidence"], LEVEL_THRESHOLDS.high], LEVEL_COLORS.high,
    [">=", ["get", "confidence"], LEVEL_THRESHOLDS.medium], LEVEL_COLORS.medium,
    LEVEL_COLORS.low,
  ];
}

function baseStyle(view: RadarView, opacity: number): StyleSpecification {
  return {
    version: 8,
    sources: {
      base: {
        type: "raster",
        tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
        tileSize: 256,
        attribution: BASE_ATTR,
        maxzoom: 19,
      },
      radar: { type: "raster", tiles: [tileUrl(view.layer, view.key)], tileSize: 256, minzoom: 7, maxzoom: 16, bounds: [9.2, 0.1, 9.8, 0.8] },
      zones: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
      alerts: { type: "geojson", data: { type: "FeatureCollection", features: [] }, promoteId: "id" },
    },
    layers: [
      { id: "base", type: "raster", source: "base", paint: { "raster-saturation": -1, "raster-contrast": -0.25, "raster-brightness-min": 0.15 } },
      { id: "radar", type: "raster", source: "radar", paint: { "raster-opacity": opacity, "raster-resampling": "linear", "raster-fade-duration": 120 } },
      { id: "zones-line", type: "line", source: "zones", paint: { "line-color": "#111111", "line-width": 1, "line-dasharray": [3, 2], "line-opacity": 0.85 } },
      { id: "alerts-fill", type: "fill", source: "alerts", minzoom: 11, paint: { "fill-color": levelExpr(), "fill-opacity": ["interpolate", ["linear"], ["zoom"], 11, 0.45, 14, 0.08] } },
      {
        id: "alerts-line", type: "line", source: "alerts", minzoom: 11,
        paint: {
          "line-color": ["case", ["boolean", ["feature-state", "selected"], false], "#111111", levelExpr()],
          "line-width": ["case", ["boolean", ["feature-state", "selected"], false], 2.5, 1.25],
        },
      },
    ],
  };
}

function centroids(alerts: AlertFeature[]): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: "FeatureCollection",
    features: alerts.map((a) => ({
      type: "Feature", id: a.properties.id,
      geometry: { type: "Point", coordinates: [a.properties.lon, a.properties.lat] },
      properties: { id: a.properties.id, confidence: a.properties.confidence },
    })),
  };
}

function addOverlays(map: MLMap) {
  map.addSource("analysis", { type: "geojson", data: EMPTY });
  map.addLayer({ id: "analysis-line", type: "line", source: "analysis", paint: { "line-color": "#111111", "line-width": 2.5 } });
  map.addLayer({ id: "analysis-halo", type: "line", source: "analysis", paint: { "line-color": "#ffffff", "line-width": 1, "line-offset": -2 } });
  map.addSource("draft", { type: "geojson", data: EMPTY });
  map.addLayer({ id: "draft-line", type: "line", source: "draft", filter: ["==", ["geometry-type"], "LineString"], paint: { "line-color": "#e60012", "line-width": 2, "line-dasharray": [2, 1] } });
  map.addLayer({ id: "draft-pt", type: "circle", source: "draft", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 4, "circle-color": "#ffffff", "circle-stroke-color": "#e60012", "circle-stroke-width": 2 } });
  map.addSource("inspect", { type: "geojson", data: EMPTY });
  map.addLayer({ id: "inspect-pt", type: "circle", source: "inspect", paint: { "circle-radius": 7, "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": "#111111", "circle-stroke-width": 2.5 } });
  map.addLayer({ id: "inspect-dot", type: "circle", source: "inspect", paint: { "circle-radius": 1.5, "circle-color": "#111111" } });
}

function addPoints(map: MLMap) {
  map.addSource("alert-points", { type: "geojson", data: { type: "FeatureCollection", features: [] }, promoteId: "id" });
  map.addLayer({
    id: "alerts-point", type: "circle", source: "alert-points", maxzoom: 13,
    paint: {
      "circle-color": levelExpr(),
      "circle-radius": [
        "interpolate", ["linear"], ["zoom"],
        8, ["case", [">=", ["get", "confidence"], LEVEL_THRESHOLDS.high], 3.2, [">=", ["get", "confidence"], LEVEL_THRESHOLDS.medium], 2.6, 2],
        10, ["case", [">=", ["get", "confidence"], LEVEL_THRESHOLDS.high], 4, [">=", ["get", "confidence"], LEVEL_THRESHOLDS.medium], 3.2, 2.4],
        12, ["case", [">=", ["get", "confidence"], LEVEL_THRESHOLDS.high], 7, [">=", ["get", "confidence"], LEVEL_THRESHOLDS.medium], 5.5, 4],
      ],
      "circle-stroke-color": "#111111",
      "circle-stroke-width": ["case", ["boolean", ["feature-state", "selected"], false], 3, 1],
    },
  });
}

export function MapView(p: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const aRef = useRef<HTMLDivElement>(null);
  const bRef = useRef<HTMLDivElement>(null);
  const maps = useRef<{ a: MLMap | null; b: MLMap | null }>({ a: null, b: null });
  const [loaded, setLoaded] = useState({ a: false, b: false });
  const ready = loaded.a;
  const [seam, setSeam] = useState(50);
  const prevSel = useRef<string | null>(null);
  const draft = useRef<[number, number][]>([]);
  const overlay = useRef<MapboxOverlay | null>(null);
  const cb = useRef(p);
  cb.current = p;

  useEffect(() => {
    if (!aRef.current || !bRef.current) return;
    const common = { bounds: p.bbox as maplibregl.LngLatBoundsLike, fitBoundsOptions: { padding: 12 }, maxZoom: 16, minZoom: 7, attributionControl: false as const, dragRotate: false, pitchWithRotate: false };
    const a = new maplibregl.Map({ container: aRef.current, style: baseStyle(p.primary, p.opacity), ...common });
    const b = new maplibregl.Map({ container: bRef.current, style: baseStyle(p.secondary ?? p.primary, p.opacity), ...common, interactive: true });
    for (const m of [a, b]) {
      m.addControl(new maplibregl.AttributionControl({ compact: window.innerWidth < 820 }), "bottom-right");
      m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    }
    a.addControl(new maplibregl.ScaleControl({ unit: "metric", maxWidth: 120 }), window.innerWidth < 820 ? "top-left" : "bottom-left");
    maps.current = { a, b };

    let syncing = false;
    const sync = (from: MLMap, to: MLMap) => () => {
      if (syncing) return;
      syncing = true;
      to.jumpTo({ center: from.getCenter(), zoom: from.getZoom(), bearing: from.getBearing(), pitch: from.getPitch() });
      syncing = false;
    };
    a.on("move", sync(a, b));
    b.on("move", sync(b, a));

    const onLoad = (m: MLMap) => () => {
      addPoints(m);
      addOverlays(m);
      if (!m.hasImage("hatch")) m.addImage("hatch", hatchImage());
      for (const id of ["alerts-point", "alerts-fill"]) {
        m.on("click", id, (e) => {
          const f = e.features?.[0];
          if (f) cb.current.onSelect(String(f.properties.id));
        });
        m.on("mouseenter", id, () => (m.getCanvas().style.cursor = "pointer"));
        m.on("mouseleave", id, () => (m.getCanvas().style.cursor = ""));
      }
      m.on("mousemove", (e) => cb.current.onCursor({ lon: e.lngLat.lng, lat: e.lngLat.lat }));
      m.on("mouseout", () => cb.current.onCursor(null));
      m.on("click", (e) => {
        cb.current.onCursor({ lon: e.lngLat.lng, lat: e.lngLat.lat });
        if (cb.current.drawing) {
          draft.current = [...draft.current, [e.lngLat.lng, e.lngLat.lat]];
          for (const mm of [maps.current.a, maps.current.b]) (mm?.getSource("draft") as GeoJSONSource | undefined)?.setData(draftData(draft.current));
          return;
        }
        const hit = m.queryRenderedFeatures(e.point, { layers: ["alerts-point", "alerts-fill"].filter((l) => m.getLayer(l)) });
        if (hit.length === 0) cb.current.onMapClick(e.lngLat.lng, e.lngLat.lat);
      });
      m.on("dblclick", (e) => {
        if (!cb.current.drawing) return;
        e.preventDefault();
        finishDraw();
      });
      m.on("error", (e) => {
        const src = (e as unknown as { sourceId?: string }).sourceId;
        if (src === "radar") cb.current.onTileError("Radar tiles failed to load from the API.");
      });
      setLoaded((s) => ({ ...s, [m === a ? "a" : "b"]: true }));
    };
    a.once("style.load", onLoad(a));
    b.once("style.load", onLoad(b));
    a.on("zoom", () => cb.current.onZoom(a.getZoom()));
    a.once("style.load", () => cb.current.onZoom(a.getZoom()));
    const ov = new MapboxOverlay({ interleaved: false, layers: [] });
    a.addControl(ov as unknown as maplibregl.IControl);
    overlay.current = ov;
    return () => {
      a.remove();
      b.remove();
      maps.current = { a: null, b: null };
    };
  }, []);

  function setDraft(v: [number, number][]) {
    draft.current = v;
    for (const m of [maps.current.a, maps.current.b]) (m?.getSource("draft") as GeoJSONSource | undefined)?.setData(draftData(v));
  }

  function finishDraw() {
    const v = draft.current.filter((c, i, arr) => i === 0 || c[0] !== arr[i - 1][0] || c[1] !== arr[i - 1][1]);
    if (v.length < 3) return;
    setDraft([]);
    cb.current.onDrawn({ type: "Polygon", coordinates: [[...v, v[0]]] });
  }

  useEffect(() => {
    const { a, b } = maps.current;
    for (const m of [a, b]) {
      if (!m) continue;
      if (p.drawing) { m.doubleClickZoom.disable(); m.getCanvas().style.cursor = "crosshair"; }
      else { m.doubleClickZoom.enable(); m.getCanvas().style.cursor = ""; }
    }
    if (!p.drawing) { setDraft([]); return; }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") { setDraft([]); cb.current.onDrawCancel(); }
      else if (e.key === "Enter") finishDraw();
      else if (e.key === "Backspace") setDraft(draft.current.slice(0, -1));
      else return;
      e.preventDefault();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [p.drawing, loaded.a]);

  const live = (): MLMap[] => {
    const { a, b } = maps.current;
    return [loaded.a ? a : null, loaded.b ? b : null].filter((m): m is MLMap => m !== null);
  };

  useEffect(() => {
    const { a, b } = maps.current;
    if (loaded.a && a) (a.getSource("radar") as RasterTileSource).setTiles([tileUrl(p.primary.layer, p.primary.key)]);
    const sec = p.secondary ?? p.primary;
    if (loaded.b && b) (b.getSource("radar") as RasterTileSource).setTiles([tileUrl(sec.layer, sec.key)]);
    cb.current.onTileError(null);
  }, [loaded.a, loaded.b, p.primary.layer, p.primary.key, p.secondary?.layer, p.secondary?.key]);

  useEffect(() => {
    for (const m of live()) m.setPaintProperty("radar", "raster-opacity", p.opacity);
  }, [loaded.a, loaded.b, p.opacity]);

  useEffect(() => {
    const fc = { type: "FeatureCollection" as const, features: p.alerts };
    for (const m of live()) {
      (m.getSource("alerts") as GeoJSONSource).setData(fc);
      (m.getSource("alert-points") as GeoJSONSource).setData(centroids(p.alerts));
    }
  }, [loaded.a, loaded.b, p.alerts]);

  useEffect(() => {
    if (!p.zones) return;
    for (const m of live()) (m.getSource("zones") as GeoJSONSource).setData(p.zones);
  }, [loaded.a, loaded.b, p.zones]);

  useEffect(() => {
    for (const m of live()) {
      for (const src of ["alerts", "alert-points"]) {
        if (prevSel.current) m.setFeatureState({ source: src, id: prevSel.current }, { selected: false });
        if (p.selectedId) m.setFeatureState({ source: src, id: p.selectedId }, { selected: true });
      }
    }
    prevSel.current = p.selectedId;
  }, [loaded.a, loaded.b, p.selectedId, p.alerts]);

  useEffect(() => {
    const data: GeoJSON.FeatureCollection = p.analysis ? { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: p.analysis }] } : EMPTY;
    for (const m of live()) (m.getSource("analysis") as GeoJSONSource).setData(data);
    const a = maps.current.a;
    if (p.analysis && a && loaded.a) {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      a.fitBounds(geomBbox(p.analysis) as maplibregl.LngLatBoundsLike, { padding: 80, maxZoom: 14, duration: reduce ? 0 : 700 });
    }
  }, [loaded.a, loaded.b, p.analysis]);

  useEffect(() => {
    const data: GeoJSON.FeatureCollection = p.inspectPoint
      ? { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [p.inspectPoint.lon, p.inspectPoint.lat] } }] }
      : EMPTY;
    for (const m of live()) (m.getSource("inspect") as GeoJSONSource).setData(data);
  }, [loaded.a, loaded.b, p.inspectPoint]);

  useEffect(() => {
    const a = maps.current.a;
    if (!ready || !a || !p.focus) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    a.fitBounds(p.focus.bbox as maplibregl.LngLatBoundsLike, { padding: 160, maxZoom: 13.5, duration: reduce ? 0 : 900 });
  }, [ready, p.focus]);

  useEffect(() => {
    const { a, b } = maps.current;
    if (!a || !b) return;
    requestAnimationFrame(() => { a.resize(); b.resize(); });
  }, [p.secondary !== null]);

  useEffect(() => { setSeam(50); }, [p.swipe.resetKey, p.swipe.orientation]);

  useEffect(() => {
    for (const m of live()) {
      for (const id of ["alerts-fill", "alerts-line", "alerts-point"]) if (m.getLayer(id)) m.setLayoutProperty(id, "visibility", p.showAlerts ? "visible" : "none");
    }
  }, [loaded.a, loaded.b, p.showAlerts]);

  useEffect(() => {
    const a = maps.current.a;
    if (!a || !loaded.a) return;
    const sc = p.scenario;
    const src = a.getSource("scenario") as ImageSource | undefined;
    if (!sc) {
      for (const id of ["scenario-img", "scenario-hatch"]) if (a.getLayer(id)) a.removeLayer(id);
      for (const id of ["scenario", "scenario-area"]) if (a.getSource(id)) a.removeSource(id);
      return;
    }
    const coords = sc.corners as [[number, number], [number, number], [number, number], [number, number]];
    if (src) src.updateImage({ url: sc.url, coordinates: coords });
    else {
      a.addSource("scenario", { type: "image", url: sc.url, coordinates: coords });
      a.addLayer({ id: "scenario-img", type: "raster", source: "scenario", paint: { "raster-opacity": 0.92, "raster-fade-duration": 250, "raster-resampling": "nearest" } }, "zones-line");
      a.addSource("scenario-area", { type: "geojson", data: { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[...coords, coords[0]]] } } });
      a.addLayer({ id: "scenario-hatch", type: "fill", source: "scenario-area", paint: { "fill-pattern": "hatch", "fill-opacity": 0.55 } }, "zones-line");
    }
    a.setLayoutProperty("scenario-hatch", "visibility", sc.hatch ? "visible" : "none");
  }, [loaded.a, p.scenario?.url, p.scenario?.hatch]);

  useEffect(() => {
    const a = maps.current.a;
    const ov = overlay.current;
    if (!a || !ov || !loaded.a) return;
    const layers = [];
    if (p.threeD && p.columns) {
      layers.push(new ColumnLayer<[number, number, number]>({
        id: "scenario-columns", data: p.columns.points, diskResolution: 4, angle: 45,
        radius: p.columns.cellM * 0.5, extruded: true, elevationScale: 1,
        getPosition: (d) => [d[0], d[1]], getElevation: (d) => d[2] * 2500,
        getFillColor: (d) => [...bupu(d[2]), 235] as [number, number, number, number],
        material: { ambient: 0.6, diffuse: 0.5, shininess: 8 }, pickable: false,
      }));
    }
    if (p.threeD && p.showAlerts) {
      layers.push(new ColumnLayer<AlertFeature>({
        id: "alert-columns", data: p.alerts, diskResolution: 12, radius: 90, extruded: true,
        getPosition: (d) => [d.properties.lon, d.properties.lat], getElevation: (d) => Math.abs(d.properties.hv_drop_db) * 900,
        getFillColor: [17, 17, 17, 255], getLineColor: [255, 255, 255, 255], pickable: true,
        onClick: (info) => { if (info.object) cb.current.onSelect(info.object.properties.id); },
      }));
    }
    ov.setProps({ layers });
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (p.threeD) { a.dragRotate.enable(); a.easeTo({ pitch: 55, bearing: -18, duration: reduce ? 0 : 900 }); }
    else { a.easeTo({ pitch: 0, bearing: 0, duration: reduce ? 0 : 600 }); a.dragRotate.disable(); }
  }, [loaded.a, p.threeD, p.columns, p.alerts, p.showAlerts]);

  const comparing = p.secondary !== null;
  const vertical = p.swipe.orientation === "vertical";

  function onSeamKey(e: React.KeyboardEvent) {
    const step = e.shiftKey ? 10 : 2;
    if (e.key === "ArrowLeft" || e.key === "ArrowUp") setSeam((s) => Math.max(0, s - step));
    else if (e.key === "ArrowRight" || e.key === "ArrowDown") setSeam((s) => Math.min(100, s + step));
    else if (e.key === "Home") setSeam(0);
    else if (e.key === "End") setSeam(100);
    else return;
    e.preventDefault();
  }

  function onSeamDrag(e: React.PointerEvent) {
    const el = wrap.current;
    if (!el) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const v = vertical ? (ev.clientX - r.left) / r.width : (ev.clientY - r.top) / r.height;
      setSeam(Math.min(100, Math.max(0, v * 100)));
    };
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up); };
    window.addEventListener("pointercancel", up);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  return (
    <div className="map-wrap" ref={wrap}>
      <div ref={aRef} className="map-canvas" aria-label="Radar map" role="region" />
      <div
        ref={bRef}
        className="map-canvas map-after"
        style={{ clipPath: comparing ? (vertical ? `inset(0 0 0 ${seam}%)` : `inset(${seam}% 0 0 0)`) : "inset(0 0 0 100%)", pointerEvents: comparing ? "auto" : "none" }}
        aria-hidden={!comparing}
      />
      {comparing && p.seamLabels && (
        <div className={`seam ${vertical ? "seam-v" : "seam-h"}`} style={vertical ? { left: `${seam}%` } : { top: `${seam}%` }}>
          <span className="seam-tag seam-left num">{shortDate(p.seamLabels[0])}</span>
          <div
            className="seam-handle"
            role="slider"
            tabIndex={0}
            aria-label="Before and after divider"
            aria-orientation={vertical ? "horizontal" : "vertical"}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(seam)}
            aria-valuetext={`${Math.round(seam)}% of the map shows ${p.seamLabels[0]}`}
            onKeyDown={onSeamKey}
            onPointerDown={onSeamDrag}
          />
          <span className="seam-tag seam-right num">{shortDate(p.seamLabels[1])}</span>
        </div>
      )}
      {!ready && <div className="map-loading" role="status">Loading map…</div>}
      {p.drawing && (
        <div className="draw-help" role="status">
          Click to add corners. Double-click or Enter to finish, Backspace to undo, Escape to cancel.
          <button className="btn-primary" onClick={finishDraw}>Finish</button>
        </div>
      )}
    </div>
  );
}
