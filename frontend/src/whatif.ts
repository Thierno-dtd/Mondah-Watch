/** What-if Lab state shared by the lab, Forest 3D and Time 3D. Kept in the browser session only:
 * a hypothesis is never stored on the server. */

export type LonLat = [number, number];
export type LabParams = { horizon: number; intensity: number; spread: number; wRoad: number; wBuilt: number; wChange: number };
export type LabState = { params: LabParams; roads: LonLat[][]; built: LonLat[][]; focus: "all" | "mangrove" };

export const LAB_PARAMS_DEFAULT: LabParams = { horizon: 0, intensity: 1, spread: 0, wRoad: 0.4, wBuilt: 0.3, wChange: 0.3 };
export const LAB_DEFAULT: LabState = { params: LAB_PARAMS_DEFAULT, roads: [], built: [], focus: "all" };
/** Horizons offered, in days, with the existing horizon label keys. */
export const LAB_HORIZONS: [number, string][] = [[0, "now"], [7, "7d"], [15, "15d"], [30, "1m"], [91, "3m"], [182, "6m"], [365, "12m"]];

export type Cover = { ha: number; mean: number | null; exposed_ha: Record<string, number> };
export type LabResult = {
  hypothetical: true;
  scenario: { horizon_days: number; intensity: number; spread_m_per_month: number; w_road: number; w_built: number; w_change: number };
  features: { roads: number; built: number; road_cells_added: number; built_cells_added: number };
  reference: { forest: Cover; mangrove: Cover };
  result: { forest: Cover; mangrove: Cover };
  exposed_threshold: number;
  sensitivity: { lambda_scales: number[]; exposed_ha: number[]; range_ha: [number, number]; relative: number };
  uncertainty: { level: "reference" | "moderate" | "high"; reasons: string[] };
  observed_span_days: number;
  zones: { slug: string; name: string; susceptible_ha: number; mangrove_ha: number; mean_reference: number; mean_scenario: number; exposed_reference_ha: number; exposed_scenario_ha: number }[];
  grid: { cell_m: number; points: [number, number, number, number][] };
  corners: LonLat[];
  images: { reference: string; scenario: string; diff: string };
  note: string;
};

export function labBody(s: LabState) {
  const p = s.params;
  return { horizon_days: p.horizon, intensity: p.intensity, spread: p.spread, w_road: p.wRoad, w_built: p.wBuilt, w_change: p.wChange, new_roads: s.roads, new_built: s.built };
}

export function isReference(s: LabState): boolean {
  const p = s.params, d = LAB_PARAMS_DEFAULT;
  return s.roads.length === 0 && s.built.length === 0 && p.intensity === d.intensity && p.wRoad === d.wRoad && p.wBuilt === d.wBuilt && p.wChange === d.wChange
    && (p.horizon === 0 || p.spread === 0);
}

const KEY = "mw.whatif";
export function loadLab(): LabState {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return LAB_DEFAULT;
    const v = JSON.parse(raw) as LabState;
    return { ...LAB_DEFAULT, ...v, params: { ...LAB_PARAMS_DEFAULT, ...v.params } };
  } catch { return LAB_DEFAULT; }
}
export function saveLab(s: LabState) {
  try { sessionStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage unavailable: the lab still works for this page */ }
}
