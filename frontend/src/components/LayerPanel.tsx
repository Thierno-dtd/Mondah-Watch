import { useTranslation } from "react-i18next";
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

export function useLayerText() {
  const { t } = useTranslation();
  return {
    label: (key: string, spec?: LayerSpec) => t(`layers.${key}.label`, { defaultValue: spec?.label ?? key }),
    quantity: (key: string, spec?: LayerSpec) => t(`layers.${key}.quantity`, { defaultValue: spec?.quantity ?? "" }),
    cls: (key: string, code: string, fallback: string) => t(`layers.${key}.classes.${code}`, { defaultValue: fallback }),
  };
}

function Ramp({ k, spec }: { k: string; spec: LayerSpec }) {
  const { t } = useTranslation();
  const lt = useLayerText();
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
            <dd>{t("layerPanel.rangeDb", { name: ["HH", "HV", "HH/HV"][i], lo: fmt(r[0], 0), hi: fmt(r[1], 0) })}</dd>
          </div>
        ))}
      </dl>
    );
  }
  if (spec.classes && spec.colors) {
    return (
      <ul className="class-key" aria-hidden="true">
        {Object.entries(spec.classes).map(([code, label]) => (
          <li key={code}><span className="swatch" style={{ background: spec.colors![code], opacity: k === "alerts" && code === "2" ? 0.45 : 1 }} />{lt.cls(k, code, label)}</li>
        ))}
      </ul>
    );
  }
  return null;
}

export function LayerPanel(p: Props) {
  const { t } = useTranslation();
  const lt = useLayerText();
  const spec = p.layers[p.layer];
  return (
    <Module title={t("layerPanel.title")} id="layers">
      <fieldset className="layer-list">
        <legend className="sr-only">{t("layerPanel.title")}</legend>
        {LAYER_ORDER.filter((k) => p.layers[k]).map((k) => {
          const s = p.layers[k];
          const checked = k === p.layer;
          const desc = s.range ? `${lt.quantity(k, s)}, ${s.range[0]} – ${s.range[1]} ${s.unit}` : lt.quantity(k, s);
          return (
            <label key={k} className={`layer-row ${checked ? "is-on" : ""}`}>
              <input type="radio" name="layer" value={k} checked={checked} onChange={() => p.onLayer(k)} aria-description={desc} />
              <span className="layer-name">{lt.label(k, s)}</span>
              <span className="layer-unit num">{s.unit || (s.kind === "static" ? t("layerPanel.class") : t("layerPanel.index"))}</span>
            </label>
          );
        })}
      </fieldset>

      {spec && (
        <div className="legend">
          <p className="legend-q">{lt.quantity(p.layer, spec)}{spec.kind === "date" ? t("layerPanel.harmonised") : ""}</p>
          <Ramp k={p.layer} spec={spec} />
          {spec.kind === "pair" && (
            <div className="seg" role="radiogroup" aria-label={t("layerPanel.period")}>
              {p.pairs.map((pr) => (
                <button key={pr.key} role="radio" aria-checked={pr.key === p.pair} className={pr.key === p.pair ? "is-on" : ""} onClick={() => p.onPair(pr.key)}>
                  <span className="num">{shortDate(pr.before, false)} → {shortDate(pr.after, false)}</span>
                </button>
              ))}
            </div>
          )}
          {p.layer === "change" && <p className="legend-note">{t("layerPanel.changeNote")}</p>}
        </div>
      )}

      <label className="opacity">
        <span>{t("layerPanel.opacity")}</span>
        <input type="range" min={0} max={1} step={0.05} value={p.opacity} onChange={(e) => p.onOpacity(Number(e.target.value))} />
        <output className="num">{Math.round(p.opacity * 100)}%</output>
      </label>
    </Module>
  );
}
