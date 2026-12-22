import { useState } from "react";
import fetchApi from "../lib/api";
import styles from "../pages/Screens.module.css";

interface RateVisitProps {
  bookingId: string;
  serviceName: string;
  detail: string;
  onRated: () => void;
}

/** "How was your sofa cleaning?" Tap a star, add a comment if you like, post. */
export const RateVisit = ({ bookingId, serviceName, detail, onRated }: RateVisitProps) => {
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const post = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetchApi("/reviews", {
      method: "POST",
      body: JSON.stringify({ booking_id: bookingId, rating, comment: comment.trim() || undefined }),
    });
    setBusy(false);
    if (res.success) onRated();
    else setError(res.error ?? "We couldn’t post your review. Please try again.");
  };

  return (
    <form className={styles.rate} onSubmit={post}>
      <div>
        <h2>How was your {serviceName.toLowerCase()}?</h2>
        <p>{detail}</p>
      </div>
      <div className={styles.stars} role="group" aria-label="Your rating">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            aria-label={n === 1 ? "1 star" : `${n} stars`}
            aria-pressed={rating === n}
            className={n <= rating ? styles.on : undefined}
            onClick={() => setRating(n)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="m12 2.8 2.9 5.9 6.5.9-4.7 4.6 1.1 6.4-5.8-3-5.8 3 1.1-6.4L2.6 9.6l6.5-.9Z" />
            </svg>
          </button>
        ))}
      </div>
      {rating > 0 && (
        <div className={styles.comment}>
          <label htmlFor={`comment-${bookingId}`}>Anything other customers should know? (optional)</label>
          <textarea
            id={`comment-${bookingId}`}
            rows={2}
            maxLength={2000}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
          {error && <p role="alert" className={styles.dialogError}>{error}</p>}
          <button type="submit" disabled={busy} className={`${styles.btn} ${styles.plum}`}>
            {busy ? "Posting…" : "Post review"}
          </button>
        </div>
      )}
    </form>
  );
};
