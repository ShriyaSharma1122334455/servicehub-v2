import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle, CalendarOff, CheckCircle2, Circle, Clock, Copy, Loader2, MapPin, Plus, Trash2, Wrench, X,
} from "lucide-react";
import { API_BASE, authFetch } from "../lib/session";
import { isZip } from "../lib/zip";

// "My business": what a provider sells, for how much, and when they work.
// Everything here changes what customers can book (backend:
// providerSetupController.js). Until a provider has at least one service on
// and some working hours, customers can't book them; the checklist says so.

type Service = {
  service_id: number;
  name: string;
  service_description: string | null;
  price_unit: "fixed" | "hourly";
  default_duration_minutes: number;
  category_id: number;
  category: string;
  offered: boolean;
  price_cents: number | null;
  duration_minutes: number | null;
  description: string | null;
  is_active: boolean;
  in_my_trades: boolean;
};
type Range = { day_of_week: number; start_time: string; end_time: string };
type TimeOff = { id: string; starts_at: string; ends_at: string; reason: string | null };
type Setup = {
  business_name: string;
  time_zone: string;
  home_zip: string | null;
  travel_miles: number;
  services: Service[];
  hours: Range[];
  time_off: TimeOff[];
  upcoming_bookings: number;
  checklist: { has_active_service: boolean; has_hours: boolean; has_area: boolean; bookable: boolean };
};

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
// 06:00 … 22:00 in 15-minute steps.
const TIMES = Array.from({ length: (22 - 6) * 4 + 1 }, (_, i) => {
  const m = 6 * 60 + i * 15;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
});
const DURATIONS = [15, 30, 45, 60, 75, 90, 120, 150, 180, 240, 300, 360, 480];

const label12 = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};
const durationLabel = (m: number) =>
  m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;

async function api<T>(path: string, init?: RequestInit): Promise<{ ok: boolean; status: number; body: T & { error?: string } }> {
  const res = await authFetch(`${API_BASE}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const body = await res.json().catch(() => ({ error: "Unexpected answer from the server." }));
  return { ok: res.ok, status: res.status, body };
}

// A wall-clock time in the provider's time zone → an ISO instant. The browser
// may be in another zone, so the offset is worked out for that zone and date.
function zonedToIso(date: string, time: string, timeZone: string): string {
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  const asUtc = Date.UTC(y, mo - 1, d, h, mi);
  const offsetAt = (instant: number) => {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", {
        timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
      }).formatToParts(new Date(instant)).map((p) => [p.type, p.value]),
    );
    return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute) - instant;
  };
  let guess = asUtc - offsetAt(asUtc);
  guess = asUtc - offsetAt(guess);   // second pass: right across a DST change
  return new Date(guess).toISOString();
}

const fmtWhen = (iso: string, timeZone: string) =>
  new Date(iso).toLocaleString("en-US", { timeZone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

// ─── Page ─────────────────────────────────────────────────────────────────────

type Tab = "services" | "hours" | "area" | "time-off";

export const MyBusiness: React.FC<{ onNavigate: (path: string) => void }> = ({ onNavigate }) => {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("services");

  const load = useCallback(async () => {
    try {
      const { ok, body } = await api<{ data: Setup }>("/api/providers/me/setup");
      if (!ok) throw new Error(body.error || "Could not load your business.");
      setSetup(body.data);
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Could not load your business.");
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  if (loadError) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center">
        <p className="text-red-600 font-semibold">{loadError}</p>
        <button type="button" onClick={load} className="mt-4 text-teal-700 font-bold hover:underline">Try again</button>
      </div>
    );
  }
  if (!setup) {
    return (
      <div className="flex items-center justify-center min-h-[50vh] text-slate-400">
        <Loader2 className="animate-spin" />
      </div>
    );
  }

  const tabs: { id: Tab; label: string; icon: React.ReactNode; done: boolean }[] = [
    { id: "services", label: "Services & prices", icon: <Wrench size={16} />, done: setup.checklist.has_active_service },
    { id: "hours", label: "Weekly hours", icon: <Clock size={16} />, done: setup.checklist.has_hours },
    { id: "area", label: "Where you work", icon: <MapPin size={16} />, done: setup.checklist.has_area },
    { id: "time-off", label: "Time off", icon: <CalendarOff size={16} />, done: true },
  ];

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 pb-24">
      <header className="pt-6 pb-8">
        <p className="text-xs font-bold uppercase tracking-widest text-teal-600">My business</p>
        <h1 className="text-3xl font-extrabold text-slate-900 mt-1">{setup.business_name}</h1>
        <p className="text-sm text-slate-500 mt-1">
          What you offer, your prices and when you work. Customers see changes right away.
        </p>
        <SetupStatus setup={setup} onGo={setTab} />
      </header>

      <div role="tablist" aria-label="My business" className="flex gap-2 overflow-x-auto pb-1 mb-6">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-full text-sm font-semibold whitespace-nowrap transition ${
              tab === t.id ? "bg-slate-900 text-white shadow-lg shadow-slate-900/10" : "bg-white text-slate-600 border border-slate-200 hover:border-slate-300"
            }`}
          >
            {t.icon} {t.label}
            {!t.done && <span className="h-2 w-2 rounded-full bg-amber-400" aria-label="needs attention" />}
          </button>
        ))}
      </div>

      {tab === "services" && <ServicesTab services={setup.services} onSaved={load} />}
      {tab === "hours" && <HoursTab initial={setup.hours} onSaved={load} />}
      {tab === "area" && <AreaTab zip={setup.home_zip} miles={setup.travel_miles} onSaved={load} />}
      {tab === "time-off" && (
        <TimeOffTab items={setup.time_off} timeZone={setup.time_zone} onChanged={load} onNavigate={onNavigate} />
      )}
    </div>
  );
};

// ─── Setup status / checklist ────────────────────────────────────────────────

export const SetupStatus: React.FC<{ setup: Pick<Setup, "checklist">; onGo: (tab: Tab) => void }> = ({ setup, onGo }) => {
  const { checklist } = setup;
  if (checklist.bookable) {
    return (
      <div className="mt-5 inline-flex items-center gap-2 rounded-full bg-emerald-50 border border-emerald-100 px-4 py-2 text-sm font-semibold text-emerald-700">
        <CheckCircle2 size={16} /> Customers can book you
      </div>
    );
  }
  const steps = [
    { done: checklist.has_active_service, text: "Turn on at least one service and set its price", tab: "services" as Tab },
    { done: checklist.has_hours, text: "Set the hours you work", tab: "hours" as Tab },
    { done: checklist.has_area, text: "Say where you work and how far you travel", tab: "area" as Tab },
  ];
  return (
    <div className="mt-5 rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
      <p className="flex items-center gap-2 text-sm font-bold text-amber-800">
        <AlertTriangle size={16} /> Customers can't book you yet
      </p>
      <ul className="mt-2 space-y-1.5">
        {steps.map((s) => (
          <li key={s.text}>
            <button type="button" onClick={() => onGo(s.tab)} className="flex items-center gap-2 text-sm text-slate-700 hover:text-slate-900">
              {s.done ? <CheckCircle2 size={16} className="text-emerald-600" /> : <Circle size={16} className="text-amber-500" />}
              <span className={s.done ? "line-through text-slate-400" : "font-semibold underline-offset-2 hover:underline"}>{s.text}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
};

// ─── Services & prices ───────────────────────────────────────────────────────

const ServicesTab: React.FC<{ services: Service[]; onSaved: () => void }> = ({ services, onSaved }) => {
  const groups = useMemo(() => {
    const map = new Map<string, Service[]>();
    for (const s of services) map.set(s.category, [...(map.get(s.category) ?? []), s]);
    // Trades the provider works in first.
    return [...map.entries()].sort(([, a], [, b]) => Number(b[0].in_my_trades) - Number(a[0].in_my_trades));
  }, [services]);

  return (
    <div className="space-y-8">
      {groups.map(([category, list]) => (
        <section key={category}>
          <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500 mb-3">
            {category}
            {!list[0].in_my_trades && <span className="ml-2 normal-case font-medium text-slate-400">· not one of your trades yet</span>}
          </h2>
          <div className="grid gap-3">
            {list.map((s) => <ServiceRow key={s.service_id} service={s} onSaved={onSaved} />)}
          </div>
        </section>
      ))}
    </div>
  );
};

const ServiceRow: React.FC<{ service: Service; onSaved: () => void }> = ({ service, onSaved }) => {
  const [open, setOpen] = useState(false);
  const [price, setPrice] = useState(service.price_cents ? String(service.price_cents / 100) : "");
  const [duration, setDuration] = useState(service.duration_minutes ?? service.default_duration_minutes);
  const [description, setDescription] = useState(service.description ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hourly = service.price_unit === "hourly";

  async function save(isActive: boolean) {
    const dollars = Number(price);
    if (!price || !Number.isFinite(dollars)) { setError("Enter a price."); setOpen(true); return; }
    setSaving(true);
    setError(null);
    const { ok, body } = await api(`/api/providers/me/services/${service.service_id}`, {
      method: "PUT",
      body: JSON.stringify({
        price_cents: Math.round(dollars * 100), duration_minutes: duration, description, is_active: isActive,
      }),
    });
    setSaving(false);
    if (!ok) { setError(body.error || "Couldn't save."); setOpen(true); return; }
    setOpen(false);
    onSaved();
  }

  const active = service.offered && service.is_active;
  return (
    <div className={`rounded-2xl border bg-white transition ${active ? "border-teal-200 shadow-sm" : "border-slate-200"}`}>
      <div className="flex items-center gap-4 p-4">
        <div className="min-w-0 flex-1">
          <p className="font-bold text-slate-900">{service.name}</p>
          <p className="text-xs text-slate-500 mt-0.5">
            {active
              ? `$${(service.price_cents! / 100).toFixed(service.price_cents! % 100 ? 2 : 0)}${hourly ? " per hour" : ""} · ${durationLabel(service.duration_minutes!)}`
              : service.offered ? "Turned off: customers can't book it" : service.service_description ?? "Not offered"}
          </p>
        </div>
        {active && (
          <button type="button" onClick={() => setOpen((o) => !o)} className="text-sm font-semibold text-teal-700 hover:underline">
            {open ? "Close" : "Edit"}
          </button>
        )}
        <Switch
          checked={active}
          busy={saving}
          label={`${active ? "Stop offering" : "Offer"} ${service.name}`}
          onChange={(on) => {
            if (on && !service.offered) setOpen(true);   // a new offer needs a price first
            else save(on);
          }}
        />
      </div>

      {open && (
        <form
          className="border-t border-slate-100 p-4 grid sm:grid-cols-[160px_200px_1fr] gap-4 items-start"
          onSubmit={(e) => { e.preventDefault(); save(true); }}
        >
          <label className="text-xs font-semibold text-slate-600">
            Price{hourly ? " per hour" : ""}
            <div className="mt-1 flex items-center rounded-xl border border-slate-200 focus-within:ring-2 focus-within:ring-teal-400">
              <span className="pl-3 text-slate-400">$</span>
              <input
                inputMode="decimal"
                value={price}
                onChange={(e) => setPrice(e.target.value.replace(/[^0-9.]/g, ""))}
                className="w-full px-2 py-2 rounded-xl outline-none text-sm"
                placeholder="95"
                aria-label="Price in dollars"
              />
            </div>
          </label>
          <label className="text-xs font-semibold text-slate-600">
            {hourly ? "Usual length" : "How long it takes"}
            <select
              value={duration}
              onChange={(e) => setDuration(Number(e.target.value))}
              className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
            >
              {DURATIONS.map((m) => <option key={m} value={m}>{durationLabel(m)}</option>)}
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-600">
            Note for customers (optional)
            <input
              value={description}
              maxLength={500}
              onChange={(e) => setDescription(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
              placeholder="e.g. Same-day for active leaks"
            />
          </label>
          <div className="sm:col-span-3 flex items-center gap-3">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-teal-600 text-white text-sm font-bold hover:bg-teal-700 disabled:opacity-60"
            >
              {saving && <Loader2 size={14} className="animate-spin" />}
              {service.offered ? "Save" : "Start offering"}
            </button>
            <button type="button" onClick={() => { setOpen(false); setError(null); }} className="text-sm font-semibold text-slate-500 hover:text-slate-800">
              Cancel
            </button>
            {!service.in_my_trades && <span className="text-xs text-slate-500">Adds {service.category} to your trades.</span>}
            {error && <span role="alert" className="text-sm text-red-600">{error}</span>}
          </div>
        </form>
      )}
    </div>
  );
};

const Switch: React.FC<{ checked: boolean; busy?: boolean; label: string; onChange: (on: boolean) => void }> = ({
  checked, busy, label, onChange,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    disabled={busy}
    onClick={() => onChange(!checked)}
    className={`relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-60 ${checked ? "bg-teal-600" : "bg-slate-200"}`}
  >
    <span className={`absolute left-0 top-0.5 h-6 w-6 rounded-full bg-white shadow transition-transform ${checked ? "translate-x-5" : "translate-x-0.5"}`} />
  </button>
);

// ─── Where you work ──────────────────────────────────────────────────────────

const MILES = [5, 10, 15, 20, 25, 30, 40, 50];

const AreaTab: React.FC<{ zip: string | null; miles: number; onSaved: () => void }> = ({ zip: savedZip, miles: savedMiles, onSaved }) => {
  const [zip, setZip] = useState(savedZip ?? "");
  const [miles, setMiles] = useState(savedMiles);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const choices = [...new Set([...MILES, savedMiles])].sort((a, b) => a - b);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!isZip(zip)) return setMessage({ ok: false, text: "Enter the 5 digits of your ZIP code." });
    setSaving(true);
    const { ok, body } = await api("/api/providers/me/area", {
      method: "PUT", body: JSON.stringify({ home_zip: zip, travel_miles: miles }),
    });
    setSaving(false);
    setMessage(ok
      ? { ok: true, text: `Saved. Customers within ${miles} miles of ${zip} can find you.` }
      : { ok: false, text: body.error || "Couldn't save." });
    if (ok) onSaved();
  }

  return (
    <form onSubmit={save} noValidate className="rounded-3xl border border-slate-200 bg-white p-4 sm:p-6">
      <p className="text-sm text-slate-500">
        Customers type their ZIP code and see the pros who come there. They see how far away you are, never your ZIP.
      </p>
      <div className="mt-5 flex flex-wrap gap-4">
        <label className="text-sm font-semibold text-slate-700">
          ZIP code you start from
          <input
            inputMode="numeric"
            autoComplete="postal-code"
            maxLength={5}
            value={zip}
            onChange={(e) => { setZip(e.target.value.replace(/[^0-9]/g, "")); setMessage(null); }}
            placeholder="07105"
            className="mt-1 block w-44 min-h-[44px] rounded-xl border border-slate-200 px-3 text-base"
          />
        </label>
        <label className="text-sm font-semibold text-slate-700">
          How far you travel
          <select
            value={miles}
            onChange={(e) => { setMiles(Number(e.target.value)); setMessage(null); }}
            className="mt-1 block w-44 min-h-[44px] rounded-xl border border-slate-200 px-3 text-base bg-white"
          >
            {choices.map((m) => <option key={m} value={m}>Up to {m} miles</option>)}
          </select>
        </label>
      </div>
      <p className="mt-3 text-xs text-slate-500">Measured in a straight line, so the drive can be longer.</p>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 px-5 min-h-[44px] rounded-xl bg-teal-600 text-white text-sm font-bold hover:bg-teal-700 disabled:opacity-60"
        >
          {saving && <Loader2 size={14} className="animate-spin" />} Save
        </button>
        {message && (
          <span role={message.ok ? "status" : "alert"} className={`text-sm font-semibold ${message.ok ? "text-emerald-700" : "text-red-600"}`}>
            {message.text}
          </span>
        )}
      </div>
    </form>
  );
};

// ─── Weekly hours ────────────────────────────────────────────────────────────

const HoursTab: React.FC<{ initial: Range[]; onSaved: () => void }> = ({ initial, onSaved }) => {
  const [week, setWeek] = useState<Range[][]>(() =>
    DAYS.map((_, i) => initial.filter((r) => r.day_of_week === i + 1)),
  );
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const update = (day: number, ranges: Range[]) => {
    setWeek((w) => w.map((r, i) => (i === day ? ranges : r)));
    setMessage(null);
  };
  const copyToWeekdays = () => {
    setWeek((w) => w.map((r, i) => (i >= 1 && i <= 4 ? w[0].map((x) => ({ ...x, day_of_week: i + 1 })) : r)));
    setMessage(null);
  };

  async function save() {
    setSaving(true);
    const { ok, body } = await api("/api/providers/me/hours", { method: "PUT", body: JSON.stringify({ hours: week.flat() }) });
    setSaving(false);
    setMessage(ok ? { ok: true, text: "Saved. Customers see your new hours now." } : { ok: false, text: body.error || "Couldn't save." });
    if (ok) onSaved();
  }

  return (
    <div className="rounded-3xl border border-slate-200 bg-white p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <p className="text-sm text-slate-500">Customers can book you inside these hours. Add a second range for a lunch break.</p>
        <button type="button" onClick={copyToWeekdays} className="inline-flex items-center gap-1.5 text-sm font-semibold text-teal-700 hover:underline">
          <Copy size={14} /> Copy Monday to Tue–Fri
        </button>
      </div>

      <div className="divide-y divide-slate-100">
        {DAYS.map((name, i) => {
          const ranges = week[i];
          const on = ranges.length > 0;
          return (
            <div key={name} className="flex flex-col sm:flex-row sm:items-center gap-3 py-3">
              <div className="flex items-center gap-3 sm:w-40">
                <Switch
                  checked={on}
                  label={`Work on ${name}`}
                  onChange={(v) => update(i, v ? [{ day_of_week: i + 1, start_time: "09:00", end_time: "17:00" }] : [])}
                />
                <span className={`text-sm font-bold ${on ? "text-slate-900" : "text-slate-400"}`}>{name}</span>
              </div>
              {on ? (
                <div className="flex flex-wrap items-center gap-2">
                  {ranges.map((r, j) => (
                    <div key={j} className="flex items-center gap-1.5 rounded-xl bg-slate-50 border border-slate-200 px-2 py-1">
                      <TimeSelect value={r.start_time} label={`${name} start`} onChange={(v) => update(i, ranges.map((x, k) => (k === j ? { ...x, start_time: v } : x)))} />
                      <span className="text-slate-400 text-xs">to</span>
                      <TimeSelect value={r.end_time} label={`${name} end`} onChange={(v) => update(i, ranges.map((x, k) => (k === j ? { ...x, end_time: v } : x)))} />
                      {ranges.length > 1 && (
                        <button type="button" aria-label="Remove this range" onClick={() => update(i, ranges.filter((_, k) => k !== j))} className="p-1 text-slate-400 hover:text-red-600">
                          <X size={14} />
                        </button>
                      )}
                    </div>
                  ))}
                  {ranges.length < 3 && (
                    <button
                      type="button"
                      onClick={() => {
                        const last = ranges[ranges.length - 1];
                        const start = TIMES.find((t) => t > last.end_time) ?? last.end_time;
                        update(i, [...ranges, { day_of_week: i + 1, start_time: start, end_time: TIMES.find((t) => t > start && t >= "17:00") ?? "22:00" }]);
                      }}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline"
                    >
                      <Plus size={12} /> Add hours
                    </button>
                  )}
                </div>
              ) : (
                <span className="text-sm text-slate-400">Not working</span>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-3 pt-5">
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-teal-600 text-white text-sm font-bold hover:bg-teal-700 disabled:opacity-60"
        >
          {saving && <Loader2 size={14} className="animate-spin" />} Save hours
        </button>
        {message && (
          <span role={message.ok ? "status" : "alert"} className={`text-sm ${message.ok ? "text-emerald-700" : "text-red-600"}`}>
            {message.text}
          </span>
        )}
      </div>
    </div>
  );
};

const TimeSelect: React.FC<{ value: string; label: string; onChange: (v: string) => void }> = ({ value, label, onChange }) => (
  <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="bg-transparent text-sm font-semibold text-slate-800 py-1 outline-none">
    {(TIMES.includes(value) ? TIMES : [value, ...TIMES]).map((t) => <option key={t} value={t}>{label12(t)}</option>)}
  </select>
);

// ─── Time off ────────────────────────────────────────────────────────────────

type Clash = { id: string; service: string; starts_at: string };

const TimeOffTab: React.FC<{
  items: TimeOff[]; timeZone: string; onChanged: () => void; onNavigate: (p: string) => void;
}> = ({ items, timeZone, onChanged, onNavigate }) => {
  const today = new Date().toLocaleDateString("en-CA", { timeZone });   // YYYY-MM-DD
  const [fromDate, setFromDate] = useState(today);
  const [toDate, setToDate] = useState(today);
  const [allDay, setAllDay] = useState(true);
  const [fromTime, setFromTime] = useState("09:00");
  const [toTime, setToTime] = useState("17:00");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clashes, setClashes] = useState<Clash[]>([]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setClashes([]);
    // All day = from the start of the first day to the start of the day after the last.
    const endDay = new Date(`${toDate}T12:00:00Z`);
    endDay.setUTCDate(endDay.getUTCDate() + 1);
    const startsAt = zonedToIso(fromDate, allDay ? "00:00" : fromTime, timeZone);
    const endsAt = allDay
      ? zonedToIso(endDay.toISOString().slice(0, 10), "00:00", timeZone)
      : zonedToIso(toDate, toTime, timeZone);
    setSaving(true);
    const { ok, body } = await api<{ bookings?: Clash[] }>("/api/providers/me/time-off", {
      method: "POST",
      body: JSON.stringify({ starts_at: startsAt, ends_at: endsAt, reason }),
    });
    setSaving(false);
    if (!ok) {
      setError(body.error || "Couldn't save.");
      setClashes(body.bookings ?? []);
      return;
    }
    setReason("");
    onChanged();
  }

  async function remove(id: string) {
    const { ok } = await api(`/api/providers/me/time-off/${id}`, { method: "DELETE" });
    if (ok) onChanged();
  }

  return (
    <div className="grid lg:grid-cols-[1fr_1fr] gap-6">
      <form onSubmit={add} className="rounded-3xl border border-slate-200 bg-white p-5 space-y-4">
        <h2 className="font-bold text-slate-900">Block time off</h2>
        <p className="text-xs text-slate-500 -mt-2">Times are in {timeZone.replace("_", " ")} time.</p>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-xs font-semibold text-slate-600">From
            <input type="date" value={fromDate} min={today} onChange={(e) => { setFromDate(e.target.value); if (e.target.value > toDate) setToDate(e.target.value); }} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
          </label>
          <label className="text-xs font-semibold text-slate-600">To
            <input type="date" value={toDate} min={fromDate} onChange={(e) => setToDate(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
          </label>
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} className="h-4 w-4 accent-teal-600" />
          All day
        </label>
        {!allDay && (
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs font-semibold text-slate-600">Starting
              <select value={fromTime} onChange={(e) => setFromTime(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white">
                {TIMES.map((t) => <option key={t} value={t}>{label12(t)}</option>)}
              </select>
            </label>
            <label className="text-xs font-semibold text-slate-600">Until
              <select value={toTime} onChange={(e) => setToTime(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white">
                {TIMES.map((t) => <option key={t} value={t}>{label12(t)}</option>)}
              </select>
            </label>
          </div>
        )}
        <label className="block text-xs font-semibold text-slate-600">Reason (only you see it)
          <input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="Vacation, dentist…" className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
        </label>
        <button type="submit" disabled={saving} className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-slate-900 text-white text-sm font-bold hover:bg-slate-800 disabled:opacity-60">
          {saving && <Loader2 size={14} className="animate-spin" />} Block this time
        </button>
        {error && (
          <div role="alert" className="rounded-xl bg-red-50 border border-red-100 p-3 text-sm text-red-700">
            {error}
            {clashes.length > 0 && (
              <ul className="mt-2 space-y-1 text-xs">
                {clashes.map((c) => <li key={c.id}>• {c.service}, {fmtWhen(c.starts_at, timeZone)}</li>)}
              </ul>
            )}
            {clashes.length > 0 && (
              <button type="button" onClick={() => onNavigate("/my-bookings")} className="mt-2 text-xs font-bold underline">Go to bookings</button>
            )}
          </div>
        )}
      </form>

      <div className="rounded-3xl border border-slate-200 bg-white p-5">
        <h2 className="font-bold text-slate-900 mb-3">Upcoming time off</h2>
        {items.length === 0 ? (
          <p className="text-sm text-slate-400">Nothing blocked. You're available during your weekly hours.</p>
        ) : (
          <ul className="space-y-2">
            {items.map((t) => (
              <li key={t.id} className="flex items-center gap-3 rounded-2xl bg-slate-50 px-4 py-3">
                <CalendarOff size={16} className="text-slate-400 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-800">{fmtWhen(t.starts_at, timeZone)} → {fmtWhen(t.ends_at, timeZone)}</p>
                  {t.reason && <p className="text-xs text-slate-500">{t.reason}</p>}
                </div>
                <button type="button" onClick={() => remove(t.id)} aria-label="Remove this time off" className="p-2 rounded-full text-slate-400 hover:text-red-600 hover:bg-red-50">
                  <Trash2 size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};

export default MyBusiness;
