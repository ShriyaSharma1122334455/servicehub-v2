import { useCallback, useEffect, useState, type FC } from "react";
import { AddToCalendar } from "../components/AddToCalendar";
import { BookAgainButton } from "../components/BookAgainButton";
import { BookingTimeline, type TimelineEntry } from "../components/BookingTimeline";
import { CancelBookingButton } from "../components/CancelBookingButton";
import { PriceTag } from "../components/PriceTag";
import { RateVisit } from "../components/RateVisit";
import { VisitTrack } from "../components/VisitTrack";
import { dollars, type JobDetail } from "../lib/jobDetails";
import { useLiveEvents } from "../lib/liveEvents";
import { servicePhoto } from "../lib/servicePhotos";
import { API_BASE, authFetch } from "../lib/session";
import { useBookingPhoto } from "../lib/useBookingPhoto";
import { firstName, visitHeadline } from "../lib/visits";
import { whenText } from "../lib/when";
import styles from "./Screens.module.css";

/** GET /api/bookings/:id */
interface Booking {
  id: string;
  status: string;
  scheduled_at: string;
  ends_at: string;
  arrives_at: string | null;
  total_price: number;
  notes: string | null;
  address: { line1: string | null; line2: string | null; city: string; state: string; postal_code: string };
  service: { id: number; name: string; slug: string; category_slug: string };
  provider: { id: string; business_name: string; full_name: string };
  timeline: TimelineEntry[] | null;
  job_details: JobDetail[] | null;
  review: { id: string } | null;
  assessment: { id: string } | null;
}

interface BookingConfirmationProps {
  bookingId: string;
  onNavigate: (path: string) => void;
}

/** One visit: shown right after booking, and followed live until it's done. */
export const BookingConfirmation: FC<BookingConfirmationProps> = ({ bookingId, onNavigate }) => {
  const [booking, setBooking] = useState<Booking | null>(null);
  const [problem, setProblem] = useState<"missing" | "failed" | null>(null);
  const [rated, setRated] = useState(false);
  const photo = useBookingPhoto(bookingId, !!booking?.assessment);

  const load = useCallback(async () => {
    try {
      const res = await authFetch(`${API_BASE}/api/bookings/${bookingId}`);
      if (res.status === 404 || res.status === 400) return setProblem("missing");
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error);
      setBooking(json.data);
      setProblem(null);
    } catch {
      setProblem("failed");
    }
  }, [bookingId]);

  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    return () => clearTimeout(first);
  }, [load]);

  // Live: the pro accepts, heads over, starts or finishes.
  useLiveEvents((e) => {
    if ((e.type === "booking" && e.booking_id === bookingId) || e.type === "resync") void load();
  });

  if (!booking) {
    return (
      <div className={styles.page}>
        {problem === null ? (
          <div role="status" aria-label="Loading your visit" className={styles.loading} />
        ) : (
          <div role="alert" className={styles.message}>
            <h2>{problem === "missing" ? "We can’t find this visit" : "We couldn’t load this visit"}</h2>
            <p>{problem === "missing" ? "The link may be wrong, or the visit belongs to another account." : "Check your connection, then try again."}</p>
            <div className={styles.acts}>
              {problem === "failed" && <button type="button" className={`${styles.btn} ${styles.plum}`} onClick={() => void load()}>Try again</button>}
              <button type="button" className={`${styles.btn} ${styles.quiet}`} onClick={() => onNavigate("/dashboard")}>See my visits</button>
            </div>
          </div>
        )}
      </div>
    );
  }

  const { status, service, provider, address } = booking;
  const pro = firstName(provider.full_name);
  const picture = servicePhoto(service.slug, service.category_slug);
  const when = whenText(booking.scheduled_at);
  const where = `${[address.line1, address.line2, address.city].filter(Boolean).join(", ")}, ${address.state} ${address.postal_code}`;
  const ended = status === "declined" || status === "cancelled";
  const canCancel = status === "pending" || status === "confirmed";
  const note: Record<string, string> = {
    pending: `We’ve sent your request. This page updates by itself when ${pro} answers.`,
    confirmed: "We’ll remind you here before they come.",
    on_the_way: "They’re heading to you now.",
    in_progress: "You’ll see it here when the job is finished.",
    completed: "Pay your pro directly.",
    declined: "Nothing is booked, and you owe nothing.",
    cancelled: "You owe nothing.",
  };

  return (
    <div className={styles.page}>
      {problem && <p role="alert" className={styles.error} style={{ margin: "0 0 20px" }}>We couldn’t refresh this visit. It may be out of date.</p>}
      <section className={styles.visit} aria-label="Your visit">
        <div className={styles.visitText}>
          <h1 aria-live="polite">{visitHeadline(status, provider.full_name, booking.scheduled_at, booking.arrives_at)}</h1>
          <p className={styles.sub}>
            {service.name}{status === "confirmed" || status === "completed" ? "" : `, ${when}`}<br />{note[status]}
          </p>
          {!ended && <VisitTrack status={status} />}
          <div className={styles.acts}>
            {status === "declined" && (
              <button type="button" className={`${styles.btn} ${styles.butter}`} onClick={() => onNavigate(`/book/${service.id}`)}>Find another pro</button>
            )}
            {(status === "completed" || status === "cancelled") && (
              <BookAgainButton bookingId={booking.id} className={`${styles.btn} ${styles.butter}`} onBooked={(id) => onNavigate(`/booking-confirmation/${id}`)} />
            )}
            {status === "confirmed" && (
              <AddToCalendar
                event={{
                  id: booking.id,
                  title: `${service.name} with ${provider.business_name}`,
                  startsAt: booking.scheduled_at,
                  endsAt: booking.ends_at,
                  place: where,
                  details: `Follow the visit: ${window.location.href}`,
                }}
                className={`${styles.btn} ${styles.butter}`}
              />
            )}
            <button type="button" className={`${styles.btn} ${ended || status === "confirmed" || status === "completed" ? styles.ghost : styles.butter}`} onClick={() => onNavigate("/dashboard")}>
              See all my visits
            </button>
            {canCancel && (
              <CancelBookingButton
                bookingId={booking.id}
                summary={`${service.name} with ${provider.business_name}, ${when}`}
                className={`${styles.btn} ${styles.ghost}`}
                onCancelled={() => void load()}
              />
            )}
          </div>
        </div>
        <div className={styles.visitPhoto}>
          <img src={picture.src} alt="" style={{ objectPosition: picture.focus }} />
          {!ended && <PriceTag above="Estimate" price={dollars(Math.round(booking.total_price * 100))} below="pay when done" />}
        </div>
      </section>

      <div role="status">{rated && <p className={styles.notice} style={{ marginTop: 48 }}>Thanks, your review is posted.</p>}</div>
      {status === "completed" && !booking.review && !rated && (
        <RateVisit
          bookingId={booking.id}
          serviceName={service.name}
          detail={provider.business_name}
          onRated={() => { setRated(true); void load(); }}
        />
      )}

      <div className={styles.two}>
        <section>
          <h2>The details</h2>
          <dl className={styles.facts}>
            <div><dt>Pro</dt><dd>{provider.full_name}, {provider.business_name}</dd></div>
            <div>
              <dt>When</dt>
              <dd>{new Date(booking.scheduled_at).toLocaleString("en-US", { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" })}</dd>
            </div>
            <div><dt>Where</dt><dd>{where}</dd></div>
            {booking.job_details?.map((d) => <div key={d.key}><dt>{d.label}</dt><dd>{d.display}</dd></div>)}
            {booking.notes && <div><dt>Your notes</dt><dd style={{ whiteSpace: "pre-line" }}>{booking.notes}</dd></div>}
          </dl>
          {photo && <img src={photo} alt="Your photo of the problem" className={styles.sent} />}
        </section>
        {booking.timeline && (
          <section>
            <h2>So far</h2>
            <BookingTimeline timeline={booking.timeline} className={styles.facts} />
          </section>
        )}
      </div>
    </div>
  );
};
