import { useState } from "react";
import { useTranslation } from "react-i18next";
import { fmt, shortDate } from "../levels";

export type SeriesPoint = { date: string; hh_db: number | null; hv_db: number | null };

const W = 320;
const H = 150;
const M = { l: 34, r: 40, t: 10, b: 22 };

export function SeriesChart({ series, label }: { series: SeriesPoint[]; label: string }) {
  const { t } = useTranslation();
  const [hover, setHover] = useState<number | null>(null);
  const vals = series.flatMap((s) => [s.hh_db, s.hv_db]).filter((v): v is number => v !== null);
  if (series.length === 0 || vals.length === 0) return <p className="empty">{t("chart.noData")}</p>;
  const t0 = Date.parse(series[0].date);
  const t1 = Date.parse(series[series.length - 1].date);
  const lo = Math.floor(Math.min(...vals) - 1);
  const hi = Math.ceil(Math.max(...vals) + 1);
  const x = (d: string) => M.l + ((Date.parse(d) - t0) / (t1 - t0 || 1)) * (W - M.l - M.r);
  const y = (v: number) => M.t + ((hi - v) / (hi - lo)) * (H - M.t - M.b);
  const ticks: number[] = [];
  const step = hi - lo > 12 ? 4 : 2;
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(v);
  const path = (k: "hh_db" | "hv_db") =>
    series.filter((s) => s[k] !== null).map((s, i) => `${i ? "L" : "M"}${x(s.date)},${y(s[k] as number)}`).join(" ");
  const last = series[series.length - 1];

  return (
    <figure className="series">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t("chart.aria", { label, n: series.length })}
        onMouseLeave={() => setHover(null)}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={M.l} x2={W - M.r} y1={y(v)} y2={y(v)} className="grid" />
            <text x={M.l - 4} y={y(v) + 3} className="tick" textAnchor="end">{v}</text>
          </g>
        ))}
        {series.map((s) => (
          <text key={s.date} x={x(s.date)} y={H - 6} className="tick" textAnchor="middle">{shortDate(s.date, false)}</text>
        ))}
        <path d={path("hv_db")} className="line-hv" />
        <path d={path("hh_db")} className="line-hh" />
        {series.map((s, i) => (
          <g key={s.date}>
            {s.hv_db !== null && <rect x={x(s.date) - 4} y={y(s.hv_db) - 4} width={8} height={8} className="pt-hv" />}
            {s.hh_db !== null && <rect x={x(s.date) - 4} y={y(s.hh_db) - 4} width={8} height={8} className="pt-hh" />}
            <rect x={x(s.date) - 24} y={0} width={48} height={H} fill="transparent" onMouseEnter={() => setHover(i)} />
          </g>
        ))}
        {last.hv_db !== null && <text x={W - M.r + 6} y={y(last.hv_db) + 3} className="dlabel">HV</text>}
        {last.hh_db !== null && <text x={W - M.r + 6} y={y(last.hh_db) + 3} className="dlabel">HH</text>}
        {hover !== null && <line x1={x(series[hover].date)} x2={x(series[hover].date)} y1={M.t} y2={H - M.b} className="cross" />}
        <text x={4} y={M.t + 2} className="tick" transform={`rotate(-90 4 ${M.t + 2})`} textAnchor="end">dB</text>
      </svg>
      {hover !== null && (
        <div className="tip num" style={{ left: `${(x(series[hover].date) / W) * 100}%` }}>
          <strong>{shortDate(series[hover].date)}</strong>
          <span>HV {series[hover].hv_db === null ? t("common.noData") : `${fmt(series[hover].hv_db!, 2)} dB`}</span>
          <span>HH {series[hover].hh_db === null ? t("common.noData") : `${fmt(series[hover].hh_db!, 2)} dB`}</span>
        </div>
      )}
      <table className="sr-only">
        <caption>{label}</caption>
        <thead><tr><th>{t("chart.date")}</th><th>HH dB</th><th>HV dB</th></tr></thead>
        <tbody>{series.map((s) => <tr key={s.date}><td>{s.date}</td><td>{s.hh_db ?? t("common.noData")}</td><td>{s.hv_db ?? t("common.noData")}</td></tr>)}</tbody>
      </table>
    </figure>
  );
}
