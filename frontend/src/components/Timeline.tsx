import { Pause, Play, SkipBack, SkipForward } from "lucide-react";
import type { Acquisition } from "../api";
import { daysBetween, shortDate } from "../levels";
import { Module } from "./Module";

type Props = {
  acquisitions: Acquisition[];
  date: string;
  onDate: (d: string) => void;
  playing: boolean;
  onPlay: (p: boolean) => void;
  enabled: boolean;
  disabledReason?: string;
};

export function Timeline(p: Props) {
  const a = p.acquisitions;
  if (a.length === 0) return null;
  const span = daysBetween(a[0].date, a[a.length - 1].date) || 1;
  const idx = Math.max(0, a.findIndex((x) => x.date === p.date));
  const step = (d: number) => p.onDate(a[(idx + d + a.length) % a.length].date);

  return (
    <Module
      title="Acquisitions"
      id="acq"
      aside={
        <div className="icon-row">
          <button className="icon-btn" onClick={() => step(-1)} disabled={!p.enabled} aria-label="Previous acquisition"><SkipBack size={14} strokeWidth={1.5} /></button>
          <button className="icon-btn" onClick={() => p.onPlay(!p.playing)} disabled={!p.enabled} aria-label={p.playing ? "Pause playback" : "Play through acquisitions"} aria-pressed={p.playing}>
            {p.playing ? <Pause size={14} strokeWidth={1.5} /> : <Play size={14} strokeWidth={1.5} />}
          </button>
          <button className="icon-btn" onClick={() => step(1)} disabled={!p.enabled} aria-label="Next acquisition"><SkipForward size={14} strokeWidth={1.5} /></button>
        </div>
      }
    >
      <div className="tl" role="radiogroup" aria-label="Acquisition date" aria-disabled={!p.enabled}>
        <div className="tl-axis" aria-hidden="true" />
        {a.slice(1).map((x, i) => {
          const d = daysBetween(a[i].date, x.date);
          const mid = (daysBetween(a[0].date, a[i].date) + d / 2) / span;
          return <span key={x.date} className="tl-gap num" style={{ left: `${mid * 100}%` }} aria-hidden="true">{d} d</span>;
        })}
        {a.map((x, i) => {
          const pos = daysBetween(a[0].date, x.date) / span;
          const on = x.date === p.date;
          return (
            <button
              key={x.date}
              role="radio"
              aria-checked={on}
              disabled={!p.enabled}
              className={`tl-stop ${on ? "is-on" : ""} ${i === 0 ? "first" : i === a.length - 1 ? "last" : ""}`}
              style={{ left: `${pos * 100}%` }}
              onClick={() => p.onDate(x.date)}
              aria-label={`${shortDate(x.date)}, ${x.status} product`}
            >
              <span className={`tl-dot ${x.status === "validated" ? "tl-validated" : ""}`} />
              <span className="tl-date num">{shortDate(x.date, false)}</span>
            </button>
          );
        })}
      </div>
      <p className="tl-key">
        <span><span className="tl-dot" aria-hidden="true" />Provisional product</span>
        <span><span className="tl-dot tl-validated" aria-hidden="true" />Validated product</span>
      </p>
      {!p.enabled && p.disabledReason && <p className="hint">{p.disabledReason}</p>}
    </Module>
  );
}
