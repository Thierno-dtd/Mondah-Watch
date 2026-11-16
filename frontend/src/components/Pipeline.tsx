import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Play, Search } from "lucide-react";
import { ApiError, errorText, getJSON } from "../api";
import { fmt, shortDate } from "../levels";
import { Module } from "./Module";

type Step = { name: string; state: string; message: string; products: string[]; seconds: number | null; started: string | null; log?: string; detail: Record<string, unknown> };
type Run = { id: number; trigger: string; state: string; started: string; finished: string | null; seconds: number | null; analysis_dates: string[]; error: string; steps: Step[] };
type Product = { granule_id: string; date: string; stage: string; polarization: string; usable: boolean; reason: string; size_gb: number | null; local: boolean };
type Status = { credentials: { source: string } | null; running: boolean; latest: Run | null; history: Run[]; search: { at: string; products: Product[] } | null; steps: string[] };

function when(iso: string): string {
  const d = new Date(iso);
  return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)} UTC`;
}

export function Pipeline() {
  const { t } = useTranslation();
  const stepMsg = (s: Step) => {
    const m = (s.detail?.i18n ?? null) as { key: string; params: Record<string, unknown> } | null;
    if (!m) return s.message;
    const params = { ...m.params, dates: Array.isArray(m.params.dates) ? (m.params.dates as string[]).map((d) => shortDate(d)).join(", ") : m.params.dates };
    return t(`pipeline.msg.${m.key}`, { ...params, defaultValue: s.message });
  };
  const [st, setSt] = useState<Status | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<"search" | "run" | null>(null);
  const [openLog, setOpenLog] = useState<string | null>(null);

  const load = useCallback(() => {
    getJSON<Status>("/api/pipeline").then((s) => { setSt(s); setErr(null); }).catch((e) => setErr(errorText(e, t)));
  }, [t]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!st?.running) return;
    const tm = window.setInterval(load, 1500);
    return () => window.clearInterval(tm);
  }, [st?.running, load]);

  async function post(path: string, kind: "search" | "run") {
    setBusy(kind);
    try {
      const r = await fetch(path, { method: "POST" });
      const body = await r.json().catch(() => null);
      if (!body) throw new ApiError(path, r.status, "unreachable");
      if (!r.ok) throw new ApiError(path, r.status, body.code ?? "status", body.error);
      load();
    } catch (e) {
      setErr(errorText(e, t));
    } finally {
      setBusy(null);
    }
  }

  const run = st?.latest;
  return (
    <main className="dash">
      <div className="dash-grid">
        <Module title={t("pipeline.title")} id="pl" className="dash-wide"
          aside={
            <div className="icon-row">
              <button className="tool" onClick={() => post("/api/pipeline/search", "search")} disabled={busy !== null}>
                <Search size={14} strokeWidth={1.5} />{busy === "search" ? t("pipeline.searching") : t("pipeline.search")}
              </button>
              <button className="tool tool-primary" onClick={() => post("/api/pipeline/run", "run")} disabled={busy !== null || st?.running}>
                <Play size={14} strokeWidth={1.5} />{st?.running ? t("pipeline.running") : t("pipeline.run")}
              </button>
            </div>
          }>
          {err && <div className="state-error" role="alert"><p>{err}</p></div>}
          {!st && !err && <p className="loading-block" role="status">{t("pipeline.loading")}</p>}
          {st && (
            <>
              <p className="hint">
                {t("pipeline.chain")} {t("pipeline.cached")} {t("pipeline.credentials")} {st.credentials ? <strong>{t("pipeline.credFound", { source: st.credentials.source })}</strong> : <strong>{t("pipeline.credNone")}</strong>}.
                {" "}{t("pipeline.cli")} <code>python backend/manage.py pipeline_run</code>.
              </p>
              {run ? (
                <>
                  <p className="run-head num">
                    <span className={`tag ${run.state === "failed" ? "tag-red" : run.state === "done" ? "tag-ink" : "tag-line"}`}>{t(`pipeline.state.${run.state}`, { defaultValue: run.state })}</span>
                    {t("pipeline.runHead", { id: run.id, trigger: t(`pipeline.trigger.${run.trigger}`, { defaultValue: run.trigger }), when: when(run.started) })}{run.seconds !== null ? ` · ${fmt(run.seconds, 1)} s` : ""}
                    {run.analysis_dates.length > 0 && ` · ${t("pipeline.analysisDates", { dates: run.analysis_dates.map((d) => shortDate(d)).join(", ") })}`}
                  </p>
                  <ol className="steps" aria-live="polite">
                    {run.steps.map((s) => (
                      <li key={s.name} className={`step step-${s.state}`}>
                        <span className="step-dot" aria-hidden="true" />
                        <span className="step-name">{t(`pipeline.step.${s.name}`, { defaultValue: s.name })}</span>
                        <span className="step-state">{t(`pipeline.state.${s.state}`, { defaultValue: s.state })}</span>
                        <span className="step-time num">{s.seconds !== null ? `${fmt(s.seconds, 1)} s` : ""}</span>
                        <span className="step-msg">{stepMsg(s)}</span>
                        {s.log && (
                          <button className="linkish step-log-btn" aria-expanded={openLog === s.name} onClick={() => setOpenLog(openLog === s.name ? null : s.name)}>
                            {openLog === s.name ? t("pipeline.hideLog") : t("pipeline.log")}
                          </button>
                        )}
                        {openLog === s.name && s.log && <pre className="log">{s.log}</pre>}
                      </li>
                    ))}
                  </ol>
                </>
              ) : <p className="empty">{t("pipeline.noRun")}</p>}
            </>
          )}
        </Module>

        {st?.search && (
          <Module title={t("pipeline.passes")} id="ps" className="dash-wide">
            <p className="hint">{t("pipeline.searchedAt", { when: when(st.search.at) })}</p>
            <div className="table-scroll">
              <table className="dtable num">
                <thead><tr><th scope="col">{t("chart.date")}</th><th scope="col">{t("pipeline.stage")}</th><th scope="col">{t("pipeline.pol")}</th><th scope="col" className="r">{t("pipeline.sizeGb")}</th><th scope="col">{t("pipeline.usable")}</th><th scope="col">{t("pipeline.local")}</th><th scope="col">{t("pipeline.granule")}</th></tr></thead>
                <tbody>
                  {st.search.products.map((p) => (
                    <tr key={p.granule_id} className={p.usable ? "" : "row-muted"}>
                      <th scope="row">{shortDate(p.date)}</th><td>{t(`stage.${p.stage}`, { defaultValue: p.stage })}</td><td>{p.polarization}</td>
                      <td className="r">{p.size_gb !== null ? fmt(p.size_gb, 2) : "n/a"}</td>
                      <td>{p.usable ? t("common.yes") : p.polarization !== "DHDH" ? t("hist.reasonNoHv", { pol: p.polarization }) : t("hist.reasonPartial")}</td>
                      <td>{p.local ? t("common.yes") : p.usable ? <strong>{t("pipeline.notDownloaded")}</strong> : t("common.no")}</td>
                      <td className="granule">{p.granule_id}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Module>
        )}

        {st && st.history.length > 1 && (
          <Module title={t("pipeline.history")} id="ph" className="dash-wide">
            <table className="dtable num">
              <thead><tr><th scope="col">{t("pipeline.runCol")}</th><th scope="col">{t("pipeline.started")}</th><th scope="col">{t("pipeline.triggerCol")}</th><th scope="col">{t("pipeline.stateCol")}</th><th scope="col" className="r">{t("pipeline.seconds")}</th><th scope="col">{t("pipeline.steps")}</th></tr></thead>
              <tbody>
                {st.history.map((r) => (
                  <tr key={r.id}>
                    <th scope="row">{r.id}</th><td>{when(r.started)}</td><td>{t(`pipeline.trigger.${r.trigger}`, { defaultValue: r.trigger })}</td><td>{t(`pipeline.state.${r.state}`, { defaultValue: r.state })}</td>
                    <td className="r">{r.seconds !== null ? fmt(r.seconds, 1) : ""}</td>
                    <td>{r.steps.map((s) => `${t(`pipeline.step.${s.name}`)}: ${t(`pipeline.state.${s.state}`)}`).join(" · ")}</td>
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
