import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { fmt, signed } from "../levels";
import { Module } from "./Module";
import { SeriesChart, type SeriesPoint } from "./SeriesChart";

export type PointResult = {
  lon: number;
  lat: number;
  series: (SeriesPoint & { ratio_db: number | null; rvi: number | null })[];
  hv_change_db: Record<"12" | "23" | "13", number | null>;
  change_class: string;
  worldcover: string;
  classification?: string | null;
  zones: string[];
};

export type AreaResult = {
  area_ha: number;
  clipped_to_study_area: boolean;
  pixels: number;
  valid_ha: number;
  water_ha: number;
  persistent_change_ha: number;
  recent_change_ha: number;
  persistent_change_share_of_land: number | null;
  worldcover_ha: Record<string, number>;
  classification_ha?: Record<string, number>;
  series: (SeriesPoint & { n_valid_px: number })[];
  series_note: string;
  alerts: { id: string; area_ha: number; confidence: number; type: string }[];
};

export function Bars({ data, unit }: { data: Record<string, number>; unit: string }) {
  const { t } = useTranslation();
  const entries = Object.entries(data).filter(([, v]) => v > 0);
  const max = Math.max(...entries.map(([, v]) => v), 1);
  return (
    <table className="bars num">
      <tbody>
        {entries.map(([k, v]) => (
          <tr key={k}>
            <th scope="row">{t(`landcover.${k}`, { defaultValue: k.replace(/_/g, " ") })}</th>
            <td className="bars-track"><span style={{ width: `${(v / max) * 100}%` }} /></td>
            <td className="r">{fmt(v, v < 10 ? 1 : 0)} {unit}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function PointPanel({ data, loading, error, onClose }: { data: PointResult | null; loading: boolean; error: string | null; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Module title={t("point.title")} id="point" className="module-detail"
      aside={<button className="icon-link" onClick={onClose} aria-label={t("point.closeAria")}><X size={13} strokeWidth={1.5} />{t("common.close")}</button>}>
      {loading && <p className="empty" role="status">{t("point.loading")}</p>}
      {error && <p className="flag" role="alert">{error}</p>}
      {data && !loading && (
        <>
          <p className="coords num">{fmt(data.lat, 5)}° N, {fmt(data.lon, 5)}° E · {t("point.pixel")}</p>
          <SeriesChart series={data.series} label={t("point.chartLabel")} />
          <dl className="facts num">
            <dt>{t("point.hv12")}</dt><dd>{data.hv_change_db["12"] === null ? t("common.noData") : `${signed(data.hv_change_db["12"]!)} dB`}</dd>
            <dt>{t("point.hv23")}</dt><dd>{data.hv_change_db["23"] === null ? t("common.noData") : `${signed(data.hv_change_db["23"]!)} dB`}</dd>
            <dt>{t("point.detection")}</dt><dd>{t(`changeClass.${data.change_class}`, { defaultValue: data.change_class })}</dd>
            <dt>{t("point.worldcover")}</dt><dd>{t(`landcover.${data.worldcover}`, { defaultValue: data.worldcover })}</dd>
            {data.classification !== undefined && <><dt>{t("point.radarClass")}</dt><dd>{data.classification ? t(`landcover.${data.classification}`, { defaultValue: data.classification }) : t("common.noData")}</dd></>}
          </dl>
        </>
      )}
    </Module>
  );
}

export function AreaPanel({ data, loading, error, name, onClose, onAlert }: {
  data: AreaResult | null; loading: boolean; error: string | null; name: string; onClose: () => void; onAlert: (id: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <Module title={t("area.title")} id="area" className="module-detail"
      aside={<button className="icon-link" onClick={onClose} aria-label={t("area.closeAria")}><X size={13} strokeWidth={1.5} />{t("common.close")}</button>}>
      <p className="coords">{name}</p>
      {loading && <p className="empty" role="status">{t("area.loading")}</p>}
      {error && <p className="flag" role="alert">{error}</p>}
      {data && !loading && (
        <>
          {data.clipped_to_study_area && <p className="flag">{t("area.clipped")}</p>}
          <dl className="facts num">
            <dt>{t("area.analysed")}</dt><dd>{fmt(data.area_ha, 1)} ha</dd>
            <dt>{t("area.valid")}</dt><dd>{fmt(data.valid_ha, 1)} ha</dd>
            <dt>{t("area.water")}</dt><dd>{fmt(data.water_ha, 1)} ha</dd>
            <dt>{t("area.persistent")}</dt><dd><strong>{fmt(data.persistent_change_ha, 2)} ha</strong>{data.persistent_change_share_of_land !== null && <small>{t("area.ofLand", { pct: fmt(data.persistent_change_share_of_land * 100, 2) })}</small>}</dd>
            <dt>{t("area.recent")}</dt><dd>{fmt(data.recent_change_ha, 2)} ha</dd>
            <dt>{t("area.alerts")}</dt><dd>{data.alerts.length}</dd>
          </dl>
          {data.alerts.length > 0 && (
            <p className="alert-links">
              {data.alerts.slice(0, 12).map((a) => <button key={a.id} className="chip is-on num" onClick={() => onAlert(a.id)}>{a.id}</button>)}
              {data.alerts.length > 12 && <span className="hint"> {t("area.more", { n: data.alerts.length - 12 })}</span>}
            </p>
          )}
          <h3 className="sub">{t("area.meanBackscatter")}</h3>
          <SeriesChart series={data.series} label={t("area.chartLabel")} />
          <p className="hint">{t("area.seriesNote")}</p>
          <h3 className="sub">{t("area.worldcover")}</h3>
          <Bars data={data.worldcover_ha} unit="ha" />
          {data.classification_ha && (
            <>
              <h3 className="sub">{t("point.radarClass")}</h3>
              <Bars data={data.classification_ha} unit="ha" />
            </>
          )}
        </>
      )}
    </Module>
  );
}
