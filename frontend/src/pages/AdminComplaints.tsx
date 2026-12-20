import { useCallback, useEffect, useState } from "react";
import { AlertOctagon, CalendarDays, CheckCircle2, Inbox, Loader2, Search, UserCheck } from "lucide-react";
import { API_BASE, authFetch } from "../lib/session";

// Support queue for admins. Customers file complaints from the chat; here an
// admin takes one, works it and resolves it with a note the customer sees
// (as a notification and when they ask the assistant). Backend:
// adminComplaintsController.js.

type Status = "open" | "in_progress" | "resolved" | "closed";
type Priority = "low" | "medium" | "high" | "urgent";
type Complaint = {
  id: string;
  reference: string;
  type: "complaint" | "incident" | "feedback";
  subject: string;
  description: string;
  priority: Priority;
  status: Status;
  resolution_note: string | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  filed_by: { id: string; name: string; email: string; role: string };
  booking: { id: string; status: string; starts_at: string; service: string; provider: string; customer: string } | null;
  assigned_to: { id: string; name: string } | null;
};
type View = "active" | Status | "all";

const VIEWS: { id: View; label: string }[] = [
  { id: "active", label: "Waiting" },
  { id: "open", label: "Open" },
  { id: "in_progress", label: "In progress" },
  { id: "resolved", label: "Resolved" },
  { id: "closed", label: "Closed" },
  { id: "all", label: "All" },
];
const STATUS_LABEL: Record<Status, string> = { open: "Open", in_progress: "In progress", resolved: "Resolved", closed: "Closed" };
const STATUS_STYLE: Record<Status, string> = {
  open: "bg-amber-50 text-amber-700 border-amber-200",
  in_progress: "bg-sky-50 text-sky-700 border-sky-200",
  resolved: "bg-emerald-50 text-emerald-700 border-emerald-200",
  closed: "bg-slate-100 text-slate-600 border-slate-200",
};
const PRIORITY_STYLE: Record<Priority, string> = {
  urgent: "bg-red-600 text-white",
  high: "bg-orange-100 text-orange-800",
  medium: "bg-slate-100 text-slate-700",
  low: "bg-slate-50 text-slate-500",
};

const ago = (iso: string) => {
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (mins < 60) return `${Math.max(mins, 1)} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
};
const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export const AdminComplaints: React.FC = () => {
  const [view, setView] = useState<View>("active");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [items, setItems] = useState<Complaint[] | null>(null);
  const [counts, setCounts] = useState<Record<Status, number> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Shown above the list: a resolved complaint leaves the "Waiting" view, and
  // its detail panel (with the confirmation) goes with it.
  const [flash, setFlash] = useState<string | null>(null);

  // Search as you type, but wait for a pause.
  useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ status: view });
    if (q) params.set("q", q);
    try {
      const res = await authFetch(`${API_BASE}/api/admin/complaints?${params}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not load complaints.");
      setItems(json.data.complaints);
      setCounts(json.data.counts);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load complaints.");
    }
  }, [view, q]);

  useEffect(() => { load(); }, [load]);

  const selected = items?.find((c) => c.id === selectedId) ?? items?.[0] ?? null;
  const replace = (c: Complaint) => setItems((list) => list?.map((x) => (x.id === c.id ? c : x)) ?? null);
  const waiting = counts ? counts.open + counts.in_progress : 0;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 pb-24">
      <header className="pt-6 pb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-teal-600">Support</p>
          <h1 className="text-3xl font-extrabold text-slate-900 mt-1">Complaints</h1>
          <p className="text-sm text-slate-500 mt-1">
            {counts ? `${waiting} waiting · ${counts.resolved} resolved · ${counts.closed} closed` : "Loading…"}
          </p>
        </div>
        <label className="relative w-full sm:w-80">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="CMP-000123, subject, name or email"
            aria-label="Search complaints"
            className="w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-400"
          />
        </label>
      </header>

      <div role="tablist" aria-label="Filter by status" className="flex gap-2 overflow-x-auto pb-1 mb-5">
        {VIEWS.map((v) => {
          const n = !counts ? null : v.id === "active" ? waiting : v.id === "all" ? null : counts[v.id];
          return (
            <button
              key={v.id}
              type="button"
              role="tab"
              aria-selected={view === v.id}
              onClick={() => { setView(v.id); setSelectedId(null); }}
              className={`px-4 py-2 rounded-full text-sm font-semibold whitespace-nowrap transition ${
                view === v.id ? "bg-slate-900 text-white" : "bg-white text-slate-600 border border-slate-200 hover:border-slate-300"
              }`}
            >
              {v.label}{n !== null && <span className="ml-1.5 opacity-60">{n}</span>}
            </button>
          );
        })}
      </div>

      {error && <p role="alert" className="text-red-600 text-sm mb-4">{error}</p>}
      {flash && (
        <p role="status" className="mb-4 flex items-center gap-2 rounded-2xl bg-emerald-50 border border-emerald-100 px-4 py-3 text-sm text-emerald-800">
          <CheckCircle2 size={16} /> {flash}
          <button type="button" onClick={() => setFlash(null)} className="ml-auto text-xs font-semibold hover:underline">Dismiss</button>
        </p>
      )}

      {!items ? (
        <div className="flex justify-center py-20 text-slate-400"><Loader2 className="animate-spin" /></div>
      ) : items.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-slate-200 bg-white py-16 text-center">
          <Inbox className="mx-auto text-slate-300" size={32} />
          <p className="mt-3 font-semibold text-slate-700">{q ? "No complaints match that search" : "Nothing here"}</p>
          {view === "active" && !q && <p className="text-sm text-slate-500 mt-1">Every complaint has been handled.</p>}
        </div>
      ) : (
        <div className="grid lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-5 items-start">
          <ul className="space-y-2" aria-label="Complaints">
            {items.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => setSelectedId(c.id)}
                  aria-current={selected?.id === c.id}
                  className={`w-full text-left rounded-2xl border p-4 transition ${
                    selected?.id === c.id ? "border-teal-400 bg-teal-50/40 shadow-sm" : "border-slate-200 bg-white hover:border-slate-300"
                  }`}
                >
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-mono font-semibold text-slate-500">{c.reference}</span>
                    <span className={`px-2 py-0.5 rounded-full font-bold uppercase tracking-wide text-[10px] ${PRIORITY_STYLE[c.priority]}`}>{c.priority}</span>
                    <span className={`px-2 py-0.5 rounded-full border font-semibold ${STATUS_STYLE[c.status]}`}>{STATUS_LABEL[c.status]}</span>
                    <span className="ml-auto text-slate-400">{ago(c.created_at)}</span>
                  </div>
                  <p className="mt-2 font-bold text-slate-900 line-clamp-1">{c.subject}</p>
                  <p className="text-xs text-slate-500 mt-0.5 line-clamp-1">
                    {c.filed_by.name}{c.booking ? ` · ${c.booking.service} with ${c.booking.provider}` : ""}
                    {c.assigned_to ? ` · ${c.assigned_to.name}` : ""}
                  </p>
                </button>
              </li>
            ))}
          </ul>
          {selected && (
            <ComplaintDetail
              key={selected.id}
              complaint={selected}
              onSaved={(c, statusChanged) => {
                replace(c);
                setFlash(statusChanged ? `${c.reference} is now ${STATUS_LABEL[c.status].toLowerCase()}. ${c.filed_by.name} was notified.` : null);
                load();
              }}
            />
          )}
        </div>
      )}
    </div>
  );
};

const ComplaintDetail: React.FC<{
  complaint: Complaint;
  onSaved: (c: Complaint, statusChanged: boolean) => void;
}> = ({ complaint: c, onSaved }) => {
  const [note, setNote] = useState(c.resolution_note ?? "");
  const [priority, setPriority] = useState<Priority>(c.priority);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const active = c.status === "open" || c.status === "in_progress";

  async function save(label: string, body: Record<string, unknown>) {
    setBusy(label);
    setMessage(null);
    try {
      const res = await authFetch(`${API_BASE}/api/admin/complaints/${c.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Couldn't save.");
      const statusChanged = json.data.status !== c.status;
      onSaved(json.data, statusChanged);
      // Status changes are confirmed by the page (this panel may close).
      if (!statusChanged) setMessage({ ok: true, text: "Saved." });
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : "Couldn't save." });
    } finally {
      setBusy(null);
    }
  }

  const button = (label: string, body: Record<string, unknown>, style: string) => (
    <button
      type="button"
      disabled={busy !== null}
      onClick={() => save(label, body)}
      className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold disabled:opacity-60 ${style}`}
    >
      {busy === label && <Loader2 size={14} className="animate-spin" />}{label}
    </button>
  );

  return (
    <article className="rounded-3xl border border-slate-200 bg-white p-5 sm:p-6 lg:sticky lg:top-28" aria-label={`${c.reference} details`}>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-mono font-semibold text-slate-500">{c.reference}</span>
        <span className="capitalize text-slate-500">· {c.type}</span>
        <span className={`px-2 py-0.5 rounded-full border font-semibold ${STATUS_STYLE[c.status]}`}>{STATUS_LABEL[c.status]}</span>
        {c.type === "incident" && (
          <span className="inline-flex items-center gap-1 text-red-700 font-semibold"><AlertOctagon size={12} /> Safety or damage</span>
        )}
      </div>
      <h2 className="mt-2 text-xl font-extrabold text-slate-900">{c.subject}</h2>
      <p className="mt-1 text-xs text-slate-500">
        Filed by <span className="font-semibold text-slate-700">{c.filed_by.name}</span> ({c.filed_by.role}, {c.filed_by.email}) · {fmtDate(c.created_at)}
      </p>

      <p className="mt-4 whitespace-pre-wrap text-sm text-slate-700 leading-relaxed">{c.description}</p>

      {c.booking && (
        <div className="mt-4 flex items-center gap-3 rounded-2xl bg-slate-50 px-4 py-3 text-sm">
          <CalendarDays size={16} className="text-slate-400 shrink-0" />
          <span>
            <span className="font-semibold text-slate-800">{c.booking.service}</span> with {c.booking.provider} for {c.booking.customer},{" "}
            {fmtDate(c.booking.starts_at)} <span className="text-slate-400">({c.booking.status.replace("_", " ")})</span>
          </span>
        </div>
      )}

      <div className="mt-5 grid sm:grid-cols-2 gap-4">
        <label className="text-xs font-semibold text-slate-600">
          Priority
          <div className="mt-1 flex gap-2">
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as Priority)}
              className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white capitalize"
            >
              {(["urgent", "high", "medium", "low"] as Priority[]).map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
            {priority !== c.priority && button("Save", { priority }, "bg-slate-900 text-white hover:bg-slate-800")}
          </div>
        </label>
        <div className="text-xs font-semibold text-slate-600">
          Handled by
          <div className="mt-1 flex items-center gap-2">
            <span className="flex-1 text-sm font-medium text-slate-800 py-2">{c.assigned_to?.name ?? "Nobody yet"}</span>
            {c.assigned_to
              ? button("Unassign", { assigned_to_me: false }, "bg-white border border-slate-200 text-slate-700 hover:border-slate-300")
              : button("Take it", { assigned_to_me: true }, "bg-white border border-slate-200 text-slate-700 hover:border-slate-300")}
          </div>
        </div>
      </div>

      <label className="mt-5 block text-xs font-semibold text-slate-600">
        Resolution note <span className="font-normal text-slate-400">(the customer sees this)</span>
        <textarea
          value={note}
          maxLength={2000}
          rows={4}
          onChange={(e) => setNote(e.target.value)}
          placeholder="What happened and what you did, e.g. refunded the call-out fee, provider will return Thursday."
          className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-400"
        />
      </label>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {c.status === "open" && button("Start working on it", { status: "in_progress" }, "bg-sky-600 text-white hover:bg-sky-700")}
        {active && button("Resolve", { status: "resolved", resolution_note: note }, "bg-emerald-600 text-white hover:bg-emerald-700")}
        {active && button("Close", { status: "closed", resolution_note: note }, "bg-white border border-slate-200 text-slate-700 hover:border-slate-300")}
        {!active && note.trim() !== (c.resolution_note ?? "") && button("Update note", { resolution_note: note }, "bg-slate-900 text-white hover:bg-slate-800")}
        {!active && button("Reopen", { status: "open" }, "bg-white border border-slate-200 text-slate-700 hover:border-slate-300")}
      </div>
      {message && (
        <p role={message.ok ? "status" : "alert"} className={`mt-3 flex items-center gap-1.5 text-sm ${message.ok ? "text-emerald-700" : "text-red-600"}`}>
          {message.ok && <CheckCircle2 size={14} />}{message.text}
        </p>
      )}
      {c.resolved_at && (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-slate-400"><UserCheck size={12} /> {STATUS_LABEL[c.status]} {fmtDate(c.resolved_at)}</p>
      )}
    </article>
  );
};

export default AdminComplaints;
