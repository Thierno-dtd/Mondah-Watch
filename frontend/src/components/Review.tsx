import { useEffect, useRef, useState } from "react";
import { Check, CircleHelp, X } from "lucide-react";
import { ApiError, getJSON, type AlertFeature } from "../api";
import { fmt, shortDate } from "../levels";

type Scene = { sensor: string; sensor_label: string; date: string; coverage: number; bright_share: number; days_from_radar: number; url: string };
type SceneSet = { center: string; window_days: number; candidates_checked: number; scenes: Scene[] };
type Optical = { bbox: [number, number, number, number]; before: SceneSet; after: SceneSet; source: string };

const VERDICTS = [
  { v: "confirmed", label: "Confirm change", icon: Check },
  { v: "rejected", label: "Reject", icon: X },
  { v: "uncertain", label: "Uncertain", icon: CircleHelp },
] as const;

function Side({ title, set, pick, onPick, bbox, poly }: {
  title: string; set: SceneSet; pick: number; onPick: (i: number) => void; bbox: [number, number, number, number]; poly: AlertFeature["geometry"];
}) {
  const s = set.scenes[pick];
  const [x0, y0, x1, y1] = bbox;
  const rings = poly.type === "Polygon" ? [poly.coordinates[0]] : poly.coordinates.map((p) => p[0]);
  const path = rings.map((r) => r.map(([x, y], i) => `${i ? "L" : "M"}${((x - x0) / (x1 - x0)) * 100},${((y1 - y) / (y1 - y0)) * 100}`).join(" ") + "Z").join(" ");
  return (
    <figure className="optic">
      <figcaption className="optic-head"><strong>{title}</strong>{s && <span className="num">{shortDate(s.date)}</span>}</figcaption>
      {s ? (
        <div className="optic-frame">
          <img src={s.url} alt={`${s.sensor_label} true colour, ${s.date}`} loading="lazy" />
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d={path} /></svg>
        </div>
      ) : (
        <p className="optic-empty">No usable HLS scene within {set.window_days} days ({set.candidates_checked} checked).</p>
      )}
      {s && (
        <p className="optic-meta num">
          {s.sensor_label} · {s.days_from_radar > 0 ? "+" : ""}{s.days_from_radar} d from {shortDate(set.center, false)} radar · bright {fmt(s.bright_share * 100, 0)}%
        </p>
      )}
      {set.scenes.length > 1 && (
        <div className="seg seg-xs" role="radiogroup" aria-label={`${title} scene`}>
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
        <img src={left.url} alt={`Left: ${left.label}, ${left.date}`} draggable={false} />
        <img src={right.url} alt={`Right: ${right.label}, ${right.date}`} draggable={false} style={{ clipPath: `inset(0 0 0 ${x}%)` }} />
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d={path} /></svg>
        <span className="optic-tag num" style={{ left: 6 }}>{shortDate(left.date)}</span>
        <span className="optic-tag num" style={{ right: 6 }}>{shortDate(right.date)}</span>
        <div className="optic-seam" style={{ left: `${x}%` }}>
          <button role="slider" aria-label="Before and after divider" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(x)} onKeyDown={key} />
        </div>
      </div>
      <p className="optic-meta num">
        Drag or use the arrow keys. <button className="linkish" onClick={() => setX(50)}>Recentre</button> Left: {left.label}. Right: {right.label}. Two independent images, not a composite.
      </p>
    </div>
  );
}

export function Review({ alert, onUpdated }: { alert: AlertFeature; onUpdated: (a: AlertFeature) => void }) {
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
      .catch((e) => { if (e.name !== "AbortError") setOpt({ loading: false, error: e instanceof ApiError ? e.message : String(e), data: null }); });
    return () => ac.abort();
  }, [id]);

  async function submit(verdict: string) {
    setSaving(verdict);
    setSaveError(null);
    try {
      const r = await fetch(`/api/alerts/${id}/validate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ verdict, note }) });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body.error ?? `The API answered ${r.status}.`);
      onUpdated(body as AlertFeature);
      setNote("");
    } catch (e) {
      setSaveError((e as Error).message);
    } finally {
      setSaving(null);
    }
  }

  return (
    <div className="review">
      <h3 className="sub">Investigation: radar and optical, before and after</h3>
      {opt.loading && <p className="empty" role="status">Searching cloud-free HLS scenes around both radar periods (about 10 s the first time)…</p>}
      {opt.error && <p className="flag" role="alert">{opt.error}</p>}
      {opt.data && (
        <div className="seg seg-xs" role="radiogroup" aria-label="Investigation view">
          <button role="radio" aria-checked={view === "pair"} className={view === "pair" ? "is-on" : ""} onClick={() => setView("pair")}>Optical side by side</button>
          <button role="radio" aria-checked={view === "swipe"} className={view === "swipe" ? "is-on" : ""} onClick={() => setView("swipe")}>Swipe</button>
        </div>
      )}
      {opt.data && view === "swipe" && (
        <>
          <div className="seg seg-xs" role="radiogroup" aria-label="Swipe source">
            <button role="radio" aria-checked={source === "radar"} className={source === "radar" ? "is-on" : ""} onClick={() => setSource("radar")}>Radar HV (NISAR)</button>
            <button role="radio" aria-checked={source === "optical"} className={source === "optical" ? "is-on" : ""}
              disabled={!opt.data.before.scenes[pick[0]] || !opt.data.after.scenes[pick[1]]} onClick={() => setSource("optical")}>Optical (HLS)</button>
          </div>
          {source === "radar" ? (
            <>
              <div className="compare-grid">
                {(["Left", "Right"] as const).map((lab, i) => (
                  <label key={lab}><span>{lab}</span>
                    <select value={radarDates[i]} onChange={(e) => setRadarDates(i === 0 ? [e.target.value, radarDates[1]] : [radarDates[0], e.target.value])}>
                      {dates.map((d) => <option key={d} value={d}>{shortDate(d)}</option>)}
                    </select>
                  </label>
                ))}
              </div>
              <ImageSwipe bbox={opt.data.bbox} poly={alert.geometry}
                left={{ url: `/api/chip.png?layer=hv&date=${radarDates[0]}&bbox=${opt.data.bbox.join(",")}`, label: "NISAR HV, harmonised", date: radarDates[0] }}
                right={{ url: `/api/chip.png?layer=hv&date=${radarDates[1]}&bbox=${opt.data.bbox.join(",")}`, label: "NISAR HV, harmonised", date: radarDates[1] }} />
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
          <Side title="Before" set={opt.data.before} pick={pick[0]} onPick={(i) => setPick([i, pick[1]])} bbox={opt.data.bbox} poly={alert.geometry} />
          <Side title="After" set={opt.data.after} pick={pick[1]} onPick={(i) => setPick([pick[0], i])} bbox={opt.data.bbox} poly={alert.geometry} />
        </div>
      )}
      {opt.data && <p className="hint">Red outline: the radar alert. Scenes are ranked by bright (cloud-like) share, then by distance to the radar dates. Bright bare ground also counts as bright.</p>}

      <h3 className="sub">Verdict</h3>
      <label className="note">
        <span className="sr-only">Note</span>
        <textarea rows={2} maxLength={2000} placeholder="Optional note: what you saw, which scene" value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="verdicts">
        {VERDICTS.map(({ v, label, icon: Icon }) => (
          <button key={v} className={`verdict ${alert.properties.status === v ? "is-on" : ""}`} onClick={() => submit(v)} disabled={saving !== null} aria-pressed={alert.properties.status === v}>
            <Icon size={14} strokeWidth={1.5} />{saving === v ? "Saving…" : label}
          </button>
        ))}
      </div>
      {saveError && <p className="flag" role="alert">{saveError}</p>}
      {alert.properties.status !== "candidate" && (
        <p className="hint">Recorded as <strong>{alert.properties.status}</strong>. A new verdict replaces it; earlier verdicts stay in the log.</p>
      )}
    </div>
  );
}
