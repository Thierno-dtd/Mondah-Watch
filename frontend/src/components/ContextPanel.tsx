import type { LayerSpec } from "../api";
import { CONFIDENCE_RAMP, LC_KEYS, type BaseMap, type Context, type LcKey } from "../mapstyle";
import { Module } from "./Module";

const BASES: { key: BaseMap; label: string; note: string }[] = [
  { key: "satellite", label: "Satellite", note: "Sentinel-2 cloudless 2023, 10 m, EOX" },
  { key: "map", label: "Map", note: "OpenStreetMap vectors, OpenFreeMap" },
  { key: "none", label: "None", note: "Plain background" },
];

export function loadContext(def: Context): Context {
  try {
    const raw = localStorage.getItem("mw.context");
    if (!raw) return def;
    const c = JSON.parse(raw);
    return { ...def, ...c, lc: { ...def.lc, ...(c.lc ?? {}) } };
  } catch {
    return def;
  }
}

export function saveContext(c: Context) {
  try { localStorage.setItem("mw.context", JSON.stringify(c)); } catch { /* storage unavailable */ }
}

function Swatches({ spec }: { spec?: LayerSpec }) {
  if (!spec?.colors) return null;
  const colors = [...new Set(Object.values(spec.colors))];
  return <span className="ctx-sw" aria-hidden="true">{colors.map((c) => <i key={c} style={{ background: c }} />)}</span>;
}

export function ContextPanel({ ctx, onCtx, specs, radarLocked }: { ctx: Context; onCtx: (c: Context) => void; specs: Record<string, LayerSpec>; radarLocked: boolean }) {
  const set = (p: Partial<Context>) => onCtx({ ...ctx, ...p });
  const setLc = (k: LcKey, v: boolean) => onCtx({ ...ctx, lc: { ...ctx.lc, [k]: v } });
  return (
    <Module title="Map" id="ctx">
      <div className="seg seg-xs" role="radiogroup" aria-label="Base map">
        {BASES.map((b) => (
          <button key={b.key} role="radio" aria-checked={ctx.base === b.key} className={ctx.base === b.key ? "is-on" : ""} onClick={() => set({ base: b.key })} title={b.note}>{b.label}</button>
        ))}
      </div>
      <p className="hint">{BASES.find((b) => b.key === ctx.base)?.note}</p>

      <fieldset className="ctx-list">
        <legend className="ctx-group">Environment, ESA WorldCover 2021</legend>
        {LC_KEYS.map((k) => (
          <label key={k} className="ctx-row">
            <input type="checkbox" checked={ctx.lc[k]} onChange={(e) => setLc(k, e.target.checked)} />
            <span>{specs[k]?.label ?? k}</span>
            <Swatches spec={specs[k]} />
          </label>
        ))}
        <label className="ctx-row">
          <input type="checkbox" checked={ctx.hillshade} onChange={(e) => set({ hillshade: e.target.checked })} />
          <span>Relief (shaded)</span><span className="ctx-src">AWS Terrain</span>
        </label>
        <label className="ctx-row">
          <input type="checkbox" checked={ctx.labels} onChange={(e) => set({ labels: e.target.checked })} />
          <span>Place names and roads</span><span className="ctx-src">OSM</span>
        </label>
      </fieldset>

      <fieldset className="ctx-list">
        <legend className="ctx-group">Radar analysis, NISAR</legend>
        <label className="ctx-row">
          <input type="checkbox" checked={ctx.radar || radarLocked} disabled={radarLocked} onChange={(e) => set({ radar: e.target.checked })} />
          <span>Radar layer (choice below)</span>
        </label>
        <label className="ctx-row">
          <input type="checkbox" checked={ctx.changes} onChange={(e) => set({ changes: e.target.checked })} />
          <span>Changes detected</span><Swatches spec={specs.alerts} />
        </label>
        <label className="ctx-row">
          <input type="checkbox" checked={ctx.alerts} onChange={(e) => set({ alerts: e.target.checked })} />
          <span>Alerts</span>
        </label>
        <div className="ctx-sub" role="radiogroup" aria-label="Alert colour">
          <label><input type="radio" name="astyle" checked={ctx.alertStyle === "level"} onChange={() => set({ alertStyle: "level" })} /> by level</label>
          <label><input type="radio" name="astyle" checked={ctx.alertStyle === "confidence"} onChange={() => set({ alertStyle: "confidence" })} /> by confidence index
            <span className="ctx-ramp" style={{ background: `linear-gradient(90deg, ${CONFIDENCE_RAMP.join(",")})` }} aria-hidden="true" /></label>
        </div>
        <label className="ctx-row">
          <input type="checkbox" checked={ctx.zones} onChange={(e) => set({ zones: e.target.checked })} />
          <span>Analysis zones</span><span className="ctx-src">OSM</span>
        </label>
      </fieldset>
      {radarLocked && <p className="hint">The radar layer stays on while two dates are compared.</p>}
    </Module>
  );
}
