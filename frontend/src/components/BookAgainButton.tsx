import React, { useState } from "react";
import { Loader2, RotateCcw } from "lucide-react";
import { API_BASE, authFetch, getAccessToken } from "../lib/session";
import { answersFromDetails, type JobDetail } from "../lib/jobDetails";
import { BookingModal, type BookingPrefill } from "./BookingModal";

// "Book again": opens the booking form for the same provider and service,
// filled in with the past booking's address, notes and job details. Only the
// date and time are left to pick. The price comes fresh from the provider's
// current offer, not from the old booking.

interface PastBooking {
  id: string;
  total_price: number;
  notes?: string | null;
  job_details?: JobDetail[] | null;
  address?: BookingPrefill["address"];
  service: { id: number; name: string };
  provider: { id: string; business_name: string };
}

interface BookAgainButtonProps {
  bookingId: string;
  onBooked: (newBookingId: string) => void;
  className?: string;
}

export const BookAgainButton: React.FC<BookAgainButtonProps> = ({ bookingId, onBooked, className }) => {
  const [past, setPast] = useState<PastBooking | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function open(e: React.MouseEvent) {
    e.stopPropagation();   // rows that navigate on click shouldn't also navigate
    setError(null);
    setLoading(true);
    try {
      const res = await authFetch(`${API_BASE}/api/bookings/${bookingId}`);
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error);
      setPast(json.data as PastBooking);
    } catch {
      setError("Couldn't load that booking.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={open}
        disabled={loading}
        className={
          className ??
          "inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-teal-200 text-teal-700 text-sm font-semibold hover:bg-teal-50 transition-colors disabled:opacity-60"
        }
      >
        {loading ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} />}
        Book again
      </button>
      {error && <span role="alert" className="text-xs text-red-600 ml-2">{error}</span>}

      {past && (
        <BookingModal
          providerId={past.provider.id}
          providerName={past.provider.business_name}
          serviceId={String(past.service.id)}
          serviceName={past.service.name}
          servicePrice={past.total_price}
          token={getAccessToken()}
          prefill={{
            address: past.address,
            notes: past.notes,
            answers: answersFromDetails(past.job_details),
          }}
          onClose={() => setPast(null)}
          onSuccess={(id) => { setPast(null); onBooked(id); }}
        />
      )}
    </>
  );
};
