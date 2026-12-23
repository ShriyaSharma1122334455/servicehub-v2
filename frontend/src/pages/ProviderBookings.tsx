import React, { useState, useEffect, useCallback } from "react";
import {
  ArrowLeft,
  CheckCircle,
  XCircle,
  Loader2,
  RefreshCw,
  Calendar,
  Clock,
  User,
  Search,
  AlertCircle,
  Truck,
  CalendarPlus,
  Wrench,
} from "lucide-react";
import { AddToCalendar } from "../components/AddToCalendar";
import { OnMyWayButton } from "../components/OnMyWayButton";
import { formatCents } from "../lib/catalog";
import { API_BASE } from "../lib/session";
import { PhotoAssessment, type BookingAssessment } from "../components/PhotoAssessment";
import { useLiveEvents } from "../lib/liveEvents";
import { JobDetailsList } from "../components/JobDetailsFields";
import type { JobDetail } from "../lib/jobDetails";

interface BookingRow {
  id: string;
  status: string;
  scheduled_at: string;
  ends_at: string;
  price_cents: number;
  /** Worked out from the job details; null on bookings made before them. */
  estimate_cents?: number | null;
  job_details?: JobDetail[] | null;
  notes?: string | null;
  address?: {
    line1: string | null;
    line2: string | null;
    city: string | null;
    state: string | null;
    postal_code: string | null;
  } | null;
  service?: { name: string } | null;
  customer?: { full_name?: string; email?: string } | null;
  /** Set when the customer attached a photo (null otherwise). */
  assessment?: BookingAssessment | null;
}

interface ProviderBookingsProps {
  token: string;
  onNavigate: (path: string) => void;
}


const STATUS_CONFIG: Record<
  string,
  { label: string; dot: string; badge: string }
> = {
  pending: {
    label: "Pending",
    dot: "bg-amber-400",
    badge: "bg-amber-50 text-amber-700 border-amber-100",
  },
  confirmed: {
    label: "Confirmed",
    dot: "bg-teal-500",
    badge: "bg-teal-50 text-teal-700 border-teal-100",
  },
  on_the_way: {
    label: "On the way",
    dot: "bg-sky-500",
    badge: "bg-sky-50 text-sky-700 border-sky-100",
  },
  in_progress: {
    label: "In progress",
    dot: "bg-teal-500",
    badge: "bg-teal-50 text-teal-700 border-teal-100",
  },
  cancelled: {
    label: "Cancelled",
    dot: "bg-red-400",
    badge: "bg-red-50 text-red-700 border-red-100",
  },
  completed: {
    label: "Completed",
    dot: "bg-slate-400",
    badge: "bg-slate-100 text-slate-600 border-slate-200",
  },
  declined: {
    label: "Declined",
    dot: "bg-red-300",
    badge: "bg-red-50 text-red-600 border-red-100",
  },
};

const FILTERS = ["all", "pending", "confirmed", "completed", "cancelled", "declined"] as const;

type BookingAction = "accept" | "reject" | "on-the-way" | "start" | "complete";
type Filter = (typeof FILTERS)[number];

// The "Confirmed" tab = accepted and not finished, including jobs you're on
// the way to or working on.
const ACTIVE = ["confirmed", "on_the_way", "in_progress"];
const inFilter = (filter: Filter, status: string) =>
  filter === "all" || status === filter || (filter === "confirmed" && ACTIVE.includes(status));

const STATUS_AFTER: Record<BookingAction, string> = {
  accept: "confirmed",
  reject: "declined",
  "on-the-way": "on_the_way",
  start: "in_progress",
  complete: "completed",
};

export const ProviderBookings: React.FC<ProviderBookingsProps> = ({
  token,
  onNavigate,
}) => {
  const [bookings, setBookings] = useState<BookingRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [actionLoading, setActionLoading] = useState<
    Record<string, BookingAction | null>
  >({});
  const [actionError, setActionError] = useState<Record<string, string | null>>(
    {},
  );

  // quiet = a live refresh: update the list without the loading spinner.
  const fetchBookings = useCallback(async (quiet = false) => {
    if (!quiet) {
      setLoading(true);
      setError(null);
    }
    try {
      const res = await fetch(`${API_BASE}/api/bookings`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        if (!quiet) setError(json.error || "Failed to load bookings.");
      } else {
        setBookings(Array.isArray(json.data) ? json.data : []);
      }
    } catch {
      if (!quiet) setError("Network error. Could not load bookings.");
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    fetchBookings();
  }, [fetchBookings]);

  // Live: new requests, cancellations and photo assessments appear without a
  // refresh. One reload per event is plenty at this list's size.
  useLiveEvents((e) => {
    if (e.type === "booking" || e.type === "resync") void fetchBookings(true);
  });

  async function handleAction(bookingId: string, action: BookingAction, etaMinutes?: number) {
    setActionLoading((prev) => ({ ...prev, [bookingId]: action }));
    setActionError((prev) => ({ ...prev, [bookingId]: null }));

    try {
      const res = await fetch(`${API_BASE}/api/bookings/${bookingId}/${action}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body:
          action === "reject"
            ? JSON.stringify({ reason: "Declined by provider" })
            : JSON.stringify({ eta_minutes: etaMinutes }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setActionError((prev) => ({
          ...prev,
          [bookingId]: json.error || `Failed to ${action} booking.`,
        }));
      } else {
        // Use the status the API returns (confirmed / declined / completed).
        const newStatus: string = json.data?.status ?? STATUS_AFTER[action];
        setBookings((prev) =>
          prev.map((b) => (b.id === bookingId ? { ...b, status: newStatus } : b)),
        );
      }
    } catch {
      setActionError((prev) => ({
        ...prev,
        [bookingId]: "Network error. Please try again.",
      }));
    } finally {
      setActionLoading((prev) => ({ ...prev, [bookingId]: null }));
    }
  }

  // ── Derived ────────────────────────────────────────────────────────────────
  const normalizedSearch = searchQuery.trim().toLowerCase();
  const hasSearch = normalizedSearch.length > 0;

  const filtered = bookings.filter((booking) => {
    if (!inFilter(filter, booking.status)) return false;

    if (!hasSearch) return true;

    const customerLabel =
      booking.customer?.full_name || booking.customer?.email || "";
    return customerLabel.toLowerCase().includes(normalizedSearch);
  });

  const counts = FILTERS.reduce<Record<string, number>>((acc, f) => {
    acc[f] =
      bookings.filter((b) => inFilter(f, b.status)).length;
    return acc;
  }, {});

  const statusLabel = filter === "all" ? "" : `${filter} `;
  const emptyTitle = hasSearch
    ? `No ${statusLabel}bookings match "${searchQuery.trim()}"`
    : `No ${statusLabel}bookings`;
  const emptyDescription = hasSearch
    ? "Try a different customer name."
    : filter === "pending"
      ? "No pending requests right now."
      : "Nothing to show here.";

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-slate-100 py-8 px-4">
      <div className="max-w-3xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <button
              onClick={() => onNavigate("/dashboard")}
              className="p-2 rounded-full hover:bg-slate-200 text-slate-500 transition-colors"
            >
              <ArrowLeft size={18} />
            </button>
            <div>
              <h1 className="text-2xl font-extrabold text-slate-900">
                Incoming Bookings
              </h1>
              <p className="text-sm text-slate-500">
                {counts.pending} pending - {bookings.length} total
              </p>
            </div>
          </div>
          <button
            onClick={() => fetchBookings()}
            disabled={loading}
            className="flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800 font-semibold transition-colors px-3 py-1.5 rounded-full hover:bg-slate-200"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            Refresh
          </button>
        </div>

        {/* Search */}
        <div className="relative mb-4">
          <Search
            size={16}
            className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="Search by customer name"
            aria-label="Search bookings by customer name"
            className="w-full rounded-2xl border border-slate-200 bg-white py-3 pl-11 pr-4 text-sm font-medium text-slate-700 shadow-sm outline-none transition-all placeholder:text-slate-400 focus:border-teal-400 focus:ring-4 focus:ring-teal-100"
          />
        </div>

        {/* Filter tabs */}
        <div className="flex gap-2 overflow-x-auto pb-2 mb-5 no-scrollbar">
          {FILTERS.map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`flex-shrink-0 px-4 py-2 rounded-full text-sm font-bold transition-all ${
                filter === f
                  ? "bg-slate-900 text-white shadow-md"
                  : "bg-white text-slate-500 border border-slate-200 hover:border-slate-300 hover:bg-slate-50"
              }`}
            >
              {f.charAt(0).toUpperCase() + f.slice(1)}
              {counts[f] > 0 && (
                <span
                  className={`ml-1.5 text-[11px] font-bold px-1.5 py-0.5 rounded-full ${
                    filter === f ? "bg-white/20" : "bg-slate-100 text-slate-600"
                  }`}
                >
                  {counts[f]}
                </span>
              )}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 className="w-8 h-8 text-teal-600 animate-spin" />
          </div>
        ) : error ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <AlertCircle size={40} className="text-red-400 mb-3" />
            <p className="text-slate-700 font-semibold">{error}</p>
            <button
              onClick={() => fetchBookings()}
              className="mt-4 px-5 py-2 bg-slate-900 text-white rounded-full text-sm font-bold hover:bg-slate-800 transition-all"
            >
              Retry
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <span className="text-5xl mb-4">📭</span>
            <p className="text-slate-700 font-semibold">
              {emptyTitle}
            </p>
            <p className="text-slate-400 text-sm mt-1">
              {emptyDescription}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {filtered.map((booking) => {
              const cfg = STATUS_CONFIG[booking.status] ?? STATUS_CONFIG.pending;
              const scheduled = new Date(booking.scheduled_at);
              const isPending = booking.status === "pending";
              const isConfirmed = booking.status === "confirmed";
              const isOnTheWay = booking.status === "on_the_way";
              const isInProgress = booking.status === "in_progress";
              const addressText = [
                booking.address?.line1,
                booking.address?.line2,
                booking.address?.city,
                booking.address?.state,
                booking.address?.postal_code,
              ].filter(Boolean).join(", ");
              const rowLoading = actionLoading[booking.id];
              const rowError = actionError[booking.id];

              return (
                <div
                  key={booking.id}
                  className="bg-white rounded-2xl border border-slate-100 shadow-sm hover:shadow-md transition-shadow overflow-hidden"
                >
                  <div className="flex items-center justify-between px-5 py-4 border-b border-slate-50">
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${cfg.dot}`}
                      />
                      <span
                        className={`text-xs font-bold px-2.5 py-1 rounded-full border ${cfg.badge}`}
                      >
                        {cfg.label}
                      </span>
                    </div>
                    <span className="text-xs text-slate-400 font-mono truncate max-w-[120px]">
                      #{booking.id.slice(0, 8)}
                    </span>
                  </div>

                  <div className="px-5 py-4 space-y-3">
                    <div className="flex items-center gap-2 text-sm">
                      <span className="text-base">🔧</span>
                      <span className="font-bold text-slate-900">
                        {booking.service?.name ?? "Service"}
                      </span>
                      <span className="ml-auto font-extrabold text-teal-700">
                        {formatCents(booking.estimate_cents ?? booking.price_cents)}
                      </span>
                    </div>

                    {booking.customer && (
                      <div className="flex items-center gap-2 text-sm text-slate-600">
                        <User size={14} className="text-slate-400" />
                        <span>
                          {booking.customer.full_name ??
                            booking.customer.email ??
                            "Customer"}
                        </span>
                      </div>
                    )}

                    <div className="flex flex-wrap gap-4 text-sm text-slate-600">
                      <div className="flex items-center gap-1.5">
                        <Calendar size={13} className="text-slate-400" />
                        {scheduled.toLocaleDateString("en-US", {
                          weekday: "short",
                          month: "short",
                          day: "numeric",
                        })}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Clock size={13} className="text-slate-400" />
                        {scheduled.toLocaleTimeString("en-US", {
                          hour: "numeric",
                          minute: "2-digit",
                          hour12: true,
                        })}
                      </div>
                    </div>

                    {addressText && (
                      <p className="text-xs text-slate-500">
                        📍 {addressText}{isPending && ". You’ll see the street address after you accept."}
                      </p>
                    )}

                    {booking.job_details && booking.job_details.length > 0 && (
                      <div className="bg-slate-50 rounded-lg px-3 py-2">
                        <JobDetailsList details={booking.job_details} />
                      </div>
                    )}

                    {booking.notes && (
                      <p className="text-xs text-slate-500 italic bg-slate-50 rounded-lg px-3 py-2">
                        "{booking.notes}"
                      </p>
                    )}

                    {booking.assessment && (
                      <PhotoAssessment bookingId={booking.id} assessment={booking.assessment} />
                    )}

                    {rowError && (
                      <div className="flex items-start gap-2 text-xs text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">
                        <AlertCircle size={12} className="mt-0.5 flex-shrink-0" />
                        {rowError}
                      </div>
                    )}

                    {isPending && (
                      <div className="flex gap-2 pt-1">
                        <button
                          onClick={() => handleAction(booking.id, "reject")}
                          disabled={!!rowLoading}
                          className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl border border-red-200 text-red-600 font-semibold text-sm hover:bg-red-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {rowLoading === "reject" ? (
                            <Loader2 size={14} className="animate-spin" />
                          ) : (
                            <XCircle size={14} />
                          )}
                          Decline
                        </button>
                        <button
                          onClick={() => handleAction(booking.id, "accept")}
                          disabled={!!rowLoading}
                          className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-teal-600 text-white font-bold text-sm hover:bg-teal-700 transition-colors shadow-md shadow-teal-100 disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {rowLoading === "accept" ? (
                            <Loader2 size={14} className="animate-spin" />
                          ) : (
                            <CheckCircle size={14} />
                          )}
                          Accept
                        </button>
                      </div>
                    )}

                    {isConfirmed && (
                      <AddToCalendar
                        event={{
                          id: booking.id,
                          title: `${booking.service?.name ?? "Job"} for ${booking.customer?.full_name ?? "a customer"}`,
                          startsAt: booking.scheduled_at,
                          endsAt: booking.ends_at,
                          place: addressText,
                          details: booking.notes ? `Customer’s notes: ${booking.notes}` : "Booked on ServiceHub.",
                        }}
                        className="inline-flex items-center gap-1.5 min-h-[44px] text-sm font-bold text-teal-700 underline underline-offset-4"
                      >
                        <CalendarPlus size={14} /> Add to calendar
                      </AddToCalendar>
                    )}

                    {/* Next step for an accepted job. Customers see each one live. */}
                    {(isConfirmed || isOnTheWay || isInProgress) && (
                      <div className="flex gap-2 pt-1">
                        {isConfirmed && (
                        <OnMyWayButton
                          bookingId={booking.id}
                          customer={booking.customer?.full_name?.split(" ")[0] ?? "your customer"}
                          onGo={(eta) => handleAction(booking.id, "on-the-way", eta)}
                          disabled={!!rowLoading}
                          className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl border border-sky-200 text-sky-700 hover:bg-sky-50 font-bold text-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {rowLoading === "on-the-way" ? (
                            <Loader2 size={14} className="animate-spin" />
                          ) : (
                            <Truck size={14} />
                          )}
                          On my way
                        </OnMyWayButton>
                        )}
                        {(isConfirmed || isOnTheWay) && (
                        <button
                          onClick={() => handleAction(booking.id, "start")}
                          disabled={!!rowLoading}
                          className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-teal-600 text-white hover:bg-teal-700 font-bold text-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {rowLoading === "start" ? (
                            <Loader2 size={14} className="animate-spin" />
                          ) : (
                            <Wrench size={14} />
                          )}
                          Start job
                        </button>
                        )}
                        {isInProgress && (
                        <button
                          onClick={() => handleAction(booking.id, "complete")}
                          disabled={!!rowLoading}
                          className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-slate-900 text-white hover:bg-slate-800 font-bold text-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {rowLoading === "complete" ? (
                            <Loader2 size={14} className="animate-spin" />
                          ) : (
                            <CheckCircle size={14} />
                          )}
                          Mark completed
                        </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
