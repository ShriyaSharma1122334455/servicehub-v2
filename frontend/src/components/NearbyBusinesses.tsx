import { useEffect, useState, type FC } from "react";
import { Star } from "lucide-react";
import { API_BASE } from "../lib/session";
import { milesAway } from "../lib/zip";
import styles from "../pages/Screens.module.css";

/** GET /api/nearby/:serviceId?zip= (docs/google-places.md) */
interface Business {
  id: string;
  name: string;
  rating: number | null;
  reviews: number;
  /** null: no address on Google, they only travel to customers. */
  distance_miles: number | null;
  phone: string | null;
  website: string | null;
  maps_url: string | null;
  reason: string | null;
}

interface Props {
  serviceId: string;
  zip: string;
  /** "plumbers" */
  trade: string;
}

type State = "loading" | "ready" | "limit" | "failed";

/**
 * Real businesses from Google Maps that aren't on ServiceHub, best match first.
 * Every time this mounts it costs one of the day's searches, so the page mounts
 * it when someone opens the list and then keeps it.
 */
export const NearbyBusinesses: FC<Props> = ({ serviceId, zip, trade }) => {
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [state, setState] = useState<State>("loading");

  useEffect(() => {
    let gone = false;
    // The timer keeps React's double mount in development from searching twice.
    const first = setTimeout(async () => {
      try {
        const answer = await fetch(`${API_BASE}/api/nearby/${serviceId}?zip=${zip}`).then((r) => r.json());
        if (gone) return;
        if (answer.success) setBusinesses(answer.data);
        setState(answer.success ? "ready" : answer.code === "NEARBY_LIMIT" ? "limit" : "failed");
      } catch {
        if (!gone) setState("failed");
      }
    }, 0);
    return () => {
      gone = true;
      clearTimeout(first);
    };
  }, [serviceId, zip]);

  if (state === "loading") return <div role="status" aria-label={`Looking for ${trade} nearby`} className={styles.loading} />;

  if (state !== "ready" || businesses.length === 0) {
    const search = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${trade} near ${zip}`)}`;
    return (
      <div role="status" className={styles.message}>
        <h2>
          {state === "limit" ? "That’s all for today"
            : state === "failed" ? "We can’t show this list right now"
            : `No ${trade} found near ${zip}`}
        </h2>
        <p>
          {state === "limit" && "We can only look up a few lists a day, and today’s are used up. "}
          You can still search on Google Maps yourself.
        </p>
        <a href={search} target="_blank" rel="noreferrer" className={`${styles.btn} ${styles.plum}`}>Search on Google Maps</a>
      </div>
    );
  }

  return (
    <>
      <div className={styles.know}>
        <p><b>Not on ServiceHub, so you can’t book them here.</b> You contact them yourself and ask for their price. It can be more or less than our estimate.</p>
        <span className={styles.source}>Google Maps</span>
      </div>
      <ul>
        {businesses.map((b) => (
          <li key={b.id} className={`${styles.pro} ${styles.outside}`}>
            <div className={styles.face} aria-hidden>{b.name.charAt(0).toUpperCase()}</div>
            <div>
              <h3>{b.name}</h3>
              {b.rating != null && (
                <p className={styles.star}>
                  <Star aria-hidden /><b>{b.rating.toFixed(1)}</b> ({b.reviews.toLocaleString("en-US")} Google {b.reviews === 1 ? "review" : "reviews"})
                </p>
              )}
              <p>{b.distance_miles === null ? "Distance not listed" : milesAway(b.distance_miles)}</p>
              {b.reason && <p className={styles.why}>{b.reason}</p>}
            </div>
            <div className={styles.contact}>
              {b.phone && (
                <a href={`tel:${b.phone.replace(/[^\d+]/g, "")}`} aria-label={`Call ${b.name}, ${b.phone}`} className={`${styles.btn} ${styles.quiet}`}>
                  Call {b.phone}
                </a>
              )}
              {b.website && (
                <a href={b.website} target="_blank" rel="noreferrer" aria-label={`Website of ${b.name}`} className={styles.link}>Website</a>
              )}
              {b.maps_url && !(b.phone && b.website) && (
                <a href={b.maps_url} target="_blank" rel="noreferrer" aria-label={`${b.name} on Google Maps`} className={styles.link}>On Google Maps</a>
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
};
