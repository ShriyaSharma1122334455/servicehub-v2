import { useCallback, useEffect, useState, type FC } from "react";
import type { User, Provider } from "../../types";
import workbench from "../assets/landing/workbench.jpg";
import { BookAgainButton } from "../components/BookAgainButton";
import { CancelBookingButton } from "../components/CancelBookingButton";
import { PriceTag } from "../components/PriceTag";
import { RateVisit } from "../components/RateVisit";
import { SnapCard } from "../components/SnapCard";
import { formatCents } from "../lib/catalog";
import { useLiveEvents } from "../lib/liveEvents";
import { setPendingPhoto } from "../lib/pendingPhoto";
import { servicePhoto } from "../lib/servicePhotos";
import { API_BASE, authFetch } from "../lib/session";
import { timeText, whenText } from "../lib/when";
import styles from "./Screens.module.css";

/** A booking in GET /api/dashboard/customer. */
interface Visit {
  id: string;
  state: "pending" | "confirmed" | "on_the_way" | "in_progress" | "completed" | "cancelled" | "declined";
  date: string;
  serviceName: string;
  serviceSlug: string;
  categorySlug: string;
  providerId: string;
  providerName: string;
  providerPerson: string;
  price: number;
  address: string;
  reviewed: boolean;
}

const STEPS = ["Requested", "Accepted", "On the way", "Working", "Done"];
const STEP_OF: Partial<Record<Visit["state"], number>> = { pending: 0, confirmed: 1, on_the_way: 2, in_progress: 3 };

const money = (dollars: number) => formatCents(Math.round(dollars * 100));
const firstName = (name: string) => name.trim().split(/\s+/)[0];
const longDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "long", day: "numeric" });

const headline = (v: Visit) => {
  const pro = firstName(v.providerPerson);
  switch (v.state) {
    case "pending": return `Waiting for ${pro} to accept`;
    case "on_the_way": return `${pro} is on the way`;
    case "in_progress": return `${pro} is working on it`;
    default: return `${pro} is coming ${whenText(v.date)}`;
  }
};

async function loadVisits(status: "upcoming" | "completed"): Promise<Visit[]> {
  const res = await authFetch(`${API_BASE}/api/dashboard/customer?status=${status}`);
  const json = await res.json();
  if (!res.ok || !Array.isArray(json.bookings)) throw new Error(json.error);
  return json.bookings;
}

interface CustomerDashboardProps {
  user: User | Provider | null;
  onNavigate: (path: string) => void;
}

export const CustomerDashboard: FC<CustomerDashboardProps> = ({ user, onNavigate }) => {
  const [upcoming, setUpcoming] = useState<Visit[] | null>(null);
  const [completed, setCompleted] = useState<Visit[]>([]);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [rated, setRated] = useState(false);

  const load = useCallback(async () => {
    try {
      const [next, done] = await Promise.all([loadVisits("upcoming"), loadVisits("completed")]);
      setUpcoming(next);
      setCompleted(done);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    return () => clearTimeout(first);
  }, [load]);

  // Live: a pro accepts, heads over, starts or finishes.
  useLiveEvents((e) => {
    if (e.type === "booking" || e.type === "resync") void load();
  });

  const checkPhoto = (photo: File) => {
    setPendingPhoto(photo);
    onNavigate("/visual-damage");
  };

  if (!upcoming) {
    return (
      <div className={styles.page}>
        {failed ? (
          <div role="alert" className={styles.notice}>
            <b>We couldn’t load your visits.</b> Check your connection, then try again.
            <div className={styles.acts}>
              <button type="button" onClick={() => void load()} className={`${styles.btn} ${styles.plum}`}>Try again</button>
            </div>
          </div>
        ) : (
          <div role="status" aria-label="Loading your visits" className={styles.loading} />
        )}
      </div>
    );
  }

  // Someone on their way or at work comes first, whatever the clock says.
  const next = upcoming.find((v) => v.state === "on_the_way" || v.state === "in_progress") ?? upcoming[0];
  const later = upcoming.filter((v) => v !== next);
  const toRate = completed.find((v) => !v.reviewed);
  // Each pro and service once, newest first: the jobs worth repeating.
  const repeat = completed
    .filter((v, i, all) => all.findIndex((o) => o.providerId === v.providerId && o.serviceSlug === v.serviceSlug) === i)
    .slice(0, 3);

  const renderNext = (v: Visit) => {
    const photo = servicePhoto(v.serviceSlug, v.categorySlug);
    const step = STEP_OF[v.state] ?? 0;
    const when = v.state === "confirmed" ? "" : `, ${whenText(v.date)}`;
    return (
      <section className={styles.visit} aria-label="Your next visit">
        <div className={styles.visitText}>
          <h1 aria-live="polite">{headline(v)}</h1>
          <p className={styles.sub}>{v.serviceName}{when}<br />{v.address}</p>
          <ol className={styles.track} aria-label="Progress">
            {STEPS.map((label, i) => (
              <li
                key={label}
                className={i < step ? styles.done : i === step ? styles.now : undefined}
                aria-current={i === step ? "step" : undefined}
              >
                {label}
              </li>
            ))}
          </ol>
          <div className={styles.acts}>
            <button
              type="button"
              onClick={() => onNavigate(`/booking-confirmation/${v.id}`)}
              className={`${styles.btn} ${styles.butter}`}
            >
              {step >= 2 ? "Follow the visit" : "See visit details"}
            </button>
            {step < 2 && (
              <CancelBookingButton
                bookingId={v.id}
                summary={`${v.serviceName} with ${v.providerName}, ${whenText(v.date)}`}
                className={`${styles.btn} ${styles.ghost}`}
                onCancelled={() => {
                  setNotice(`Your ${v.serviceName.toLowerCase()} is cancelled. We’ve told ${v.providerName}.`);
                  void load();
                }}
              />
            )}
          </div>
        </div>
        <div className={styles.visitPhoto}>
          <img src={photo.src} alt="" style={{ objectPosition: photo.focus }} />
          <PriceTag above="Estimate" price={money(v.price)} below="pay when done" />
        </div>
      </section>
    );
  };

  const renderEmpty = () => (
    <section className={styles.empty}>
      <h1>Hi {firstName(user?.name ?? "there")}, what needs fixing?</h1>
      <SnapCard
        large
        title="Snap it, see the price"
        text="Take a photo of what’s broken. The answer takes about 10 seconds."
        onPhoto={checkPhoto}
      />
      <button type="button" className={styles.browse} onClick={() => onNavigate("/browse-services")}>
        <img src={workbench} alt="" style={{ objectPosition: "58% 50%" }} />
        <span><b>Pick a service</b>Plumbing, electrical, cleaning and pest control.</span>
      </button>
    </section>
  );

  return (
    <div className={styles.page}>
      <div role="status">{notice && <p className={styles.notice} style={{ margin: "0 0 20px" }}>{notice}</p>}</div>
      {failed && <p role="alert" className={styles.error} style={{ margin: "0 0 20px" }}>We couldn’t refresh your visits. This may be out of date.</p>}

      {next ? renderNext(next) : renderEmpty()}

      {next && (
        <div className={styles.two}>
          <section>
            <h2>After that</h2>
            {later.length === 0 && <p className={styles.fine} style={{ marginTop: 12 }}>Nothing else booked.</p>}
            <ul className={styles.rows}>
              {later.map((v) => (
                <li key={v.id}>
                  <button type="button" className={styles.row} onClick={() => onNavigate(`/booking-confirmation/${v.id}`)}>
                    <span className={styles.day}>
                      {new Date(v.date).toLocaleDateString("en-US", { month: "short" })}
                      <b>{new Date(v.date).getDate()}</b>
                    </span>
                    <span>
                      <strong>{v.serviceName}</strong>
                      <small>
                        {new Date(v.date).toLocaleDateString("en-US", { weekday: "long" })} at {timeText(v.date)}, {v.providerName}
                      </small>
                    </span>
                    <span className={styles.end}>
                      {money(v.price)}
                      {v.state === "pending"
                        ? <span className={styles.wait}>Waiting for reply</span>
                        : <span className={styles.ok}>Accepted</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <button type="button" onClick={() => onNavigate("/browse-services")} className={styles.link}>
              Book something new
            </button>
          </section>
          <SnapCard title="Something else broken?" text="Take a photo and see what it should cost." onPhoto={checkPhoto} />
        </div>
      )}

      <div role="status">{rated && <p className={styles.notice} style={{ marginTop: 48 }}>Thanks, your review is posted.</p>}</div>
      {toRate && (
        <RateVisit
          key={toRate.id}
          bookingId={toRate.id}
          serviceName={toRate.serviceName}
          detail={`${toRate.providerName}, ${longDate(toRate.date)}`}
          onRated={() => {
            setRated(true);
            void load();
          }}
        />
      )}

      {repeat.length > 0 && (
        <section className={styles.past}>
          <h2>Book again</h2>
          <ul className={styles.cards}>
            {repeat.map((v) => {
              const photo = servicePhoto(v.serviceSlug, v.categorySlug);
              return (
                <li key={v.id}>
                  <div className={styles.cardPhoto}>
                    <img src={photo.src} alt="" loading="lazy" style={{ objectPosition: photo.focus }} />
                  </div>
                  <h3>{v.serviceName}</h3>
                  <p>{v.providerName}, {money(v.price)}</p>
                  <BookAgainButton
                    bookingId={v.id}
                    className={`${styles.btn} ${styles.quiet}`}
                    onBooked={(id) => onNavigate(`/booking-confirmation/${id}`)}
                  />
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
};
