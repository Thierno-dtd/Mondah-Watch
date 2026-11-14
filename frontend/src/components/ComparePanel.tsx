import type { Acquisition } from "../api";
import { shortDate } from "../levels";
import { Module } from "./Module";

type Props = {
  acquisitions: Acquisition[];
  on: boolean;
  onToggle: (v: boolean) => void;
  before: string;
  after: string;
  onBefore: (d: string) => void;
  onAfter: (d: string) => void;
  enabled: boolean;
};

export function ComparePanel(p: Props) {
  return (
    <Module
      title="Compare"
      id="compare"
      aside={
        <label className="switch">
          <input type="checkbox" checked={p.on && p.enabled} disabled={!p.enabled} onChange={(e) => p.onToggle(e.target.checked)} />
          <span>{p.on && p.enabled ? "Swipe on" : "Swipe off"}</span>
        </label>
      }
    >
      <div className="compare-grid">
        <label>
          <span>Left</span>
          <select value={p.before} onChange={(e) => p.onBefore(e.target.value)} disabled={!p.enabled}>
            {p.acquisitions.map((a) => <option key={a.date} value={a.date}>{shortDate(a.date)}</option>)}
          </select>
        </label>
        <label>
          <span>Right</span>
          <select value={p.after} onChange={(e) => p.onAfter(e.target.value)} disabled={!p.enabled}>
            {p.acquisitions.map((a) => <option key={a.date} value={a.date}>{shortDate(a.date)}</option>)}
          </select>
        </label>
      </div>
      <p className="hint">
        {p.enabled
          ? "Drag the red seam, or focus it and use the arrow keys (Shift for larger steps)."
          : "Swipe compares two dates of a backscatter layer. Choose HV, HH, the composite, the ratio or the index."}
      </p>
    </Module>
  );
}
