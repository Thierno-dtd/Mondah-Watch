import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Box, RotateCcw } from "lucide-react";
import type { Acquisition, LayerSpec, Meta } from "../api";
import { CONFIDENCE_RAMP, LC_KEYS, type Context } from "../mapstyle";
import { errorText, getJSON } from "../api";
import { daysBetween, fmt, shortDate, signed } from "../levels";
import { useLayerText } from "./LayerPanel";
import { Module } from "./Module";
import { BUPU } from "./MapView";

export type Mode = "historical" | "current" | "future";
export const MODES: { key: Mode; kind: "real" | "hypothetical" }[] = [
  { key: "historical", kind: "real" },
  { key: "current", kind: "real" },
  { key: "future", kind: "hypothetical" },
];

export type KnownPass = { date: string; stage: string; polarization: string; usable: boolean; reason: string; local: boolean };

export function seasonKey(iso: string): string {
  const m = Number(iso.slice(5, 7));
  if (m >= 6 && m <= 9) return "longDry";
  if (m >= 10 && m <= 11) return "shortRainy";
  if (m === 12 || m === 1) return "shortDry";
  return "longRainy";
}

export function ModeBar({ mode, onMode, label }: { mode: Mode; onMode: (m: Mode) => void; label: string }) {
  const { t } = useTranslation();
  const kind = MODES.find((x) => x.key === mode)!.kind;
  return (
    <div className="modebar">
      <div className="seg seg-mode" role="radiogroup" aria-label={t("mode.aria")}>
        {MODES.map((x) => (
          <button key={x.key} role="radio" aria-checked={mode === x.key} className={`${mode === x.key ? "is-on" : ""} ${x.kind === "hypothetical" ? "is-hypo" : ""}`} onClick={() => onMode(x.key)}>
            {t(`mode.${x.key}`)}
          </button>
        ))}
      </div>
      <p className={`mode-chip ${kind === "hypothetical" ? "mode-chip-hypo" : ""}`} aria-live="polite">
        <strong>{kind === "hypothetical" ? t("mode.chipHypo") : t("mode.chipReal")}</strong>
        <span className="num">{label}</span>
      </p>
    </div>
  );
}

function ProductCard({ a, side, offsets }: { a: Acquisition; side: string; offsets?: { hh: number; hv: number } }) {
  const { t } = useTranslation();
  return (
    <div className="pcard">
      <p className="pcard-head"><span className="pcard-side">{side}</span><strong className="num">{shortDate(a.date)}</strong>
        <span className={`tag ${a.status === "validated" ? "tag-ink" : "tag-line"}`}>{t(`productStatus.${a.status}`)}</span></p>
      <dl className="facts num">
        <dt>{t("product.product")}</dt><dd>NISAR L2 GCOV, {t(`product.pass.${a.pass.toLowerCase()}`, { defaultValue: a.pass.toLowerCase() })}</dd>
        <dt>{t("product.version")}</dt><dd>{a.product_version}</dd>
        <dt>{t("product.season")}</dt><dd>{t(`season.${seasonKey(a.date)}`)}</dd>
        {offsets && <><dt>{t("product.correction")}</dt><dd>HH {signed(-offsets.hh)} · HV {signed(-offsets.hv)} dB</dd></>}
      </dl>
      <p className="granule" title={a.granule_id}>{a.granule_id}</p>
    </div>
  );
}

function reasonText(t: (k: string, o?: Record<string, unknown>) => string, k: KnownPass): string {
  if (k.usable) return t("hist.usableNotLocal");
  return k.polarization !== "DHDH" ? t("hist.reasonNoHv", { pol: k.polarization }) : t("hist.reasonPartial");
}

export function HistoricalPanel({ meta, known, before, after, onBefore, onAfter }: {
  meta: Meta; known: KnownPass[]; before: string; after: string; onBefore: (d: string) => void; onAfter: (d: string) => void;
}) {
  const { t } = useTranslation();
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
  const notLocal = known.filter((k) => k.usable && !k.local);
  const [slot, setSlot] = useState<"A" | "B">("A");
  const diffs: string[] = [];
  const limits: string[] = [];
  if (A && B) {
    const dd = daysBetween(A.date, B.date);
    diffs.push(dd < 0 ? t("hist.daysApartReversed", { count: Math.abs(dd) }) : t("hist.daysApart", { count: Math.abs(dd) }));
    if (A.product_version !== B.product_version) diffs.push(t("hist.diffVersion", { a: A.product_version, b: B.product_version }));
    if (A.status !== B.status) diffs.push(t("hist.diffStatus", { a: t(`productStatus.${A.status}`), b: t(`productStatus.${B.status}`) }));
    if (seasonKey(A.date) !== seasonKey(B.date)) diffs.push(t("hist.diffSeason", { a: t(`season.${seasonKey(A.date)}`), b: t(`season.${seasonKey(B.date)}`) }));
    if (A.date === B.date) diffs.push(t("hist.same"));
    limits.push(t("hist.limitHarmonised"));
    limits.push(t("hist.limitTide"));
    if (A.product_version !== B.product_version) limits.push(t("hist.limitCalibration"));
    limits.push(t("hist.limitNoInterp"));
  }

  function pick(d: string) {
    if (slot === "A") { onBefore(d); setSlot("B"); } else { onAfter(d); setSlot("A"); }
  }

  return (
    <Module title={t("mode.historical")} id="hist">
      <p className="hint">{t("hist.intro")}</p>
      <div className="seg seg-xs" role="radiogroup" aria-label={t("hist.sideAria")}>
        <button role="radio" aria-checked={slot === "A"} className={slot === "A" ? "is-on" : ""} onClick={() => setSlot("A")}>{t("hist.setLeft")}</button>
        <button role="radio" aria-checked={slot === "B"} className={slot === "B" ? "is-on" : ""} onClick={() => setSlot("B")}>{t("hist.setRight")}</button>
      </div>
      <div className="htl" aria-label={t("hist.timelineAria")}>
        <div className="htl-axis" aria-hidden="true" />
        {inWindow.filter((k) => !acq.some((a) => a.date === k.date)).map((k) => (
          <span key={k.date + k.polarization} className={`htl-tick ${k.usable ? "htl-usable" : ""}`} style={{ left: `${(daysBetween(t0, k.date) / span) * 100}%` }}
            title={`${shortDate(k.date)}: ${k.polarization}, ${t(`stage.${k.stage}`, { defaultValue: k.stage })}, ${reasonText(t, k)}`} />
        ))}
        {acq.map((a) => {
          const isA = a.date === before, isB = a.date === after;
          return (
            <button key={a.date} className={`htl-stop ${isA ? "is-a" : ""} ${isB ? "is-b" : ""}`} style={{ left: `${(daysBetween(t0, a.date) / span) * 100}%` }}
              onClick={() => pick(a.date)} aria-label={`${shortDate(a.date)}, ${t(`productStatus.${a.status}`)}${isA ? `, ${t("hist.leftSide")}` : ""}${isB ? `, ${t("hist.rightSide")}` : ""}`}>
              <span className="htl-dot" />
              <span className="htl-label num">{shortDate(a.date, false)}{isA ? ` · ${t("hist.L")}` : ""}{isB ? ` · ${t("hist.R")}` : ""}</span>
            </button>
          );
        })}
      </div>
      <p className="hint num">
        {t("hist.processedOf", { n: acq.length, total: known.length || acq.length })}
        {earlier.length > 0 && ` ${t("hist.earlier", { count: earlier.length, from: shortDate(earlier[0].date), to: shortDate(earlier[earlier.length - 1].date), reasons: [...new Set(earlier.map((e) => reasonText(t, e)))].join("; ") })}`}
        {notLocal.length > 0 && ` ${t("hist.notDownloaded", { dates: notLocal.map((k) => shortDate(k.date, false)).join(", ") })}`}
      </p>
      {A && <ProductCard a={A} side={t("hist.leftTop")} offsets={h[A.date] ? { hh: h[A.date].hh.offset_db, hv: h[A.date].hv.offset_db } : undefined} />}
      {B && <ProductCard a={B} side={t("hist.rightBottom")} offsets={h[B.date] ? { hh: h[B.date].hh.offset_db, hv: h[B.date].hv.offset_db } : undefined} />}
      {diffs.length > 0 && (<><h3 className="sub">{t("hist.differences")}</h3><ul className="bullets">{diffs.map((d) => <li key={d}>{d}</li>)}</ul></>)}
      {limits.length > 0 && (<><h3 className="sub">{t("hist.limits")}</h3><ul className="bullets">{limits.map((d) => <li key={d}>{d}</li>)}</ul></>)}
    </Module>
  );
}

export function CurrentPanel({ meta }: { meta: Meta }) {
  const { t } = useTranslation();
  const last = meta.acquisitions[meta.acquisitions.length - 1];
  if (!last) return null;
  return (
    <Module title={t("mode.current")} id="cur">
      <p className="hint">{t("current.intro", { date: shortDate(meta.acquisitions[0].date) })}</p>
      <ProductCard a={last} side={t("current.latest")} />
      <p className="hint">{t("current.daysSince")} <span className="num">{daysBetween(last.date, new Date().toISOString().slice(0, 10))}</span>. {t("current.nothingAfter")}</p>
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

type ScenarioStats = {
  susceptible_ha: number; mangrove_ha: number; exposure_current_ha: Record<string, number>; exposure_scenario_ha: Record<string, number>;
  mean_current: number; mean_scenario: number; observed_span_days: number; flags: string[]; note: string;
};
export type ScenarioMeta = { available: boolean; reason?: string; formula?: string; weights?: Record<string, number>; lambda0_m?: Record<string, number>; corners?: number[][]; horizons?: Record<string, number>; observed_span_days?: number; sources?: Record<string, string> };

export function scenarioQuery(s: ScenarioState): string {
  return `h=${s.horizon}&i=${s.intensity}&s=${s.spread}&wr=${s.wr}&wb=${s.wb}&wc=${s.wc}`;
}

export function ScenarioPanel({ meta, state, onState, lastDate }: { meta: ScenarioMeta | null; state: ScenarioState; onState: (s: ScenarioState) => void; lastDate: string }) {
  const { t } = useTranslation();
  const [st, setSt] = useState<ScenarioStats | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const q = scenarioQuery(state);
  useEffect(() => {
    if (!meta?.available) return;
    const ac = new AbortController();
    const tm = window.setTimeout(() => {
      getJSON<ScenarioStats>(`/api/scenario/stats?${q}`, ac.signal).then((x) => { setSt(x); setErr(null); }).catch((e) => { if (e.name !== "AbortError") setErr(errorText(e, t)); });
    }, 150);
    return () => { ac.abort(); window.clearTimeout(tm); };
  }, [q, meta?.available, t]);

  if (!meta) return <Module title={t("mode.future")} id="scn"><p className="empty" role="status">{t("scenario.loading")}</p></Module>;
  if (!meta.available) return <Module title={t("mode.future")} id="scn"><p className="flag">{t("scenario.unavailable")} {meta.reason}</p></Module>;
  const hi = HORIZON_KEYS.indexOf(state.horizon);
  const days = meta.horizons?.[state.horizon] ?? 0;
  const set = (p: Partial<ScenarioState>) => onState({ ...state, ...p });
  const levels = [">=0.25", ">=0.5", ">=0.75"];

  return (
    <Module title={t("mode.future")} id="scn" className="module-hypo"
      aside={<button className="icon-link" onClick={() => onState({ ...SCENARIO_DEFAULT, threeD: state.threeD })}><RotateCcw size={13} strokeWidth={1.5} />{t("common.reset")}</button>}>
      <p className="hypo-banner"><strong>{t("scenario.notForecast")}</strong> {t("scenario.banner", { days: meta.observed_span_days })}</p>

      <label className="slider">
        <span>{t("scenario.horizonAfter", { date: shortDate(lastDate) })}</span>
        <input type="range" min={0} max={HORIZON_KEYS.length - 1} step={1} value={hi} onChange={(e) => set({ horizon: HORIZON_KEYS[Number(e.target.value)] })}
          aria-valuetext={t(`horizon.${state.horizon}`)} />
        <output className="num">{t(`horizon.${state.horizon}`)}</output>
      </label>
      <div className="ticks num" aria-hidden="true">{HORIZON_KEYS.map((k) => <span key={k}>{t(`horizonShort.${k}`)}</span>)}</div>

      <label className="slider">
        <span>{t("scenario.intensity")}</span>
        <input type="range" min={0.5} max={2} step={0.1} value={state.intensity} onChange={(e) => set({ intensity: Number(e.target.value) })} />
        <output className="num">× {fmt(state.intensity, 1)}</output>
      </label>
      <label className="slider">
        <span>{t("scenario.spread")}</span>
        <input type="range" min={0} max={500} step={25} value={state.spread} onChange={(e) => set({ spread: Number(e.target.value) })} />
        <output className="num">{t("scenario.perMonth", { m: state.spread })}</output>
      </label>

      <div className="seg seg-xs" role="radiogroup" aria-label={t("scenario.displayAria")}>
        <button role="radio" aria-checked={state.view === "index"} className={state.view === "index" ? "is-on" : ""} onClick={() => set({ view: "index" })}>{t("scenario.viewIndex")}</button>
        <button role="radio" aria-checked={state.view === "diff"} className={state.view === "diff" ? "is-on" : ""} onClick={() => set({ view: "diff" })}>{t("scenario.viewDiff")}</button>
      </div>

      <details className="formula">
        <summary>{t("scenario.weights")}</summary>
        {(["wr", "wb", "wc"] as const).map((k) => (
          <label className="slider" key={k}>
            <span>{t(`scenario.weight.${k}`)}</span>
            <input type="range" min={0} max={1} step={0.05} value={state[k]} onChange={(e) => set({ [k]: Number(e.target.value) } as Partial<ScenarioState>)} />
            <output className="num">{fmt(state[k], 2)}</output>
          </label>
        ))}
        <p className="hint">{t("scenario.weightsNote")}</p>
      </details>

      <div className="toggles">
        <label className="switch"><input type="checkbox" checked={state.threeD} onChange={(e) => set({ threeD: e.target.checked })} /><Box size={13} strokeWidth={1.5} /><span>{t("scenario.columns3d")}</span></label>
        <label className="switch"><input type="checkbox" checked={state.showAlerts} onChange={(e) => set({ showAlerts: e.target.checked })} /><span>{t("scenario.realAlerts")}</span></label>
        <label className="switch"><input type="checkbox" checked={state.hatch} onChange={(e) => set({ hatch: e.target.checked })} /><span>{t("scenario.hatching")}</span></label>
      </div>

      {err && <p className="flag" role="alert">{err}</p>}
      {st && (
        <>
          {days > (st.observed_span_days ?? 0) && <p className="flag">{t("scenario.beyond", { days, span: st.observed_span_days })}</p>}
          {st.flags.includes("assumptions_unchanged") && <p className="flag">{t("scenario.unchanged", { date: shortDate(lastDate) })}</p>}
          <table className="dtable num">
            <caption className="hint">{t("scenario.tableCaption", { km2: fmt(st.susceptible_ha / 100, 0) })}</caption>
            <thead><tr><th scope="col">{t("scenario.index")}</th><th scope="col" className="r">{t("scenario.latestObs")}</th><th scope="col" className="r">{t("scenario.scenario")}</th></tr></thead>
            <tbody>{levels.map((l) => (
              <tr key={l}><th scope="row">{l.replace(">=", "≥ ")}</th><td className="r">{fmt(st.exposure_current_ha[l] / 100, 0)} km²</td><td className="r"><strong>{fmt(st.exposure_scenario_ha[l] / 100, 0)} km²</strong></td></tr>
            ))}</tbody>
          </table>
        </>
      )}
      <details className="formula">
        <summary>{t("scenario.formula")}</summary>
        <p className="num"><code>{meta.formula}</code></p>
        <ul className="bullets">
          {meta.weights && Object.entries(meta.weights).map(([k, w]) => <li key={k}>{t(`scenario.source.${k}`, { w, l: meta.lambda0_m?.[k] })}</li>)}
          <li>{t("scenario.symbols")}</li>
        </ul>
      </details>
    </Module>
  );
}


const PUOR = ["#7f3b08", "#b35806", "#e08214", "#fdb863", "#f7f7f7", "#b2abd2", "#8073ac", "#542788", "#2d004b"];

export function MapLegend({ mode, layerLabel, layerStops, layerRange, layerUnit, before, after, latest, scn, ctx, ctxSpecs, changeSpec, view3d }: {
  mode: Mode; layerLabel: string; layerStops?: string[]; layerRange?: [number, number]; layerUnit: string;
  before: string; after: string; latest: string; scn: ScenarioState; ctx: Context; ctxSpecs: Record<string, LayerSpec>; changeSpec?: LayerSpec;
  view3d: { exaggeration: number; buildings: boolean } | null;
}) {
  const { t } = useTranslation();
  const lt = useLayerText();
  const ramp = layerStops ? `linear-gradient(90deg, ${layerStops.join(",")})` : undefined;
  const radarOn = ctx.radar || mode === "historical";
  const alertsOn = ctx.alerts && (mode !== "future" || scn.showAlerts);
  const lcOn = LC_KEYS.filter((k) => ctx.lc[k]);
  return (
    <aside className={`maplegend ${mode === "future" ? "maplegend-hypo" : ""}`} aria-label={t("legend.aria")}>
      <p className="ml-title">{mode === "future" ? t("legend.titleHypo") : t("legend.titleReal")}</p>
      {ctx.base !== "none" && (
        <div className="ml-row"><span className={`ml-key ${ctx.base === "satellite" ? "ml-sat" : "ml-vec"}`} aria-hidden="true" />
          <span>{ctx.base === "satellite" ? t("legend.satellite") : t("legend.vector")}</span></div>
      )}
      {ctx.hillshade && <div className="ml-row"><span className="ml-key ml-relief" aria-hidden="true" /><span>{t("legend.relief")}</span></div>}
      {lcOn.map((k) => {
        const sp = ctxSpecs[k];
        const cols = sp?.colors ? [...new Set(Object.values(sp.colors))] : [];
        return (
          <div className="ml-row" key={k}>
            <span className="ml-key ml-multi" aria-hidden="true">{cols.map((c) => <i key={c} style={{ background: c }} />)}</span>
            <span>{t("legend.worldcover", { name: lt.label(k, sp) })}</span>
          </div>
        );
      })}
      {radarOn && (
        <>
          <div className="ml-row">
            <span className="ml-key ml-real" aria-hidden="true" />
            <span>
              {mode === "historical" ? <>NISAR {layerLabel}: <strong className="num">{shortDate(before)}</strong> | <strong className="num">{shortDate(after)}</strong></>
                : <>{t("legend.radarLatest", { layer: layerLabel })} <strong className="num">{shortDate(latest)}</strong></>}
            </span>
          </div>
          {ramp && layerRange && (
            <div className="ml-ramp"><span className="ml-bar" style={{ background: ramp }} /><span className="num">{t("legend.range", { lo: layerRange[0], hi: layerRange[1], unit: layerUnit })}</span></div>
          )}
        </>
      )}
      {ctx.changes && changeSpec?.colors && (
        <div className="ml-row"><span className="ml-key ml-multi" aria-hidden="true"><i style={{ background: changeSpec.colors["1"] }} /><i style={{ background: changeSpec.colors["2"], opacity: 0.45 }} /></span>
          <span>{t("legend.changes")}</span></div>
      )}
      {alertsOn && ctx.alertStyle === "level" && (
        <div className="ml-row"><span className="ml-key ml-multi" aria-hidden="true"><i style={{ background: "#e60012" }} /><i style={{ background: "#f0a202" }} /><i style={{ background: "#2a78d6" }} /></span><span>{t("legend.alertsLevel")}</span></div>
      )}
      {alertsOn && ctx.alertStyle === "confidence" && (
        <div className="ml-ramp"><span className="ml-bar" style={{ background: `linear-gradient(90deg, ${CONFIDENCE_RAMP.join(",")})` }} /><span className="num">{t("legend.alertsConfidence")}</span></div>
      )}
      {ctx.zones && <div className="ml-row"><span className="ml-key ml-zone" aria-hidden="true" /><span>{t("legend.zones")}</span></div>}
      {view3d && (
        <>
          <div className="ml-row"><span className="ml-key ml-relief" aria-hidden="true" /><span>{t("legend.terrain3d", { x: fmt(view3d.exaggeration, 1) })}</span></div>
          {alertsOn && <div className="ml-row"><span className="ml-key ml-multi" aria-hidden="true"><i style={{ background: "#e60012" }} /></span><span>{t("legend.alerts3d")}</span></div>}
          {view3d.buildings && <div className="ml-row"><span className="ml-key ml-bld" aria-hidden="true" /><span>{t("legend.buildings3d")}</span></div>}
        </>
      )}
      {mode === "future" && (
        <>
          <div className="ml-row"><span className="ml-key ml-hypo" aria-hidden="true" /><span><strong>{t("legend.hypo")}</strong>: {t("legend.hypoParams", { horizon: t(`horizon.${scn.horizon}`), i: fmt(scn.intensity, 1), s: scn.spread })}</span></div>
          <div className="ml-ramp">
            <span className="ml-bar" style={{ background: `repeating-linear-gradient(135deg, rgba(17,17,17,.5) 0 1.5px, transparent 1.5px 7px), linear-gradient(90deg, ${(scn.view === "diff" ? PUOR : BUPU.slice(1)).join(",")})` }} />
            <span className="num">{scn.view === "diff" ? t("legend.diffRange") : t("legend.indexRange")}</span>
          </div>
          <p className="ml-note">{t("legend.hypoNote")}</p>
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
  const { t } = useTranslation();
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
    <nav className="timestrip" aria-label={t("strip.aria")}>
      <div className="ts-past" style={{ left: pct(0), width: `calc(${pct(PAST)} - ${pct(0)})` }} aria-hidden="true" />
      <div className="ts-future" style={{ left: pct(PAST), right: "4%" }} aria-hidden="true" />
      {mode === "future" && <div className="ts-hz-band" style={{ left: pct(PAST), right: "4%", transform: `scaleX(${((x(hzDate) - PAST) / (1 - PAST)).toFixed(4)})` }} aria-hidden="true" />}
      <span className="ts-cap ts-cap-past" style={{ left: pct(0) }}>{t("strip.real")}</span>
      <span className="ts-cap ts-cap-future" style={{ left: pct(PAST + 0.09) }}>{t("strip.future")}</span>
      {todayOffset > 0 && todayOffset <= 365 && (
        <span className="ts-today num" style={{ left: pct(x(today)) }} title={t("strip.todayTitle", { date: shortDate(latest) })}>{t("strip.today")}</span>
      )}
      {acquisitions.map((a) => {
        const isLatest = a.date === latest;
        const on = (mode === "historical" && (a.date === before || a.date === after)) || (mode !== "historical" && isLatest);
        return (
          <button key={a.date} className={`ts-acq ${on ? "is-on" : ""} ${a.status === "validated" ? "is-validated" : ""}`} style={{ left: pct(x(a.date)) }}
            onClick={() => (isLatest && mode !== "historical" ? onPick({ mode: "current" }) : onPick({ mode: "historical", date: a.date }))}
            aria-label={t("strip.acqAria", { date: shortDate(a.date), status: t(`productStatus.${a.status}`) }) + (isLatest ? `, ${t("strip.latestShort")}` : "")} aria-pressed={on}>
            <span className="ts-sq" />
            <span className="ts-lab num">{shortDate(a.date, false)}</span>
          </button>
        );
      })}
      <button className={`ts-latest ${mode === "current" ? "is-on" : ""}`} style={{ left: pct(PAST) }} onClick={() => onPick({ mode: "current" })} aria-pressed={mode === "current"}>
        {t("strip.latest")}
      </button>
      {HORIZON_ORDER.map((h) => {
        const d = new Date(Date.parse(latest) + HORIZON_DAYS[h] * 86_400_000).toISOString().slice(0, 10);
        const on = mode === "future" && h === horizon;
        return (
          <button key={h} className={`ts-hz ${on ? "is-on" : ""}`} style={{ left: pct(x(d)) }} onClick={() => onPick({ mode: "future", horizon: h })}
            aria-label={t("strip.hzAria", { horizon: t(`horizon.${h}`) })} aria-pressed={on}>
            <span className="ts-tick" />
            <span className="ts-lab num">+{t(`horizonShort.${h}`)}</span>
          </button>
        );
      })}
    </nav>
  );
}
