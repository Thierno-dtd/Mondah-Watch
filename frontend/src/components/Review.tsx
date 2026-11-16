import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, CircleHelp, X } from "lucide-react";
import { ApiError, errorText, getJSON, type AlertFeature } from "../api";
import { fmt, shortDate } from "../levels";

type Scene = { sensor: string; sensor_label: string; date: string; coverage: number; bright_share: number; days_from_radar: number; url: string };
type SceneSet = { center: string; window_days: number; candidates_checked: number; scenes: Scene[] };
type Optical = { bbox: [number, number, number, number]; before: SceneSet; after: SceneSet; source: string };

const VERDICTS = [
  { v: "confirmed", icon: Check },
  { v: "rejected", icon: X },
  { v: "uncertain", icon: CircleHelp },
] as const;

function Side({ title, set, pick, onPick, bbox, poly }: {
  title: string; set: SceneSet; pick: number; onPick: (i: number) => void; bbox: [number, number, number, number]; poly: AlertFeature["geometry"];
}) {
  const { t } = useTranslation();
  const s = set.scenes[pick];
  const [x0, y0, x1, y1] = bbox;
  const rings = poly.type === "Polygon" ? [poly.coordinates[0]] : poly.coordinates.map((p) => p[0]);
  const path = rings.map((r) => r.map(([x, y], i) => `${i ? "L" : "M"}${((x - x0) / (x1 - x0)) * 100},${((y1 - y) / (y1 - y0)) * 100}`).join(" ") + "Z").join(" ");
  return (
    <figure className="optic">
      <figcaption className="optic-head"><strong>{title}</strong>{s && <span className="num">{shortDate(s.date)}</span>}</figcaption>
      {s ? (
        <div className="optic-frame">
          <img src={s.url} alt={t("review.imgAlt", { sensor: s.sensor_label, date: s.date })} loading="lazy" />
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d={path} /></svg>
        </div>
      ) : (
        <p className="optic-empty">{t("review.noScene", { days: set.window_days, n: set.candidates_checked })}</p>
      )}
      {s && (
        <p className="optic-meta num">
          {s.sensor_label} · {t("review.sceneMeta", { d: `${s.days_from_radar > 0 ? "+" : ""}${s.days_from_radar}`, date: shortDate(set.center, false), bright: fmt(s.bright_share * 100, 0) })}
        </p>
      )}
      {set.scenes.length > 1 && (
        <div className="seg seg-xs" role="radiogroup" aria-label={t("review.sceneAria", { title })}>
          {set.scenes.map((x, i) => (
            <button key={x.date + x.sensor} role="radio" aria-checked={i === pick} className={i === pick ? "is-on" : ""} onClick={() => onPick(i)}>
              <span className="num">{shortDate(x.date, false)}</span>
            </button>
          ))}
        </div>
      )}
    </figure>
  );
}

type Side = { url: string; label: string; date: string };

function ImageSwipe({ left, right, bbox, poly }: { left: Side; right: Side; bbox: [number, number, number, number]; poly: AlertFeature["geometry"] }) {
  const { t } = useTranslation();
  const [x, setX] = useState(50);
  const box = useRef<HTMLDivElement>(null);
  const [x0, y0, x1, y1] = bbox;
  const rings = poly.type === "Polygon" ? [poly.coordinates[0]] : poly.coordinates.map((p) => p[0]);
  const path = rings.map((r) => r.map(([a, b], i) => `${i ? "L" : "M"}${((a - x0) / (x1 - x0)) * 100},${((y1 - b) / (y1 - y0)) * 100}`).join(" ") + "Z").join(" ");
  function drag(e: React.PointerEvent) {
    const el = box.current;
    if (!el) return;
    const set = (cx: number) => { const r = el.getBoundingClientRect(); setX(Math.min(100, Math.max(0, ((cx - r.left) / r.width) * 100))); };
    set(e.clientX);
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    const move = (ev: PointerEvent) => set(ev.clientX);
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }
  function key(e: React.KeyboardEvent) {
    const st = e.shiftKey ? 10 : 2;
    if (e.key === "ArrowLeft") setX((v) => Math.max(0, v - st));
    else if (e.key === "ArrowRight") setX((v) => Math.min(100, v + st));
    else if (e.key === "Home" || e.key === "Escape") setX(50);
    else return;
    e.preventDefault();
  }
  return (
    <div>
      <div className="optic-swipe" ref={box} onPointerDown={drag}>
        <img src={left.url} alt={t("review.leftAlt", { label: left.label, date: left.date })} draggable={false} />
        <img src={right.url} alt={t("review.rightAlt", { label: right.label, date: right.date })} draggable={false} style={{ clipPath: `inset(0 0 0 ${x}%)` }} />
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d={path} /></svg>
        <span className="optic-tag num" style={{ left: 6 }}>{shortDate(left.date)}</span>
        <span className="optic-tag num" style={{ right: 6 }}>{shortDate(right.date)}</span>
        <div className="optic-seam" style={{ left: `${x}%` }}>
          <button role="slider" aria-label={t("review.divider")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(x)} onKeyDown={key} />
        </div>
      </div>
      <p className="optic-meta num">
        {t("review.dragHelp")} <button className="linkish" onClick={() => setX(50)}>{t("review.recentre")}</button> {t("review.swipeNote", { left: left.label, right: right.label })}
      </p>
    </div>
  );
}

export function Review({ alert, onUpdated }: { alert: AlertFeature; onUpdated: (a: AlertFeature) => void }) {
  const { t } = useTranslation();
  const id = alert.properties.id;
  const [opt, setOpt] = useState<{ loading: boolean; error: string | null; data: Optical | null }>({ loading: true, error: null, data: null });
  const [pick, setPick] = useState<[number, number]>([0, 0]);
  const [view, setView] = useState<"pair" | "swipe">("pair");
  const [source, setSource] = useState<"radar" | "optical">("radar");
  const dates = alert.properties.period;
  const [radarDates, setRadarDates] = useState<[string, string]>([dates[0], dates[dates.length - 1]]);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    const ac = new AbortController();
    setOpt({ loading: true, error: null, data: null });
    setPick([0, 0]);
    setNote("");
    setSaveError(null);
    getJSON<Optical>(`/api/alerts/${id}/optical`, ac.signal)
      .then((d) => setOpt({ loading: false, error: null, data: d }))
      .catch((e) => { if (e.name !== "AbortError") setOpt({ loading: false, error: errorText(e, t), data: null }); });
    return () => ac.abort();
  }, [id, t]);

  async function submit(verdict: string) {
    setSaving(verdict);
    setSaveError(null);
    try {
      const r = await fetch(`/api/alerts/${id}/validate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ verdict, note }) });
      const body = await r.json().catch(() => null);
      if (!body) throw new ApiError(`/api/alerts/${id}/validate`, r.status, "unreachable");
      if (!r.ok) throw new ApiError(`/api/alerts/${id}/validate`, r.status, body.code ?? "status", body.error);
      onUpdated(body as AlertFeature);
      setNote("");
    } catch (e) {
      setSaveError(errorText(e, t));
    } finally {
      setSaving(null);
    }
  }

  return (
    <div className="review">
      <h3 className="sub">{t("review.title")}</h3>
      {opt.loading && <p className="empty" role="status">{t("review.searching")}</p>}
      {opt.error && <p className="flag" role="alert">{opt.error}</p>}
      {opt.data && (
        <div className="seg seg-xs" role="radiogroup" aria-label={t("review.viewAria")}>
          <button role="radio" aria-checked={view === "pair"} className={view === "pair" ? "is-on" : ""} onClick={() => setView("pair")}>{t("review.pair")}</button>
          <button role="radio" aria-checked={view === "swipe"} className={view === "swipe" ? "is-on" : ""} onClick={() => setView("swipe")}>{t("review.swipe")}</button>
        </div>
      )}
      {opt.data && view === "swipe" && (
        <>
          <div className="seg seg-xs" role="radiogroup" aria-label={t("review.sourceAria")}>
            <button role="radio" aria-checked={source === "radar"} className={source === "radar" ? "is-on" : ""} onClick={() => setSource("radar")}>{t("review.radar")}</button>
            <button role="radio" aria-checked={source === "optical"} className={source === "optical" ? "is-on" : ""}
              disabled={!opt.data.before.scenes[pick[0]] || !opt.data.after.scenes[pick[1]]} onClick={() => setSource("optical")}>{t("review.optical")}</button>
          </div>
          {source === "radar" ? (
            <>
              <div className="compare-grid">
                {(["left", "right"] as const).map((lab, i) => (
                  <label key={lab}><span>{t(`review.${lab}`)}</span>
                    <select value={radarDates[i]} onChange={(e) => setRadarDates(i === 0 ? [e.target.value, radarDates[1]] : [radarDates[0], e.target.value])}>
                      {dates.map((d) => <option key={d} value={d}>{shortDate(d)}</option>)}
                    </select>
                  </label>
                ))}
              </div>
              <ImageSwipe bbox={opt.data.bbox} poly={alert.geometry}
                left={{ url: `/api/chip.png?layer=hv&date=${radarDates[0]}&bbox=${opt.data.bbox.join(",")}`, label: t("review.radarLabel"), date: radarDates[0] }}
                right={{ url: `/api/chip.png?layer=hv&date=${radarDates[1]}&bbox=${opt.data.bbox.join(",")}`, label: t("review.radarLabel"), date: radarDates[1] }} />
            </>
          ) : opt.data.before.scenes[pick[0]] && opt.data.after.scenes[pick[1]] ? (
            <ImageSwipe bbox={opt.data.bbox} poly={alert.geometry}
              left={{ url: opt.data.before.scenes[pick[0]].url, label: opt.data.before.scenes[pick[0]].sensor_label, date: opt.data.before.scenes[pick[0]].date }}
              right={{ url: opt.data.after.scenes[pick[1]].url, label: opt.data.after.scenes[pick[1]].sensor_label, date: opt.data.after.scenes[pick[1]].date }} />
          ) : null}
        </>
      )}
      {opt.data && (
        <div className="optic-pair" hidden={view === "swipe"}>
          <Side title={t("review.before")} set={opt.data.before} pick={pick[0]} onPick={(i) => setPick([i, pick[1]])} bbox={opt.data.bbox} poly={alert.geometry} />
          <Side title={t("review.after")} set={opt.data.after} pick={pick[1]} onPick={(i) => setPick([pick[0], i])} bbox={opt.data.bbox} poly={alert.geometry} />
        </div>
      )}
      {opt.data && <p className="hint">{t("review.outlineNote")}</p>}

      <h3 className="sub">{t("review.verdict")}</h3>
      <label className="note">
        <span className="sr-only">{t("review.note")}</span>
        <textarea rows={2} maxLength={2000} placeholder={t("review.notePlaceholder")} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="verdicts">
        {VERDICTS.map(({ v, icon: Icon }) => (
          <button key={v} className={`verdict ${alert.properties.status === v ? "is-on" : ""}`} onClick={() => submit(v)} disabled={saving !== null} aria-pressed={alert.properties.status === v}>
            <Icon size={14} strokeWidth={1.5} />{saving === v ? t("review.saving") : t(`review.verdicts.${v}`)}
          </button>
        ))}
      </div>
      {saveError && <p className="flag" role="alert">{saveError}</p>}
      {alert.properties.status !== "candidate" && (
        <p className="hint">{t("review.recordedAs")} <strong>{t(`alertStatus.${alert.properties.status}`)}</strong>. {t("review.replaceNote")}</p>
      )}
    </div>
  );
}
