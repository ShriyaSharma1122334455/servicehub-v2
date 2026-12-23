import React, { useState, useEffect, useCallback } from "react";
import { CheckCircle, Calendar, Clock, User, Loader2, ArrowLeft, Home, Truck, Wrench, XCircle } from "lucide-react";
import { API_BASE, authFetch } from "../lib/session";
import { useLiveEvents } from "../lib/liveEvents";
import { BookingTimeline, type TimelineEntry } from "../components/BookingTimeline";
import { JobDetailsList } from "../components/JobDetailsFields";
import { BookAgainButton } from "../components/BookAgainButton";
import { CancelBookingButton } from "../components/CancelBookingButton";
import { whenText } from "../lib/when";
import type { JobDetail } from "../lib/jobDetails";

// ─── Types ────────────────────────────────────────────────────────────────────

interface BookingDetail {
  id: string;
  status: string;
  scheduled_at: string;
  total_price: number;
  notes?: string | null;
  service?: { name: string; base_price?: number } | null;
  provider?: { business_name: string } | null;
  timeline?: TimelineEntry[] | null;
  job_details?: JobDetail[] | null;
}

// Finished bookings can be booked again with one tap.
const FINISHED = ["completed", "cancelled", "declined"];

interface BookingConfirmationProps {
  bookingId: string;
  token: string;
  onNavigate: (path: string) => void;
}


const STATUS_CONFIG: Record<string, { label: string; color: string; bg: string }> = {
  pending:   { label: "Pending Provider Acceptance", color: "text-amber-700",  bg: "bg-amber-50 border-amber-100" },
  confirmed: { label: "Confirmed",                   color: "text-teal-700",   bg: "bg-teal-50 border-teal-100" },
  on_the_way:  { label: "Provider on the way",       color: "text-sky-700",    bg: "bg-sky-50 border-sky-100" },
  in_progress: { label: "Work in progress",          color: "text-violet-700", bg: "bg-violet-50 border-violet-100" },
  cancelled: { label: "Cancelled",                   color: "text-red-700",    bg: "bg-red-50 border-red-100" },
  declined:  { label: "Declined by Provider",        color: "text-red-700",    bg: "bg-red-50 border-red-100" },
  completed: { label: "Completed",                   color: "text-slate-700",  bg: "bg-slate-50 border-slate-200" },
};

// The heading follows the booking as it moves along (this page is also where
// the customer tracks it, live).
const HERO: Record<string, { title: string; text: string; icon: React.ReactNode }> = {
  pending:     { title: "Booking Requested!", text: "Your booking has been submitted and is awaiting provider confirmation.", icon: <CheckCircle className="w-10 h-10 text-teal-600" /> },
  confirmed:   { title: "Booking Confirmed",  text: "Your provider accepted. We'll show it here the moment they're on the way.", icon: <CheckCircle className="w-10 h-10 text-teal-600" /> },
  on_the_way:  { title: "On the way",         text: "Your provider is heading to you now.", icon: <Truck className="w-10 h-10 text-sky-600" /> },
  in_progress: { title: "Work in progress",   text: "Your provider has started the job.", icon: <Wrench className="w-10 h-10 text-violet-600" /> },
  completed:   { title: "All done",           text: "The job is complete. Thanks for using ServiceHub!", icon: <CheckCircle className="w-10 h-10 text-teal-600" /> },
  declined:    { title: "Booking declined",   text: "The provider can't take this booking. Try another time or provider.", icon: <XCircle className="w-10 h-10 text-red-500" /> },
  cancelled:   { title: "Booking cancelled",  text: "This booking was cancelled.", icon: <XCircle className="w-10 h-10 text-red-500" /> },
};

// ─── Component ────────────────────────────────────────────────────────────────

export const BookingConfirmation: React.FC<BookingConfirmationProps> = ({
  bookingId,
  token,
  onNavigate,
}) => {
  const [booking, setBooking] = useState<BookingDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  // quiet = a live refresh: keep showing the page while it reloads.
  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const res = await authFetch(`${API_BASE}/api/bookings/${bookingId}`);
      const json = await res.json();
      if (json.success && json.data) setBooking(json.data as BookingDetail);
      else if (!quiet) setError(true);
    } catch {
      if (!quiet) setError(true);
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [bookingId]);

  useEffect(() => {
    if (!bookingId) return;
    const first = setTimeout(() => void load(), 0);
    return () => clearTimeout(first);
  }, [bookingId, token, load]);

  // Live: reload when the provider moves this booking along.
  useLiveEvents((e) => {
    if ((e.type === "booking" && e.booking_id === bookingId) || e.type === "resync") void load(true);
  });

  // ── Loading ────────────────────────────────────────────────────────────────
  if (loading) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center">
        <div className="text-center">
          <Loader2 className="w-10 h-10 text-teal-600 animate-spin mx-auto mb-3" />
          <p className="text-slate-500 font-medium">Loading your booking…</p>
        </div>
      </div>
    );
  }

  // ── Error ──────────────────────────────────────────────────────────────────
  if (error || !booking) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center px-4">
        <div className="glass-panel rounded-[2.5rem] p-10 text-center max-w-md">
          <span className="text-5xl block mb-4">⚠️</span>
          <h2 className="text-xl font-bold text-slate-900 mb-2">Booking not found</h2>
          <p className="text-slate-500 text-sm mb-6">
            We couldn't load the booking details. Your booking may still have been created.
          </p>
          <button
            onClick={() => onNavigate("/")}
            className="px-6 py-3 bg-slate-900 text-white rounded-full font-bold hover:bg-slate-800 transition-all"
          >
            Go Home
          </button>
        </div>
      </div>
    );
  }

  const scheduled = new Date(booking.scheduled_at);
  const statusCfg = STATUS_CONFIG[booking.status] ?? STATUS_CONFIG["pending"];
  const hero = HERO[booking.status] ?? HERO.pending;

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="min-h-[70vh] flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md space-y-5">

        {/* Success hero */}
        <div className="glass-panel rounded-[2.5rem] p-8 text-center">
          <div className="w-20 h-20 rounded-full bg-teal-50 flex items-center justify-center mx-auto mb-4 shadow-md shadow-teal-100">
            {hero.icon}
          </div>
          <h1 className="text-2xl font-extrabold text-slate-900 mb-1" aria-live="polite">{hero.title}</h1>
          <p className="text-slate-500 text-sm">{hero.text}</p>
        </div>

        {/* Status badge */}
        <div className={`flex items-center justify-center gap-2 rounded-2xl border px-4 py-3 ${statusCfg.bg}`}>
          <span className={`text-sm font-bold ${statusCfg.color}`}>
            Status: {statusCfg.label}
          </span>
        </div>

        {/* Progress, updated live */}
        <div className="glass-panel rounded-[2rem] px-6 py-5">
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-4">Progress</p>
          <BookingTimeline status={booking.status} timeline={booking.timeline} />
        </div>

        {/* Booking details card */}
        <div className="glass-panel rounded-[2rem] divide-y divide-slate-100 overflow-hidden">

          <div className="flex items-start gap-3 px-5 py-4">
            <div className="w-8 h-8 rounded-lg bg-teal-50 flex items-center justify-center flex-shrink-0 mt-0.5">
              <span className="text-base">🔧</span>
            </div>
            <div>
              <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Service</p>
              <p className="text-sm font-bold text-slate-900 mt-0.5">
                {booking.service?.name ?? "—"}
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 px-5 py-4">
            <div className="w-8 h-8 rounded-lg bg-violet-50 flex items-center justify-center flex-shrink-0 mt-0.5">
              <User size={15} className="text-violet-600" />
            </div>
            <div>
              <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Provider</p>
              <p className="text-sm font-bold text-slate-900 mt-0.5">
                {booking.provider?.business_name ?? "—"}
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 px-5 py-4">
            <div className="w-8 h-8 rounded-lg bg-sky-50 flex items-center justify-center flex-shrink-0 mt-0.5">
              <Calendar size={15} className="text-sky-600" />
            </div>
            <div>
              <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Date</p>
              <p className="text-sm font-bold text-slate-900 mt-0.5">
                {scheduled.toLocaleDateString("en-US", {
                  weekday: "long", year: "numeric", month: "long", day: "numeric",
                })}
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 px-5 py-4">
            <div className="w-8 h-8 rounded-lg bg-amber-50 flex items-center justify-center flex-shrink-0 mt-0.5">
              <Clock size={15} className="text-amber-600" />
            </div>
            <div>
              <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Time</p>
              <p className="text-sm font-bold text-slate-900 mt-0.5">
                {scheduled.toLocaleTimeString("en-US", {
                  hour: "numeric", minute: "2-digit", hour12: true,
                })}
              </p>
            </div>
          </div>

          {booking.job_details && booking.job_details.length > 0 && (
            <div className="px-5 py-4">
              <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">Job details</p>
              <JobDetailsList details={booking.job_details} />
            </div>
          )}

          <div className="flex items-center justify-between px-5 py-4 bg-slate-50">
            <p className="text-sm font-bold text-slate-700">Estimated Total</p>
            <p className="text-lg font-extrabold text-teal-700">${booking.total_price}</p>
          </div>
        </div>

        {/* Booking ID */}
        <p className="text-center text-xs text-slate-400">
          Booking ID: <span className="font-mono">{booking.id}</span>
        </p>

        {FINISHED.includes(booking.status) && (
          <div className="flex justify-center">
            <BookAgainButton
              bookingId={booking.id}
              onBooked={(id) => onNavigate(`/booking-confirmation/${id}`)}
            />
          </div>
        )}

        {(booking.status === "pending" || booking.status === "confirmed") && (
          <div className="flex justify-center">
            <CancelBookingButton
              bookingId={booking.id}
              summary={`${booking.service?.name ?? "Your booking"} ${whenText(booking.scheduled_at)}`}
              className="min-h-[44px] px-4 text-sm font-semibold text-slate-600 underline underline-offset-4 hover:text-slate-900"
              onCancelled={() => void load(true)}
            />
          </div>
        )}

        {/* Actions */}
        <div className="flex gap-3">
          <button
            onClick={() => onNavigate("/")}
            className="flex-1 flex items-center justify-center gap-2 py-3 rounded-2xl border border-slate-200 text-slate-600 font-semibold text-sm hover:bg-slate-50 transition-colors"
          >
            <Home size={15} />
            Home
          </button>
          <button
            onClick={() => onNavigate("/my-bookings")}
            className="flex-1 flex items-center justify-center gap-2 py-3 rounded-2xl bg-teal-600 text-white font-bold text-sm hover:bg-teal-700 shadow-lg shadow-teal-100 transition-all active:scale-[0.98]"
          >
            <ArrowLeft size={15} />
            View My Bookings
          </button>
        </div>
      </div>
    </div>
  );
};
