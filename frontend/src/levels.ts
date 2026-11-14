export type Level = "high" | "medium" | "low";

export const LEVEL_THRESHOLDS = { high: 0.7, medium: 0.4 } as const;

export const LEVEL_COLORS: Record<Level, string> = {
  high: "#e60012",
  medium: "#f0a202",
  low: "#2a78d6",
};

export const LEVEL_LABELS: Record<Level, string> = { high: "High", medium: "Medium", low: "Low" };

export function levelOf(confidence: number): Level {
  if (confidence >= LEVEL_THRESHOLDS.high) return "high";
  if (confidence >= LEVEL_THRESHOLDS.medium) return "medium";
  return "low";
}

export const ZONE_SHORT: Record<string, string> = {
  mondah: "Mondah",
  akanda: "Akanda NP",
  pongara: "Pongara NP",
  libreville: "Libreville",
  "libreville-fringe": "Libreville fringe",
};
export const OUTSIDE_ZONES = "Outside zones";

export const TYPE_LABELS: Record<string, string> = {
  canopy_loss: "Canopy loss",
  new_built_surface: "New built surface",
  other: "Other",
};

export const LANDCOVER_LABELS: Record<string, string> = {
  tree_cover: "Tree cover",
  shrubland: "Shrubland",
  grassland: "Grassland",
  cropland: "Cropland",
  built_up: "Built-up",
  bare_sparse: "Bare / sparse",
  water: "Water",
  herbaceous_wetland: "Herbaceous wetland",
  mangroves: "Mangroves",
  forest: "Forest",
  mangrove: "Mangrove",
  built: "Built-up",
  bare_low: "Bare or low vegetation",
};

export function fmt(n: number, digits = 1): string {
  return n.toLocaleString("en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function signed(n: number, digits = 2): string {
  const s = fmt(Math.abs(n), digits);
  return n < 0 ? `−${s}` : n > 0 ? `+${s}` : s;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function shortDate(iso: string, withYear = true): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}${withYear ? ` ${y}` : ""}`;
}

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
}
