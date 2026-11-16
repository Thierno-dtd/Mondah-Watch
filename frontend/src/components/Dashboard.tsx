import { Fragment, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText, getJSON } from "../api";
import { LEVEL_COLORS, LEVEL_THRESHOLDS, fmt, shortDate } from "../levels";
import { useZoneName } from "./AlertPanel";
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
  const { t } = useTranslation();
  const [hover, setHover] = useState<number | null>(null);
  const W = 420, H = 170, m = { l: 28, r: 8, t: 14, b: 24 };
  const max = Math.max(...counts, 1);
  const bw = (W - m.l - m.r) / counts.length;
  const y = (v: number) => m.t + (1 - v / max) * (H - m.t - m.b);
  const ticks = [0, Math.round(max / 2), max];
  return (
    <figure className="series hist">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t("dash.histAria")}>
        {ticks.map((v) => (
          <g key={v}><line className="grid" x1={m.l} x2={W - m.r} y1={y(v)} y2={y(v)} /><text className="tick" x={m.l - 4} y={y(v) + 3} textAnchor="end">{v}</text></g>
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
          <strong>{fmt(bins[hover], 1)} – {fmt(bins[hover + 1], 1)}</strong><span>{t("dash.nAlerts", { count: counts[hover] })}</span>
        </div>
      )}
      <figcaption className="hint">{t("dash.histCaption", { high: fmt(LEVEL_THRESHOLDS.high, 1), medium: fmt(LEVEL_THRESHOLDS.medium, 1) })}</figcaption>
    </figure>
  );
}

type Prec = { alerts: number; confirmed: number; rejected: number; uncertain: number; reviewed: number; precision: number | null; precision_ci95: [number, number] | null };
type Validation = { overall: Prec; by_level: Record<string, Prec>; method: string };

function ValidationModule() {
  const { t } = useTranslation();
  const [v, setV] = useState<Validation | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { getJSON<Validation>("/api/validation").then(setV).catch((e) => setErr(errorText(e, t))); }, [t]);
  return (
    <Module title={t("dash.review")} id="dv">
      {err && <p className="flag" role="alert">{err}</p>}
      {v && (
        <>
          <div className="kf-row num">
            <div><span className="kf">{v.overall.reviewed}</span><span className="kf-label">{t("dash.ofReviewed", { n: v.overall.alerts })}</span></div>
            <div><span className="kf">{v.overall.precision === null ? "n/a" : `${fmt(v.overall.precision * 100, 0)}%`}</span><span className="kf-label">{t("dash.precision")}</span></div>
          </div>
          <table className="dtable num">
            <thead><tr><th scope="col">{t("dash.level")}</th><th scope="col" className="r">{t("dash.confirmed")}</th><th scope="col" className="r">{t("dash.rejected")}</th><th scope="col" className="r">{t("dash.uncertain")}</th><th scope="col" className="r">{t("dash.precisionCi")}</th></tr></thead>
            <tbody>
              {(["high", "medium", "low"] as const).map((l) => {
                const x = v.by_level[l];
                return (
                  <tr key={l}>
                    <th scope="row"><span className="lvl" style={{ background: LEVEL_COLORS[l], marginRight: 6 }} />{t(`level.${l}`)}</th>
                    <td className="r">{x.confirmed}</td><td className="r">{x.rejected}</td><td className="r">{x.uncertain}</td>
                    <td className="r">{x.precision === null ? t("dash.notEnough") : `${fmt(x.precision * 100, 0)}% (${fmt(x.precision_ci95![0] * 100, 0)}–${fmt(x.precision_ci95![1] * 100, 0)})`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="hint">{t("dash.validationMethod")}</p>
        </>
      )}
    </Module>
  );
}

function ClassificationModule() {
  const { t } = useTranslation();
  const [c, setC] = useState<Parameters<typeof ConfusionTable>[0]["c"] | null>(null);
  useEffect(() => { getJSON<Parameters<typeof ConfusionTable>[0]["c"]>("/api/classification").then(setC).catch(() => setC({ available: false })); }, []);
  if (!c) return null;
  return (
    <Module title={t("dash.classification")} id="dcl" className="dash-wide">
      {c.available ? (
        <>
          <div className="kf-row num">
            <div><span className="kf">{fmt((c.overall_agreement ?? 0) * 100, 1)}%</span><span className="kf-label">{t("dash.agreement")}</span></div>
            <div><span className="kf">{fmt(c.kappa ?? 0, 2)}</span><span className="kf-label">kappa</span></div>
            <div><span className="kf">{fmt(c.n_test ?? 0, 0)}</span><span className="kf-label">{t("dash.testPixels")}</span></div>
          </div>
          <ConfusionTable c={c} />
          <p className="hint">{t("dash.classNote")}</p>
        </>
      ) : <p className="empty">{t("dash.classMissing")}</p>}
    </Module>
  );
}

export function Dashboard({ onZone }: { onZone: (slug: string) => void }) {
  const { t } = useTranslation();
  const [state, setState] = useState<{ s: "loading" } | { s: "error"; m: string } | { s: "ok"; d: Stats }>({ s: "loading" });
  const [retry, setRetry] = useState(0);
  const zoneNameFn = useZoneName(null);
  useEffect(() => {
    const ac = new AbortController();
    setState({ s: "loading" });
    getJSON<Stats>("/api/stats", ac.signal)
      .then((d) => setState({ s: "ok", d }))
      .catch((e) => { if (e.name !== "AbortError") setState({ s: "error", m: errorText(e, t) }); });
    return () => ac.abort();
  }, [retry, t]);

  if (state.s === "loading") return <main className="dash"><p className="loading-block" role="status">{t("dash.loading")}</p></main>;
  if (state.s === "error") return (
    <main className="dash"><div className="state-error" role="alert"><p>{t("dash.loadError")} {state.m}</p><button className="btn-primary" onClick={() => setRetry((r) => r + 1)}>{t("common.retry")}</button></div></main>
  );
  const d = state.d;
  const zname = zoneNameFn;
  const [p0, p1] = d.periods.persistent;
  const [r0, r1] = d.periods.recent;
  const zones = d.zones.filter((z) => !z.error);
  const maxP = Math.max(...zones.map((z) => z.persistent_change_ha), 1);
  const totalAlerts = Object.values(d.alert_types).reduce((a, b) => a + b, 0);

  return (
    <main className="dash">
      <div className="dash-grid">
        <Module title={t("dash.changeByZone")} id="dz" className="dash-wide">
          <table className="dtable num">
            <thead>
              <tr>
                <th scope="col">{t("alerts.zone")}</th>
                <th scope="col" className="r">{t("dash.areaKm2")}</th>
                <th scope="col" className="r">{t("dash.persistentHa")}<br /><small>{t("dash.persistentPeriod", { a: shortDate(p0, false), b: shortDate(p1, false), c: r1 ? shortDate(r1, false) : "" })}</small></th>
                <th scope="col" className="bars-col" aria-hidden="true" />
                <th scope="col" className="r">{t("dash.recentHa")}<br /><small>{t("dash.recentPeriod", { a: shortDate(r0, false), b: shortDate(r1, false) })}</small></th>
                <th scope="col" className="r">{t("dash.alerts")}</th>
                <th scope="col" className="r">{t("level.high")}</th>
                <th scope="col" className="r">{t("dash.med")}</th>
                <th scope="col" className="r">{t("level.low")}</th>
                <th scope="col" className="r">{t("dash.alertHa")}</th>
              </tr>
            </thead>
            <tbody>
              {zones.map((z) => (
                <tr key={z.slug}>
                  <th scope="row"><button className="linkish" onClick={() => onZone(z.slug)}>{zname(z.slug)}</button>{z.derived && <span className="tag tag-line tag-xs">{t("dash.derived")}</span>}</th>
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
                <th scope="row">{t("dash.whole")}</th>
                <td className="r">{fmt(d.study_area.valid_km2, 0)}</td>
                <td className="r"><strong>{fmt(d.study_area.persistent_change_ha, 1)}</strong></td>
                <td />
                <td className="r">{fmt(d.study_area.recent_change_ha, 1)}</td>
                <td className="r">{totalAlerts}</td>
                <td colSpan={4} />
              </tr>
            </tbody>
          </table>
          <p className="hint">{t("dash.zoneNote")}</p>
        </Module>

        <Module title={t("dash.confidence")} id="dc">
          <Histogram bins={d.confidence_histogram.bins} counts={d.confidence_histogram.counts} />
        </Module>

        <ValidationModule />

        <Module title={t("dash.types")} id="dt">
          <dl className="facts num">
            {Object.entries(d.alert_types).map(([k, v]) => <Fragment key={k}><dt>{t(`alertType.${k}`, { defaultValue: k })}</dt><dd>{v}</dd></Fragment>)}
            <dt>{t("dash.candidateNotReviewed")}</dt><dd>{d.validation.candidate}</dd>
            <dt>{t("dash.confirmedByPerson")}</dt><dd>{d.validation.confirmed}</dd>
            <dt>{t("dash.rejected")}</dt><dd>{d.validation.rejected}</dd>
            <dt>{t("dash.uncertain")}</dt><dd>{d.validation.uncertain}</dd>
          </dl>
          <p className="hint">{t("dash.typesNote")}</p>
        </Module>

        <ClassificationModule />

        {zones.map((z) => (
          <Module key={z.slug} title={zname(z.slug, true)} id={`lc-${z.slug}`}>
            <p className="hint">{t("dash.lcInZone")}</p>
            <Bars data={z.worldcover_ha} unit="ha" />
            {z.classification_ha && (<><h3 className="sub">{t("point.radarClass")}</h3><Bars data={z.classification_ha} unit="ha" /></>)}
          </Module>
        ))}
      </div>
    </main>
  );
}
