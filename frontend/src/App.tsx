import { useCallback, useEffect, useMemo, useState } from "react";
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

type View = "map" | "dashboard" | "pipeline" | PageKey;

function viewFromHash(): View {
  const h = window.location.hash;
  if (h.startsWith("#/dashboard")) return "dashboard";
  if (h.startsWith("#/pipeline")) return "pipeline";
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
  const [columns, setColumns] = useState<{ points: [number, number, number][]; cellM: number } | null>(null);

  useEffect(() => {
    const onFs = () => setFullscreen(document.fullscreenElement !== null);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  useEffect(() => {
    if (mode !== "future" || scnMeta) return;
    getJSON<ScenarioMeta>("/api/scenario/meta").then(setScnMeta).catch((e) => setScnMeta({ available: false, reason: String(e.message ?? e) }));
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
      .catch((e) => setPointReq({ loading: false, error: e instanceof ApiError ? e.message : String(e), data: null }));
  }, []);

  const analyse = useCallback((gj: GeoJSON.GeoJSON, name: string) => {
    setInspector("area");
    setAreaName(name);
    setAreaGeom(toGeometry(gj));
    setAreaReq({ loading: true, error: null, data: null });
    fetch("/api/analyze", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(gj) })
      .then(async (r) => {
        const body = await r.json().catch(() => ({ error: "The API did not answer. Is the backend running on port 8000?" }));
        if (!r.ok) throw new Error(body.error ?? `The API answered ${r.status}.`);
        setAreaReq({ loading: false, error: null, data: body as AreaResult });
      })
      .catch((e) => setAreaReq({ loading: false, error: e instanceof Error ? e.message : String(e), data: null }));
  }, []);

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
        throw new Error("Use a .geojson, .json or .kml file (KMZ archives are not read).");
      }
      analyse(gj, file.name);
    } catch (e) {
      setInspector("area");
      setAreaName(file.name);
      setAreaGeom(null);
      setAreaReq({ loading: false, error: e instanceof SyntaxError ? "The file is not valid JSON." : (e as Error).message, data: null });
    }
  }, [analyse]);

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
      .catch((e) => { if (e.name !== "AbortError") setMeta({ state: "error", message: e instanceof ApiError ? e.message : String(e) }); });
    setAlertsLoading(true);
    setAlertsError(null);
    setZonesError(false);
    getJSON<{ features: AlertFeature[] }>("/api/alerts", ac.signal)
      .then((fc) => setAlerts(fc.features))
      .catch((e) => { if (e.name !== "AbortError") { setAlerts([]); setAlertsError(e instanceof ApiError ? e.message : String(e)); } })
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
    ? `+${{ "7d": "7 days", "15d": "15 days", "1m": "1 month", "3m": "3 months", "6m": "6 months", "12m": "12 months" }[scn.horizon]} after ${shortDate(latest)} · exploratory, not a prediction`
    : mode === "historical" ? `${shortDate(before)} | ${shortDate(after)}` : `${shortDate(latest)}, latest acquisition`;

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
        <p className="hint">Start it with <code>python backend/manage.py runserver</code>, then retry.</p>
        <button className="btn-primary" onClick={() => setReload((r) => r + 1)}>Retry</button>
      </main>
    );
  }

  return (
    <div className={`app ${view !== "map" ? "is-dash" : ""}`}>
      <header className="top">
        <h1 className="brand cond">Mondah Watch</h1>
        <nav aria-label="Sections" className="top-nav">
          <a href="#/map" aria-current={view === "map" ? "page" : undefined}>Map</a>
          <a href="#/dashboard" aria-current={view === "dashboard" ? "page" : undefined}>Dashboard</a>
          <a href="#/pipeline" aria-current={view === "pipeline" ? "page" : undefined}>Pipeline</a>
          {PAGES.map((p) => <a key={p.key} href={`#/${p.key}`} aria-current={view === p.key ? "page" : undefined}>{p.label}</a>)}
        </nav>
        <p className="top-tag num">NISAR L-band · track 94 · frame 88 · descending</p>
      </header>

      {m && view !== "map" && view !== "dashboard" && view !== "pipeline" && <Page page={view} meta={m} />}
      {view === "pipeline" && <Pipeline />}
      {view === "dashboard" && (
        <Dashboard onZone={(slug) => { setFilters((f) => ({ ...f, zone: slug })); window.location.hash = "#/map"; }} />
      )}
      <aside className="rail rail-left" aria-label="Layers and dates" hidden={view !== "map"}>
        {m ? (
          <>
            <ContextPanel ctx={ctx} onCtx={setCtx} specs={{ ...m.context_layers, alerts: m.layers.alerts }} radarLocked={mode === "historical"} />
            <LayerPanel layers={m.layers} layer={layer} onLayer={setLayer} opacity={opacity} onOpacity={setOpacity} pairs={m.pairs} pair={pair} onPair={setPair} />
            {mode === "historical" && <HistoricalPanel meta={m} known={m.known_passes ?? []} before={before} after={after} onBefore={setBefore} onAfter={setAfter} />}
            {mode === "current" && <CurrentPanel meta={m} />}
            {mode === "future" && <ScenarioPanel meta={scnMeta} state={scn} onState={setScn} lastDate={latest} />}
            <section className="module module-quiet" aria-label="Processing summary">
              <dl className="mini num">
                <dt>Harmonised on</dt><dd>{fmt(m.summary.harmonisation.stable_area_km2, 0)} km² stable forest</dd>
                <dt>HV threshold</dt><dd>{fmt(m.summary.thresholds.hv_13.value, 2)} dB (k = {m.summary.params.mad_k})</dd>
                <dt>Persistent change</dt><dd>{fmt(m.summary.persistent_area_ha, 1)} ha</dd>
                <dt>Recent change only</dt><dd>{fmt(m.summary.recent_area_ha, 1)} ha</dd>
              </dl>
            </section>
          </>
        ) : (
          <p className="loading-block" role="status">Loading layers…</p>
        )}
      </aside>

      <main className="map-area" hidden={view !== "map"}
        onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragOver(true); } }}
        onDragLeave={(e) => { if (e.currentTarget === e.target) setDragOver(false); }}
        onDrop={(e) => { e.preventDefault(); setDragOver(false); const f = e.dataTransfer.files[0]; if (f) readFile(f); }}>
        {m && <ModeBar mode={mode} onMode={setMode} label={modeLabel} />}
        <div className="map-tools" role="toolbar" aria-label="Area analysis">
          <button className={`tool ${drawing ? "is-on" : ""}`} aria-pressed={drawing} onClick={() => setDrawing((d) => !d)}>
            <PenLine size={14} strokeWidth={1.5} />{drawing ? "Drawing…" : "Draw area"}
          </button>
          <label className="tool">
            <Upload size={14} strokeWidth={1.5} />Load GeoJSON or KML
            <input type="file" accept=".geojson,.json,.kml,application/geo+json,application/vnd.google-earth.kml+xml" className="sr-only"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) readFile(f); e.target.value = ""; }} />
          </label>
          {(mode === "historical" || mode === "future") && (
            <>
              <button className="tool" onClick={() => setSwipeDir((d) => (d === "vertical" ? "horizontal" : "vertical"))} aria-label={`Divider orientation: ${swipeDir}. Switch`}>
                {swipeDir === "vertical" ? <Columns2 size={14} strokeWidth={1.5} /> : <Rows2 size={14} strokeWidth={1.5} />}{swipeDir === "vertical" ? "Side by side" : "Top / bottom"}
              </button>
              <button className="tool" onClick={() => setSwipeReset((r) => r + 1)}><RotateCcw size={14} strokeWidth={1.5} />Centre divider</button>
            </>
          )}
          <button className="tool" onClick={toggleFullscreen} aria-pressed={fullscreen}>
            {fullscreen ? <Shrink size={14} strokeWidth={1.5} /> : <Expand size={14} strokeWidth={1.5} />}{fullscreen ? "Exit full screen" : "Full screen"}
          </button>
        </div>
        {dragOver && <div className="drop-zone" aria-hidden="true">Drop a GeoJSON or KML file to analyse its polygons</div>}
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
              : mode === "future" ? [`Observed ${shortDate(latest)}`, `Hypothetical simulation +${scn.horizon}`] : null}
            seamHypo={mode === "future"}
            drawing={drawing}
            onMapClick={(lon, lat) => inspectPoint(lon, lat)}
            onDrawn={(poly) => { setDrawing(false); analyse(poly, "Drawn polygon"); }}
            onDrawCancel={() => setDrawing(false)}
            analysis={inspector === "area" ? areaGeom : null}
            inspectPoint={inspector === "point" ? pointAt : null}
            swipe={{ orientation: swipeDir, resetKey: swipeReset }}
            scenario={scenarioOverlay}
            columns={columns}
            threeD={mode === "future" && scn.threeD}
            showAlerts={mode !== "future" || scn.showAlerts}
            context={mode === "historical" ? { ...ctx, radar: true } : ctx}
          />
        )}
        {tileError && <p className="map-error" role="alert">{tileError}</p>}
        {m && spec && (
          <MapLegend mode={mode} layerLabel={spec.label} layerStops={spec.stops} layerRange={spec.range} layerUnit={spec.unit}
            before={before} after={after} latest={latest} scn={scn} ctx={ctx} ctxSpecs={m.context_layers ?? {}} changeSpec={m.layers.alerts} />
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

      <aside className="rail rail-right" aria-label="Alerts" hidden={view !== "map"}>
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
        <span hidden={view !== "map"}>{cursor ? `${fmt(cursor.lat, 5)}° N  ${fmt(cursor.lon, 5)}° E` : coarse ? "Tap the map for coordinates" : "Move over the map for coordinates"}</span>
        {view === "map" && <span>zoom {fmt(zoom, 1)}</span>}
        <span hidden={view !== "map"}>{spec ? `${spec.label}${spec.kind === "date" ? ` · ${mode === "historical" ? `${before} | ${after}` : latest}` : ""}` : ""}</span>
        <span className="status-right">Candidate changes from radar only. Not validated in the field.</span>
      </footer>
    </div>
  );
}
