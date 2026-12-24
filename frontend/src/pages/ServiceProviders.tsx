import { useCallback, useEffect, useRef, useState, type FC } from "react";
import { Star } from "lucide-react";
import type { User } from "../../types";
import { BookingModal } from "../components/BookingModal";
import { NearbyBusinesses } from "../components/NearbyBusinesses";
import { ZipForm } from "../components/ZipForm";
import { formatDuration, formatPrice, toCatalogService, type CatalogService } from "../lib/catalog";
import { servicePhoto } from "../lib/servicePhotos";
import { API_BASE } from "../lib/session";
import { whenText } from "../lib/when";
import { milesAway, saveZip, savedZip } from "../lib/zip";
import styles from "./Screens.module.css";

/** GET /api/providers/by-service/:id?zip= */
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
  distance_miles: number;
  is_demo: boolean;
}

interface Review {
  id: string;
  rating: number;
  comment: string | null;
  created_at: string;
  reviewer: { full_name: string } | null;
}

/** What to call the other businesses. No entry: no list of them. */
const TRADES: Record<string, string> = {
  plumbing: "plumbers",
  electrical: "electricians",
  cleaning: "cleaners",
  "pest-control": "pest control",
};

interface ServiceProvidersProps {
  serviceId: string;
  onNavigate: (path: string) => void;
  user?: User | null;
}

const getJson = (path: string) => fetch(`${API_BASE}/api/${path}`).then((r) => r.json());

/** Who does one kind of job near a ZIP code, with their own price and next free time. */
export const ServiceProviders: FC<ServiceProvidersProps> = ({ serviceId, onNavigate, user = null }) => {
  const [service, setService] = useState<CatalogService | null>(null);
  const [pros, setPros] = useState<Pro[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "missing" | "failed">("loading");
  const [booking, setBooking] = useState<Pro | null>(null);
  const [zip, setZip] = useState(savedZip);
  const [changingZip, setChangingZip] = useState(false);
  const [zipProblem, setZipProblem] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  const [tryZip, setTryZip] = useState<string | null>(null);   // the closest ZIP with someone

  const [list, setList] = useState<"ours" | "others">("ours");
  const [othersFor, setOthersFor] = useState<string | null>(null);   // the ZIP whose other businesses we asked for

  // Counts loads, so a slow answer for the previous ZIP can't replace a newer one.
  const latest = useRef(0);
  const load = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const [found, offers] = await Promise.all([
        getJson(`services/${serviceId}`),
        zip ? getJson(`providers/by-service/${serviceId}?zip=${zip}`) : null,
      ]);
      if (mine !== latest.current) return;
      if (!found.success) return setState("missing");
      const badZip = offers?.code === "ZIP_UNKNOWN" || offers?.code === "ZIP_INVALID";
      if (offers && !offers.success && !badZip) return setState("failed");
      setService(toCatalogService(found.data));
      setZipProblem(badZip ? offers.error : null);
      if (!offers || badZip) {
        setPros([]);
        return setState("ready");
      }
      setChangingZip(false);
      setTotal(offers.total);
      setTryZip(offers.try_zip ?? null);
      // Real pros before demo ones, then best rated first. The API sends them cheapest first, which settles ties.
      setPros([...(offers.data as Pro[])].sort((a, b) => Number(a.is_demo) - Number(b.is_demo) || (b.rating_avg ?? 0) - (a.rating_avg ?? 0)));
      setState("ready");
    } catch {
      if (mine === latest.current) setState("failed");
    }
    // The page works without reviews, so a problem here stays quiet.
    getJson(`reviews/service/${serviceId}?limit=4`)
      .then((r) => setReviews(((r.data?.reviews ?? []) as Review[]).filter((review) => review.comment)))
      .catch(() => {});
  }, [serviceId, zip]);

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
  const chooseZip = (next: string) => {
    saveZip(next);
    setZipProblem(null);
    // The same ZIP again: nothing to load, just close the form.
    if (next === zip) setChangingZip(false);
    else setZip(next);
    if (list === "others") setOthersFor(next);
  };
  const trade = TRADES[service.category?.slug ?? ""];
  const showOthers = () => {
    setList("others");
    setOthersFor(zip);
  };

  // Our own pros: the list, or what to do when nobody travels there.
  const renderOurs = () => pros.length === 0 ? (
    <div className={`${styles.message} ${styles.ask}`}>
      <h2>{tryZip ? `We’re not in ${zip} yet` : "No pros for this yet"}</h2>
      <p>
        {tryZip
          ? `No pro travels there for ${service.name.toLowerCase()} right now. The closest one is around ${tryZip}.`
          : `Nobody offers ${service.name.toLowerCase()} right now.`}
        {trade && ` You can also see other ${trade} near you, from Google Maps.`}
      </p>
      <div className={styles.acts}>
        {trade && <button type="button" className={`${styles.btn} ${styles.plum}`} onClick={showOthers}>See others nearby</button>}
        {tryZip
          ? <button type="button" className={styles.link} onClick={() => chooseZip(tryZip)}>See pros near {tryZip}</button>
          : <button type="button" className={styles.link} onClick={() => onNavigate("/browse-services")}>See all services</button>}
      </div>
    </div>
  ) : (
    <>
      <p className={styles.know}>These are their own prices for this job. Pick a time to book, and follow the visit here.</p>
      {pros.some((p) => p.is_demo) && (
        <p className={styles.fine}>Profiles marked (demo) are samples to try ServiceHub with. Nobody will come to your home.</p>
      )}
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
              <p>{milesAway(pro.distance_miles)}</p>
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
    </>
  );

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

      {!zip || zipProblem ? (
        <div className={styles.ask}>
          <ZipForm label="Where do you need help?" button="See pros near me" problem={zipProblem} onZip={chooseZip} />
          <p className={styles.fine} style={{ marginTop: 14 }}>We’ll show the pros who come to you, with their own prices.</p>
        </div>
      ) : (
        <section className={styles.pros}>
          <div className={styles.near}>
            <h2>Who can help near {zip}</h2>
            <button type="button" className={styles.link} aria-expanded={changingZip} onClick={() => setChangingZip((v) => !v)}>
              {changingZip ? "Keep this ZIP" : "Change ZIP"}
            </button>
          </div>
          {changingZip && <ZipForm key={zip} label="Where do you need help?" button="Look here" onZip={chooseZip} />}
          {trade && (
            <div role="group" aria-label="Which list to show" className={styles.seg}>
              <button type="button" aria-pressed={list === "ours"} onClick={() => setList("ours")}>
                Book on ServiceHub
                <small>{total === 1 ? "1 pro" : `${total} pros`}</small>
              </button>
              <button type="button" aria-pressed={list === "others"} onClick={showOthers}>
                Other {trade} nearby
                <small>From Google Maps</small>
              </button>
            </div>
          )}
          {/* Stays on the page while hidden: opening it again must not search again. */}
          {trade && othersFor === zip && (
            <div hidden={list !== "others"}>
              <NearbyBusinesses key={zip} serviceId={serviceId} zip={zip} trade={trade} />
            </div>
          )}
          {list === "ours" && renderOurs()}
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
