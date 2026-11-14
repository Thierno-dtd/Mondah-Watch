import { useEffect, useState } from "react";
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

export function Review({ alert, onUpdated }: { alert: AlertFeature; onUpdated: (a: AlertFeature) => void }) {
  const id = alert.properties.id;
  const [opt, setOpt] = useState<{ loading: boolean; error: string | null; data: Optical | null }>({ loading: true, error: null, data: null });
  const [pick, setPick] = useState<[number, number]>([0, 0]);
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
      <h3 className="sub">Optical check, NASA HLS via GIBS</h3>
      {opt.loading && <p className="empty" role="status">Searching cloud-free HLS scenes around both radar periods (about 10 s the first time)…</p>}
      {opt.error && <p className="flag" role="alert">{opt.error}</p>}
      {opt.data && (
        <div className="optic-pair">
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
