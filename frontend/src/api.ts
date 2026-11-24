export type Acquisition = {
  date: string;
  granule_id: string;
  status: "provisional" | "validated" | "unknown";
  doi: string;
  product_version: string;
  track: number;
  frame: number;
  pass: string;
  start_time: string;
};

export type Pair = { key: string; before: string; after: string };

export type LayerSpec = {
  label: string;
  unit: string;
  quantity: string;
  kind: "date" | "pair" | "static";
  range?: [number, number];
  ranges?: [number, number][];
  stops?: string[];
  classes?: Record<string, string>;
  colors?: Record<string, string>;
};

export type Threshold = { median: number; sigma: number; value: number; n: number };

export type Meta = {
  acquisitions: Acquisition[];
  pairs: Pair[];
  layers: Record<string, LayerSpec>;
  summary: {
    thresholds: Record<string, Threshold>;
    alerts: { count: number; by_type: Record<string, number>; tide_sensitive: number; area_ha_total: number; confidence_median: number };
    harmonisation: { reference_date: string; stable_area_km2: number; dates: Record<string, Record<"hh" | "hv", { offset_db: number }>> };
    persistent_area_ha: number;
    recent_area_ha: number;
    water_area_km2: number;
    valid_area_km2: number;
    params: Record<string, number | string>;
  };
  bbox: [number, number, number, number];
  context_layers: Record<string, LayerSpec>;
  known_passes: { date: string; stage: string; polarization: string; usable: boolean; reason: string; local: boolean }[];
};

export type AlertProps = {
  id: string;
  area_ha: number;
  n_pixels: number;
  hv_drop_db: number;
  hv_drop_first_db: number;
  hh_change_db: number;
  type: "canopy_loss" | "new_built_surface" | "other";
  confidence: number;
  confidence_parts: { magnitude: number; persistence: number; size: number };
  tide_sensitive: boolean;
  mangrove_share: number;
  landcover_before: string;
  period: string[];
  status: "candidate" | "confirmed" | "rejected" | "uncertain";
  lon: number;
  lat: number;
  zones: string[];
};

export type AlertFeature = GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon, AlertProps>;
export type ZoneProps = {
  slug: string; name: string; source: string; derived: boolean; area_km2: number; n_alerts: number; alert_area_ha: number;
};
export type ZoneCollection = GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon, ZoneProps> & {
  outside_zones: { n_alerts: number; alert_area_ha: number };
};

export class ApiError extends Error {
  url: string;
  status: number | null;
  code: string;
  detail?: string;
  constructor(url: string, status: number | null, code: string, detail?: string) {
    super(detail ?? code);
    this.url = url;
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

type T = (key: string, opts?: Record<string, unknown>) => string;

export function errorText(e: unknown, t: T): string {
  if (e instanceof ApiError) {
    const known = t(`errors.api.${e.code}`, { status: e.status, url: e.url, defaultValue: "" });
    return known || e.detail || t("errors.api.status", { status: e.status, url: e.url });
  }
  return e instanceof Error ? e.message : String(e);
}

export async function getJSON<T>(url: string, signal?: AbortSignal): Promise<T> {
  return request<T>(url, { signal });
}

/** Django's CSRF token, read from its cookie (only set once a session exists). */
export function csrfToken(): string {
  const m = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : "";
}

export async function sendJSON<T>(url: string, method: "POST" | "PATCH" | "DELETE", body?: unknown, signal?: AbortSignal): Promise<T> {
  const isForm = body instanceof FormData;
  return request<T>(url, {
    method, signal, credentials: "same-origin",
    headers: { ...(isForm || body === undefined ? {} : { "Content-Type": "application/json" }), "X-CSRFToken": csrfToken() },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  });
}

async function request<T>(url: string, init: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { credentials: "same-origin", ...init });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ApiError(url, null, "unreachable");
  }
  if (!res.ok) {
    const isJson = (res.headers.get("content-type") ?? "").includes("json");
    if (res.status >= 500 && !isJson) throw new ApiError(url, res.status, "unreachable");
    let body: { error?: string; code?: string } = {};
    if (isJson) {
      try { body = (await res.json()) as { error?: string; code?: string }; } catch { body = {}; }
    }
    throw new ApiError(url, res.status, body.code ?? "status", body.error);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export function tileUrl(layer: string, key: string): string {
  return `${window.location.origin}/api/tiles/${layer}/${key}/{z}/{x}/{y}.png`;
}
