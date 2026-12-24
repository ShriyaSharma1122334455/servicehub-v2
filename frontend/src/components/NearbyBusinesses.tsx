import { useEffect, useRef, useState, type FC } from "react";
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

/**
 * Google's embedded map: free, without a limit. Visitors can see this key, so
 * it's a different one from the server's, and only works on our own site.
 */
const MAP_KEY = import.meta.env.VITE_GOOGLE_MAPS_KEY?.trim();
const AREA_ZOOM = 11;   // a city and its suburbs
const mapUrl = (mode: "search" | "place", q: string) =>
  `https://www.google.com/maps/embed/v1/${mode}?${new URLSearchParams({ key: MAP_KEY ?? "", q })}`;
// Without a centre Google picks one itself, sometimes far from the ZIP.
const around = (c: Center | null) => (c ? `&center=${c.latitude},${c.longitude}&zoom=${AREA_ZOOM}` : "");

interface Center { latitude: number; longitude: number }
type State = "loading" | "ready" | "limit" | "failed";

/**
 * Real businesses from Google Maps that aren't on ServiceHub: a map, and below
 * it the list, best match first. The map doesn't need the list, so it still
 * helps when today's searches are used up.
 * Every time this mounts it costs one of the day's searches, so the page mounts
 * it when someone opens the list and then keeps it.
 */
export const NearbyBusinesses: FC<Props> = ({ serviceId, zip, trade }) => {
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [center, setCenter] = useState<Center | null>(null);   // where the ZIP is
  const [state, setState] = useState<State>("loading");
  const [onMap, setOnMap] = useState<Business | null>(null);   // null: all of them
  const map = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let gone = false;
    // The timer keeps React's double mount in development from searching twice.
    const first = setTimeout(async () => {
      try {
        const answer = await fetch(`${API_BASE}/api/nearby/${serviceId}?zip=${zip}`).then((r) => r.json());
        if (gone) return;
        if (answer.success) setBusinesses(answer.data);
        setCenter(answer.center ?? null);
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

  const everyone = `${trade} near ${zip}`;
  const showOnMap = (b: Business | null) => {
    setOnMap(b);
    map.current?.scrollIntoView({ block: "center" });
  };

  const renderList = () => {
    if (state === "loading") return <div role="status" aria-label={`Looking for ${trade} nearby`} className={styles.loading} />;

    if (state !== "ready" || businesses.length === 0) {
      return (
        <div role="status" className={styles.message}>
          <h2>
            {state === "limit" ? "That’s all for today"
              : state === "failed" ? "We can’t show this list right now"
              : `No ${trade} found near ${zip}`}
          </h2>
          <p>
            {state === "limit" && "We can only look up a few lists a day, and today’s are used up. "}
            {MAP_KEY ? "You can still find them on the map." : "You can still search on Google Maps yourself."}
          </p>
          {!MAP_KEY && (
            <a
              href={`https://www.google.com/maps/search/?${new URLSearchParams({ api: "1", query: everyone })}`}
              target="_blank"
              rel="noreferrer"
              className={`${styles.btn} ${styles.plum}`}
            >
              Search on Google Maps
            </a>
          )}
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
                <p>{b.distance_miles === null ? "No address on Google. Ask if they come to your ZIP." : milesAway(b.distance_miles)}</p>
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
                {MAP_KEY && (
                  <button type="button" aria-label={`Show ${b.name} on the map`} className={styles.link} onClick={() => showOnMap(b)}>Show on map</button>
                )}
                {!MAP_KEY && b.maps_url && !(b.phone && b.website) && (
                  <a href={b.maps_url} target="_blank" rel="noreferrer" aria-label={`${b.name} on Google Maps`} className={styles.link}>On Google Maps</a>
                )}
              </div>
            </li>
          ))}
        </ul>
      </>
    );
  };

  return (
    <>
      {MAP_KEY && (
        <div ref={map} className={styles.map}>
          {/* Waits for the answer, which says where the ZIP is.
              key: a new map instead of a new address in the old one, which would fill the Back button. */}
          {state !== "loading" && <iframe
            key={onMap?.id ?? "all"}
            title={onMap ? `${onMap.name} on Google Maps` : `Google Maps: ${everyone}`}
            src={onMap ? mapUrl("place", `place_id:${onMap.id}`) : mapUrl("search", everyone) + around(center)}
            loading="lazy"
            referrerPolicy="strict-origin-when-cross-origin"
            allowFullScreen
          />}
          {onMap && <button type="button" className={`${styles.btn} ${styles.quiet}`} onClick={() => showOnMap(null)}>Show all {trade} on the map</button>}
        </div>
      )}
      {renderList()}
    </>
  );
};
