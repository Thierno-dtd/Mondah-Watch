import { X } from "lucide-react";
import { LANDCOVER_LABELS, fmt, signed } from "../levels";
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

const CHANGE_LABELS: Record<string, string> = {
  no_change: "No candidate change",
  persistent: "Persistent HV drop (Jul → Sep, still in Oct)",
  recent: "Recent HV drop (Sep → Oct only)",
  water: "Water (excluded from detection)",
  nodata: "No data",
};

export function Bars({ data, unit }: { data: Record<string, number>; unit: string }) {
  const entries = Object.entries(data).filter(([, v]) => v > 0);
  const max = Math.max(...entries.map(([, v]) => v), 1);
  return (
    <table className="bars num">
      <tbody>
        {entries.map(([k, v]) => (
          <tr key={k}>
            <th scope="row">{LANDCOVER_LABELS[k] ?? k.replace(/_/g, " ")}</th>
            <td className="bars-track"><span style={{ width: `${(v / max) * 100}%` }} /></td>
            <td className="r">{fmt(v, v < 10 ? 1 : 0)} {unit}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function PointPanel({ data, loading, error, onClose }: { data: PointResult | null; loading: boolean; error: string | null; onClose: () => void }) {
  return (
    <Module title="Point" id="point" className="module-detail"
      aside={<button className="icon-link" onClick={onClose} aria-label="Close point inspection"><X size={13} strokeWidth={1.5} />Close</button>}>
      {loading && <p className="empty" role="status">Reading the rasters at this point…</p>}
      {error && <p className="flag" role="alert">{error}</p>}
      {data && !loading && (
        <>
          <p className="coords num">{fmt(data.lat, 5)}° N, {fmt(data.lon, 5)}° E · 20 m pixel</p>
          <SeriesChart series={data.series} label="Backscatter at this pixel" />
          <dl className="facts num">
            <dt>HV change Jul → Sep</dt><dd>{data.hv_change_db["12"] === null ? "no data" : `${signed(data.hv_change_db["12"]!)} dB`}</dd>
            <dt>HV change Sep → Oct</dt><dd>{data.hv_change_db["23"] === null ? "no data" : `${signed(data.hv_change_db["23"]!)} dB`}</dd>
            <dt>Detection</dt><dd>{CHANGE_LABELS[data.change_class] ?? data.change_class}</dd>
            <dt>Land cover (WorldCover 2021)</dt><dd>{LANDCOVER_LABELS[data.worldcover] ?? data.worldcover}</dd>
            {data.classification !== undefined && <><dt>Radar classification</dt><dd>{data.classification ? LANDCOVER_LABELS[data.classification] ?? data.classification : "no data"}</dd></>}
          </dl>
        </>
      )}
    </Module>
  );
}

export function AreaPanel({ data, loading, error, name, onClose, onAlert }: {
  data: AreaResult | null; loading: boolean; error: string | null; name: string; onClose: () => void; onAlert: (id: string) => void;
}) {
  return (
    <Module title="Area analysis" id="area" className="module-detail"
      aside={<button className="icon-link" onClick={onClose} aria-label="Close area analysis"><X size={13} strokeWidth={1.5} />Close</button>}>
      <p className="coords">{name}</p>
      {loading && <p className="empty" role="status">Computing over the polygon…</p>}
      {error && <p className="flag" role="alert">{error}</p>}
      {data && !loading && (
        <>
          {data.clipped_to_study_area && <p className="flag">Part of the polygon lies outside the study area; figures cover the overlap only.</p>}
          <dl className="facts num">
            <dt>Area analysed</dt><dd>{fmt(data.area_ha, 1)} ha</dd>
            <dt>Valid radar data</dt><dd>{fmt(data.valid_ha, 1)} ha</dd>
            <dt>Water</dt><dd>{fmt(data.water_ha, 1)} ha</dd>
            <dt>Persistent change</dt><dd><strong>{fmt(data.persistent_change_ha, 2)} ha</strong>{data.persistent_change_share_of_land !== null && <small>{fmt(data.persistent_change_share_of_land * 100, 2)}% of land</small>}</dd>
            <dt>Recent change only</dt><dd>{fmt(data.recent_change_ha, 2)} ha</dd>
            <dt>Alerts touching it</dt><dd>{data.alerts.length}</dd>
          </dl>
          {data.alerts.length > 0 && (
            <p className="alert-links">
              {data.alerts.slice(0, 12).map((a) => <button key={a.id} className="chip is-on num" onClick={() => onAlert(a.id)}>{a.id}</button>)}
              {data.alerts.length > 12 && <span className="hint"> and {data.alerts.length - 12} more</span>}
            </p>
          )}
          <h3 className="sub">Mean backscatter</h3>
          <SeriesChart series={data.series} label="Mean backscatter over the polygon" />
          <p className="hint">{data.series_note}</p>
          <h3 className="sub">Land cover, ESA WorldCover 2021</h3>
          <Bars data={data.worldcover_ha} unit="ha" />
          {data.classification_ha && (
            <>
              <h3 className="sub">Radar classification</h3>
              <Bars data={data.classification_ha} unit="ha" />
            </>
          )}
        </>
      )}
    </Module>
  );
}
