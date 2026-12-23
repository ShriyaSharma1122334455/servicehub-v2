import { useCallback, useEffect, useState, type FC } from "react";
import { Star } from "lucide-react";
import type { User } from "../../types";
import { BookingModal } from "../components/BookingModal";
import { formatDuration, formatPrice, toCatalogService, type CatalogService } from "../lib/catalog";
import { servicePhoto } from "../lib/servicePhotos";
import { API_BASE } from "../lib/session";
import { whenText } from "../lib/when";
import styles from "./Screens.module.css";

/** GET /api/providers/by-service/:id */
interface Pro {
  id: string;
  business_name: string;
  full_name: string;
  avatar_url: string | null;
  rating_avg: number | null;
  rating_count: number;
  price_cents: number;
  duration_minutes: number;
  custom_description: string | null;
  next_available: string | null;
}

interface Review {
  id: string;
  rating: number;
  comment: string | null;
  created_at: string;
  reviewer: { full_name: string } | null;
}

interface ServiceProvidersProps {
  serviceId: string;
  onNavigate: (path: string) => void;
  user?: User | null;
}

const getJson = (path: string) => fetch(`${API_BASE}/api/${path}`).then((r) => r.json());

/** Everyone who does one kind of job, with their own price and next free time. */
export const ServiceProviders: FC<ServiceProvidersProps> = ({ serviceId, onNavigate, user = null }) => {
  const [service, setService] = useState<CatalogService | null>(null);
  const [pros, setPros] = useState<Pro[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "missing" | "failed">("loading");
  const [booking, setBooking] = useState<Pro | null>(null);

  const load = useCallback(async () => {
    try {
      const [found, offers] = await Promise.all([getJson(`services/${serviceId}`), getJson(`providers/by-service/${serviceId}`)]);
      if (!found.success) return setState("missing");
      if (!offers.success) return setState("failed");
      setService(toCatalogService(found.data));
      // Best rated first. The API sends them cheapest first, which settles ties.
      setPros([...(offers.data as Pro[])].sort((a, b) => (b.rating_avg ?? 0) - (a.rating_avg ?? 0)));
      setState("ready");
    } catch {
      setState("failed");
    }
    // The page works without reviews, so a problem here stays quiet.
    getJson(`reviews/service/${serviceId}?limit=4`)
      .then((r) => setReviews(((r.data?.reviews ?? []) as Review[]).filter((review) => review.comment)))
      .catch(() => {});
  }, [serviceId]);

  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    return () => clearTimeout(first);
  }, [load]);

  if (!service || state !== "ready") {
    return (
      <div className={styles.page}>
        {state === "loading" ? (
          <div role="status" aria-label="Loading pros" className={styles.loading} />
        ) : (
          <div role="alert" className={styles.message}>
            <h2>{state === "missing" ? "We don’t have this service" : "We couldn’t load the pros"}</h2>
            <p>{state === "missing" ? "The link may be old. Here’s everything we do." : "Check your connection, then try again."}</p>
            <button
              type="button"
              className={`${styles.btn} ${styles.plum}`}
              onClick={() => (state === "missing" ? onNavigate("/browse-services") : void load())}
            >
              {state === "missing" ? "See all services" : "Try again"}
            </button>
          </div>
        )}
      </div>
    );
  }

  const photo = servicePhoto(service.slug, service.category?.slug ?? "");
  const isCustomer = String(user?.role).toLowerCase() === "customer";
  const total = Math.max(pros.length, service.providerCount);

  return (
    <div className={styles.page}>
      <button type="button" className={styles.link} onClick={() => onNavigate("/browse-services")}>All services</button>
      <section className={styles.offer}>
        <div>
          <h1 className={styles.title}>{service.name}</h1>
          <p className={styles.what}>{service.description}.</p>
        </div>
        <div><img src={photo.src} alt="" style={{ objectPosition: photo.focus }} /></div>
      </section>

      {pros.length === 0 ? (
        <div className={styles.message}>
          <h2>No pros for this yet</h2>
          <p>Nobody offers {service.name.toLowerCase()} right now. Have a look at what else we do.</p>
          <button type="button" className={`${styles.btn} ${styles.plum}`} onClick={() => onNavigate("/browse-services")}>See all services</button>
        </div>
      ) : (
        <section className={styles.pros}>
          <h2>{total === 1 ? "1 pro does this" : `${total} pros do this`}</h2>
          {total > pros.length && <p className={styles.fine}>Showing {pros.length}, best rated first.</p>}
          {user && !isCustomer && <p className={styles.fine}>To book, log in with a customer account.</p>}
          <ul>
            {pros.map((pro) => (
              <li key={pro.id} className={styles.pro}>
                <div className={styles.face} aria-hidden>
                  {pro.avatar_url ? <img src={pro.avatar_url} alt="" /> : pro.business_name.charAt(0).toUpperCase()}
                </div>
                <div>
                  <h3>{pro.business_name}</h3>
                  {pro.rating_count > 0 && pro.rating_avg != null ? (
                    <p className={styles.star}>
                      <Star aria-hidden /><b>{pro.rating_avg.toFixed(1)}</b> ({pro.rating_count} {pro.rating_count === 1 ? "review" : "reviews"})
                    </p>
                  ) : <p>No reviews yet</p>}
                  {pro.next_available
                    ? <p className={styles.free}>Free {whenText(pro.next_available)}</p>
                    : <p>Nothing free in the next 2 weeks</p>}
                  {pro.custom_description && <p className={styles.about}>{pro.custom_description}</p>}
                </div>
                <p className={styles.amount}>
                  {formatPrice(pro.price_cents, service.priceUnit)}
                  <small>about {formatDuration(pro.duration_minutes)}</small>
                </p>
                <div className={styles.choose}>
                  {(!user || isCustomer) && (
                    <button
                      type="button"
                      aria-label={user ? `Pick a time with ${pro.business_name}` : `Log in to book ${pro.business_name}`}
                      className={`${styles.btn} ${styles.plum}`}
                      onClick={() => (user ? setBooking(pro) : onNavigate("/login"))}
                    >
                      {user ? "Pick a time" : "Log in to book"}
                    </button>
                  )}
                  <button type="button" className={styles.link} aria-label={`About ${pro.business_name}`} onClick={() => onNavigate(`/profile/${pro.id}?type=provider`)}>
                    View profile
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {reviews.length > 0 && (
        <section className={styles.past}>
          <h2>What customers say</h2>
          <ul className={styles.said}>
            {reviews.map((r) => (
              <li key={r.id}>
                <p className={styles.star}><Star aria-hidden /><b>{r.rating} out of 5</b></p>
                <blockquote>{r.comment}</blockquote>
                <p className={styles.fine}>
                  {r.reviewer?.full_name ?? "A customer"}, {new Date(r.created_at).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {booking && (
        <BookingModal
          providerId={booking.id}
          providerName={booking.business_name}
          serviceId={String(service.id)}
          serviceName={service.name}
          servicePrice={booking.price_cents / 100}
          onClose={() => setBooking(null)}
          onSuccess={(id) => {
            setBooking(null);
            onNavigate(`/booking-confirmation/${id}`);
          }}
        />
      )}
    </div>
  );
};
