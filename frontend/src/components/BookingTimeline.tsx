import React from "react";
import { Check, X } from "lucide-react";

// A booking's progress, from the status history the API returns
// (booking_events, oldest first):
//   Requested → Accepted → On the way → Working → Done
// A declined or cancelled booking ends the line with a red step. Steps the
// provider skipped (not every job has "on the way") are shown greyed out.

export type TimelineEntry = { status: string; at: string };

const STEPS: { status: string; label: string }[] = [
  { status: "pending", label: "Requested" },
  { status: "confirmed", label: "Accepted" },
  { status: "on_the_way", label: "On the way" },
  { status: "in_progress", label: "Working on it" },
  { status: "completed", label: "Done" },
];

const ENDED: Record<string, string> = { declined: "Declined", cancelled: "Cancelled" };

const time = (iso: string) =>
  new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

interface Props {
  status: string;
  timeline: TimelineEntry[] | null | undefined;
}

export const BookingTimeline: React.FC<Props> = ({ status, timeline }) => {
  const when = new Map((timeline ?? []).map((e) => [e.status, e.at]));
  const currentIndex = STEPS.findIndex((s) => s.status === status);
  const ended = ENDED[status];
  // How far it got before ending (last step that happened).
  const reached = ended
    ? Math.max(...STEPS.map((s, i) => (when.has(s.status) ? i : -1)))
    : currentIndex;

  return (
    <ol className="relative" aria-label="Booking progress">
      {STEPS.map((step, i) => {
        if (ended && i > reached) return null;
        const happened = when.has(step.status);
        const skipped = !happened && i < reached;
        const isCurrent = !ended && i === currentIndex;
        const isLast = ended ? i === reached : i === STEPS.length - 1;
        return (
          <li key={step.status} className="flex gap-3 pb-5 last:pb-0 relative">
            {!isLast && (
              <span
                className={`absolute left-[11px] top-6 bottom-0 w-0.5 ${
                  i < reached ? "bg-teal-500" : "bg-slate-200"
                }`}
                aria-hidden
              />
            )}
            <span
              className={`relative z-10 w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${
                happened
                  ? "bg-teal-600 text-white"
                  : "bg-white border-2 border-slate-200"
              } ${isCurrent && status !== "completed" ? "ring-4 ring-teal-100" : ""}`}
            >
              {happened && <Check size={13} strokeWidth={3} />}
            </span>
            <div className="min-w-0 -mt-0.5">
              <p
                className={`text-sm font-semibold ${
                  happened ? "text-slate-900" : "text-slate-400"
                } ${skipped ? "line-through decoration-slate-300" : ""}`}
              >
                {step.label}
                {isCurrent && status !== "completed" && (
                  <span className="ml-2 text-[11px] font-bold text-teal-700 bg-teal-50 px-1.5 py-0.5 rounded">
                    Now
                  </span>
                )}
              </p>
              {happened && <p className="text-xs text-slate-500">{time(when.get(step.status)!)}</p>}
            </div>
          </li>
        );
      })}
      {ended && (
        <li className="flex gap-3">
          <span className="w-6 h-6 rounded-full flex items-center justify-center shrink-0 bg-red-500 text-white">
            <X size={13} strokeWidth={3} />
          </span>
          <div className="-mt-0.5">
            <p className="text-sm font-semibold text-red-700">{ended}</p>
            {when.has(status) && <p className="text-xs text-slate-500">{time(when.get(status)!)}</p>}
          </div>
        </li>
      )}
    </ol>
  );
};
