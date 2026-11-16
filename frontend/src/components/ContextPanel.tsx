import { useTranslation } from "react-i18next";
import type { LayerSpec } from "../api";
import { CONFIDENCE_RAMP, LC_KEYS, type BaseMap, type Context, type LcKey } from "../mapstyle";
import { useLayerText } from "./LayerPanel";
import { Module } from "./Module";

const BASES: BaseMap[] = ["satellite", "map", "none"];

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
  const { t } = useTranslation();
  const lt = useLayerText();
  const set = (p: Partial<Context>) => onCtx({ ...ctx, ...p });
  const setLc = (k: LcKey, v: boolean) => onCtx({ ...ctx, lc: { ...ctx.lc, [k]: v } });
  return (
    <Module title={t("ctx.title")} id="ctx">
      <div className="seg seg-xs" role="radiogroup" aria-label={t("ctx.base")}>
        {BASES.map((b) => (
          <button key={b} role="radio" aria-checked={ctx.base === b} className={ctx.base === b ? "is-on" : ""} onClick={() => set({ base: b })} title={t(`ctx.bases.${b}.note`)}>{t(`ctx.bases.${b}.label`)}</button>
        ))}
      </div>
      <p className="hint">{t(`ctx.bases.${ctx.base}.note`)}</p>

      <fieldset className="ctx-list">
        <legend className="ctx-group">{t("ctx.environment")}</legend>
        {LC_KEYS.map((k) => (
          <label key={k} className="ctx-row">
            <input type="checkbox" checked={ctx.lc[k]} onChange={(e) => setLc(k, e.target.checked)} />
            <span>{lt.label(k, specs[k])}</span>
            <Swatches spec={specs[k]} />
          </label>
        ))}
        <label className="ctx-row">
          <input type="checkbox" checked={ctx.hillshade} onChange={(e) => set({ hillshade: e.target.checked })} />
          <span>{t("ctx.relief")}</span><span className="ctx-src">AWS Terrain</span>
        </label>
        <label className="ctx-row">
          <input type="checkbox" checked={ctx.labels} onChange={(e) => set({ labels: e.target.checked })} />
          <span>{t("ctx.labels")}</span><span className="ctx-src">OSM</span>
        </label>
      </fieldset>

      <fieldset className="ctx-list">
        <legend className="ctx-group">{t("ctx.radarGroup")}</legend>
        <label className="ctx-row">
          <input type="checkbox" checked={ctx.radar || radarLocked} disabled={radarLocked} onChange={(e) => set({ radar: e.target.checked })} />
          <span>{t("ctx.radar")}</span>
        </label>
        <label className="ctx-row">
          <input type="checkbox" checked={ctx.changes} onChange={(e) => set({ changes: e.target.checked })} />
          <span>{t("ctx.changes")}</span><Swatches spec={specs.alerts} />
        </label>
        <label className="ctx-row">
          <input type="checkbox" checked={ctx.alerts} onChange={(e) => set({ alerts: e.target.checked })} />
          <span>{t("ctx.alerts")}</span>
        </label>
        <div className="ctx-sub" role="radiogroup" aria-label={t("ctx.alertColour")}>
          <label><input type="radio" name="astyle" checked={ctx.alertStyle === "level"} onChange={() => set({ alertStyle: "level" })} /> {t("ctx.byLevel")}</label>
          <label><input type="radio" name="astyle" checked={ctx.alertStyle === "confidence"} onChange={() => set({ alertStyle: "confidence" })} /> {t("ctx.byConfidence")}
            <span className="ctx-ramp" style={{ background: `linear-gradient(90deg, ${CONFIDENCE_RAMP.join(",")})` }} aria-hidden="true" /></label>
        </div>
        <label className="ctx-row">
          <input type="checkbox" checked={ctx.zones} onChange={(e) => set({ zones: e.target.checked })} />
          <span>{t("ctx.zones")}</span><span className="ctx-src">OSM</span>
        </label>
      </fieldset>
      {radarLocked && <p className="hint">{t("ctx.radarLocked")}</p>}
    </Module>
  );
}
