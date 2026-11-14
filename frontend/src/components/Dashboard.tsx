import { Fragment, useEffect, useState } from "react";
import { ApiError, getJSON } from "../api";
import { LEVEL_COLORS, LEVEL_THRESHOLDS, TYPE_LABELS, fmt, shortDate } from "../levels";
import { Bars } from "./Inspect";
import { Module } from "./Module";
import { ConfusionTable } from "./Pages";

type ZoneStat = {
  slug: string; name: string; derived?: boolean; area_km2?: number; error?: string;
  persistent_change_ha: number; recent_change_ha: number; valid_ha: number; water_ha: number;
  worldcover_ha: Record<string, number>; classification_ha?: Record<string, number> | null;
  alerts: { count: number; area_ha: number; high: number; medium: number; low: number };
};
type Stats = {
  zones: ZoneStat[];
  study_area: { persistent_change_ha: number; recent_change_ha: number; valid_km2: number; water_km2: number };
  periods: { persistent: string[]; recent: string[] };
  confidence_histogram: { bins: number[]; counts: number[] };
  alert_types: Record<string, number>;
  validation: Record<string, number>;
};

function binColor(lo: number): string {
  if (lo >= LEVEL_THRESHOLDS.high - 1e-9) return LEVEL_COLORS.high;
  if (lo >= LEVEL_THRESHOLDS.medium - 1e-9) return LEVEL_COLORS.medium;
  return LEVEL_COLORS.low;
}

function Histogram({ bins, counts }: { bins: number[]; counts: number[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 420, H = 170, m = { l: 28, r: 8, t: 14, b: 24 };
  const max = Math.max(...counts, 1);
  const bw = (W - m.l - m.r) / counts.length;
  const y = (v: number) => m.t + (1 - v / max) * (H - m.t - m.b);
  const ticks = [0, Math.round(max / 2), max];
  return (
    <figure className="series hist">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Number of alerts per confidence bin">
        {ticks.map((t) => (
          <g key={t}><line className="grid" x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} /><text className="tick" x={m.l - 4} y={y(t) + 3} textAnchor="end">{t}</text></g>
        ))}
        {counts.map((c, i) => {
          const x = m.l + i * bw;
          return (
            <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={x} y={m.t} width={bw} height={H - m.t - m.b} fill="transparent" />
              {c > 0 && <path d={`M${x + 1},${H - m.b} V${y(c) + 3} q0,-3 3,-3 H${x + bw - 4} q3,0 3,3 V${H - m.b} Z`} fill={binColor(bins[i])} />}
              {c > 0 && <text className="dlabel" x={x + bw / 2} y={y(c) - 3} textAnchor="middle">{c}</text>}
            </g>
          );
        })}
        <line className="axis" x1={m.l} x2={W - m.r} y1={H - m.b} y2={H - m.b} />
        {bins.filter((_, i) => i % 2 === 0).map((b) => (
          <text key={b} className="tick" x={m.l + b * 10 * bw} y={H - 8} textAnchor="middle">{fmt(b, 1)}</text>
        ))}
      </svg>
      {hover !== null && (
        <div className="tip num" style={{ left: `${((m.l + (hover + 0.5) * bw) / W) * 100}%` }}>
          <strong>{fmt(bins[hover], 1)} to {fmt(bins[hover + 1], 1)}</strong><span>{counts[hover]} alerts</span>
        </div>
      )}
      <figcaption className="hint">Confidence score of each alert, bins of 0.1. Colour shows the level: high ≥ {LEVEL_THRESHOLDS.high}, medium ≥ {LEVEL_THRESHOLDS.medium}.</figcaption>
    </figure>
  );
}

type Prec = { alerts: number; confirmed: number; rejected: number; uncertain: number; reviewed: number; precision: number | null; precision_ci95: [number, number] | null };
type Validation = { overall: Prec; by_level: Record<string, Prec>; method: string };

function ValidationModule() {
  const [v, setV] = useState<Validation | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { getJSON<Validation>("/api/validation").then(setV).catch((e) => setErr(String(e.message ?? e))); }, []);
  return (
    <Module title="Review and precision" id="dv">
      {err && <p className="flag" role="alert">{err}</p>}
      {v && (
        <>
          <div className="kf-row num">
            <div><span className="kf">{v.overall.reviewed}</span><span className="kf-label">of {v.overall.alerts} reviewed</span></div>
            <div><span className="kf">{v.overall.precision === null ? "n/a" : `${fmt(v.overall.precision * 100, 0)}%`}</span><span className="kf-label">precision</span></div>
          </div>
          <table className="dtable num">
            <thead><tr><th scope="col">Level</th><th scope="col" className="r">Confirmed</th><th scope="col" className="r">Rejected</th><th scope="col" className="r">Uncertain</th><th scope="col" className="r">Precision (95% CI)</th></tr></thead>
            <tbody>
              {(["high", "medium", "low"] as const).map((l) => {
                const x = v.by_level[l];
                return (
                  <tr key={l}>
                    <th scope="row"><span className="lvl" style={{ background: LEVEL_COLORS[l], marginRight: 6 }} />{l[0].toUpperCase() + l.slice(1)}</th>
                    <td className="r">{x.confirmed}</td><td className="r">{x.rejected}</td><td className="r">{x.uncertain}</td>
                    <td className="r">{x.precision === null ? "not enough reviews" : `${fmt(x.precision * 100, 0)}% (${fmt(x.precision_ci95![0] * 100, 0)}–${fmt(x.precision_ci95![1] * 100, 0)})`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="hint">{v.method}</p>
        </>
      )}
    </Module>
  );
}

function ClassificationModule() {
  const [c, setC] = useState<Parameters<typeof ConfusionTable>[0]["c"] | null>(null);
  useEffect(() => { getJSON<Parameters<typeof ConfusionTable>[0]["c"]>("/api/classification").then(setC).catch(() => setC({ available: false })); }, []);
  if (!c) return null;
  return (
    <Module title="Radar land-cover classification" id="dcl" className="dash-wide">
      {c.available ? (
        <>
          <div className="kf-row num">
            <div><span className="kf">{fmt((c.overall_agreement ?? 0) * 100, 1)}%</span><span className="kf-label">agreement, held-out blocks</span></div>
            <div><span className="kf">{fmt(c.kappa ?? 0, 2)}</span><span className="kf-label">kappa</span></div>
            <div><span className="kf">{(c.n_test ?? 0).toLocaleString("en-GB")}</span><span className="kf-label">test pixels</span></div>
          </div>
          <ConfusionTable c={c} />
          <p className="hint">Random forest on radar features, labels from ESA WorldCover 2021, {c.validation}. Agreement with WorldCover, not field accuracy.</p>
        </>
      ) : <p className="empty">The classification has not been run on this installation.</p>}
    </Module>
  );
}

export function Dashboard({ onZone }: { onZone: (slug: string) => void }) {
  const [state, setState] = useState<{ s: "loading" } | { s: "error"; m: string } | { s: "ok"; d: Stats }>({ s: "loading" });
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const ac = new AbortController();
    setState({ s: "loading" });
    getJSON<Stats>("/api/stats", ac.signal)
      .then((d) => setState({ s: "ok", d }))
      .catch((e) => { if (e.name !== "AbortError") setState({ s: "error", m: e instanceof ApiError ? e.message : String(e) }); });
    return () => ac.abort();
  }, [retry]);

  if (state.s === "loading") return <main className="dash"><p className="loading-block" role="status">Computing statistics per zone from the rasters (a few seconds the first time)…</p></main>;
  if (state.s === "error") return (
    <main className="dash"><div className="state-error" role="alert"><p>Statistics could not be loaded. {state.m}</p><button className="btn-primary" onClick={() => setRetry((r) => r + 1)}>Retry</button></div></main>
  );
  const d = state.d;
  const [p0, p1] = d.periods.persistent;
  const [r0, r1] = d.periods.recent;
  const zones = d.zones.filter((z) => !z.error);
  const maxP = Math.max(...zones.map((z) => z.persistent_change_ha), 1);
  const totalAlerts = Object.values(d.alert_types).reduce((a, b) => a + b, 0);

  return (
    <main className="dash">
      <div className="dash-grid">
        <Module title="Change by zone" id="dz" className="dash-wide">
          <table className="dtable num">
            <thead>
              <tr>
                <th scope="col">Zone</th>
                <th scope="col" className="r">Area km²</th>
                <th scope="col" className="r">Persistent ha<br /><small>{shortDate(p0, false)} → {shortDate(p1, false)}, still {r1 ? shortDate(r1, false) : ""}</small></th>
                <th scope="col" className="bars-col" aria-hidden="true" />
                <th scope="col" className="r">Recent ha<br /><small>{shortDate(r0, false)} → {shortDate(r1, false)} only</small></th>
                <th scope="col" className="r">Alerts</th>
                <th scope="col" className="r">High</th>
                <th scope="col" className="r">Med.</th>
                <th scope="col" className="r">Low</th>
                <th scope="col" className="r">Alert ha</th>
              </tr>
            </thead>
            <tbody>
              {zones.map((z) => (
                <tr key={z.slug}>
                  <th scope="row"><button className="linkish" onClick={() => onZone(z.slug)}>{z.name}</button>{z.derived && <span className="tag tag-line tag-xs">derived</span>}</th>
                  <td className="r">{fmt(z.area_km2 ?? 0, 1)}</td>
                  <td className="r"><strong>{fmt(z.persistent_change_ha, 2)}</strong></td>
                  <td className="bars-track"><span style={{ width: `${(z.persistent_change_ha / maxP) * 100}%` }} /></td>
                  <td className="r">{fmt(z.recent_change_ha, 2)}</td>
                  <td className="r">{z.alerts.count}</td>
                  <td className="r">{z.alerts.high}</td>
                  <td className="r">{z.alerts.medium}</td>
                  <td className="r">{z.alerts.low}</td>
                  <td className="r">{fmt(z.alerts.area_ha, 1)}</td>
                </tr>
              ))}
              <tr className="total">
                <th scope="row">Whole study area</th>
                <td className="r">{fmt(d.study_area.valid_km2, 0)}</td>
                <td className="r"><strong>{fmt(d.study_area.persistent_change_ha, 1)}</strong></td>
                <td />
                <td className="r">{fmt(d.study_area.recent_change_ha, 1)}</td>
                <td className="r">{totalAlerts}</td>
                <td colSpan={4} />
              </tr>
            </tbody>
          </table>
          <p className="hint">Persistent and recent hectares are counted from the change raster inside each zone. Alert counts include alerts that touch the zone, so an alert on a boundary counts in both zones. The urban fringe is a 3 km band derived from the OpenStreetMap boundary, not an official unit. Area km² of the last row is the valid radar area.</p>
        </Module>

        <Module title="Confidence of alerts" id="dc">
          <Histogram bins={d.confidence_histogram.bins} counts={d.confidence_histogram.counts} />
        </Module>

        <ValidationModule />

        <Module title="Alert types and review" id="dt">
          <dl className="facts num">
            {Object.entries(d.alert_types).map(([k, v]) => <Fragment key={k}><dt>{TYPE_LABELS[k] ?? k}</dt><dd>{v}</dd></Fragment>)}
            <dt>Candidate, not reviewed</dt><dd>{d.validation.candidate}</dd>
            <dt>Confirmed by a person</dt><dd>{d.validation.confirmed}</dd>
            <dt>Rejected</dt><dd>{d.validation.rejected}</dd>
            <dt>Uncertain</dt><dd>{d.validation.uncertain}</dd>
          </dl>
          <p className="hint">Types are inferred from the HH response and WorldCover 2021; they are hypotheses until reviewed.</p>
        </Module>

        <ClassificationModule />

        {zones.map((z) => (
          <Module key={z.slug} title={z.name.replace(/ \(.*\)$/, "")} id={`lc-${z.slug}`}>
            <p className="hint">Land cover, ESA WorldCover 2021, inside the zone.</p>
            <Bars data={z.worldcover_ha} unit="ha" />
            {z.classification_ha && (<><h3 className="sub">Radar classification</h3><Bars data={z.classification_ha} unit="ha" /></>)}
          </Module>
        ))}
      </div>
    </main>
  );
}
