// ── Catalog helpers ───────────────────────────────────────────────────────
// The API returns money in integer cents and each catalog service with a
// summary of its active offers. These helpers turn that into what the UI shows,
// so every page formats prices and durations the same way.

export type PriceUnit = "fixed" | "hourly";

export type CatalogCategory = { id: number; slug: string; name: string };

export type CatalogService = {
  id: number;
  slug: string;
  name: string;
  description: string;
  priceUnit: PriceUnit;
  durationMinutes: number;
  providerCount: number;
  minPriceCents: number | null;
  maxPriceCents: number | null;
  category: CatalogCategory | null;
};

/** Shape of a service in GET /api/services and GET /api/services/:id. */
type RawService = {
  id: number;
  slug?: string;
  name?: string;
  description?: string | null;
  price_unit?: string;
  default_duration_minutes?: number;
  provider_count?: number;
  min_price_cents?: number | null;
  max_price_cents?: number | null;
  category?: CatalogCategory | null;
};

export function toCatalogService(raw: RawService): CatalogService {
  return {
    id: Number(raw.id),
    slug: raw.slug ?? "",
    name: raw.name ?? "",
    description: raw.description ?? "",
    priceUnit: raw.price_unit === "hourly" ? "hourly" : "fixed",
    durationMinutes: Number(raw.default_duration_minutes ?? 0),
    providerCount: Number(raw.provider_count ?? 0),
    minPriceCents: raw.min_price_cents ?? null,
    maxPriceCents: raw.max_price_cents ?? null,
    category: raw.category ?? null,
  };
}

/** 9000 → "$90", 4550 → "$45.50" */
export function formatCents(cents: number): string {
  const dollars = cents / 100;
  return Number.isInteger(dollars)
    ? `$${dollars.toLocaleString("en-US")}`
    : `$${dollars.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** "$90", or "$45/hr" for hourly services. */
export function formatPrice(cents: number, unit: PriceUnit = "fixed"): string {
  return unit === "hourly" ? `${formatCents(cents)}/hr` : formatCents(cents);
}

/** "From $90", "From $45/hr", or "No providers yet". */
export function formatStartingPrice(service: Pick<CatalogService, "minPriceCents" | "priceUnit" | "providerCount">): string {
  if (!service.providerCount || service.minPriceCents == null) return "No providers yet";
  return `From ${formatPrice(service.minPriceCents, service.priceUnit)}`;
}

/** 45 → "45 min", 60 → "1 hr", 90 → "1 hr 30 min" */
export function formatDuration(minutes: number): string {
  if (!minutes || minutes <= 0) return "—";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  return rest ? `${hours} hr ${rest} min` : `${hours} hr`;
}

/** Emoji per category slug (the API stores a short icon name, not an emoji). */
export const CATEGORY_EMOJI: Record<string, string> = {
  plumbing: "🔧",
  electrical: "⚡",
  cleaning: "✨",
  "pest-control": "🐜",
};
