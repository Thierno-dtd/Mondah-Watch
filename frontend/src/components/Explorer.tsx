import { useEffect, useState } from "react";
import { Box, RotateCcw } from "lucide-react";
import type { Acquisition, LayerSpec, Meta } from "../api";
import { CONFIDENCE_RAMP, LC_KEYS, type Context } from "../mapstyle";
import { getJSON } from "../api";
import { daysBetween, fmt, shortDate, signed } from "../levels";
import { Module } from "./Module";
import { BUPU } from "./MapView";

export type Mode = "historical" | "current" | "future";
export const MODES: { key: Mode; label: string; kind: "real" | "hypothetical" }[] = [
  { key: "historical", label: "Historical comparison", kind: "real" },
  { key: "current", label: "Current observation", kind: "real" },
  { key: "future", label: "Future scenario", kind: "hypothetical" },
];

export type KnownPass = { date: string; stage: string; polarization: string; usable: boolean; reason: string; local: boolean };

export function season(iso: string): string {
  const m = Number(iso.slice(5, 7));
  if (m >= 6 && m <= 9) return "long dry season";
  if (m >= 10 && m <= 11) return "short rainy season";
  if (m === 12 || m === 1) return "short dry season";
  return "long rainy season";
}

export function ModeBar({ mode, onMode, label }: { mode: Mode; onMode: (m: Mode) => void; label: string }) {
  const kind = MODES.find((x) => x.key === mode)!.kind;
  return (
    <div className="modebar">
      <div className="seg seg-mode" role="radiogroup" aria-label="Time mode">
        {MODES.map((x) => (
          <button key={x.key} role="radio" aria-checked={mode === x.key} className={`${mode === x.key ? "is-on" : ""} ${x.kind === "hypothetical" ? "is-hypo" : ""}`} onClick={() => onMode(x.key)}>
            {x.label}
          </button>
        ))}
      </div>
      <p className={`mode-chip ${kind === "hypothetical" ? "mode-chip-hypo" : ""}`} aria-live="polite">
        <strong>{kind === "hypothetical" ? "Hypothetical scenario" : "Real observation"}</strong>
        <span className="num">{label}</span>
      </p>
    </div>
  );
}

function ProductCard({ a, side, offsets }: { a: Acquisition; side: string; offsets?: { hh: number; hv: number } }) {
  return (
    <div className="pcard">
      <p className="pcard-head"><span className="pcard-side">{side}</span><strong className="num">{shortDate(a.date)}</strong>
        <span className={`tag ${a.status === "validated" ? "tag-ink" : "tag-line"}`}>{a.status}</span></p>
      <dl className="facts num">
        <dt>Product</dt><dd>NISAR L2 GCOV, {a.pass.toLowerCase()}</dd>
        <dt>Version</dt><dd>{a.product_version}</dd>
        <dt>Season</dt><dd>{season(a.date)}</dd>
        {offsets && <><dt>Correction applied</dt><dd>HH {signed(-offsets.hh)} · HV {signed(-offsets.hv)} dB</dd></>}
      </dl>
      <p className="granule" title={a.granule_id}>{a.granule_id}</p>
    </div>
  );
}

export function HistoricalPanel({ meta, known, before, after, onBefore, onAfter }: {
  meta: Meta; known: KnownPass[]; before: string; after: string; onBefore: (d: string) => void; onAfter: (d: string) => void;
}) {
  const acq = meta.acquisitions;
  const A = acq.find((a) => a.date === before);
  const B = acq.find((a) => a.date === after);
  const h = meta.summary.harmonisation.dates;
  const pad = (d: string, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);
  const first = acq[0]?.date ?? before, last = acq[acq.length - 1]?.date ?? after;
  const t0 = pad(first, -20), t1 = pad(last, 12);
  const span = Math.max(1, daysBetween(t0, t1));
  const inWindow = known.filter((k) => k.date >= t0 && k.date <= t1);
  const earlier = known.filter((k) => k.date < t0);
  const [slot, setSlot] = useState<"A" | "B">("A");
  const diffs: string[] = [];
  const limits: string[] = [];
  if (A && B) {
    const dd = daysBetween(A.date, B.date);
    diffs.push(`${Math.abs(dd)} days apart${dd < 0 ? " (left is later than right)" : ""}.`);
    if (A.product_version !== B.product_version) diffs.push(`Different processing versions: ${A.product_version} and ${B.product_version}.`);
    if (A.status !== B.status) diffs.push(`Different product status: ${A.status} and ${B.status}.`);
    if (season(A.date) !== season(B.date)) diffs.push(`Different seasons: ${season(A.date)} and ${season(B.date)}.`);
    if (A.date === B.date) diffs.push("Same acquisition on both sides.");
    limits.push("Both sides are harmonised to the reference date on stable forest; other land covers can still differ by season.");
    limits.push("Tide level differs between passes: mangrove and shore changes are uncertain.");
    if (A.product_version !== B.product_version) limits.push("The calibration constant of HV changed between versions; the average effect is removed, local residuals reach about 0.4 dB.");
    limits.push("Only acquired dates are shown. Nothing is interpolated between them.");
  }

  function pick(d: string) {
    if (slot === "A") { onBefore(d); setSlot("B"); } else { onAfter(d); setSlot("A"); }
  }

  return (
    <Module title="Historical comparison" id="hist">
      <p className="hint">Pick two real acquisitions. Filled squares are processed and comparable; small ticks are other NISAR passes on this track (not processed, reason on hover).</p>
      <div className="seg seg-xs" role="radiogroup" aria-label="Side to set">
        <button role="radio" aria-checked={slot === "A"} className={slot === "A" ? "is-on" : ""} onClick={() => setSlot("A")}>Set left / top</button>
        <button role="radio" aria-checked={slot === "B"} className={slot === "B" ? "is-on" : ""} onClick={() => setSlot("B")}>Set right / bottom</button>
      </div>
      <div className="htl" aria-label="Acquisition timeline">
        <div className="htl-axis" aria-hidden="true" />
        {inWindow.filter((k) => !acq.some((a) => a.date === k.date)).map((k) => (
          <span key={k.date + k.polarization} className={`htl-tick ${k.usable ? "htl-usable" : ""}`} style={{ left: `${(daysBetween(t0, k.date) / span) * 100}%` }}
            title={`${shortDate(k.date)}: ${k.polarization}, ${k.stage}, ${k.usable ? "usable, not downloaded" : k.reason}`} />
        ))}
        {acq.map((a) => {
          const isA = a.date === before, isB = a.date === after;
          return (
            <button key={a.date} className={`htl-stop ${isA ? "is-a" : ""} ${isB ? "is-b" : ""}`} style={{ left: `${(daysBetween(t0, a.date) / span) * 100}%` }}
              onClick={() => pick(a.date)} aria-label={`${shortDate(a.date)}, ${a.status}${isA ? ", left side" : ""}${isB ? ", right side" : ""}`}>
              <span className="htl-dot" />
              <span className="htl-label num">{shortDate(a.date, false)}{isA ? " · L" : ""}{isB ? " · R" : ""}</span>
            </button>
          );
        })}
      </div>
      <p className="hint num">
        {acq.length} processed of {known.length || acq.length} GCOV passes found on this track.
        {earlier.length > 0 && ` ${earlier.length} earlier passes (${shortDate(earlier[0].date)} to ${shortDate(earlier[earlier.length - 1].date)}) are outside this axis; none is usable (${[...new Set(earlier.map((e) => e.reason))].join("; ")}).`}
        {known.filter((k) => k.usable && !k.local).length > 0 && ` Usable but not downloaded: ${known.filter((k) => k.usable && !k.local).map((k) => shortDate(k.date, false)).join(", ")} (thick ticks).`}
      </p>
      {A && <ProductCard a={A} side="Left / top" offsets={h[A.date] ? { hh: h[A.date].hh.offset_db, hv: h[A.date].hv.offset_db } : undefined} />}
      {B && <ProductCard a={B} side="Right / bottom" offsets={h[B.date] ? { hh: h[B.date].hh.offset_db, hv: h[B.date].hv.offset_db } : undefined} />}
      {diffs.length > 0 && (<><h3 className="sub">Differences</h3><ul className="bullets">{diffs.map((d) => <li key={d}>{d}</li>)}</ul></>)}
      {limits.length > 0 && (<><h3 className="sub">Comparison limits</h3><ul className="bullets">{limits.map((d) => <li key={d}>{d}</li>)}</ul></>)}
    </Module>
  );
}

export function CurrentPanel({ meta }: { meta: Meta }) {
  const last = meta.acquisitions[meta.acquisitions.length - 1];
  if (!last) return null;
  return (
    <Module title="Current observation" id="cur">
      <p className="hint">The situation at the latest processed acquisition. Alerts are persistent changes since {shortDate(meta.acquisitions[0].date)}.</p>
      <ProductCard a={last} side="Latest" />
      <p className="hint">Days since this acquisition: <span className="num">{daysBetween(last.date, new Date().toISOString().slice(0, 10))}</span>. Nothing after it is observed.</p>
    </Module>
  );
}

export type ScenarioState = {
  horizon: string; intensity: number; spread: number; threeD: boolean; showAlerts: boolean; hatch: boolean;
  wr: number; wb: number; wc: number; view: "index" | "diff";
};
export const SCENARIO_DEFAULT: ScenarioState = {
  horizon: "3m", intensity: 1, spread: 100, threeD: false, showAlerts: true, hatch: true, wr: 0.4, wb: 0.3, wc: 0.3, view: "index",
};
export const HORIZON_DAYS: Record<string, number> = { "7d": 7, "15d": 15, "1m": 30, "3m": 91, "6m": 182, "12m": 365 };
const HORIZON_KEYS = ["7d", "15d", "1m", "3m", "6m", "12m"];
const HORIZON_LABEL: Record<string, string> = { "7d": "7 days", "15d": "15 days", "1m": "1 month", "3m": "3 months", "6m": "6 months", "12m": "12 months" };

type ScenarioStats = {
  susceptible_ha: number; mangrove_ha: number; exposure_current_ha: Record<string, number>; exposure_scenario_ha: Record<string, number>;
  mean_current: number; mean_scenario: number; observed_span_days: number; flags: string[]; note: string;
};
export type ScenarioMeta = { available: boolean; reason?: string; formula?: string; weights?: Record<string, number>; lambda0_m?: Record<string, number>; corners?: number[][]; horizons?: Record<string, number>; observed_span_days?: number; sources?: Record<string, string> };

export function scenarioQuery(s: ScenarioState): string {
  return `h=${s.horizon}&i=${s.intensity}&s=${s.spread}&wr=${s.wr}&wb=${s.wb}&wc=${s.wc}`;
}

export function ScenarioPanel({ meta, state, onState, lastDate }: { meta: ScenarioMeta | null; state: ScenarioState; onState: (s: ScenarioState) => void; lastDate: string }) {
  const [st, setSt] = useState<ScenarioStats | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const q = scenarioQuery(state);
  useEffect(() => {
    if (!meta?.available) return;
    const ac = new AbortController();
    const t = window.setTimeout(() => {
      getJSON<ScenarioStats>(`/api/scenario/stats?${q}`, ac.signal).then((x) => { setSt(x); setErr(null); }).catch((e) => { if (e.name !== "AbortError") setErr(String(e.message ?? e)); });
    }, 150);
    return () => { ac.abort(); window.clearTimeout(t); };
  }, [q, meta?.available]);

  if (!meta) return <Module title="Future scenario" id="scn"><p className="empty" role="status">Loading the scenario model…</p></Module>;
  if (!meta.available) return <Module title="Future scenario" id="scn"><p className="flag">{meta.reason}</p></Module>;
  const hi = HORIZON_KEYS.indexOf(state.horizon);
  const days = meta.horizons?.[state.horizon] ?? 0;
  const set = (p: Partial<ScenarioState>) => onState({ ...state, ...p });
  const levels = [">=0.25", ">=0.5", ">=0.75"];

  return (
    <Module title="Future scenario" id="scn" className="module-hypo"
      aside={<button className="icon-link" onClick={() => onState({ ...SCENARIO_DEFAULT, threeD: state.threeD })}><RotateCcw size={13} strokeWidth={1.5} />Reset</button>}>
      <p className="hypo-banner"><strong>Not a forecast.</strong> Three acquisitions over {meta.observed_span_days} days cannot predict forest loss. This shows how an exploratory exposure index changes under assumptions you set. It never alters alerts or statistics.</p>

      <label className="slider">
        <span>Horizon after {shortDate(lastDate)}</span>
        <input type="range" min={0} max={HORIZON_KEYS.length - 1} step={1} value={hi} onChange={(e) => set({ horizon: HORIZON_KEYS[Number(e.target.value)] })}
          aria-valuetext={HORIZON_LABEL[state.horizon]} list="horizons" />
        <output className="num">{HORIZON_LABEL[state.horizon]}</output>
      </label>
      <div className="ticks num" aria-hidden="true">{HORIZON_KEYS.map((k) => <span key={k}>{k}</span>)}</div>

      <label className="slider">
        <span>Pressure intensity (hypothetical multiplier)</span>
        <input type="range" min={0.5} max={2} step={0.1} value={state.intensity} onChange={(e) => set({ intensity: Number(e.target.value) })} />
        <output className="num">× {fmt(state.intensity, 1)}</output>
      </label>
      <label className="slider">
        <span>Spread of human influence (hypothetical)</span>
        <input type="range" min={0} max={500} step={25} value={state.spread} onChange={(e) => set({ spread: Number(e.target.value) })} />
        <output className="num">{state.spread} m / month</output>
      </label>

      <div className="seg seg-xs" role="radiogroup" aria-label="Scenario display">
        <button role="radio" aria-checked={state.view === "index"} className={state.view === "index" ? "is-on" : ""} onClick={() => set({ view: "index" })}>Scenario index</button>
        <button role="radio" aria-checked={state.view === "diff"} className={state.view === "diff" ? "is-on" : ""} onClick={() => set({ view: "diff" })}>Change vs latest observation</button>
      </div>

      <details className="formula">
        <summary>Scenario parameters (weights)</summary>
        {([["wr", "Roads"], ["wb", "Built-up land"], ["wc", "Detected change"]] as const).map(([k, label]) => (
          <label className="slider" key={k}>
            <span>Weight of proximity to {label.toLowerCase()}</span>
            <input type="range" min={0} max={1} step={0.05} value={state[k]} onChange={(e) => set({ [k]: Number(e.target.value) } as Partial<ScenarioState>)} />
            <output className="num">{fmt(state[k], 2)}</output>
          </label>
        ))}
        <p className="hint">Defaults 0.4, 0.3, 0.3 are exploratory choices, not fitted to data. Changing them also changes the reference map of the latest observation, so both sides of the comparison use the same weights.</p>
      </details>

      <div className="toggles">
        <label className="switch"><input type="checkbox" checked={state.threeD} onChange={(e) => set({ threeD: e.target.checked })} /><Box size={13} strokeWidth={1.5} /><span>3D columns</span></label>
        <label className="switch"><input type="checkbox" checked={state.showAlerts} onChange={(e) => set({ showAlerts: e.target.checked })} /><span>Real alerts</span></label>
        <label className="switch"><input type="checkbox" checked={state.hatch} onChange={(e) => set({ hatch: e.target.checked })} /><span>Hatching</span></label>
      </div>


      {err && <p className="flag" role="alert">{err}</p>}
      {st && (
        <>
          {days > (st.observed_span_days ?? 0) && <p className="flag">The horizon ({days} days) is longer than the observed period ({st.observed_span_days} days). No observation supports this range; the map shows assumptions only.</p>}
          {st.flags.includes("assumptions_unchanged") && <p className="flag">With unchanged assumptions the index does not depend on the horizon: there is no data to say what changes after {shortDate(lastDate)}.</p>}
          <table className="dtable num">
            <caption className="hint">Forest and mangrove area whose index reaches each level ({fmt(st.susceptible_ha / 100, 0)} km² assessed). Not predicted loss.</caption>
            <thead><tr><th scope="col">Index</th><th scope="col" className="r">Latest observation</th><th scope="col" className="r">Scenario</th></tr></thead>
            <tbody>{levels.map((l) => (
              <tr key={l}><th scope="row">{l.replace(">=", "≥ ")}</th><td className="r">{fmt(st.exposure_current_ha[l] / 100, 0)} km²</td><td className="r"><strong>{fmt(st.exposure_scenario_ha[l] / 100, 0)} km²</strong></td></tr>
            ))}</tbody>
          </table>
        </>
      )}
      <details className="formula">
        <summary>Formula and inputs</summary>
        <p className="num"><code>{meta.formula}</code></p>
        <ul className="bullets">
          {meta.weights && Object.entries(meta.weights).map(([k, w]) => <li key={k}>{k}: w = {w}, λ0 = {meta.lambda0_m?.[k]} m — {meta.sources?.[k]}</li>)}
          <li>I = intensity, s = spread, h = horizon in days. Cells: {meta.sources?.susceptible}.</li>
        </ul>
      </details>
    </Module>
  );
}


const PUOR = ["#7f3b08", "#b35806", "#e08214", "#fdb863", "#f7f7f7", "#b2abd2", "#8073ac", "#542788", "#2d004b"];

export function MapLegend({ mode, layerLabel, layerStops, layerRange, layerUnit, before, after, latest, scn, ctx, ctxSpecs, changeSpec }: {
  mode: Mode; layerLabel: string; layerStops?: string[]; layerRange?: [number, number]; layerUnit: string;
  before: string; after: string; latest: string; scn: ScenarioState; ctx: Context; ctxSpecs: Record<string, LayerSpec>; changeSpec?: LayerSpec;
}) {
  const ramp = layerStops ? `linear-gradient(90deg, ${layerStops.join(",")})` : undefined;
  const radarOn = ctx.radar || mode === "historical";
  const alertsOn = ctx.alerts && (mode !== "future" || scn.showAlerts);
  const lcOn = LC_KEYS.filter((k) => ctx.lc[k]);
  return (
    <aside className={`maplegend ${mode === "future" ? "maplegend-hypo" : ""}`} aria-label="Map legend">
      <p className="ml-title">{mode === "future" ? "Real data and hypothetical scenario" : "Real observations"}</p>
      {ctx.base !== "none" && (
        <div className="ml-row"><span className={`ml-key ${ctx.base === "satellite" ? "ml-sat" : "ml-vec"}`} aria-hidden="true" />
          <span>{ctx.base === "satellite" ? "Optical mosaic, Sentinel-2 cloudless 2023 (EOX), background only" : "OpenStreetMap map, background only"}</span></div>
      )}
      {ctx.hillshade && <div className="ml-row"><span className="ml-key ml-relief" aria-hidden="true" /><span>Shaded relief, AWS Terrain Tiles</span></div>}
      {lcOn.map((k) => {
        const sp = ctxSpecs[k];
        const cols = sp?.colors ? [...new Set(Object.values(sp.colors))] : [];
        return (
          <div className="ml-row" key={k}>
            <span className="ml-key ml-multi" aria-hidden="true">{cols.map((c) => <i key={c} style={{ background: c }} />)}</span>
            <span>{sp?.label ?? k}, ESA WorldCover 2021</span>
          </div>
        );
      })}
      {radarOn && (
        <>
          <div className="ml-row">
            <span className="ml-key ml-real" aria-hidden="true" />
            <span>
              {mode === "historical" ? <>NISAR {layerLabel}: <strong className="num">{shortDate(before)}</strong> | <strong className="num">{shortDate(after)}</strong></>
                : <>NISAR {layerLabel}, latest observation <strong className="num">{shortDate(latest)}</strong></>}
            </span>
          </div>
          {ramp && layerRange && (
            <div className="ml-ramp"><span className="ml-bar" style={{ background: ramp }} /><span className="num">{layerRange[0]} to {layerRange[1]} {layerUnit}</span></div>
          )}
        </>
      )}
      {ctx.changes && changeSpec?.colors && (
        <div className="ml-row"><span className="ml-key ml-multi" aria-hidden="true"><i style={{ background: changeSpec.colors["1"] }} /><i style={{ background: changeSpec.colors["2"], opacity: 0.45 }} /></span>
          <span>Changes detected: persistent, recent only</span></div>
      )}
      {alertsOn && ctx.alertStyle === "level" && (
        <div className="ml-row"><span className="ml-key ml-multi" aria-hidden="true"><i style={{ background: "#e60012" }} /><i style={{ background: "#f0a202" }} /><i style={{ background: "#2a78d6" }} /></span><span>Candidate alerts (real): high, medium, low</span></div>
      )}
      {alertsOn && ctx.alertStyle === "confidence" && (
        <div className="ml-ramp"><span className="ml-bar" style={{ background: `linear-gradient(90deg, ${CONFIDENCE_RAMP.join(",")})` }} /><span className="num">alert confidence 0 to 1</span></div>
      )}
      {ctx.zones && <div className="ml-row"><span className="ml-key ml-zone" aria-hidden="true" /><span>Analysis zones, OpenStreetMap boundaries</span></div>}
      {mode === "future" && (
        <>
          <div className="ml-row"><span className="ml-key ml-hypo" aria-hidden="true" /><span><strong>Hypothetical</strong>: +{scn.horizon}, intensity × {scn.intensity}, spread {scn.spread} m/month</span></div>
          <div className="ml-ramp">
            <span className="ml-bar" style={{ background: `repeating-linear-gradient(135deg, rgba(17,17,17,.5) 0 1.5px, transparent 1.5px 7px), linear-gradient(90deg, ${(scn.view === "diff" ? PUOR : BUPU.slice(1)).join(",")})` }} />
            <span className="num">{scn.view === "diff" ? "−0.3 to +0.3 change of index" : "index 0 to 1"}</span>
          </div>
          <p className="ml-note">Not a forecast. Never stored, never in alerts or statistics.</p>
        </>
      )}
    </aside>
  );
}

const HORIZON_ORDER = ["7d", "15d", "1m", "3m", "6m", "12m"];

export function TimeStrip({ acquisitions, mode, before, after, latest, today, horizon, onPick }: {
  acquisitions: Acquisition[]; mode: Mode; before: string; after: string; latest: string; today: string; horizon: string;
  onPick: (p: { mode: "historical"; date: string } | { mode: "current" } | { mode: "future"; horizon: string }) => void;
}) {
  if (acquisitions.length === 0) return null;
  const first = acquisitions[0].date;
  const pastSpan = Math.max(1, daysBetween(first, latest));
  const PAST = 0.42;
  const x = (iso: string) => {
    const d = daysBetween(latest, iso);
    if (d <= 0) return (1 - -d / pastSpan) * PAST;
    return PAST + Math.sqrt(Math.min(d, 365) / 365) * (1 - PAST);
  };
  const pct = (v: number) => `${(4 + v * 92).toFixed(2)}%`;
  const hz = HORIZON_DAYS[horizon] ?? 91;
  const hzDate = new Date(Date.parse(latest) + hz * 86_400_000).toISOString().slice(0, 10);
  const todayOffset = daysBetween(latest, today);
  return (
    <nav className="timestrip" aria-label="Time: real observations, latest observation and hypothetical future">
      <div className="ts-past" style={{ left: pct(0), width: `calc(${pct(PAST)} - ${pct(0)})` }} aria-hidden="true" />
      <div className="ts-future" style={{ left: pct(PAST), right: "4%" }} aria-hidden="true" />
      {mode === "future" && <div className="ts-hz-band" style={{ left: pct(PAST), right: "4%", transform: `scaleX(${((x(hzDate) - PAST) / (1 - PAST)).toFixed(4)})` }} aria-hidden="true" />}
      <span className="ts-cap ts-cap-past" style={{ left: pct(0) }}>Real observations</span>
      <span className="ts-cap ts-cap-future" style={{ left: pct(PAST + 0.09) }}>Hypothetical horizons, square-root time scale</span>
      {todayOffset > 0 && todayOffset <= 365 && (
        <span className="ts-today num" style={{ left: pct(x(today)) }} title={`Today: no observation processed since ${shortDate(latest)}`}>today</span>
      )}
      {acquisitions.map((a) => {
        const isLatest = a.date === latest;
        const on = (mode === "historical" && (a.date === before || a.date === after)) || (mode !== "historical" && isLatest);
        return (
          <button key={a.date} className={`ts-acq ${on ? "is-on" : ""} ${a.status === "validated" ? "is-validated" : ""}`} style={{ left: pct(x(a.date)) }}
            onClick={() => (isLatest && mode !== "historical" ? onPick({ mode: "current" }) : onPick({ mode: "historical", date: a.date }))}
            aria-label={`${shortDate(a.date)}, real NISAR acquisition, ${a.status}${isLatest ? ", latest" : ""}`} aria-pressed={on}>
            <span className="ts-sq" />
            <span className="ts-lab num">{shortDate(a.date, false)}</span>
          </button>
        );
      })}
      <button className={`ts-latest ${mode === "current" ? "is-on" : ""}`} style={{ left: pct(PAST) }} onClick={() => onPick({ mode: "current" })} aria-pressed={mode === "current"}>
        Latest observation
      </button>
      {HORIZON_ORDER.map((h) => {
        const d = new Date(Date.parse(latest) + HORIZON_DAYS[h] * 86_400_000).toISOString().slice(0, 10);
        const on = mode === "future" && h === horizon;
        return (
          <button key={h} className={`ts-hz ${on ? "is-on" : ""}`} style={{ left: pct(x(d)) }} onClick={() => onPick({ mode: "future", horizon: h })}
            aria-label={`Hypothetical horizon ${h} after the latest observation`} aria-pressed={on}>
            <span className="ts-tick" />
            <span className="ts-lab num">+{h}</span>
          </button>
        );
      })}
    </nav>
  );
}
