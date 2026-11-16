import { useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Crosshair, Download, TriangleAlert } from "lucide-react";
import type { AlertFeature, ZoneCollection } from "../api";
import { LEVEL_COLORS, LEVEL_THRESHOLDS, fmt, levelOf, signed, shortDate, type Level } from "../levels";
import { Module } from "./Module";
import { Review } from "./Review";

export type SortKey = "confidence" | "area" | "drop";
export type Filters = { zone: string; levels: Record<Level, boolean> };

type Props = {
  alerts: AlertFeature[];
  zones: ZoneCollection | null;
  sort: SortKey;
  onSort: (s: SortKey) => void;
  filters: Filters;
  onFilters: (f: Filters) => void;
  selectedId: string | null;
  onSelect: (id: string, zoom: boolean) => void;
  loading: boolean;
  error: string | null;
  zonesError: boolean;
  onRetry: () => void;
};

const SORTS: SortKey[] = ["confidence", "area", "drop"];

export function applyFilters(alerts: AlertFeature[], f: Filters, sort: SortKey): AlertFeature[] {
  const out = alerts.filter((a) => {
    const p = a.properties;
    if (!f.levels[levelOf(p.confidence)]) return false;
    if (f.zone === "all") return true;
    if (f.zone === "none") return p.zones.length === 0;
    return p.zones.includes(f.zone);
  });
  const k = (a: AlertFeature) =>
    sort === "confidence" ? -a.properties.confidence : sort === "area" ? -a.properties.area_ha : a.properties.hv_drop_db;
  return out.sort((a, b) => k(a) - k(b) || a.properties.id.localeCompare(b.properties.id));
}

export function useZoneName(zones: ZoneCollection | null) {
  const { t } = useTranslation();
  return (slug: string, short = false) => {
    const official = zones?.features.find((z) => z.properties.slug === slug)?.properties.name ?? slug;
    return t(`zones.${short ? "short" : "full"}.${slug}`, { defaultValue: official });
  };
}

function LevelMark({ level }: { level: Level }) {
  return <span className={`lvl lvl-${level}`} style={{ background: LEVEL_COLORS[level] }} aria-hidden="true" />;
}

export function AlertPanel(p: Props) {
  const { t } = useTranslation();
  const zoneName = useZoneName(p.zones);
  const list = useMemo(() => applyFilters(p.alerts, p.filters, p.sort), [p.alerts, p.filters, p.sort]);
  const listRef = useRef<HTMLDivElement>(null);
  const area = list.reduce((s, a) => s + a.properties.area_ha, 0);

  useEffect(() => {
    if (!p.selectedId) return;
    document.getElementById(`row-${p.selectedId}`)?.scrollIntoView({ block: "nearest" });
  }, [p.selectedId]);

  function onKey(e: React.KeyboardEvent) {
    if (!list.length) return;
    const i = list.findIndex((a) => a.properties.id === p.selectedId);
    let n = i;
    if (e.key === "ArrowDown") n = Math.min(list.length - 1, i + 1);
    else if (e.key === "ArrowUp") n = Math.max(0, i - 1);
    else if (e.key === "Home") n = 0;
    else if (e.key === "End") n = list.length - 1;
    else if (e.key === "Enter" && i >= 0) { p.onSelect(list[i].properties.id, true); e.preventDefault(); return; }
    else return;
    e.preventDefault();
    p.onSelect(list[n].properties.id, false);
  }

  const levels: Level[] = ["high", "medium", "low"];
  const countBy = (l: Level) => p.alerts.filter((a) => levelOf(a.properties.confidence) === l).length;
  const exportHref = `/api/export/alerts.geojson${p.filters.zone !== "all" ? `?zone=${p.filters.zone}` : ""}`;

  return (
    <Module
      title={t("alerts.register")}
      id="alerts"
      className="module-fill"
      aside={<a className="icon-link" href={exportHref} download><Download size={13} strokeWidth={1.5} />GeoJSON</a>}
    >
      <div className="alert-tools">
        <div className="seg" role="radiogroup" aria-label={t("alerts.sortAria")}>
          {SORTS.map((s) => (
            <button key={s} role="radio" aria-checked={p.sort === s} className={p.sort === s ? "is-on" : ""} onClick={() => p.onSort(s)}>{t(`alerts.sort.${s}`)}</button>
          ))}
        </div>
        <label className="zone-select">
          <span className="sr-only">{t("alerts.zone")}</span>
          <select value={p.filters.zone} onChange={(e) => p.onFilters({ ...p.filters, zone: e.target.value })}>
            <option value="all">{t("alerts.allZones")}</option>
            {p.zones?.features.map((z) => (
              <option key={z.properties.slug} value={z.properties.slug}>{zoneName(z.properties.slug)} ({z.properties.n_alerts})</option>
            ))}
            {p.zones && <option value="none">{t("alerts.outsideNamed", { n: p.zones.outside_zones.n_alerts })}</option>}
          </select>
        </label>
        <div className="chips" role="group" aria-label={t("alerts.levelsAria")}>
          {levels.map((l) => (
            <button key={l} aria-pressed={p.filters.levels[l]} className={`chip ${p.filters.levels[l] ? "is-on" : ""}`}
              onClick={() => p.onFilters({ ...p.filters, levels: { ...p.filters.levels, [l]: !p.filters.levels[l] } })}>
              <LevelMark level={l} />{t(`level.${l}`)} <span className="num chip-n">{countBy(l)}</span>
            </button>
          ))}
        </div>
      </div>

      {p.error ? (
        <div className="state-error" role="alert">
          <p>{t("alerts.loadError")} {p.error}</p>
          <button className="btn-primary" onClick={p.onRetry}>{t("common.retry")}</button>
        </div>
      ) : (
        <p className="alert-count num" aria-live="polite">
          {p.loading ? <span className="kf-label">{t("alerts.loading")}</span> : (
            <>
              <span className="kf">{list.length}</span><span className="kf-label">{t("alerts.candidates", { count: list.length })}</span>
              <span className="kf">{fmt(area, 1)}</span><span className="kf-label">ha</span>
            </>
          )}
        </p>
      )}
      {p.zonesError && <p className="hint hint-warn">{t("alerts.zonesError")}</p>}

      <div className="alert-table" role="grid" aria-label={t("alerts.tableAria")} aria-rowcount={list.length}>
        <div className="alert-row alert-row-head" role="row">
          <span role="columnheader">{t("alerts.col.alert")}</span>
          <span role="columnheader">{t("alerts.col.zone")}</span>
          <span role="columnheader" className="r">ha</span>
          <span role="columnheader" className="r">ΔHV dB</span>
          <span role="columnheader" className="r">{t("alerts.col.conf")}</span>
        </div>
        <div className="alert-rows" ref={listRef} tabIndex={0} onKeyDown={onKey} aria-label={t("alerts.rowsAria")}
          aria-activedescendant={p.selectedId ? `row-${p.selectedId}` : undefined}>
          {list.map((a) => {
            const x = a.properties;
            const l = levelOf(x.confidence);
            const on = x.id === p.selectedId;
            return (
              <div key={x.id} id={`row-${x.id}`} role="row" aria-selected={on} className={`alert-row ${on ? "is-on" : ""}`}
                onClick={() => p.onSelect(x.id, true)}>
                <span role="gridcell" className="cell-id"><LevelMark level={l} /><span className="num">{x.id}</span>{x.tide_sensitive && <span className="tag tag-line tag-xs" title={t("alerts.tideTitle")}>{t("alerts.tide")}</span>}</span>
                <span role="gridcell" className="cell-zone">{p.zonesError ? "n/a" : x.zones.length ? zoneName(x.zones[0], true) : t("alerts.outside")}</span>
                <span role="gridcell" className="r num">{fmt(x.area_ha, 1)}</span>
                <span role="gridcell" className="r num">{signed(x.hv_drop_db, 1)}</span>
                <span role="gridcell" className="r num">{fmt(x.confidence, 2)}</span>
              </div>
            );
          })}
          {!p.loading && !p.error && list.length === 0 && <p className="empty">{t("alerts.none")}</p>}
        </div>
      </div>
      <p className="hint">{t("alerts.levelsNote", { high: fmt(LEVEL_THRESHOLDS.high, 2), medium: fmt(LEVEL_THRESHOLDS.medium, 2) })}</p>
    </Module>
  );
}

export function AlertDetail({ alert, zones, onZoom, onUpdated }: { alert: AlertFeature | null; zones: ZoneCollection | null; onZoom: () => void; onUpdated: (a: AlertFeature) => void }) {
  const { t } = useTranslation();
  const zoneName = useZoneName(zones);
  if (!alert) {
    return (
      <Module title={t("detail.title")} id="detail" className="module-detail">
        <p className="empty">{t("detail.select")}</p>
      </Module>
    );
  }
  const x = alert.properties;
  const l = levelOf(x.confidence);
  const parts = [
    { k: "magnitude", v: x.confidence_parts.magnitude, w: 0.4 },
    { k: "persistence", v: x.confidence_parts.persistence, w: 0.3 },
    { k: "size", v: x.confidence_parts.size, w: 0.3 },
  ];
  const [d0, d1, d2] = x.period;
  return (
    <Module
      title={t("detail.titleId", { id: x.id })}
      id="detail"
      className="module-detail"
      aside={<button className="icon-link" onClick={onZoom}><Crosshair size={13} strokeWidth={1.5} />{t("detail.zoom")}</button>}
    >
      <div className="detail-head">
        <span className="tag" style={{ background: LEVEL_COLORS[l], color: l === "medium" ? "#111" : "#fff" }}>{t("detail.levelTag", { level: t(`level.${l}`) })}</span>
        <span className={`tag ${x.status === "confirmed" ? "tag-ink" : "tag-line"}`}>{t(`alertStatus.${x.status}`, { defaultValue: x.status })}</span>
        <span className="detail-type">{t(`alertType.${x.type}`)}</span>
      </div>
      <div className="kf-row num">
        <div><span className="kf">{fmt(x.area_ha, 2)}</span><span className="kf-label">ha</span></div>
        <div><span className="kf">{signed(x.hv_drop_db, 1)}</span><span className="kf-label">dB HV</span></div>
        <div><span className="kf">{fmt(x.confidence, 2)}</span><span className="kf-label">{t("detail.conf")}</span></div>
      </div>
      {x.tide_sensitive && (
        <p className="flag"><TriangleAlert size={13} strokeWidth={1.5} />{t("detail.tideFlag", { pct: Math.round(x.mangrove_share * 100) })}</p>
      )}
      <dl className="facts num">
        <dt>{t("detail.pixels")}</dt><dd>{x.n_pixels} <small>{t("detail.of20m")}</small></dd>
        <dt>HV {shortDate(d0, false)} → {shortDate(d1, false)}</dt><dd>{signed(x.hv_drop_first_db)} dB</dd>
        <dt>HV {shortDate(d0, false)} → {shortDate(d2, false)}</dt><dd>{signed(x.hv_drop_db)} dB</dd>
        <dt>HH {shortDate(d0, false)} → {shortDate(d2, false)}</dt><dd>{signed(x.hh_change_db)} dB</dd>
        <dt>{t("detail.landcoverBefore")}</dt><dd>{t(`landcover.${x.landcover_before}`, { defaultValue: x.landcover_before })} <small>WorldCover 2021</small></dd>
        <dt>{t("detail.zone")}</dt><dd>{x.zones.length ? x.zones.map((z) => zoneName(z)).join(", ") : t("alerts.outside")}</dd>
        <dt>{t("detail.location")}</dt><dd>{fmt(x.lat, 5)}° N, {fmt(x.lon, 5)}° E</dd>
      </dl>
      <div className="conf">
        <div className="conf-head"><span>{t("detail.confHead", { v: fmt(x.confidence, 2) })}</span></div>
        {parts.map((q) => (
          <div key={q.k} className="conf-row">
            <span>{t(`detail.part.${q.k}`)} <small className="num">× {fmt(q.w, 1)}</small></span>
            <span className="bar" aria-hidden="true"><span style={{ width: `${q.v * 100}%` }} /></span>
            <span className="num r">{fmt(q.v, 2)}</span>
          </div>
        ))}
        <p className="hint">{t("detail.formula")}{x.tide_sensitive ? t("detail.formulaMangrove") : ""}. {t("detail.seeMethod")}</p>
      </div>
      <Review alert={alert} onUpdated={onUpdated} />
    </Module>
  );
}
