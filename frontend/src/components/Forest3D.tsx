import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import maplibregl, { type Map as MLMap, type GeoJSONSource } from "maplibre-gl";
import { MapboxOverlay } from "@deck.gl/mapbox";
import { ColumnLayer } from "@deck.gl/layers";
import { Plane, Trees } from "lucide-react";
import { errorText, getJSON, tileUrl, type Acquisition, type ZoneCollection } from "../api";
import { fmt, shortDate } from "../levels";
import { SOURCES } from "../mapstyle";
import { useZoneName } from "./AlertPanel";
import { Module } from "./Module";
import { TIME_DEFAULT, TimeControls, extent, TimeLegend, TimePicked, timeLayers, useTimeScene, type FutureLayer, type TimeCell, type TimeState } from "./Time3D";

type Cell = [number, number, number, number | null, number, number];
type Scene = {
  zone: string; name: string; cell_m: number; bbox: [number, number, number, number]; points: Cell[];
  stats: {
    forest: { cells: number; km2: number; mean_height_m: number | null; p90_height_m: number | null };
    mangrove: { cells: number; km2: number; mean_height_m: number | null; p90_height_m: number | null };
    persistent_cells: number; recent_cells: number; alerts: number; alert_ha: number; elevation_m: { min: number; max: number } | null;
  };
};

const FOREST_RAMP: [number, number, number][] = [[199, 225, 168], [120, 180, 100], [46, 125, 50], [11, 85, 36], [5, 55, 22]];
const MANGROVE_RAMP: [number, number, number][] = [[190, 235, 222], [110, 205, 180], [63, 191, 159], [24, 128, 108], [10, 80, 70]];
const CHANGE_PERSIST: [number, number, number] = [230, 0, 18];
const CHANGE_RECENT: [number, number, number] = [240, 162, 2];

function ramp(r: [number, number, number][], h: number, max = 35): [number, number, number] {
  const t = Math.min(1, Math.max(0, h / max)) * (r.length - 1);
  const i = Math.min(r.length - 2, Math.floor(t));
  const f = t - i;
  return [0, 1, 2].map((k) => Math.round(r[i][k] + (r[i + 1][k] - r[i][k]) * f)) as [number, number, number];
}

export function webgl2Available(): boolean {
  try { return !!document.createElement("canvas").getContext("webgl2"); } catch { return false; }
}

export default function Forest3D({ zones, acquisitions, future }: { zones: ZoneCollection | null; acquisitions: Acquisition[]; future?: FutureLayer | null }) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<"canopy" | "time">(() => (window.location.hash.includes("mode=time") ? "time" : "canopy"));
  const [tst, setTst] = useState<TimeState>(() => ({ ...TIME_DEFAULT, future: !!future && window.location.hash.includes("mode=time") }));
  const [tpicked, setTpicked] = useState<TimeCell | null>(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const zoneName = useZoneName(zones);
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MLMap | null>(null);
  const overlay = useRef<MapboxOverlay | null>(null);
  const [ready, setReady] = useState(false);
  const [zone, setZone] = useState("mondah");
  const [scene, setScene] = useState<{ loading: boolean; error: string | null; data: Scene | null }>({ loading: true, error: null, data: null });
  const [vscale, setVscale] = useState(5);
  const [terrainX, setTerrainX] = useState(2);
  const dates = acquisitions.map((a) => a.date);
  const [dateIdx, setDateIdx] = useState(Math.max(0, dates.length - 1));
  const [show, setShow] = useState({ forest: true, mangrove: true, change: true, radar: false });
  const [picked, setPicked] = useState<Cell | null>(null);
  const supported = useMemo(webgl2Available, []);
  const ts = useTimeScene(zone, mode === "time");
  useEffect(() => { setTpicked(null); }, [zone, mode]);
  useEffect(() => {
    const m = map.current, d = ts.data;
    if (!m || !d || mode !== "time") return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const b = extent(d);
    m.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: { top: 220, bottom: 40, left: 380, right: 80 }, pitch: 55, bearing: -20, duration: reduce ? 0 : 1500 });
  }, [ts.data, mode]);

  useEffect(() => {
    if (!supported || !el.current) return;
    const m = new maplibregl.Map({
      container: el.current,
      style: {
        version: 8,
        glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
        sources: {
          sat: { type: "raster", tileSize: 256, maxzoom: 15, attribution: SOURCES.satellite.attribution, tiles: ["https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2023_3857/default/g/{z}/{y}/{x}.jpg"] },
          dem: { type: "raster-dem", encoding: "terrarium", tileSize: 256, maxzoom: 13, attribution: SOURCES.terrain.attribution, tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"] },
          radar: { type: "raster", tileSize: 256, minzoom: 7, maxzoom: 16, bounds: [9.2, 0.1, 9.8, 0.8], tiles: [tileUrl("hv", dates[dates.length - 1] ?? "2026-10-30")], attribution: SOURCES.nisar },
          zones: { type: "geojson", data: zones ?? { type: "FeatureCollection", features: [] } },
        },
        layers: [
          { id: "sat", type: "raster", source: "sat" },
          { id: "radar", type: "raster", source: "radar", layout: { visibility: "none" }, paint: { "raster-opacity": 0.75 } },
          { id: "zones", type: "line", source: "zones", paint: { "line-color": "#ffffff", "line-width": 1.5, "line-dasharray": [3, 2] } },
        ],
      },
      center: [9.36, 0.575], zoom: 11.4, pitch: 62, bearing: -25, maxPitch: 80, attributionControl: false,
    });
    m.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
    m.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");
    m.on("style.load", () => {
      m.setTerrain({ source: "dem", exaggeration: terrainX });
      try { (m as unknown as { setSky: (s: unknown) => void }).setSky({ "sky-color": "#a9c6dc", "horizon-color": "#e9eff2", "fog-color": "#e9eff2", "sky-horizon-blend": 0.5, "horizon-fog-blend": 0.5, "fog-ground-blend": 0.3 }); } catch { /* sky optional */ }
      setReady(true);
    });
    const ov = new MapboxOverlay({ interleaved: false, layers: [] });
    m.addControl(ov as unknown as maplibregl.IControl);
    map.current = m;
    overlay.current = ov;
    return () => {
      ov.finalize();
      m.remove();
      map.current = null;
      overlay.current = null;
    };
  }, [supported]);

  useEffect(() => {
    const ac = new AbortController();
    setScene((s) => ({ ...s, loading: true, error: null }));
    setPicked(null);
    getJSON<Scene>(`/api/forest3d?zone=${zone}`, ac.signal)
      .then((d) => {
        setScene({ loading: false, error: null, data: d });
        const m = map.current;
        if (m && modeRef.current === "canopy") {
          const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
          m.fitBounds([[d.bbox[0], d.bbox[1]], [d.bbox[2], d.bbox[3]]], { padding: 40, pitch: 60, bearing: -25, duration: reduce ? 0 : 1800 });
        }
      })
      .catch((e) => { if (e.name !== "AbortError") setScene({ loading: false, error: errorText(e, t), data: null }); });
    return () => ac.abort();
  }, [zone, t]);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    m.setTerrain({ source: "dem", exaggeration: terrainX });
  }, [terrainX, ready]);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    m.setLayoutProperty("radar", "visibility", show.radar ? "visible" : "none");
    const src = m.getSource("radar") as maplibregl.RasterTileSource | undefined;
    if (src && dates[dateIdx]) src.setTiles([tileUrl("hv", dates[dateIdx])]);
    if (zones) (m.getSource("zones") as GeoJSONSource | undefined)?.setData(zones);
  }, [show.radar, dateIdx, ready, zones]);

  useEffect(() => {
    const ov = overlay.current;
    if (ov && mode === "time") {
      ov.setProps({ layers: ts.data ? timeLayers(ts.data, tst, terrainX, {
        date: (i) => `${shortDate(ts.data!.dates[i])} · ${t("t3d.acq", { n: i + 1 })}`,
        future: t("t3d.futurePlane"),
        period: (p) => t("t3d.periodName", { a: shortDate(ts.data!.dates[Number(p[0]) - 1]), b: shortDate(ts.data!.dates[Number(p[1]) - 1]) }),
      }, future ?? null, setTpicked) : [] });
      return;
    }
    const d = scene.data;
    if (!ov || !d) return;
    const stage = dateIdx;
    const visibleChange = (c: Cell) => (c[5] === 1 && stage >= 1) || (c[5] === 2 && stage >= 2);
    const data = d.points.filter((c) => {
      if (show.change && c[5] && visibleChange(c)) return true;
      if (c[4] === 1) return show.forest;
      if (c[4] === 2) return show.mangrove;
      return false;
    });
    const layer = new ColumnLayer<Cell>({
      id: "canopy", data, diskResolution: 4, angle: 45, radius: d.cell_m * 0.5 * 0.92, extruded: true, pickable: true,
      getPosition: (c) => [c[0], c[1], c[2] * terrainX],
      getElevation: (c) => (show.change && c[5] && visibleChange(c) ? 3 : (c[3] ?? 0) * vscale),
      getFillColor: (c) => {
        if (show.change && c[5] && visibleChange(c)) return [...(c[5] === 1 ? CHANGE_PERSIST : CHANGE_RECENT), 255] as [number, number, number, number];
        return [...ramp(c[4] === 2 ? MANGROVE_RAMP : FOREST_RAMP, c[3] ?? 0), 235] as [number, number, number, number];
      },
      material: { ambient: 0.55, diffuse: 0.6, shininess: 12 },
      updateTriggers: { getElevation: [vscale, show.change, stage], getFillColor: [show.change, stage], getPosition: [terrainX] },
      onClick: (info) => setPicked(info.object ?? null),
    });
    ov.setProps({ layers: [layer] });
  }, [scene.data, vscale, terrainX, show, dateIdx, mode, ts.data, tst, future, t]);

  function camera(kind: "aerial" | "close") {
    const m = map.current;
    const d = scene.data;
    if (!m || !d) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (kind === "aerial") m.fitBounds([[d.bbox[0], d.bbox[1]], [d.bbox[2], d.bbox[3]]], { padding: 40, pitch: 45, bearing: 0, duration: reduce ? 0 : 1500 });
    else m.flyTo({ center: m.getCenter(), zoom: Math.max(m.getZoom(), 14.2), pitch: 72, bearing: m.getBearing() + 30, duration: reduce ? 0 : 1800 });
  }

  if (!supported) {
    return <main className="dash"><div className="state-error" role="alert"><p>{t("f3d.noWebgl")}</p><a href="#/map">{t("f3d.back2d")}</a></div></main>;
  }

  const s = scene.data?.stats;
  const zoneOptions = ["mondah", "akanda", "pongara", "libreville-fringe", "libreville", "study-area"];
  return (
    <main className="forest3d">
      <div ref={el} className="f3d-canvas" role="region" aria-label={t("f3d.aria")} />
      <aside className="f3d-panel">
        <Module title={t("f3d.title")} id="f3d">
          <label className="f3d-row"><span>{t("f3d.zone")}</span>
            <select value={zone} onChange={(e) => setZone(e.target.value)}>
              {zoneOptions.map((z) => <option key={z} value={z}>{z === "study-area" ? t("dash.whole") : zoneName(z)}</option>)}
            </select>
          </label>
          <div className="icon-row f3d-cams">
            <button className="tool" onClick={() => camera("aerial")}><Plane size={14} strokeWidth={1.5} />{t("f3d.aerial")}</button>
            <button className="tool" onClick={() => camera("close")}><Trees size={14} strokeWidth={1.5} />{t("f3d.close")}</button>
          </div>
          <div className="seg f3d-mode" role="radiogroup" aria-label={t("t3d.mode")}>
            <button role="radio" aria-checked={mode === "canopy"} className={mode === "canopy" ? "is-on" : ""} onClick={() => setMode("canopy")}>{t("t3d.canopyMode")}</button>
            <button role="radio" aria-checked={mode === "time"} className={mode === "time" ? "is-on" : ""} onClick={() => setMode("time")}>{t("t3d.timeMode")}</button>
          </div>
          {mode === "time" && (
            <>
              {ts.loading && <p className="empty" role="status">{t("f3d.loading")}</p>}
              {ts.error && <p className="flag" role="alert">{ts.error}</p>}
              <TimeControls d={ts.data} st={tst} onSt={setTst} hasFuture={!!future} futureLabel={t("t3d.futureToggle")} />
              {tpicked && ts.data && <TimePicked c={tpicked} d={ts.data} />}
              <label className="slider"><span>{t("f3d.terrain")}</span>
                <input type="range" min={1} max={5} step={0.5} value={terrainX} onChange={(e) => setTerrainX(Number(e.target.value))} />
                <output className="num">× {fmt(terrainX, 1)}</output>
              </label>
            </>
          )}
          {mode === "canopy" && <>
          <label className="slider"><span>{t("f3d.date")}</span>
            <input type="range" min={0} max={Math.max(0, dates.length - 1)} step={1} value={dateIdx} onChange={(e) => setDateIdx(Number(e.target.value))} aria-valuetext={dates[dateIdx] ? shortDate(dates[dateIdx]) : ""} />
            <output className="num">{dates[dateIdx] ? shortDate(dates[dateIdx]) : ""}</output>
          </label>
          <p className="hint">{dateIdx === 0 ? t("f3d.stage0") : dateIdx === 1 ? t("f3d.stage1") : t("f3d.stage2")}</p>
          <label className="slider"><span>{t("f3d.vscale")}</span>
            <input type="range" min={1} max={10} step={0.5} value={vscale} onChange={(e) => setVscale(Number(e.target.value))} />
            <output className="num">× {fmt(vscale, 1)}</output>
          </label>
          <label className="slider"><span>{t("f3d.terrain")}</span>
            <input type="range" min={1} max={5} step={0.5} value={terrainX} onChange={(e) => setTerrainX(Number(e.target.value))} />
            <output className="num">× {fmt(terrainX, 1)}</output>
          </label>
          <div className="toggles">
            {(["forest", "mangrove", "change", "radar"] as const).map((k) => (
              <label key={k} className="switch"><input type="checkbox" checked={show[k]} onChange={(e) => setShow({ ...show, [k]: e.target.checked })} /><span>{t(`f3d.show.${k}`)}</span></label>
            ))}
          </div>
          {scene.loading && <p className="empty" role="status">{t("f3d.loading")}</p>}
          {scene.error && <p className="flag" role="alert">{scene.error}</p>}
          {s && (
            <dl className="facts num">
              <dt>{t("f3d.forest")}</dt><dd>{fmt(s.forest.km2, 1)} km²</dd>
              <dt>{t("f3d.forestH")}</dt><dd>{s.forest.mean_height_m !== null ? `${fmt(s.forest.mean_height_m, 1)} / ${fmt(s.forest.p90_height_m ?? 0, 1)} m` : t("common.noData")}</dd>
              <dt>{t("f3d.mangrove")}</dt><dd>{fmt(s.mangrove.km2, 1)} km²</dd>
              <dt>{t("f3d.mangroveH")}</dt><dd>{s.mangrove.mean_height_m !== null ? `${fmt(s.mangrove.mean_height_m, 1)} / ${fmt(s.mangrove.p90_height_m ?? 0, 1)} m` : t("common.noData")}</dd>
              <dt>{t("f3d.changeCells")}</dt><dd>{s.persistent_cells} / {s.recent_cells}</dd>
              <dt>{t("f3d.alerts")}</dt><dd>{s.alerts} · {fmt(s.alert_ha, 1)} ha</dd>
              {s.elevation_m && <><dt>{t("f3d.elevation")}</dt><dd>{fmt(s.elevation_m.min, 0)} – {fmt(s.elevation_m.max, 0)} m</dd></>}
              <dt>{t("f3d.cell")}</dt><dd>{fmt(scene.data!.cell_m, 0)} m</dd>
            </dl>
          )}
          {picked && (
            <div className="pcard">
              <p className="pcard-head"><span className="pcard-side">{t("f3d.picked")}</span></p>
              <dl className="facts num">
                <dt>{t("f3d.class")}</dt><dd>{picked[4] === 2 ? t("landcover.mangrove") : picked[4] === 1 ? t("landcover.forest") : t("alertType.other")}</dd>
                <dt>{t("f3d.canopy")}</dt><dd>{picked[3] !== null ? `${fmt(picked[3], 1)} m` : t("common.noData")}</dd>
                <dt>{t("f3d.ground")}</dt><dd>{fmt(picked[2], 0)} m</dd>
                <dt>{t("f3d.changeLbl")}</dt><dd>{picked[5] === 1 ? t("changeClass.persistent") : picked[5] === 2 ? t("changeClass.recent") : t("changeClass.no_change")}</dd>
                <dt>{t("detail.location")}</dt><dd>{fmt(picked[1], 5)}° N, {fmt(picked[0], 5)}° E</dd>
              </dl>
            </div>
          )}
          </>}
        </Module>
        <section className="maplegend f3d-legend" aria-label={t("legend.aria")}>
          {mode === "time" ? <TimeLegend compare={!!tst.compare} hasFuture={!!future && tst.future} /> : <>
          <p className="ml-title">{t("f3d.legendTitle")}</p>
          <div className="ml-ramp"><span className="ml-bar" style={{ background: `linear-gradient(90deg, ${FOREST_RAMP.map((c) => `rgb(${c})`).join(",")})` }} /><span className="num">{t("f3d.legendForest")}</span></div>
          <div className="ml-ramp"><span className="ml-bar" style={{ background: `linear-gradient(90deg, ${MANGROVE_RAMP.map((c) => `rgb(${c})`).join(",")})` }} /><span className="num">{t("f3d.legendMangrove")}</span></div>
          <div className="ml-row"><span className="ml-key ml-multi" aria-hidden="true"><i style={{ background: "rgb(230,0,18)" }} /><i style={{ background: "rgb(240,162,2)" }} /></span><span>{t("f3d.legendChange")}</span></div>
          <p className="ml-note f3d-note">{t("f3d.caveat", { v: fmt(vscale, 1), tx: fmt(terrainX, 1) })}</p>
          </>}
          <p className="hint">{t("f3d.sources")}</p>
        </section>
      </aside>
    </main>
  );
}
