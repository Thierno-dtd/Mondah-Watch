import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { getJSON, type Meta } from "../api";
import { fmt } from "../levels";
import { currentLang } from "../i18n";
import * as docsEn from "../docs/en";
import * as docsFr from "../docs/fr";

const DOCS = { en: docsEn, fr: docsFr };

export type Classif = {
  available: boolean; overall_agreement?: number; kappa?: number; validation?: string; n_train?: number; n_test?: number;
  per_class?: Record<string, { precision: number; recall: number; f1: number; support: number }>;
  confusion_matrix?: { rows_reference: string[]; cols_predicted: string[]; counts: number[][] };
  feature_importance?: Record<string, number>; labels_source?: string; area_km2?: Record<string, number>;
};

export type PageKey = "method" | "limits" | "data" | "ai";
export const PAGES: { key: PageKey }[] = [{ key: "method" }, { key: "limits" }, { key: "data" }, { key: "ai" }];

function useClassification() {
  const [c, setC] = useState<Classif | null>(null);
  useEffect(() => { getJSON<Classif>("/api/classification").then(setC).catch(() => setC({ available: false })); }, []);
  return c;
}

export function ConfusionTable({ c }: { c: Classif }) {
  const { t } = useTranslation();
  if (!c.confusion_matrix || !c.per_class) return null;
  const { rows_reference: rows, cols_predicted: cols, counts } = c.confusion_matrix;
  return (
    <div className="table-scroll">
      <table className="dtable num cm">
        <caption>{t("cm.caption")}</caption>
        <thead><tr><th scope="col">{t("cm.refPred")}</th>{cols.map((x) => <th key={x} scope="col" className="r">{t(`landcover.${x}`, { defaultValue: x })}</th>)}<th scope="col" className="r">{t("cm.recall")}</th></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r}>
              <th scope="row">{t(`landcover.${r}`, { defaultValue: r })}</th>
              {counts[i].map((v, j) => <td key={j} className={`r ${i === j ? "diag" : ""}`}>{fmt(v, 0)}</td>)}
              <td className="r">{fmt(c.per_class![r].recall * 100, 1)}%</td>
            </tr>
          ))}
          <tr className="total"><th scope="row">{t("cm.precision")}</th>{cols.map((x) => <td key={x} className="r">{fmt(c.per_class![x].precision * 100, 1)}%</td>)}<td /></tr>
        </tbody>
      </table>
    </div>
  );
}

export function Page({ page, meta }: { page: PageKey; meta: Meta }) {
  useTranslation();
  const c = useClassification();
  const D = DOCS[currentLang()];
  return (
    <main className="page">
      <article className="prose">
        {page === "method" && <D.Method meta={meta} c={c} />}
        {page === "limits" && <D.Limits meta={meta} />}
        {page === "data" && <D.Data meta={meta} />}
        {page === "ai" && <D.Ai />}
      </article>
    </main>
  );
}
