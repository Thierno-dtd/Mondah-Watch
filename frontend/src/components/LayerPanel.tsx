import type { LayerSpec, Pair } from "../api";
import { fmt, shortDate } from "../levels";
import { Module } from "./Module";

export const LAYER_ORDER = ["hv", "hh", "rgb", "ratio", "rvi", "change", "classification", "alerts"] as const;

type Props = {
  layers: Record<string, LayerSpec>;
  layer: string;
  onLayer: (l: string) => void;
  opacity: number;
  onOpacity: (o: number) => void;
  pairs: Pair[];
  pair: string;
  onPair: (k: string) => void;
};

function Ramp({ spec }: { spec: LayerSpec }) {
  if (spec.stops && spec.range) {
    const [lo, hi] = spec.range;
    const mid = (lo + hi) / 2;
    const digits = Math.abs(hi - lo) <= 2 ? 1 : 0;
    return (
      <div className="ramp" aria-hidden="true">
        <div className="ramp-bar" style={{ background: `linear-gradient(90deg, ${spec.stops.join(",")})` }} />
        <div className="ramp-ticks num">
          <span>{fmt(lo, digits)}</span>
          <span>{fmt(mid, digits)}</span>
          <span>{fmt(hi, digits)}{spec.unit ? ` ${spec.unit}` : ""}</span>
        </div>
      </div>
    );
  }
  if (spec.ranges) {
    const names = ["R", "G", "B"];
    return (
      <dl className="rgb-key num" aria-hidden="true">
        {spec.ranges.map((r, i) => (
          <div key={i}>
            <dt className={`rgb-${names[i].toLowerCase()}`}>{names[i]}</dt>
            <dd>{["HH", "HV", "HH/HV"][i]} {fmt(i === 2 ? r[0] : r[0], 0)} to {fmt(r[1], 0)} dB</dd>
          </div>
        ))}
      </dl>
    );
  }
  if (spec.classes && spec.colors) {
    return (
      <ul className="class-key" aria-hidden="true">
        {Object.entries(spec.classes).map(([k, label]) => (
          <li key={k}><span className="swatch" style={{ background: spec.colors![k], opacity: spec.kind === "static" && spec.label.startsWith("Candidate") && k === "2" ? 0.45 : 1 }} />{label}</li>
        ))}
      </ul>
    );
  }
  return null;
}

function describe(spec: LayerSpec): string {
  if (spec.range) return `${spec.quantity}, ${spec.range[0]} to ${spec.range[1]} ${spec.unit}`.trim();
  return spec.quantity;
}

export function LayerPanel(p: Props) {
  const spec = p.layers[p.layer];
  return (
    <Module title="Radar layer" id="layers">
      <fieldset className="layer-list">
        <legend className="sr-only">Radar layer</legend>
        {LAYER_ORDER.filter((k) => p.layers[k]).map((k) => {
          const s = p.layers[k];
          const checked = k === p.layer;
          return (
            <label key={k} className={`layer-row ${checked ? "is-on" : ""}`}>
              <input type="radio" name="layer" value={k} checked={checked} onChange={() => p.onLayer(k)} aria-description={describe(s)} />
              <span className="layer-name">{s.label}</span>
              <span className="layer-unit num">{s.unit || (s.kind === "static" ? "class" : "index")}</span>
            </label>
          );
        })}
      </fieldset>

      {spec && (
        <div className="legend">
          <p className="legend-q">{spec.quantity}{spec.kind === "date" ? ", harmonised to 2 Jul 2026" : ""}</p>
          <Ramp spec={spec} />
          {spec.kind === "pair" && (
            <div className="seg" role="radiogroup" aria-label="Change period">
              {p.pairs.map((pr) => (
                <button key={pr.key} role="radio" aria-checked={pr.key === p.pair} className={pr.key === p.pair ? "is-on" : ""} onClick={() => p.onPair(pr.key)}>
                  <span className="num">{shortDate(pr.before, false)} → {shortDate(pr.after, false)}</span>
                </button>
              ))}
            </div>
          )}
          {p.layer === "change" && <p className="legend-note">Brown: HV fell. Teal: HV rose. Water is not masked in this layer.</p>}
        </div>
      )}

      <label className="opacity">
        <span>Opacity</span>
        <input type="range" min={0} max={1} step={0.05} value={p.opacity} onChange={(e) => p.onOpacity(Number(e.target.value))} />
        <output className="num">{Math.round(p.opacity * 100)}%</output>
      </label>
    </Module>
  );
}
