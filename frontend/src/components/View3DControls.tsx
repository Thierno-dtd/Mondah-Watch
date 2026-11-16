import { useTranslation } from "react-i18next";
import { Globe2 } from "lucide-react";
import { fmt } from "../levels";

export type View3D = { on: boolean; exaggeration: number; buildings: boolean; overviewKey: number };
export const VIEW3D_DEFAULT: View3D = { on: false, exaggeration: 3, buildings: true, overviewKey: 0 };

export function View3DControls({ v, onChange, nBuildings, buildingsError }: { v: View3D; onChange: (v: View3D) => void; nBuildings: number | null; buildingsError: boolean }) {
  const { t } = useTranslation();
  if (!v.on) return null;
  return (
    <section className="view3d" aria-label={t("v3d.aria")}>
      <p className="ml-title">{t("v3d.title")}</p>
      <label className="slider">
        <span>{t("v3d.exaggeration")}</span>
        <input type="range" min={1} max={8} step={0.5} value={v.exaggeration} onChange={(e) => onChange({ ...v, exaggeration: Number(e.target.value) })} />
        <output className="num">× {fmt(v.exaggeration, 1)}</output>
      </label>
      <label className="switch">
        <input type="checkbox" checked={v.buildings} onChange={(e) => onChange({ ...v, buildings: e.target.checked })} />
        <span>{t("v3d.buildings")}</span>
      </label>
      <p className="hint">
        {buildingsError ? t("v3d.buildingsError") : nBuildings === null ? t("v3d.buildingsLoading") : t("v3d.buildingsNote", { n: nBuildings })}
      </p>
      <p className="hint">{t("v3d.notes")}</p>
      <button className="tool" onClick={() => onChange({ ...v, overviewKey: v.overviewKey + 1 })}><Globe2 size={14} strokeWidth={1.5} />{t("v3d.overview")}</button>
      <p className="hint">{t("v3d.howto")}</p>
    </section>
  );
}
