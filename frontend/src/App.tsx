import { useCallback, useEffect, useMemo, useState } from "react";
import { ApiError, getJSON, type AlertFeature, type Meta, type ZoneCollection } from "./api";
import { MapView, type RadarView } from "./components/MapView";
import { LayerPanel } from "./components/LayerPanel";
import { Timeline } from "./components/Timeline";
import { ComparePanel } from "./components/ComparePanel";
import { AlertDetail, AlertPanel, type Filters, type SortKey } from "./components/AlertPanel";
import { fmt } from "./levels";
import "./app.css";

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
    return { layer, key: compareOn ? before : date };
  }, [spec, layer, pair, date, compareOn, before]);

  const secondary: RadarView | null = compareOn && dateLayer ? { layer, key: after } : null;

  const byId = useMemo(() => new Map(alerts.map((a) => [a.properties.id, a])), [alerts]);
  const selected = selectedId ? byId.get(selectedId) ?? null : null;

  const select = useCallback((id: string, zoomTo: boolean) => {
    setSelectedId(id);
    const f = byId.get(id);
    if (zoomTo && f) setFocus({ id, bbox: featureBbox(f) });
  }, [byId]);

  useEffect(() => {
    const m = window.location.hash.match(/alert=([A-Z0-9]+)/);
    if (m && byId.has(m[1])) select(m[1], true);
  }, [byId]);

  useEffect(() => {
    if (selectedId) window.history.replaceState(null, "", `#alert=${selectedId}`);
  }, [selectedId]);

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
    <div className="app">
      <header className="top">
        <h1 className="brand cond">Mondah Watch</h1>
        <nav aria-label="Sections" className="top-nav">
          <a href="#" aria-current="page">Map</a>
        </nav>
        <p className="top-tag num">NISAR L-band · track 94 · frame 88 · descending</p>
      </header>

      <aside className="rail rail-left" aria-label="Layers and dates">
        {m ? (
          <>
            <LayerPanel layers={m.layers} layer={layer} onLayer={setLayer} opacity={opacity} onOpacity={setOpacity} pairs={m.pairs} pair={pair} onPair={setPair} />
            <Timeline acquisitions={m.acquisitions} date={compareOn ? before : date} onDate={(d) => (compareOn ? setBefore(d) : setDate(d))} playing={playing} onPlay={setPlaying} enabled={!!dateLayer && !compareOn}
              disabledReason={compareOn ? "Dates are set in Compare while the swipe is on." : "This layer does not depend on a single date."} />
            <ComparePanel acquisitions={m.acquisitions} on={compareOn} onToggle={(v) => { setCompareOn(v); setPlaying(false); }} before={before} after={after} onBefore={setBefore} onAfter={setAfter} enabled={!!dateLayer} />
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

      <main className="map-area">
        {m && (
          <MapView
            bbox={m.bbox}
            primary={primary}
            secondary={secondary}
            opacity={opacity}
            alerts={alerts}
            zones={zones}
            selectedId={selectedId}
            focus={focus}
            onSelect={(id) => select(id, false)}
            onCursor={setCursor}
            onZoom={setZoom}
            onTileError={setTileError}
            seamLabels={secondary ? [before, after] : null}
          />
        )}
        {tileError && <p className="map-error" role="alert">{tileError}</p>}
      </main>

      <aside className="rail rail-right" aria-label="Alerts">
        <AlertPanel alerts={alerts} zones={zones} sort={sort} onSort={setSort} filters={filters} onFilters={setFilters} selectedId={selectedId} onSelect={select} loading={alertsLoading} error={alertsError} zonesError={zonesError} onRetry={() => setReload((r) => r + 1)} />
        <AlertDetail alert={selected} zones={zones} onZoom={() => selected && setFocus({ id: selected.properties.id, bbox: featureBbox(selected) })} />
      </aside>

      <footer className="status num" aria-live="off">
        <span>{cursor ? `${fmt(cursor.lat, 5)}° N  ${fmt(cursor.lon, 5)}° E` : coarse ? "Tap the map for coordinates" : "Move over the map for coordinates"}</span>
        <span>zoom {fmt(zoom, 1)}</span>
        <span>{spec ? `${spec.label}${spec.kind === "date" ? ` · ${compareOn ? `${before} | ${after}` : date}` : ""}` : ""}</span>
        <span className="status-right">Candidate changes from radar only. Not validated in the field.</span>
      </footer>
    </div>
  );
}
