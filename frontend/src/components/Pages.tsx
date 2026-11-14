import { useEffect, useState } from "react";
import { getJSON, type Meta } from "../api";
import { LEVEL_THRESHOLDS, fmt, shortDate, signed } from "../levels";

type Classif = {
  available: boolean; overall_agreement?: number; kappa?: number; validation?: string; n_train?: number; n_test?: number;
  per_class?: Record<string, { precision: number; recall: number; f1: number; support: number }>;
  confusion_matrix?: { rows_reference: string[]; cols_predicted: string[]; counts: number[][] };
  feature_importance?: Record<string, number>; labels_source?: string; area_km2?: Record<string, number>;
};

export type PageKey = "method" | "limits" | "data" | "ai";
export const PAGES: { key: PageKey; label: string }[] = [
  { key: "method", label: "Method" },
  { key: "limits", label: "Limits" },
  { key: "data", label: "Data & credits" },
  { key: "ai", label: "AI use" },
];

function useClassification() {
  const [c, setC] = useState<Classif | null>(null);
  useEffect(() => { getJSON<Classif>("/api/classification").then(setC).catch(() => setC({ available: false })); }, []);
  return c;
}

export function ConfusionTable({ c }: { c: Classif }) {
  if (!c.confusion_matrix || !c.per_class) return null;
  const { rows_reference: rows, cols_predicted: cols, counts } = c.confusion_matrix;
  return (
    <div className="table-scroll">
      <table className="dtable num cm">
        <caption>Confusion matrix on held-out 5 km blocks. Rows: WorldCover 2021 class. Columns: radar classification.</caption>
        <thead><tr><th scope="col">Reference \ predicted</th>{cols.map((x) => <th key={x} scope="col" className="r">{x}</th>)}<th scope="col" className="r">Recall</th></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r}>
              <th scope="row">{r}</th>
              {counts[i].map((v, j) => <td key={j} className={`r ${i === j ? "diag" : ""}`}>{v.toLocaleString("en-GB")}</td>)}
              <td className="r">{fmt(c.per_class![r].recall * 100, 1)}%</td>
            </tr>
          ))}
          <tr className="total"><th scope="row">Precision</th>{cols.map((x) => <td key={x} className="r">{fmt(c.per_class![x].precision * 100, 1)}%</td>)}<td /></tr>
        </tbody>
      </table>
    </div>
  );
}

function Method({ meta, c }: { meta: Meta; c: Classif | null }) {
  const s = meta.summary;
  const h = s.harmonisation.dates;
  const dates = meta.acquisitions.map((a) => a.date);
  const t = s.thresholds;
  return (
    <>
      <h1>Method</h1>
      <p className="lede">Every number in the app comes from the processing chain in the repository (<code>science/</code>), run on three NISAR L2 GCOV products. This page states each step and the values it produced.</p>
      <h2>1. Data and ingestion</h2>
      <p>Three NISAR L2 GCOV products, L-band, HH and HV, track 94, frame 88, descending, acquired on {dates.map((d) => shortDate(d)).join(", ")}. They share one 20 m grid in UTM zone 32N (EPSG:32632), checked at every run. Only the study window is read (lon 9.2 to 9.8, lat 0.1 to 0.8; 3869 × 3338 pixels). Pixels flagged as partially focused, outside the acquisition or affected by a sample slip are excluded.</p>
      <p>A Lee filter (7 × 7 window) reduces speckle in linear power. The equivalent number of looks is {s.params.enl}, measured on homogeneous forest blocks; the nominal 8.4 looks of the product overstate it because neighbouring looks are correlated. Values are then converted to decibels: 10·log10(γ⁰).</p>
      <h2>2. Harmonisation between dates</h2>
      <p>July and September are dry-season acquisitions processed with one software version; October is wet-season and processed with a newer version. On stable dense forest ({fmt(s.harmonisation.stable_area_km2, 0)} km²: WorldCover tree cover at least {s.params.stable_min_distance_m} m from any other class or OpenStreetMap road), the median difference to {shortDate(s.harmonisation.reference_date)} is removed per date and polarisation:</p>
      <table className="dtable num narrow">
        <thead><tr><th scope="col">Date</th><th scope="col" className="r">HH offset</th><th scope="col" className="r">HV offset</th></tr></thead>
        <tbody>{dates.map((d) => <tr key={d}><th scope="row">{shortDate(d)}</th><td className="r">{signed(h[d].hh.offset_db)} dB</td><td className="r">{signed(h[d].hv.offset_db)} dB</td></tr>)}</tbody>
      </table>
      <h2>3. Indicators</h2>
      <p>HH and HV in dB, the cross-polarisation ratio HV − HH in dB, and a dual-polarisation radar vegetation index RVI = 4·HV / (HH + HV) in linear power. The eigenvalue-based DpRVI cannot be computed because the products carry only the diagonal covariance terms.</p>
      <h2>4. Change detection</h2>
      <p>A persistent change is an HV drop between July and September that is still present in October: ΔHV(Jul→Sep) &lt; T₁ and ΔHV(Jul→Oct) &lt; T₂. Each threshold is median − {s.params.mad_k} × 1.4826 × MAD of the difference over the stable forest pixels: T₁ = {fmt(t.hv_12.value, 2)} dB, T₂ = {fmt(t.hv_13.value, 2)} dB (robust σ {fmt(t.hv_13.sigma, 2)} dB). Water is masked from the two dry-season dates and WorldCover; a morphological opening and a minimum of {s.params.min_area_px} pixels (1 ha) remove isolated pixels. An HV drop between September and October only is a recent change, shown as a separate layer and never as an alert.</p>
      <h2>5. Alerts and confidence</h2>
      <p>Each persistent change object becomes an alert with its area, mean HV and HH changes and a confidence score from 0 to 1: 0.4 × magnitude + 0.3 × persistence + 0.3 × size. Magnitude grows from 0 at the threshold to 1 at twice the threshold distance; persistence is the share of the July→September drop still present in October; size grows from 0 at 1 ha to 1 at 10 ha. Alerts that are at least half mangrove are flagged tide-sensitive and their confidence is multiplied by {s.params.mangrove_confidence_factor}. Levels: high from {LEVEL_THRESHOLDS.high}, medium from {LEVEL_THRESHOLDS.medium}, low below. The type (canopy loss, new built surface, other) is inferred from the HH response and the land cover before the change.</p>
      <h2>6. Land-cover classification (machine learning)</h2>
      {c?.available ? (
        <>
          <p>A random forest (150 trees) is trained on 15 radar features (HH and HV per date, means, ratio, RVI, temporal and spatial variability) with labels from {c.labels_source}, grouped into five classes. Validation is spatial: {c.validation}; {c.n_train?.toLocaleString("en-GB")} training and {c.n_test?.toLocaleString("en-GB")} test pixels, balanced by class. Agreement with WorldCover on held-out blocks: <strong>{fmt((c.overall_agreement ?? 0) * 100, 1)}%</strong>, kappa {fmt(c.kappa ?? 0, 2)}.</p>
          <ConfusionTable c={c} />
          <p className="hint">This measures agreement with WorldCover 2021, which has its own errors and is five years older than the radar. It is not accuracy against field data. Built-up and bare or low vegetation are confused most often.</p>
        </>
      ) : <p>The classification has not been run on this installation.</p>}
      <h2>7. Validation by people</h2>
      <p>Each alert can be checked against the closest cloud-free NASA HLS optical scenes (Sentinel-2 and Landsat, harmonised) before and after, side by side or with a swipe divider, and marked confirmed, rejected or uncertain. The estimated precision is confirmed / (confirmed + rejected) with a Wilson 95% interval. Only alerts confirmed this way may be called confirmed change.</p>
      <h2>8. Temporal explorer</h2>
      <p><strong>Historical comparison</strong> shows two real acquisitions with a divider that can be dragged across the map, vertically or horizontally; both sides are independent map layers kept in sync. Only acquired dates can be chosen; other NISAR passes on the track are listed with the reason they are not processed. Nothing is interpolated between dates. <strong>Current observation</strong> is the latest processed acquisition.</p>
      <p><strong>Future scenario</strong> is not a forecast. It shows an exploratory exposure index for forest and mangrove cells of 100 m:</p>
      <p className="num"><code>P = clip( I × [0.4·exp(−d_road/λ_road) + 0.3·exp(−d_built/λ_built) + 0.3·exp(−d_change/λ_change)], 0, 1 )</code></p>
      <p>with λ = λ0 + s × h / 30 (λ0 = 1000 m for roads and built-up land, 500 m for detected change). d_road comes from OpenStreetMap, d_built from the radar classification, d_change from the persistent changes detected here. The user sets the horizon h (7 days to 12 months), a hypothetical intensity I and a hypothetical spread s of human influence. Weights and λ0 are exploratory choices, not fitted to data. The scenario is computed on request and never stored, so it cannot change alerts, statistics or exports. Its output is an area of forest exposed above an index level under the assumptions, never hectares of predicted loss.</p>
    </>
  );
}

function Limits({ meta }: { meta: Meta }) {
  const d = meta.acquisitions;
  return (
    <>
      <h1>Limits</h1>
      <p className="lede">What these results cannot tell you, stated plainly.</p>
      <ul className="limits">
        <li><strong>Four months of data.</strong> Three acquisitions from {shortDate(d[0].date)} to {shortDate(d[d.length - 1].date)}. No trend, no seasonal baseline, no forecast. A change seen here may be temporary.</li>
        <li><strong>Season.</strong> July and September are dry season; October is wet season. Wetter soils and canopy raise backscatter. Harmonisation removes the average shift measured on dense forest, but other land covers react differently: much of the urban and savanna area still appears brighter in October. That is why only persistent HV drops are reported.</li>
        <li><strong>Different processing versions.</strong> July and September are provisional products (DOI suffix P1, software 1.0.11); October is a validated product (V1, 1.0.20) with a different HV calibration constant. The harmonisation absorbs the average offset; spatial variations of the offset across the scene reach about 0.4 dB in HH.</li>
        <li><strong>Tide.</strong> Mangrove backscatter changes with water level under the canopy, and the three passes do not share a tide level. Mangrove alerts carry a tide-sensitive flag and reduced confidence; they need optical or field confirmation.</li>
        <li><strong>Water and wind.</strong> Open water is noisy and depends on wind; it is masked. Islets smaller than 10 ha enclosed by water are masked too, to remove ships.</li>
        <li><strong>Imperfect classification.</strong> The land-cover map is trained on WorldCover 2021, which has its own errors and predates the radar. Built-up and low vegetation are often confused.</li>
        <li><strong>Candidates, not confirmed deforestation.</strong> Every alert is a candidate until a person confirms it. The estimated precision on the dashboard covers only the alerts that were reviewed, which are not a random sample unless chosen at random.</li>
        <li><strong>Zones.</strong> Boundaries come from OpenStreetMap and are not official. The urban fringe is a 3 km band derived from the Libreville boundary, not an administrative unit.</li>
        <li><strong>Future scenario.</strong> The pressure index is exploratory: its weights and distances are chosen, not fitted, and it describes exposure, not loss. Three dates cannot support a forecast; horizons longer than the 120 observed days are flagged. Scenarios are never stored and never feed alerts or statistics.</li>
      </ul>
    </>
  );
}

function Data({ meta }: { meta: Meta }) {
  return (
    <>
      <h1>Data and credits</h1>
      <h2>NISAR</h2>
      <p>NASA-ISRO Synthetic Aperture Radar mission (NASA/JPL, ISRO). L2 Geocoded Polarimetric Covariance (GCOV) products, distributed by the Alaska Satellite Facility DAAC.</p>
      <table className="dtable num">
        <thead><tr><th scope="col">Date</th><th scope="col">Status</th><th scope="col">DOI</th><th scope="col">Version</th><th scope="col">Granule</th></tr></thead>
        <tbody>{meta.acquisitions.map((a) => (
          <tr key={a.date}><th scope="row">{shortDate(a.date)}</th><td>{a.status}</td><td>{a.doi}</td><td>{a.product_version}</td><td className="granule">{a.granule_id}</td></tr>
        ))}</tbody>
      </table>
      <h2>Other sources</h2>
      <ul className="limits">
        <li><strong>ESA WorldCover 2021 v200</strong> (10 m), © ESA WorldCover project, CC BY 4.0: stable-forest mask, water reference, land cover before change, classification labels.</li>
        <li><strong>OpenStreetMap</strong>, © OpenStreetMap contributors, ODbL: roads (stable-forest mask), zone boundaries, basemap tiles.</li>
        <li><strong>NASA GIBS</strong>, Harmonized Landsat and Sentinel-2 (HLS) L30 and S30 Nadir BRDF-Adjusted Reflectance: optical scenes for validation.</li>
        <li><strong>Copernicus DEM</strong> (via the NISAR DEM v1.2) is used by the NISAR producer for terrain correction; it is not processed here.</li>
      </ul>
      <h2>Heritage</h2>
      <p>In 2016 NASA's AfriSAR airborne campaign measured the same Gabonese forests (Mondah, Lopé, Pongara) to prepare NISAR. AfriSAR data are not processed in this version of the app.</p>
    </>
  );
}

function Ai() {
  return (
    <>
      <h1>Use of AI</h1>
      <p className="lede">The hackathon requires transparency on AI assistance. Two different things are called AI here.</p>
      <h2>Machine learning inside the product</h2>
      <p>The land-cover map is produced by a random forest classifier (scikit-learn) trained on radar features with WorldCover 2021 labels, with spatially separated validation. Its agreement and confusion matrix are published on the Method page. No generative model produces any number shown in the app.</p>
      <h2>AI assistance in building it</h2>
      <p>The team used an AI coding assistant (Anthropic Claude, through Claude Code) to help write:</p>
      <ul className="limits">
        <li>the Python processing chain (reading NISAR HDF5, filtering, harmonisation, change detection, alerts, classification) and its synthetic tests;</li>
        <li>the Django API and the React interface;</li>
        <li>the documentation, including this page, the data notes and the method notes.</li>
      </ul>
      <p>The team wrote the project brief and its scientific requirements, directed the work and remains responsible for every claim. Numbers in the app are computed from the data by the code; none were typed in by hand or produced by a language model. Control figures for checking the results by eye are in <code>docs/figures/</code> of the repository.</p>
    </>
  );
}

export function Page({ page, meta }: { page: PageKey; meta: Meta }) {
  const c = useClassification();
  return (
    <main className="page">
      <article className="prose">
        {page === "method" && <Method meta={meta} c={c} />}
        {page === "limits" && <Limits meta={meta} />}
        {page === "data" && <Data meta={meta} />}
        {page === "ai" && <Ai />}
      </article>
    </main>
  );
}
