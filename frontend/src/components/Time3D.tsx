import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ColumnLayer, LineLayer, PolygonLayer, TextLayer } from "@deck.gl/layers";
import type { Layer } from "@deck.gl/core";
import { Pause, Play } from "lucide-react";
import { errorText, getJSON } from "../api";
import { fmt, shortDate } from "../levels";

/** [lon, lat, ground_m, class (1 persistent, 2 recent), d12, d23, d13, s12, s23, s13, changed_px, alert index] */
export type TimeCell = [number, number, number, 1 | 2, number | null, number | null, number | null, number | null, number | null, number | null, number, number | null];
export type TimeScene = {
  zone: string; cell_m: number; bbox: [number, number, number, number]; dates: string[];
  thresholds_db: Record<"12" | "23" | "13", number>; top_elevation_m: number; cells: TimeCell[]; alerts: string[];
  stats: { persistent_cells: number; recent_cells: number; changed_ha: number };
};
export type Period = "12" | "23" | "13";
export type FutureLayer = { points: [number, number, number, number][]; cellM: number; horizonDays: number };
export type TimeState = {
  on: boolean[]; reveal: number; stretch: number; persistOnly: boolean;
  compare: { a: Period; b: Period } | null; future: boolean;
};
export const TIME_DEFAULT: TimeState = { on: [true, true, true], reveal: 2, stretch: 1, persistOnly: false, compare: null, future: false };

const RED: [number, number, number] = [230, 0, 18];
const AMBER: [number, number, number] = [240, 162, 2];
const BLUE: [number, number, number] = [42, 120, 214];
const GREY: [number, number, number] = [150, 150, 150];
const PURPLE: [number, number, number] = [110, 60, 160];
const SHARE_MIN = 0.5;
const FONT = '"Archivo Variable", Archivo, system-ui, sans-serif';

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

/** Value measured at acquisition i, relative to the first acquisition (none at i = 0). */
function diffAt(c: TimeCell, i: number): number | null { return i === 1 ? c[4] : i === 2 ? c[6] : 0; }
function belowAt(c: TimeCell, i: number): boolean { return i === 1 ? (c[7] ?? 0) >= SHARE_MIN : i === 2 ? (c[9] ?? 0) >= SHARE_MIN : false; }
function share(c: TimeCell, p: Period): number { return (p === "12" ? c[7] : p === "23" ? c[8] : c[9]) ?? 0; }

export function useTimeScene(zone: string, active: boolean) {
  const { t } = useTranslation();
  const [s, setS] = useState<{ loading: boolean; error: string | null; data: TimeScene | null }>({ loading: false, error: null, data: null });
  useEffect(() => {
    if (!active) return;
    const ac = new AbortController();
    setS({ loading: true, error: null, data: null });
    getJSON<TimeScene>(`/api/time3d?zone=${zone}`, ac.signal)
      .then((d) => setS({ loading: false, error: null, data: d }))
      .catch((e) => { if (e.name !== "AbortError") setS({ loading: false, error: errorText(e, t), data: null }); });
    return () => ac.abort();
  }, [zone, active, t]);
  return s;
}

/** Extent of the change cells with a margin (the zone extent when there is no change). */
export function extent(d: TimeScene): [number, number, number, number] {
  if (!d.cells.length) return d.bbox;
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const c of d.cells) { x0 = Math.min(x0, c[0]); y0 = Math.min(y0, c[1]); x1 = Math.max(x1, c[0]); y1 = Math.max(y1, c[1]); }
  const m = Math.max(0.006, (x1 - x0) * 0.12, (y1 - y0) * 0.12);
  return [x0 - m, y0 - m, x1 + m, y1 + m];
}

/** Scene width in metres; the vertical scales follow it so that the stack reads the same in every zone. */
function widthM(d: TimeScene): number {
  const b = extent(d);
  return Math.max(b[2] - b[0], b[3] - b[1]) * 111320 * Math.cos(((b[1] + b[3]) / 2) * Math.PI / 180);
}

/** Metres per day: the observed span is a quarter of the zone width at stretch 1. */
export function metresPerDay(d: TimeScene, st: TimeState): number {
  const span = Math.max(1, daysBetween(d.dates[0], d.dates[d.dates.length - 1]));
  return (widthM(d) * 0.25 / span) * st.stretch;
}

/** Altitude of each plane: equal metres per day, so the gaps follow the real time between acquisitions. */
export function planeAltitudes(d: TimeScene, st: TimeState, terrainX: number): number[] {
  const base = d.top_elevation_m * terrainX + widthM(d) * 0.02;
  return d.dates.map((x) => base + daysBetween(d.dates[0], x) * metresPerDay(d, st));
}

function rect(b: [number, number, number, number], z: number) {
  return [[b[0], b[1], z], [b[2], b[1], z], [b[2], b[3], z], [b[0], b[3], z], [b[0], b[1], z]];
}

export function timeLayers(d: TimeScene, st: TimeState, terrainX: number, labels: { date: (i: number) => string; future: string; period: (p: Period) => string },
  future: FutureLayer | null, onPick: (c: TimeCell | null) => void): Layer[] {
  const z = planeAltitudes(d, st, terrainX);
  const cells = st.persistOnly ? d.cells.filter((c) => c[3] === 1) : d.cells;
  const r = d.cell_m * 0.5 * 0.9;
  const unit = Math.max(10, widthM(d) / 500);
  const b = extent(d);
  const layers: Layer[] = [];

  if (st.compare) {
    const { a, b: pb } = st.compare;
    const za = z[0], zb = z[0] + Math.max(200, (z[z.length - 1] - z[0]) * 0.6);
    const kind = (c: TimeCell) => {
      const ia = share(c, a) >= SHARE_MIN, ib = share(c, pb) >= SHARE_MIN;
      return ia && ib ? "both" : ia ? "a" : ib ? "b" : "none";
    };
    const col = (k: string): [number, number, number, number] => k === "both" ? [...RED, 255] : k === "a" ? [...BLUE, 255] : k === "b" ? [...AMBER, 255] : [...GREY, 90];
    layers.push(new PolygonLayer({ id: "t-planes", data: [za, zb], getPolygon: (h: number) => rect(b, h), filled: true, stroked: true, getFillColor: [255, 255, 255, 22], getLineColor: [17, 17, 17, 200], lineWidthMinPixels: 1 }));
    layers.push(new TextLayer({ id: "t-plabels", data: [[a, za], [pb, zb]] as [Period, number][], characterSet: "auto", fontFamily: FONT, fontWeight: 600, getPosition: (x: [Period, number]) => [b[0], b[1], x[1]], getText: (x: [Period, number]) => labels.period(x[0]), getSize: 13, getColor: [17, 17, 17, 255], getTextAnchor: "start", getAlignmentBaseline: "bottom", background: true, parameters: { depthCompare: "always" }, getBackgroundColor: [255, 255, 255, 230], backgroundPadding: [4, 2] }));
    layers.push(new LineLayer({ id: "t-stems", data: cells, getSourcePosition: (c: TimeCell) => [c[0], c[1], c[2] * terrainX], getTargetPosition: (c: TimeCell) => [c[0], c[1], zb], getColor: [17, 17, 17, 50], getWidth: 1 }));
    for (const [id, h, p] of [["t-a", za, a], ["t-b", zb, pb]] as [string, number, Period][]) {
      layers.push(new ColumnLayer<TimeCell>({
        id, data: cells, diskResolution: 4, angle: 45, radius: r, extruded: true, pickable: true,
        getPosition: (c) => [c[0], c[1], h], getElevation: (c) => (share(c, p) >= SHARE_MIN ? unit * 2 : unit * 0.3),
        getFillColor: (c) => col(kind(c)), updateTriggers: { getFillColor: [a, pb], getElevation: [p] },
        onClick: (info) => onPick(info.object ?? null),
      }));
    }
    return layers;
  }

  const visible = d.dates.map((_, i) => st.on[i] && i <= st.reveal);
  const idx = visible.map((v, i) => (v ? i : -1)).filter((i) => i >= 0);
  const top = idx.length ? z[idx[idx.length - 1]] : z[0];
  layers.push(new PolygonLayer({ id: "t-planes", data: idx, getPolygon: (i: number) => rect(b, z[i]), filled: true, stroked: true, getFillColor: [255, 255, 255, 22], getLineColor: [17, 17, 17, 200], lineWidthMinPixels: 1, updateTriggers: { getPolygon: [z.join()] } }));
  layers.push(new TextLayer({ id: "t-labels", data: idx, characterSet: "auto", fontFamily: FONT, fontWeight: 600, getPosition: (i: number) => [b[0], b[1], z[i]], getText: (i: number) => labels.date(i), getSize: 13, getColor: [17, 17, 17, 255], getTextAnchor: "start", getAlignmentBaseline: "bottom", background: true, parameters: { depthCompare: "always" }, getBackgroundColor: [255, 255, 255, 230], backgroundPadding: [4, 2], updateTriggers: { getPosition: [z.join()], getText: [labels.date(0)] } }));
  layers.push(new LineLayer({ id: "t-stems", data: cells, getSourcePosition: (c: TimeCell) => [c[0], c[1], c[2] * terrainX], getTargetPosition: (c: TimeCell) => [c[0], c[1], top], getColor: [17, 17, 17, 45], getWidth: 1, updateTriggers: { getSourcePosition: [terrainX], getTargetPosition: [top] } }));
  // Links join two observations of the same cell when both fall below the threshold; nothing is measured in between.
  const links: [TimeCell, number, number][] = [];
  for (let k = 1; k < idx.length; k++) for (const c of cells) if (belowAt(c, idx[k - 1]) && belowAt(c, idx[k])) links.push([c, idx[k - 1], idx[k]]);
  layers.push(new LineLayer({ id: "t-links", data: links, getSourcePosition: (l: [TimeCell, number, number]) => [l[0][0], l[0][1], z[l[1]]], getTargetPosition: (l: [TimeCell, number, number]) => [l[0][0], l[0][1], z[l[2]]], getColor: [...RED, 160], getWidth: 2 }));
  for (const i of idx) {
    layers.push(new ColumnLayer<TimeCell>({
      id: `t-date-${i}`, data: cells, diskResolution: 4, angle: 45, radius: r, extruded: true, pickable: true,
      getPosition: (c) => [c[0], c[1], z[i]],
      getElevation: (c) => (i === 0 ? unit * 0.2 : Math.max(unit * 0.2, Math.abs(Math.min(0, diffAt(c, i) ?? 0)) * unit)),
      getFillColor: (c) => i === 0 ? [...GREY, 120] : belowAt(c, i) ? [...(c[3] === 1 ? RED : AMBER), 255] : [...GREY, 110],
      updateTriggers: { getPosition: [z[i]] },
      onClick: (info) => onPick(info.object ?? null),
    }));
  }
  if (st.future && future && d.dates.length) {
    const zf = z[d.dates.length - 1] + future.horizonDays * metresPerDay(d, st);
    const pts = future.points.filter((p) => p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3]);
    layers.push(new PolygonLayer({ id: "t-future-plane", data: [zf], getPolygon: (h: number) => rect(b, h), filled: true, stroked: true, getFillColor: [...PURPLE, 30], getLineColor: [...PURPLE, 230], lineWidthMinPixels: 2 }));
    layers.push(new TextLayer({ id: "t-future-label", data: [zf], characterSet: "auto", fontFamily: FONT, fontWeight: 600, getPosition: (h: number) => [b[0], b[1], h], getText: () => labels.future, getSize: 13, getColor: [...PURPLE, 255], getTextAnchor: "start", getAlignmentBaseline: "bottom", background: true, parameters: { depthCompare: "always" }, getBackgroundColor: [255, 255, 255, 235], backgroundPadding: [4, 2] }));
    layers.push(new ColumnLayer<[number, number, number, number]>({
      id: "t-future", data: pts, diskResolution: 4, angle: 45, radius: future.cellM * 0.5 * 0.85, extruded: true,
      getPosition: (p) => [p[0], p[1], zf], getElevation: (p) => unit * (0.3 + p[3] * 4),
      getFillColor: (p) => [Math.round(237 - p[3] * 140), Math.round(230 - p[3] * 190), Math.round(244 - p[3] * 90), 200],
    }));
  }
  return layers;
}

export function TimeControls({ d, st, onSt, hasFuture, futureLabel }: { d: TimeScene | null; st: TimeState; onSt: (s: TimeState) => void; hasFuture: boolean; futureLabel: string }) {
  const { t } = useTranslation();
  const [playing, setPlaying] = useState(false);
  const n = d?.dates.length ?? 0;
  useEffect(() => {
    if (!playing || n === 0) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const id = window.setInterval(() => onSt({ ...st, reveal: st.reveal >= n - 1 ? 0 : st.reveal + 1 }), reduce ? 2500 : 1500);
    return () => window.clearInterval(id);
  }, [playing, st, n]);
  if (!d) return null;
  const counts = d.dates.map((_, i) => d.cells.filter((c) => belowAt(c, i) && (!st.persistOnly || c[3] === 1)).length);
  const periods: Period[] = ["12", "23", "13"];
  const cmp = st.compare;
  const cmpCounts = cmp ? (() => {
    let a = 0, b = 0, both = 0;
    for (const c of d.cells) {
      if (st.persistOnly && c[3] !== 1) continue;
      const ia = share(c, cmp.a) >= SHARE_MIN, ib = share(c, cmp.b) >= SHARE_MIN;
      if (ia && ib) both++; else if (ia) a++; else if (ib) b++;
    }
    return { a, b, both };
  })() : null;
  return (
    <div className="t3d">
      <div className="seg" role="radiogroup" aria-label={t("t3d.view")}>
        <button role="radio" aria-checked={!cmp} className={!cmp ? "is-on" : ""} onClick={() => onSt({ ...st, compare: null })}>{t("t3d.stack")}</button>
        <button role="radio" aria-checked={!!cmp} className={cmp ? "is-on" : ""} onClick={() => { setPlaying(false); onSt({ ...st, compare: { a: "12", b: "23" } }); }}>{t("t3d.compare")}</button>
      </div>
      {!cmp && (
        <>
          <fieldset className="t3d-dates">
            <legend>{t("t3d.dates")}</legend>
            {d.dates.map((x, i) => (
              <label key={x} className="switch">
                <input type="checkbox" checked={st.on[i] ?? true} onChange={(e) => { const on = [...st.on]; on[i] = e.target.checked; onSt({ ...st, on }); }} />
                <span className="num">{shortDate(x)}</span>
                <small className="num">{i === 0 ? t("t3d.reference") : t("t3d.belowCount", { n: counts[i] })}</small>
              </label>
            ))}
            <label className={`switch ${hasFuture ? "" : "is-off"}`}>
              <input type="checkbox" checked={st.future && hasFuture} disabled={!hasFuture} onChange={(e) => onSt({ ...st, future: e.target.checked })} />
              <span>{futureLabel}</span>
              {!hasFuture && <small><a href="#/whatif">{t("t3d.openLab")}</a></small>}
            </label>
          </fieldset>
          <div className="icon-row">
            <button className="tool" aria-pressed={playing} onClick={() => { if (!playing) onSt({ ...st, reveal: 0 }); setPlaying(!playing); }}>
              {playing ? <Pause size={14} strokeWidth={1.5} /> : <Play size={14} strokeWidth={1.5} />}{playing ? t("t3d.pause") : t("t3d.play")}
            </button>
            <output className="num t3d-reveal">{t("t3d.upTo", { date: shortDate(d.dates[Math.min(st.reveal, n - 1)]) })}</output>
          </div>
        </>
      )}
      {cmp && (
        <div className="t3d-cmp">
          {(["a", "b"] as const).map((k) => (
            <label key={k} className="f3d-row"><span>{t(`t3d.period${k.toUpperCase()}`)}</span>
              <select value={cmp[k]} onChange={(e) => onSt({ ...st, compare: { ...cmp, [k]: e.target.value as Period } })}>
                {periods.map((p) => <option key={p} value={p}>{t("t3d.periodName", { a: shortDate(d.dates[Number(p[0]) - 1]), b: shortDate(d.dates[Number(p[1]) - 1]) })}</option>)}
              </select>
            </label>
          ))}
          {cmpCounts && (
            <dl className="facts num">
              <dt><i className="t3d-dot" style={{ background: `rgb(${BLUE})` }} />{t("t3d.onlyA")}</dt><dd>{cmpCounts.a}</dd>
              <dt><i className="t3d-dot" style={{ background: `rgb(${AMBER})` }} />{t("t3d.onlyB")}</dt><dd>{cmpCounts.b}</dd>
              <dt><i className="t3d-dot" style={{ background: `rgb(${RED})` }} />{t("t3d.both")}</dt><dd>{cmpCounts.both}</dd>
            </dl>
          )}
        </div>
      )}
      <label className="slider"><span>{t("t3d.scale")}</span>
        <input type="range" min={0.25} max={3} step={0.25} value={st.stretch} onChange={(e) => onSt({ ...st, stretch: Number(e.target.value) })} />
        <output className="num">{t("t3d.mPerDay", { v: fmt(metresPerDay(d, st), 0) })}</output>
      </label>
      <label className="switch"><input type="checkbox" checked={st.persistOnly} onChange={(e) => onSt({ ...st, persistOnly: e.target.checked })} /><span>{t("t3d.persistOnly")}</span></label>
      <dl className="facts num">
        <dt>{t("t3d.cellsPersistent")}</dt><dd>{d.stats.persistent_cells}</dd>
        <dt>{t("t3d.cellsRecent")}</dt><dd>{d.stats.recent_cells}</dd>
        <dt>{t("t3d.changedArea")}</dt><dd>{fmt(d.stats.changed_ha, 1)} ha</dd>
      </dl>
    </div>
  );
}

export function TimePicked({ c, d }: { c: TimeCell; d: TimeScene }) {
  const { t } = useTranslation();
  const v = (x: number | null) => (x === null ? t("common.noData") : `${fmt(x, 2)} dB`);
  const s = (x: number | null) => (x === null ? "" : ` · ${fmt(x * 100, 0)} %`);
  return (
    <div className="pcard">
      <p className="pcard-head"><span className="pcard-side">{t("f3d.picked")}</span></p>
      <dl className="facts num">
        <dt>{t("f3d.changeLbl")}</dt><dd>{c[3] === 1 ? t("t3d.persistent") : t("t3d.recent")}</dd>
        <dt>{t("t3d.diffName", { a: shortDate(d.dates[0]), b: shortDate(d.dates[1]) })}</dt><dd>{v(c[4])}{s(c[7])}</dd>
        <dt>{t("t3d.diffName", { a: shortDate(d.dates[1]), b: shortDate(d.dates[2]) })}</dt><dd>{v(c[5])}{s(c[8])}</dd>
        <dt>{t("t3d.diffName", { a: shortDate(d.dates[0]), b: shortDate(d.dates[2]) })}</dt><dd>{v(c[6])}{s(c[9])}</dd>
        <dt>{t("t3d.pixels")}</dt><dd>{c[10]}</dd>
        {c[11] !== null && <><dt>{t("t3d.alert")}</dt><dd><a href={`#alert=${d.alerts[c[11]]}`}>{d.alerts[c[11]]}</a></dd></>}
        <dt>{t("detail.location")}</dt><dd>{fmt(c[1], 5)}° N, {fmt(c[0], 5)}° E</dd>
      </dl>
      <p className="hint">{t("t3d.pickNote")}</p>
    </div>
  );
}

export function TimeLegend({ compare, hasFuture }: { compare: boolean; hasFuture: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <p className="ml-title">{t("t3d.legendTitle")}</p>
      {compare ? (
        <>
          <div className="ml-row"><span className="ml-key" style={{ background: `rgb(${BLUE})` }} /><span>{t("t3d.onlyA")}</span></div>
          <div className="ml-row"><span className="ml-key" style={{ background: `rgb(${AMBER})` }} /><span>{t("t3d.onlyB")}</span></div>
          <div className="ml-row"><span className="ml-key" style={{ background: `rgb(${RED})` }} /><span>{t("t3d.both")}</span></div>
        </>
      ) : (
        <>
          <div className="ml-row"><span className="ml-key t3d-plane" /><span>{t("t3d.legendPlane")}</span></div>
          <div className="ml-row"><span className="ml-key ml-multi" aria-hidden="true"><i style={{ background: `rgb(${RED})` }} /><i style={{ background: `rgb(${AMBER})` }} /></span><span>{t("t3d.legendBelow")}</span></div>
          <div className="ml-row"><span className="ml-key" style={{ background: `rgb(${GREY})` }} /><span>{t("t3d.legendAbove")}</span></div>
          <div className="ml-row"><span className="ml-key t3d-link" /><span>{t("t3d.legendLink")}</span></div>
          {hasFuture && <div className="ml-row"><span className="ml-key t3d-future" /><span>{t("t3d.legendFuture")}</span></div>}
        </>
      )}
      <p className="ml-note f3d-note">{t("t3d.caveat")}</p>
    </>
  );
}
