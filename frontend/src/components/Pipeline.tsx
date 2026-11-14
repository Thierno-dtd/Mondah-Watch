import { useCallback, useEffect, useState } from "react";
import { Play, Search } from "lucide-react";
import { ApiError, getJSON } from "../api";
import { fmt, shortDate } from "../levels";
import { Module } from "./Module";

type Step = { name: string; state: string; message: string; products: string[]; seconds: number | null; started: string | null; log?: string; detail: Record<string, unknown> };
type Run = { id: number; trigger: string; state: string; started: string; finished: string | null; seconds: number | null; analysis_dates: string[]; error: string; steps: Step[] };
type Product = { granule_id: string; date: string; stage: string; polarization: string; usable: boolean; reason: string; size_gb: number | null; local: boolean };
type Status = { credentials: { source: string } | null; running: boolean; latest: Run | null; history: Run[]; search: { at: string; products: Product[] } | null; steps: string[] };

const STEP_LABEL: Record<string, string> = {
  search: "Search", download: "Download", ingest: "Ingest", harmonise: "Harmonise", detect: "Detect", classify: "Classify", publish: "Publish",
};

function when(iso: string): string {
  const d = new Date(iso);
  return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)} UTC`;
}

export function Pipeline() {
  const [st, setSt] = useState<Status | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<"search" | "run" | null>(null);
  const [openLog, setOpenLog] = useState<string | null>(null);

  const load = useCallback(() => {
    getJSON<Status>("/api/pipeline").then((s) => { setSt(s); setErr(null); }).catch((e) => setErr(e instanceof ApiError ? e.message : String(e)));
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!st?.running) return;
    const t = window.setInterval(load, 1500);
    return () => window.clearInterval(t);
  }, [st?.running, load]);

  async function post(path: string, kind: "search" | "run") {
    setBusy(kind);
    try {
      const r = await fetch(path, { method: "POST" });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body.error ?? `The API answered ${r.status}.`);
      load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const run = st?.latest;
  return (
    <main className="dash">
      <div className="dash-grid">
        <Module title="Processing chain" id="pl" className="dash-wide"
          aside={
            <div className="icon-row">
              <button className="tool" onClick={() => post("/api/pipeline/search", "search")} disabled={busy !== null}>
                <Search size={14} strokeWidth={1.5} />{busy === "search" ? "Searching…" : "Search new passes"}
              </button>
              <button className="tool tool-primary" onClick={() => post("/api/pipeline/run", "run")} disabled={busy !== null || st?.running}>
                <Play size={14} strokeWidth={1.5} />{st?.running ? "Running…" : "Run processing"}
              </button>
            </div>
          }>
          {err && <div className="state-error" role="alert"><p>{err}</p></div>}
          {!st && !err && <p className="loading-block" role="status">Loading pipeline state…</p>}
          {st && (
            <>
              <p className="hint">
                search → download → ingest → harmonise → detect → classify → publish. Each step is cached: an unchanged input is reused, not recomputed.
                Earthdata credentials: {st.credentials ? <strong>found ({st.credentials.source})</strong> : <strong>none, download disabled; local products in data/raw are processed</strong>}.
                From the command line: <code>python backend/manage.py pipeline_run</code>.
              </p>
              {run ? (
                <>
                  <p className="run-head num">
                    <span className={`tag ${run.state === "failed" ? "tag-red" : run.state === "done" ? "tag-ink" : "tag-line"}`}>{run.state}</span>
                    Run {run.id} · {run.trigger} · started {when(run.started)}{run.seconds !== null ? ` · ${fmt(run.seconds, 1)} s` : ""}
                    {run.analysis_dates.length > 0 && ` · analysis dates ${run.analysis_dates.map((d) => shortDate(d)).join(", ")}`}
                  </p>
                  <ol className="steps" aria-live="polite">
                    {run.steps.map((s) => (
                      <li key={s.name} className={`step step-${s.state}`}>
                        <span className="step-dot" aria-hidden="true" />
                        <span className="step-name">{STEP_LABEL[s.name] ?? s.name}</span>
                        <span className="step-state">{s.state}</span>
                        <span className="step-time num">{s.seconds !== null ? `${fmt(s.seconds, 1)} s` : ""}</span>
                        <span className="step-msg">{s.message}</span>
                        {s.log && (
                          <button className="linkish step-log-btn" aria-expanded={openLog === s.name} onClick={() => setOpenLog(openLog === s.name ? null : s.name)}>
                            {openLog === s.name ? "Hide log" : "Log"}
                          </button>
                        )}
                        {openLog === s.name && s.log && <pre className="log">{s.log}</pre>}
                      </li>
                    ))}
                  </ol>
                </>
              ) : <p className="empty">No run yet.</p>}
            </>
          )}
        </Module>

        {st?.search && (
          <Module title="NISAR GCOV passes on track 94, frame 88" id="ps" className="dash-wide">
            <p className="hint">Searched {when(st.search.at)} with asf_search. Usable = dual-pol HH+HV over the full frame; the change rules need HV.</p>
            <div className="table-scroll">
              <table className="dtable num">
                <thead><tr><th scope="col">Date</th><th scope="col">Stage</th><th scope="col">Pol.</th><th scope="col" className="r">Size GB</th><th scope="col">Usable</th><th scope="col">Local</th><th scope="col">Granule</th></tr></thead>
                <tbody>
                  {st.search.products.map((p) => (
                    <tr key={p.granule_id} className={p.usable ? "" : "row-muted"}>
                      <th scope="row">{shortDate(p.date)}</th><td>{p.stage}</td><td>{p.polarization}</td>
                      <td className="r">{p.size_gb ?? "n/a"}</td><td>{p.usable ? "yes" : p.reason}</td>
                      <td>{p.local ? "yes" : p.usable ? <strong>not downloaded</strong> : "no"}</td>
                      <td className="granule">{p.granule_id}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Module>
        )}

        {st && st.history.length > 1 && (
          <Module title="Run history" id="ph" className="dash-wide">
            <table className="dtable num">
              <thead><tr><th scope="col">Run</th><th scope="col">Started</th><th scope="col">Trigger</th><th scope="col">State</th><th scope="col" className="r">Seconds</th><th scope="col">Steps</th></tr></thead>
              <tbody>
                {st.history.map((r) => (
                  <tr key={r.id}>
                    <th scope="row">{r.id}</th><td>{when(r.started)}</td><td>{r.trigger}</td><td>{r.state}</td>
                    <td className="r">{r.seconds !== null ? fmt(r.seconds, 1) : ""}</td>
                    <td>{r.steps.map((s) => `${STEP_LABEL[s.name]}: ${s.state}`).join(" · ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Module>
        )}
      </div>
    </main>
  );
}
