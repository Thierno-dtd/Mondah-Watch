import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import { ApiError, getJSON, type AlertFeature, type Meta, type ZoneCollection } from "./api";
import { MapView, type RadarView } from "./components/MapView";
import { LayerPanel } from "./components/LayerPanel";
import { AlertDetail, AlertPanel, type Filters, type SortKey } from "./components/AlertPanel";
import { Dashboard } from "./components/Dashboard";
import { AreaPanel, PointPanel, type AreaResult, type PointResult } from "./components/Inspect";
import { kml as kmlToGeoJSON } from "@tmcw/togeojson";
import { PAGES, Page, type PageKey } from "./components/Pages";
import { ContextPanel, loadContext, saveContext } from "./components/ContextPanel";
import { CONTEXT_DEFAULT, type Context } from "./mapstyle";
import { Pipeline } from "./components/Pipeline";
import { CurrentPanel, HistoricalPanel, MapLegend, ModeBar, SCENARIO_DEFAULT, ScenarioPanel, TimeStrip, scenarioQuery, type Mode, type ScenarioMeta, type ScenarioState } from "./components/Explorer";
import { Columns2, Expand, Rows2, Shrink, RotateCcw } from "lucide-react";
import { PenLine, Upload } from "lucide-react";
import { fmt, shortDate } from "./levels";
import { useTranslation } from "react-i18next";
import { LanguageSwitch } from "./components/LanguageSwitch";
import { errorText } from "./api";
import { VIEW3D_DEFAULT, View3DControls, type View3D } from "./components/View3DControls";
import { Box } from "lucide-react";
import "./app.css";

type Inspector = "alert" | "point" | "area";
type Req<T> = { loading: boolean; error: string | null; data: T | null };
const IDLE = { loading: false, error: null, data: null };

function toGeometry(gj: GeoJSON.GeoJSON): GeoJSON.Geometry | null {
  if (gj.type === "FeatureCollection") {
    const gs = gj.features.map((f) => f.geometry).filter((g): g is GeoJSON.Geometry => !!g && (g.type === "Polygon" || g.type === "MultiPolygon"));
    return gs.length ? { type: "GeometryCollection", geometries: gs } : null;
  }
  if (gj.type === "Feature") return gj.geometry;
  return gj as GeoJSON.Geometry;
}

const Forest3D = lazy(() => import("./components/Forest3D"));

type View = "map" | "dashboard" | "pipeline" | "forest3d" | PageKey;

function viewFromHash(): View {
  const h = window.location.hash;
  if (h.startsWith("#/dashboard")) return "dashboard";
  if (h.startsWith("#/pipeline")) return "pipeline";
  if (h.startsWith("#/forest3d")) return "forest3d";
  const p = PAGES.find((x) => h.startsWith(`#/${x.key}`));
  return p ? p.key : "map";
}

type Load<T> = { state: "loading" } | { state: "error"; message: string } | { state: "ok"; data: T };

function featureBbox(f: AlertFeature): [number, number, number, number] {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
  for (const poly of polys) for (const [x, y] of poly[0]) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return [x0, y0, x1, y1];
}

export default function App() {
  const { t } = useTranslation();
  const coarse = useMemo(() => window.matchMedia("(pointer: coarse)").matches, []);
  const [meta, setMeta] = useState<Load<Meta>>({ state: "loading" });
  const [alerts, setAlerts] = useState<AlertFeature[]>([]);
  const [alertsLoading, setAlertsLoading] = useState(true);
  const [zones, setZones] = useState<ZoneCollection | null>(null);
  const [alertsError, setAlertsError] = useState<string | null>(null);
  const [zonesError, setZonesError] = useState(false);
  const [reload, setReload] = useState(0);

  const [layer, setLayer] = useState("hv");
  const [date, setDate] = useState("");
  const [pair, setPair] = useState("13");
  const [opacity, setOpacity] = useState(0.9);
  const [playing, setPlaying] = useState(false);
  const [compareOn, setCompareOn] = useState(false);
  const [before, setBefore] = useState("");
  const [after, setAfter] = useState("");
  const [sort, setSort] = useState<SortKey>("confidence");
  const [filters, setFilters] = useState<Filters>({ zone: "all", levels: { high: true, medium: true, low: true } });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ id: string; bbox: [number, number, number, number] } | null>(null);
  const [cursor, setCursor] = useState<{ lon: number; lat: number } | null>(null);
  const [zoom, setZoom] = useState(0);
  const [tileError, setTileError] = useState<string | null>(null);
  const [view, setView] = useState<View>(viewFromHash());
  const [inspector, setInspector] = useState<Inspector>("alert");
  const [drawing, setDrawing] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [pointAt, setPointAt] = useState<{ lon: number; lat: number } | null>(null);
  const [pointReq, setPointReq] = useState<Req<PointResult>>(IDLE);
  const [areaReq, setAreaReq] = useState<Req<AreaResult>>(IDLE);
  const [areaName, setAreaName] = useState("");
  const [areaGeom, setAreaGeom] = useState<GeoJSON.Geometry | null>(null);
  const [mode, setMode] = useState<Mode>("current");
  const [ctx, setCtx] = useState<Context>(() => loadContext(CONTEXT_DEFAULT));
  useEffect(() => { saveContext(ctx); }, [ctx]);
  const [swipeDir, setSwipeDir] = useState<"vertical" | "horizontal">("vertical");
  const [swipeReset, setSwipeReset] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [scn, setScn] = useState<ScenarioState>(SCENARIO_DEFAULT);
  const [scnMeta, setScnMeta] = useState<ScenarioMeta | null>(null);
  const [view3d, setView3d] = useState<View3D>(VIEW3D_DEFAULT);
  const [buildings3d, setBuildings3d] = useState<GeoJSON.FeatureCollection | null>(null);
  const [buildingsError, setBuildingsError] = useState(false);
  const [terrainError, setTerrainError] = useState(false);
  useEffect(() => {
    if (!view3d.on || buildings3d || buildingsError) return;
    getJSON<GeoJSON.FeatureCollection>("/api/buildings").then(setBuildings3d).catch(() => setBuildingsError(true));
  }, [view3d.on, buildings3d, buildingsError]);
  const [columns, setColumns] = useState<{ points: [number, number, number][]; cellM: number } | null>(null);

  useEffect(() => {
    const onFs = () => setFullscreen(document.fullscreenElement !== null);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  useEffect(() => {
    if (mode !== "future" || scnMeta) return;
    getJSON<ScenarioMeta>("/api/scenario/meta").then(setScnMeta).catch((e) => setScnMeta({ available: false, reason: errorText(e, t) }));
  }, [mode, scnMeta]);

  useEffect(() => {
    if (mode !== "future" || !scn.threeD || !scnMeta?.available) { setColumns(null); return; }
    const ac = new AbortController();
    getJSON<{ points: [number, number, number][]; cell_m: number }>(`/api/scenario/grid?${scenarioQuery(scn)}`, ac.signal)
      .then((g) => setColumns({ points: g.points, cellM: g.cell_m })).catch(() => setColumns(null));
    return () => ac.abort();
  }, [mode, scn.threeD, scn.horizon, scn.intensity, scn.spread, scnMeta?.available]);

  useEffect(() => {
    const onHash = () => setView(viewFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const inspectPoint = useCallback((lon: number, lat: number) => {
    setPointAt({ lon, lat });
    setInspector("point");
    setPointReq({ loading: true, error: null, data: null });
    getJSON<PointResult>(`/api/point?lon=${lon.toFixed(6)}&lat=${lat.toFixed(6)}`)
      .then((d) => setPointReq({ loading: false, error: null, data: d }))
      .catch((e) => setPointReq({ loading: false, error: errorText(e, t), data: null }));
  }, []);

  const analyse = useCallback((gj: GeoJSON.GeoJSON, name: string) => {
    setInspector("area");
    setAreaName(name);
    setAreaGeom(toGeometry(gj));
    setAreaReq({ loading: true, error: null, data: null });
    fetch("/api/analyze", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(gj) })
      .then(async (r) => {
        const body = await r.json().catch(() => null);
        if (!body) throw new ApiError("/api/analyze", null, "unreachable");
        if (!r.ok) throw new ApiError("/api/analyze", r.status, body.code ?? "status", body.error);
        setAreaReq({ loading: false, error: null, data: body as AreaResult });
      })
      .catch((e) => setAreaReq({ loading: false, error: errorText(e, t), data: null }));
  }, [t]);

  const readFile = useCallback(async (file: File) => {
    const name = file.name.toLowerCase();
    try {
      const text = await file.text();
      let gj: GeoJSON.GeoJSON;
      if (name.endsWith(".kml")) {
        gj = kmlToGeoJSON(new DOMParser().parseFromString(text, "text/xml")) as GeoJSON.GeoJSON;
      } else if (name.endsWith(".geojson") || name.endsWith(".json")) {
        gj = JSON.parse(text);
      } else {
        throw new Error(t("errors.fileType"));
      }
      analyse(gj, file.name);
    } catch (e) {
      setInspector("area");
      setAreaName(file.name);
      setAreaGeom(null);
      setAreaReq({ loading: false, error: e instanceof SyntaxError ? t("errors.badJson") : (e as Error).message, data: null });
    }
  }, [analyse, t]);

  useEffect(() => {
    const ac = new AbortController();
    setMeta({ state: "loading" });
    getJSON<Meta>("/api/meta", ac.signal)
      .then((m) => {
        setMeta({ state: "ok", data: m });
        const ds = m.acquisitions.map((a) => a.date);
        setDate(ds[0] ?? "");
        setBefore(ds[0] ?? "");
        setAfter(ds[ds.length - 1] ?? "");
      })
      .catch((e) => { if (e.name !== "AbortError") setMeta({ state: "error", message: errorText(e, t) }); });
    setAlertsLoading(true);
    setAlertsError(null);
    setZonesError(false);
    getJSON<{ features: AlertFeature[] }>("/api/alerts", ac.signal)
      .then((fc) => setAlerts(fc.features))
      .catch((e) => { if (e.name !== "AbortError") { setAlerts([]); setAlertsError(errorText(e, t)); } })
      .finally(() => setAlertsLoading(false));
    getJSON<ZoneCollection>("/api/zones", ac.signal).then(setZones).catch((e) => { if (e.name !== "AbortError") { setZones(null); setZonesError(true); } });
    return () => ac.abort();
  }, [reload]);

  const m = meta.state === "ok" ? meta.data : null;
  const latest = m?.acquisitions[m.acquisitions.length - 1]?.date ?? "";
  useEffect(() => { setCompareOn(mode === "historical"); setPlaying(false); }, [mode]);
  useEffect(() => { if (mode === "historical" && m && m.layers[layer]?.kind !== "date") setLayer("hv"); }, [mode, layer, m]);
  const spec = m?.layers[layer];
  const dateLayer = spec?.kind === "date";
  const dates = m?.acquisitions.map((a) => a.date) ?? [];

  useEffect(() => {
    if (!playing || !dateLayer || dates.length === 0) return;
    const t = window.setInterval(() => {
      setDate((d) => dates[(dates.indexOf(d) + 1) % dates.length]);
    }, 1400);
    return () => window.clearInterval(t);
  }, [playing, dateLayer, dates.join()]);

  useEffect(() => { if (!dateLayer) setPlaying(false); }, [dateLayer]);

  const primary: RadarView = useMemo(() => {
    if (!spec) return { layer: "hv", key: date || "2026-07-02" };
    if (spec.kind === "pair") return { layer, key: pair };
    if (spec.kind === "static") return { layer, key: "all" };
    if (mode === "historical") return { layer, key: before };
    if (mode === "current" || mode === "future") return { layer, key: latest || date };
    return { layer, key: date };
  }, [spec, layer, pair, date, before, mode, latest]);

  const secondary: RadarView | null = mode === "historical" && dateLayer ? { layer, key: after } : mode === "future" ? primary : null;
  const scenarioOverlay = mode === "future" && scnMeta?.available && scnMeta.corners
    ? { url: `${window.location.origin}/api/scenario/image.png?${scenarioQuery(scn)}&hatch=${scn.hatch ? 1 : 0}&view=${scn.view}`, corners: scnMeta.corners, hatch: false } : null;
  const modeLabel = mode === "future"
    ? t("mode.futureLabel", { horizon: t(`horizon.${scn.horizon}`), date: shortDate(latest) })
    : mode === "historical" ? `${shortDate(before)} | ${shortDate(after)}` : t("mode.currentLabel", { date: shortDate(latest) });

  function toggleFullscreen() {
    const el = document.querySelector(".map-area") as HTMLElement | null;
    if (!document.fullscreenElement) el?.requestFullscreen?.(); else document.exitFullscreen?.();
  }

  const byId = useMemo(() => new Map(alerts.map((a) => [a.properties.id, a])), [alerts]);
  const selected = selectedId ? byId.get(selectedId) ?? null : null;

  const select = useCallback((id: string, zoomTo: boolean) => {
    setSelectedId(id);
    setInspector("alert");
    const f = byId.get(id);
    if (zoomTo && f) setFocus({ id, bbox: featureBbox(f) });
  }, [byId]);

  useEffect(() => {
    const m = window.location.hash.match(/alert=([A-Z0-9]+)/);
    if (m && byId.has(m[1])) select(m[1], true);
  }, [byId]);

  useEffect(() => {
    if (selectedId && view === "map") window.history.replaceState(null, "", `#alert=${selectedId}`);
  }, [selectedId, view]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement;
      if (t.closest("input, select, textarea, [role=slider], .alert-rows")) return;
      if (!dateLayer || compareOn) return;
      if (e.key === "[" || e.key === "]") {
        const i = dates.indexOf(date);
        setDate(dates[(i + (e.key === "]" ? 1 : -1) + dates.length) % dates.length]);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dates.join(), date, dateLayer, compareOn]);

  if (meta.state === "error") {
    return (
      <main className="fatal" role="alert">
        <h1 className="brand cond">Mondah Watch</h1>
        <p>{meta.message}</p>
        <p className="hint">{t("app.startBackend")} <code>python backend/manage.py runserver</code></p>
        <button className="btn-primary" onClick={() => setReload((r) => r + 1)}>{t("common.retry")}</button>
        <LanguageSwitch />
      </main>
    );
  }

  return (
    <div className={`app ${view !== "map" ? "is-dash" : ""}`}>
      <header className="top">
        <h1 className="brand cond">Mondah Watch</h1>
        <nav aria-label={t("nav.sections")} className="top-nav">
          <a href="#/map" aria-current={view === "map" ? "page" : undefined}>{t("nav.map")}</a>
          <a href="#/forest3d" aria-current={view === "forest3d" ? "page" : undefined}>{t("nav.forest3d")}</a>
          <a href="#/dashboard" aria-current={view === "dashboard" ? "page" : undefined}>{t("nav.dashboard")}</a>
          <a href="#/pipeline" aria-current={view === "pipeline" ? "page" : undefined}>{t("nav.pipeline")}</a>
          {PAGES.map((p) => <a key={p.key} href={`#/${p.key}`} aria-current={view === p.key ? "page" : undefined}>{t(`nav.${p.key}`)}</a>)}
        </nav>
        <LanguageSwitch />
        <p className="top-tag num">{t("app.tag")}</p>
      </header>

      {m && view !== "map" && view !== "dashboard" && view !== "pipeline" && view !== "forest3d" && <Page page={view} meta={m} />}
      {view === "forest3d" && m && (
        <Suspense fallback={<main className="dash"><p className="loading-block" role="status">{t("f3d.loadingModule")}</p></main>}>
          <Forest3D zones={zones} acquisitions={m.acquisitions} />
        </Suspense>
      )}
      {view === "pipeline" && <Pipeline />}
      {view === "dashboard" && (
        <Dashboard onZone={(slug) => { setFilters((f) => ({ ...f, zone: slug })); window.location.hash = "#/map"; }} />
      )}
      <aside className="rail rail-left" aria-label={t("app.leftRail")} hidden={view !== "map"}>
        {m ? (
          <>
            <ContextPanel ctx={ctx} onCtx={setCtx} specs={{ ...m.context_layers, alerts: m.layers.alerts }} radarLocked={mode === "historical"} />
            <LayerPanel layers={m.layers} layer={layer} onLayer={setLayer} opacity={opacity} onOpacity={setOpacity} pairs={m.pairs} pair={pair} onPair={setPair} />
            {mode === "historical" && <HistoricalPanel meta={m} known={m.known_passes ?? []} before={before} after={after} onBefore={setBefore} onAfter={setAfter} />}
            {mode === "current" && <CurrentPanel meta={m} />}
            {mode === "future" && <ScenarioPanel meta={scnMeta} state={scn} onState={setScn} lastDate={latest} />}
            <section className="module module-quiet" aria-label={t("summary.label")}>
              <dl className="mini num">
                <dt>{t("summary.harmonised")}</dt><dd>{t("summary.stableForest", { km2: fmt(m.summary.harmonisation.stable_area_km2, 0) })}</dd>
                <dt>{t("summary.threshold")}</dt><dd>{fmt(m.summary.thresholds.hv_13.value, 2)} dB (k = {m.summary.params.mad_k})</dd>
                <dt>{t("summary.persistent")}</dt><dd>{fmt(m.summary.persistent_area_ha, 1)} ha</dd>
                <dt>{t("summary.recent")}</dt><dd>{fmt(m.summary.recent_area_ha, 1)} ha</dd>
              </dl>
            </section>
          </>
        ) : (
          <p className="loading-block" role="status">{t("app.loadingLayers")}</p>
        )}
      </aside>

      <main className="map-area" hidden={view !== "map"}
        onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragOver(true); } }}
        onDragLeave={(e) => { if (e.currentTarget === e.target) setDragOver(false); }}
        onDrop={(e) => { e.preventDefault(); setDragOver(false); const f = e.dataTransfer.files[0]; if (f) readFile(f); }}>
        {m && <ModeBar mode={mode} onMode={setMode} label={modeLabel} />}
        <div className="map-tools" role="toolbar" aria-label={t("tools.label")}>
          <button className={`tool ${drawing ? "is-on" : ""}`} aria-pressed={drawing} onClick={() => setDrawing((d) => !d)}>
            <PenLine size={14} strokeWidth={1.5} />{drawing ? t("tools.drawing") : t("tools.draw")}
          </button>
          <label className="tool">
            <Upload size={14} strokeWidth={1.5} />{t("tools.load")}
            <input type="file" accept=".geojson,.json,.kml,application/geo+json,application/vnd.google-earth.kml+xml" className="sr-only"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) readFile(f); e.target.value = ""; }} />
          </label>
          {(mode === "historical" || mode === "future") && (
            <>
              <button className="tool" onClick={() => setSwipeDir((d) => (d === "vertical" ? "horizontal" : "vertical"))} aria-label={t("tools.orientationAria", { dir: t(`tools.${swipeDir}`) })}>
                {swipeDir === "vertical" ? <Columns2 size={14} strokeWidth={1.5} /> : <Rows2 size={14} strokeWidth={1.5} />}{swipeDir === "vertical" ? t("tools.sideBySide") : t("tools.topBottom")}
              </button>
              <button className="tool" onClick={() => setSwipeReset((r) => r + 1)}><RotateCcw size={14} strokeWidth={1.5} />{t("tools.centre")}</button>
            </>
          )}
          <button className={`tool ${view3d.on ? "is-on" : ""}`} aria-pressed={view3d.on} onClick={() => { setTerrainError(false); setView3d((v) => ({ ...v, on: !v.on })); }}>
            <Box size={14} strokeWidth={1.5} />{view3d.on ? t("v3d.exit") : t("v3d.enter")}
          </button>
          <button className="tool" onClick={toggleFullscreen} aria-pressed={fullscreen}>
            {fullscreen ? <Shrink size={14} strokeWidth={1.5} /> : <Expand size={14} strokeWidth={1.5} />}{fullscreen ? t("tools.exitFullscreen") : t("tools.fullscreen")}
          </button>
        </div>
        {dragOver && <div className="drop-zone" aria-hidden="true">{t("tools.drop")}</div>}
        {m && (
          <MapView
            bbox={m.bbox}
            primary={primary}
            secondary={secondary}
            opacity={mode === "future" ? Math.min(opacity, 0.55) : opacity}
            alerts={alerts}
            zones={zones}
            selectedId={selectedId}
            focus={focus}
            onSelect={(id) => select(id, false)}
            onCursor={setCursor}
            onZoom={setZoom}
            onTileError={setTileError}
            seamLabels={mode === "historical" && secondary ? [shortDate(before), shortDate(after)]
              : mode === "future" ? [t("mode.seamObserved", { date: shortDate(latest) }), t("mode.seamSimulation", { horizon: t(`horizon.${scn.horizon}`) })] : null}
            seamHypo={mode === "future"}
            drawing={drawing}
            onMapClick={(lon, lat) => inspectPoint(lon, lat)}
            onDrawn={(poly) => { setDrawing(false); analyse(poly, t("tools.drawnPolygon")); }}
            onDrawCancel={() => setDrawing(false)}
            analysis={inspector === "area" ? areaGeom : null}
            inspectPoint={inspector === "point" ? pointAt : null}
            swipe={{ orientation: swipeDir, resetKey: swipeReset }}
            scenario={scenarioOverlay}
            columns={columns}
            threeD={mode === "future" && scn.threeD}
            showAlerts={mode !== "future" || scn.showAlerts}
            context={mode === "historical" ? { ...ctx, radar: true } : ctx}
            view3d={view3d}
            buildings3d={buildings3d}
            onTerrainError={() => { setTerrainError(true); setView3d((v) => ({ ...v, on: false })); }}
          />
        )}
        {tileError && <p className="map-error" role="alert">{t("map.tileError")}</p>}
        {terrainError && <p className="map-error" role="alert">{t("v3d.terrainError")}</p>}
        <View3DControls v={view3d} onChange={setView3d} nBuildings={buildings3d ? buildings3d.features.length : null} buildingsError={buildingsError} />
        {m && spec && (
          <MapLegend mode={mode} layerLabel={t(`layers.${layer}.label`, { defaultValue: spec.label })} layerStops={spec.stops} layerRange={spec.range} layerUnit={spec.unit}
            before={before} after={after} latest={latest} scn={scn} ctx={ctx} ctxSpecs={m.context_layers ?? {}} changeSpec={m.layers.alerts}
            view3d={view3d.on ? { exaggeration: view3d.exaggeration, buildings: view3d.buildings } : null} />
        )}
        {m && (
          <TimeStrip acquisitions={m.acquisitions} mode={mode} before={before} after={after} latest={latest}
            today={new Date().toISOString().slice(0, 10)} horizon={scn.horizon}
            onPick={(p) => {
              if (p.mode === "future") { setScn((s) => ({ ...s, horizon: p.horizon })); setMode("future"); }
              else if (p.mode === "current") setMode("current");
              else {
                if (mode !== "historical") { setBefore(m.acquisitions[0].date); setAfter(p.date === m.acquisitions[0].date ? latest : p.date); }
                else if (p.date < after) setBefore(p.date); else setAfter(p.date);
                setMode("historical");
              }
            }} />
        )}
      </main>

      <aside className="rail rail-right" aria-label={t("app.rightRail")} hidden={view !== "map"}>
        <AlertPanel alerts={alerts} zones={zones} sort={sort} onSort={setSort} filters={filters} onFilters={setFilters} selectedId={selectedId} onSelect={select} loading={alertsLoading} error={alertsError} zonesError={zonesError} onRetry={() => setReload((r) => r + 1)} />
        {inspector === "point" ? (
          <PointPanel data={pointReq.data} loading={pointReq.loading} error={pointReq.error} onClose={() => setInspector("alert")} />
        ) : inspector === "area" ? (
          <AreaPanel data={areaReq.data} loading={areaReq.loading} error={areaReq.error} name={areaName} onClose={() => setInspector("alert")} onAlert={(id) => select(id, true)} />
        ) : (
          <AlertDetail alert={selected} zones={zones} onZoom={() => selected && setFocus({ id: selected.properties.id, bbox: featureBbox(selected) })}
            onUpdated={(a) => setAlerts((list) => list.map((x) => (x.properties.id === a.properties.id ? a : x)))} />
        )}
      </aside>

      <footer className="status num" aria-live="off">
        <span hidden={view !== "map"}>{cursor ? `${fmt(cursor.lat, 5)}° N  ${fmt(cursor.lon, 5)}° E` : coarse ? t("status.tap") : t("status.move")}</span>
        {view === "map" && <span>{t("status.zoom")} {fmt(zoom, 1)}</span>}
        <span hidden={view !== "map"}>{spec ? `${t(`layers.${layer}.label`, { defaultValue: spec.label })}${spec.kind === "date" ? ` · ${mode === "historical" ? `${shortDate(before)} | ${shortDate(after)}` : shortDate(latest)}` : ""}` : ""}</span>
        <span className="status-right">{t("status.disclaimer")}</span>
      </footer>
    </div>
  );
}
