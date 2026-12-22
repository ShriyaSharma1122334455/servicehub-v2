import { useRef, useState } from "react";
import fetchApi from "../lib/api";
import styles from "../pages/Screens.module.css";

interface CancelBookingButtonProps {
  bookingId: string;
  /** What is being cancelled, e.g. "Outlet repair, tomorrow at 2:00 pm". */
  summary: string;
  onCancelled: () => void;
  className?: string;
}

/** Cancels a booking the provider hasn't set out for yet, after asking once. */
export const CancelBookingButton = ({ bookingId, summary, onCancelled, className }: CancelBookingButtonProps) => {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cancel = async () => {
    setBusy(true);
    setError(null);
    const res = await fetchApi(`/bookings/${bookingId}/cancel`, { method: "PUT", body: "{}" });
    setBusy(false);
    if (!res.success) {
      setError(res.error ?? "We couldn’t cancel the visit. Please try again.");
      return;
    }
    dialog.current?.close();
    onCancelled();
  };

  return (
    <>
      <button type="button" className={className} onClick={() => dialog.current?.showModal()}>
        Cancel visit
      </button>
      <dialog ref={dialog} className={styles.dialog} aria-labelledby={`cancel-${bookingId}`} onClose={() => setError(null)}>
        <h2 id={`cancel-${bookingId}`}>Cancel this visit?</h2>
        <p>{summary}. This can’t be undone, but you can always book again.</p>
        {error && <p role="alert" className={styles.dialogError}>{error}</p>}
        <div className={styles.acts}>
          <button type="button" className={`${styles.btn} ${styles.quiet}`} onClick={() => dialog.current?.close()}>
            Keep it
          </button>
          <button type="button" className={`${styles.btn} ${styles.plum}`} disabled={busy} onClick={cancel}>
            {busy ? "Cancelling…" : "Cancel visit"}
          </button>
        </div>
      </dialog>
    </>
  );
};
