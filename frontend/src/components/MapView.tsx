import { useEffect, useRef, useState } from "react";
import maplibregl, { type Map as MLMap, type RasterTileSource, type GeoJSONSource, type StyleSpecification } from "maplibre-gl";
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
};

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
      m.on("click", (e) => cb.current.onCursor({ lon: e.lngLat.lng, lat: e.lngLat.lat }));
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
    return () => {
      a.remove();
      b.remove();
      maps.current = { a: null, b: null };
    };
  }, []);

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

  const comparing = p.secondary !== null;

  function onSeamKey(e: React.KeyboardEvent) {
    const step = e.shiftKey ? 10 : 2;
    if (e.key === "ArrowLeft") setSeam((s) => Math.max(0, s - step));
    else if (e.key === "ArrowRight") setSeam((s) => Math.min(100, s + step));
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
      setSeam(Math.min(100, Math.max(0, ((ev.clientX - r.left) / r.width) * 100)));
    };
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  return (
    <div className="map-wrap" ref={wrap}>
      <div ref={aRef} className="map-canvas" aria-label="Radar map" role="region" />
      <div
        ref={bRef}
        className="map-canvas map-after"
        style={{ clipPath: comparing ? `inset(0 0 0 ${seam}%)` : "inset(0 0 0 100%)", pointerEvents: comparing ? "auto" : "none" }}
        aria-hidden={!comparing}
      />
      {comparing && p.seamLabels && (
        <div className="seam" style={{ left: `${seam}%` }}>
          <span className="seam-tag seam-left num">{shortDate(p.seamLabels[0])}</span>
          <div
            className="seam-handle"
            role="slider"
            tabIndex={0}
            aria-label="Before and after divider"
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
    </div>
  );
}
