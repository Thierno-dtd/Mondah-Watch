import { locale } from "./i18n";

export type Level = "high" | "medium" | "low";

export const LEVEL_THRESHOLDS = { high: 0.7, medium: 0.4 } as const;

export const LEVEL_COLORS: Record<Level, string> = {
  high: "#e60012",
  medium: "#f0a202",
  low: "#2a78d6",
};

export function levelOf(confidence: number): Level {
  if (confidence >= LEVEL_THRESHOLDS.high) return "high";
  if (confidence >= LEVEL_THRESHOLDS.medium) return "medium";
  return "low";
}

export function fmt(n: number, digits = 1): string {
  return n.toLocaleString(locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function signed(n: number, digits = 2): string {
  const s = fmt(Math.abs(n), digits);
  return n < 0 ? `−${s}` : n > 0 ? `+${s}` : s;
}

export function shortDate(iso: string, withYear = true): string {
  const [y, m, d] = (iso ?? "").split("-").map(Number);
  if (!y || !m || !d) return "";
  const opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", timeZone: "UTC", ...(withYear ? { year: "numeric" } : {}) };
  return new Intl.DateTimeFormat(locale(), opts).format(new Date(Date.UTC(y, m - 1, d)));
}

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
}
