import { API_BASE, authFetch } from "./session";

/** A booking as GET /api/dashboard/provider returns it. */
export interface Job {
  id: string;
  status: "pending" | "confirmed" | "on_the_way" | "in_progress" | "completed" | "cancelled" | "declined";
  scheduled_at: string;
  /** Local day, YYYY-MM-DD. */
  scheduled_date: string;
  duration_minutes: number;
  total_price: number;
  service_name: string;
  service_slug: string;
  category_slug: string;
  customer_name: string;
  area: string;
  /** From the pro's home ZIP to the job's; null when either isn't known. */
  distance_miles: number | null;
  /** null until the job is accepted. */
  address: string | null;
  notes: string | null;
  has_photo: boolean;
}

export interface ProviderOverview {
  provider: { rating_avg: number | null; rating_count: number };
  stats: { completed: number; total_earnings: number; week_earnings: number };
  breakdown: { pending: Job[]; confirmed: Job[] };
  calendar: { date: string; items: Job[] }[];
}

/** YYYY-MM-DD of a date in the viewer's own time zone. */
export const dateKey = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export const addDays = (d: Date, days: number): Date =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);

/** Everything on the dashboard, with the calendar limited to these days. */
export async function loadOverview(from: Date, to: Date, statuses: Job["status"][]): Promise<ProviderOverview> {
  const params = new URLSearchParams({
    start_date: dateKey(from),
    end_date: dateKey(to),
    statuses: statuses.join(","),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  });
  const res = await authFetch(`${API_BASE}/api/dashboard/provider?${params}`);
  const json = await res.json();
  if (!res.ok || !json.success) throw new Error(json.error);
  return json.data;
}
