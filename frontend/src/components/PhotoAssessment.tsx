import React, { useEffect, useState } from "react";
import { Camera, Loader2, Sparkles, AlertCircle } from "lucide-react";
import { API_BASE, authFetch } from "../lib/session";

// The customer's photo on a booking and the AI's assessment of it, which the
// worker fills in a few seconds after the upload (backend/src/queue/
// assessmentHandler.js). Shown to the provider before they accept.

export type BookingAssessment = {
  id: string;
  status: "pending" | "completed" | "failed";
  summary: string | null;
  recommendation: string | null;
  estimated_cost: string | null;
  confidence: number | null;
  suggested_services: { id: number; name: string }[];
};

const POLL_MS = 5_000;
const MAX_POLLS = 24; // 2 minutes; after that the next page load shows it

interface Props {
  bookingId: string;
  assessment: BookingAssessment;
}

export const PhotoAssessment: React.FC<Props> = ({ bookingId, assessment: initial }) => {
  const [assessment, setAssessment] = useState(initial);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);

  // The photo needs the login token, which an <img src> can't send: fetch it
  // and show it from memory. Revoke the object URL when we're done with it.
  useEffect(() => {
    let url: string | null = null;
    let cancelled = false;
    authFetch(`${API_BASE}/api/bookings/${bookingId}/photo`)
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (!blob || cancelled) return;
        url = URL.createObjectURL(blob);
        setPhotoUrl(url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [bookingId]);

  // While the worker is on it, check back every few seconds.
  useEffect(() => {
    if (assessment.status !== "pending") return;
    let polls = 0;
    const timer = setInterval(async () => {
      polls += 1;
      if (polls > MAX_POLLS) return clearInterval(timer);
      try {
        const res = await authFetch(`${API_BASE}/api/bookings/${bookingId}`);
        if (!res.ok) return;
        const next = (await res.json())?.data?.assessment as BookingAssessment | null;
        if (next && next.status !== "pending") {
          setAssessment(next);
          clearInterval(timer);
        }
      } catch {
        // Offline for a moment: the next tick tries again.
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [assessment.status, bookingId]);

  return (
    <div className="rounded-xl border border-amber-100 bg-amber-50/40 p-3 flex gap-3">
      <a
        href={photoUrl ?? undefined}
        target="_blank"
        rel="noreferrer"
        className="shrink-0 w-20 h-20 rounded-lg overflow-hidden bg-slate-100 flex items-center justify-center"
        aria-label="Open the customer's photo"
      >
        {photoUrl ? (
          <img src={photoUrl} alt="Customer's photo of the problem" className="w-full h-full object-cover" />
        ) : (
          <Camera size={20} className="text-slate-400" aria-hidden />
        )}
      </a>

      <div className="min-w-0 flex-1 text-xs text-slate-700 space-y-1.5">
        <div className="flex items-center gap-1.5 font-bold text-slate-900">
          <Sparkles size={13} className="text-amber-500" aria-hidden />
          AI photo assessment
        </div>

        {assessment.status === "pending" && (
          <p className="flex items-center gap-1.5 text-slate-500">
            <Loader2 size={12} className="animate-spin" aria-hidden />
            Analyzing the photo…
          </p>
        )}

        {assessment.status === "failed" && (
          <p className="flex items-center gap-1.5 text-slate-500">
            <AlertCircle size={12} aria-hidden />
            Couldn't analyze this photo. You can still open it.
          </p>
        )}

        {assessment.status === "completed" && (
          <>
            {assessment.summary && <p>{assessment.summary}</p>}
            {assessment.recommendation && (
              <p className="text-slate-600">
                <span className="font-semibold">Suggested: </span>
                {assessment.recommendation}
              </p>
            )}
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-slate-500">
              {assessment.estimated_cost && (
                <span>
                  Estimate <span className="font-semibold text-slate-800">{assessment.estimated_cost}</span>
                </span>
              )}
              {assessment.confidence != null && (
                <span>Confidence {Math.round(assessment.confidence * 100)}%</span>
              )}
            </div>
            {assessment.suggested_services.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {assessment.suggested_services.map((s) => (
                  <span key={s.id} className="px-2 py-0.5 rounded-full bg-white border border-slate-200 text-[11px]">
                    {s.name}
                  </span>
                ))}
              </div>
            )}
            <p className="text-[10px] text-slate-400">
              AI estimate from one photo, not a quote. Check on site.
            </p>
          </>
        )}
      </div>
    </div>
  );
};
