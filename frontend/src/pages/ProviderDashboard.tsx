import { useCallback, useEffect, useState, type FC } from "react";
import { Circle, CircleCheck } from "lucide-react";
import type { User, Provider } from "../../types";
import workbench from "../assets/landing/workbench.jpg";
import { OnMyWayButton } from "../components/OnMyWayButton";
import { JobCalendar } from "../components/JobCalendar";
import fetchApi from "../lib/api";
import { formatCents, formatDuration } from "../lib/catalog";
import { useLiveEvents } from "../lib/liveEvents";
import { addDays, dateKey, loadOverview, type Job, type ProviderOverview } from "../lib/providerJobs";
import { servicePhoto } from "../lib/servicePhotos";
import { useBookingPhoto } from "../lib/useBookingPhoto";
import { timeText, whenText } from "../lib/when";
import shared from "./Screens.module.css";
import { milesAway } from "../lib/zip";
import styles from "./ProviderDashboard.module.css";

/** The parts of GET /api/providers/me/setup used here. */
interface Setup {
  hours: { day_of_week: number }[];   // 1 = Monday … 7 = Sunday
  time_off: { starts_at: string; ends_at: string }[];
  checklist: { has_active_service: boolean; has_hours: boolean; has_area: boolean; bookable: boolean };
}

const HIDDEN = "****";
const money = (dollars: number) => formatCents(Math.round(dollars * 100));
const firstName = (name: string) => name.trim().split(/\s+/)[0];
const ACTIVE: Job["status"][] = ["confirmed", "on_the_way", "in_progress"];

const headline = (job: Job) => {
  const who = firstName(job.customer_name);
  if (job.status === "on_the_way") return `You’re on the way to ${who}`;
  if (job.status === "in_progress") return `Working at ${who}’s`;
  if (new Date(job.scheduled_at) < new Date()) return `Job due ${whenText(job.scheduled_at)}`;
  return `Next job ${whenText(job.scheduled_at)}`;
};

/** The one thing to do next on a job, or null when it isn't time yet. */
const nextStep = (job: Job) => {
  if (job.status === "in_progress") return { action: "complete", label: "Mark as done" };
  if (job.status === "on_the_way") return { action: "start", label: "Start job" };
  // Only on the day: the customer is told the moment it's tapped.
  if (dateKey(new Date(job.scheduled_at)) <= dateKey(new Date())) return { action: "on-the-way", label: "I’m on my way" };
  return null;
};

const JobPhoto: FC<{ job: Job; caption?: boolean }> = ({ job, caption }) => {
  const own = useBookingPhoto(job.id, job.has_photo);
  const stock = servicePhoto(job.service_slug, job.category_slug);
  const who = firstName(job.customer_name);
  return (
    <>
      <img
        src={own ?? stock.src}
        alt={own ? `${who}’s photo of the problem` : ""}
        style={own ? undefined : { objectPosition: stock.focus }}
      />
      {caption && own && <small>{who}’s photo</small>}
    </>
  );
};

const Earnings: FC<{ data: ProviderOverview }> = ({ data }) => {
  // Hidden every time: the phone is often in a customer's kitchen.
  const [shown, setShown] = useState(false);
  const { stats, provider } = data;
  return (
    <section className={`${styles.side} ${styles.money}`} aria-label="Your earnings">
      <div className={styles.moneyTop}>
        <span>Earned so far</span>
        <button type="button" onClick={() => setShown((v) => !v)} aria-label={shown ? "Hide earnings" : "Show earnings"}>
          {shown ? "Hide" : "Show"}
        </button>
      </div>
      <div className={styles.total}>{shown ? money(stats.total_earnings) : <span aria-label="Hidden">{HIDDEN}</span>}</div>
      <dl>
        <div><dt>This week</dt><dd>{shown ? money(stats.week_earnings) : <span aria-label="Hidden">{HIDDEN}</span>}</dd></div>
        <div><dt>Jobs done</dt><dd>{stats.completed}</dd></div>
        <div><dt>Rating</dt><dd>{provider.rating_avg == null ? "New" : provider.rating_avg.toFixed(1)}</dd></div>
      </dl>
    </section>
  );
};

interface ProviderDashboardProps {
  user: User | Provider | null;
  onNavigate: (path: string) => void;
}

export const ProviderDashboard: FC<ProviderDashboardProps> = ({ user, onNavigate }) => {
  const isProvider = String(user?.role).toLowerCase() === "provider";
  const [data, setData] = useState<ProviderOverview | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState<{ about: "job" | "request"; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [refresh, setRefresh] = useState(0);

  const load = useCallback(async () => {
    const today = new Date();
    try {
      const [overview, mine] = await Promise.all([
        loadOverview(today, addDays(today, 6), ACTIVE),
        fetchApi<Setup>("/providers/me/setup"),
      ]);
      setData(overview);
      if (mine.success && mine.data) setSetup(mine.data);
      setRefresh((n) => n + 1);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    if (!isProvider) return;
    const first = setTimeout(() => void load(), 0);
    return () => clearTimeout(first);
  }, [isProvider, load]);

  // Live: a new request, or a customer cancels.
  useLiveEvents((e) => {
    if (isProvider && (e.type === "booking" || e.type === "resync")) void load();
  });

  const act = async (job: Job, action: string, done: string, body: object = {}) => {
    setBusy(job.id);
    setProblem(null);
    setNotice(null);
    const res = await fetchApi(`/bookings/${job.id}/${action}`, { method: "PUT", body: JSON.stringify(body) });
    if (res.success) setNotice({ about: job.status === "pending" ? "request" : "job", text: done });
    else setProblem({ id: job.id, text: res.error ?? "That didn’t work. Please try again." });
    await load();
    setBusy(null);
  };

  if (!isProvider) {
    return (
      <div className={shared.page}>
        <div className={shared.message}>
          <h2>This page is for pros</h2>
          <p>Log in with a provider account to see your jobs.</p>
          <button type="button" onClick={() => onNavigate("/login")} className={`${shared.btn} ${shared.plum}`}>Log in</button>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className={shared.page}>
        {failed ? (
          <div role="alert" className={shared.message}>
            <h2>We couldn’t load your jobs</h2>
            <p>Check your connection, then try again.</p>
            <button type="button" onClick={() => void load()} className={`${shared.btn} ${shared.plum}`}>Try again</button>
          </div>
        ) : (
          <div role="status" aria-label="Loading your jobs" className={shared.loading} />
        )}
      </div>
    );
  }

  const now = new Date();
  const jobs = data.breakdown.confirmed;
  // A job under way comes first, whatever the clock says.
  const next = jobs.find((j) => j.status !== "confirmed") ?? jobs[0];
  const requests = data.breakdown.pending.filter((j) => new Date(j.scheduled_at) > now);
  const byDay = new Map(data.calendar.map((day) => [day.date, day.items]));

  const emptyDay = (day: Date) => {
    if (!setup?.checklist.has_hours) return "Free";
    const end = addDays(day, 1);
    const off = setup.time_off.some((t) => new Date(t.starts_at) <= day && new Date(t.ends_at) >= end);
    const works = setup.hours.some((h) => h.day_of_week === (day.getDay() || 7));
    return works && !off ? "Free" : "Day off";
  };

  const renderNext = (job: Job) => {
    const step = nextStep(job);
    const who = firstName(job.customer_name);
    const said = {
      start: `Started. ${who} can see you’re working on it.`,
      complete: `Done. ${job.service_name} is added to your earnings.`,
    };
    return (
      <section className={styles.job} aria-label="Your next job">
        <div className={styles.jobText}>
          <h1 aria-live="polite">{headline(job)}</h1>
          <p>
            <b>{job.service_name}</b> for {job.customer_name}<br />
            {job.address}<br />
            Your price: <b>{money(job.total_price)}</b>
          </p>
          {problem?.id === job.id && <p role="alert"><b>{problem.text}</b></p>}
          <div className={styles.jobActs}>
            {step?.action === "on-the-way" ? (
              <OnMyWayButton
                bookingId={job.id}
                customer={who}
                disabled={busy !== null}
                onGo={(eta) => void act(
                  job,
                  step.action,
                  eta ? `We’ve told ${who} you’ll be there in about ${eta} minutes.` : `We’ve told ${who} you’re on the way.`,
                  { eta_minutes: eta },
                )}
                className={`${shared.btn} ${shared.butter}`}
              >
                {step.label}
              </OnMyWayButton>
            ) : step ? (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void act(job, step.action, said[step.action as keyof typeof said])}
                className={`${shared.btn} ${shared.butter}`}
              >
                {step.label}
              </button>
            ) : (
              <button type="button" onClick={() => onNavigate("/my-bookings")} className={`${shared.btn} ${shared.butter}`}>
                See job details
              </button>
            )}
            {job.status !== "in_progress" && job.address && (
              <a
                href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(job.address)}`}
                target="_blank"
                rel="noreferrer"
                className={`${shared.btn} ${shared.ghost}`}
              >
                Open in Maps
              </a>
            )}
          </div>
        </div>
        <div className={styles.jobPhoto}><JobPhoto key={job.id} job={job} caption /></div>
      </section>
    );
  };

  const renderNoJob = () => (
    <section className={styles.job} aria-label="Your next job">
      <div className={styles.jobText}>
        <h1>No jobs booked yet</h1>
        <p>
          {requests.length > 0
            ? "Accept a request below and it shows up here."
            : "New requests show up here the moment a customer books you."}
        </p>
        <div className={styles.jobActs}>
          <button type="button" onClick={() => onNavigate("/my-business")} className={`${shared.btn} ${shared.butter}`}>
            Check my prices and hours
          </button>
        </div>
      </div>
      <div className={styles.jobPhoto}><img src={workbench} alt="" style={{ objectPosition: "58% 50%" }} /></div>
    </section>
  );

  return (
    <div className={shared.page}>
      <div role="status">
        {notice?.about === "job" && <p className={shared.notice} style={{ margin: "0 0 20px" }}>{notice.text}</p>}
      </div>
      {failed && <p role="alert" className={shared.error} style={{ margin: "0 0 20px" }}>We couldn’t refresh your jobs. This may be out of date.</p>}

      {setup && !setup.checklist.bookable && (
        <section className={styles.setup}>
          <div>
            <h2>Finish setup</h2>
            <p>Customers can’t book you until this is done.</p>
          </div>
          <ul>
            {[
              { done: setup.checklist.has_active_service, text: "Turn on a service and set its price" },
              { done: setup.checklist.has_hours, text: "Set the hours you work" },
              { done: setup.checklist.has_area, text: "Say where you work and how far you travel" },
            ].map((s) => (
              <li key={s.text} className={s.done ? styles.tick : undefined}>
                {s.done ? <CircleCheck aria-label="Done:" /> : <Circle aria-label="To do:" />}
                {s.text}
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => onNavigate("/my-business")} className={`${shared.btn} ${shared.plum}`}>Finish setup</button>
        </section>
      )}

      <div className={styles.day}>
        <Earnings data={data} />

        <div className={styles.main}>
          {next ? renderNext(next) : renderNoJob()}

          <section className={styles.requests}>
            <h2>
              {requests.length === 0 ? "No new requests" : `${requests.length} new ${requests.length === 1 ? "request" : "requests"}`}
            </h2>
            <div role="status">{notice?.about === "request" && <p className={shared.notice}>{notice.text}</p>}</div>
            {problem && problem.id !== next?.id && !requests.some((r) => r.id === problem.id) && (
              <p role="alert" className={shared.error}>{problem.text}</p>
            )}
            <ul>
              {requests.map((job) => (
                <li key={job.id} className={styles.request}>
                  <div className={styles.thumb}><JobPhoto job={job} /></div>
                  <div>
                    <h3>{job.service_name}</h3>
                    <p>
                      {new Date(job.scheduled_at).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })},{" "}
                      {timeText(job.scheduled_at)}, about {formatDuration(job.duration_minutes)}
                    </p>
                    <p>{firstName(job.customer_name)} in {job.area}{job.distance_miles != null && <>, {milesAway(job.distance_miles).toLowerCase()}</>}</p>
                    {job.notes && <p className={styles.words}>“{job.notes}”</p>}
                  </div>
                  <div className={styles.answer}>
                    <span className={styles.price}>{money(job.total_price)}</span>
                    <div className={styles.buttons}>
                      <button
                        type="button"
                        disabled={busy !== null}
                        aria-label={`Decline ${job.service_name} for ${job.customer_name}`}
                        onClick={() => void act(job, "reject", `Declined. We’ve told ${firstName(job.customer_name)}.`)}
                        className={`${shared.btn} ${shared.quiet}`}
                      >
                        Decline
                      </button>
                      <button
                        type="button"
                        disabled={busy !== null}
                        aria-label={`Accept ${job.service_name} for ${job.customer_name}`}
                        onClick={() => void act(job, "accept", `Accepted. ${firstName(job.customer_name)} knows you’re coming ${whenText(job.scheduled_at)}.`)}
                        className={`${shared.btn} ${shared.plum}`}
                      >
                        Accept
                      </button>
                    </div>
                  </div>
                  {problem?.id === job.id && <p role="alert" className={`${shared.error} ${styles.problem}`}>{problem.text}</p>}
                </li>
              ))}
            </ul>
            {requests.length > 0 && (
              <p className={shared.fine} style={{ marginTop: 16 }}>You’ll see the street address after you accept.</p>
            )}
            <button type="button" onClick={() => onNavigate("/my-bookings")} className={shared.link}>See all bookings</button>
          </section>
        </div>

        <section className={`${styles.side} ${styles.next}`}>
          <h2>Next 7 days</h2>
          <ul className={styles.week}>
            {Array.from({ length: 7 }, (_, i) => addDays(now, i)).map((day, i) => {
              const items = byDay.get(dateKey(day)) ?? [];
              return (
                <li key={dateKey(day)} className={i === 0 ? styles.today : undefined}>
                  <b>{i === 0 ? "Today" : day.toLocaleDateString("en-US", { weekday: "short", day: "numeric" })}</b>
                  {items.length === 0 ? <span className={styles.free}>{emptyDay(day)}</span> : (
                    <span>
                      {items.map((job) => <div key={job.id}>{timeText(job.scheduled_at)}, {job.service_name}</div>)}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          <button
            type="button"
            aria-expanded={calendarOpen}
            onClick={() => setCalendarOpen((v) => !v)}
            className={shared.link}
          >
            {calendarOpen ? "Close calendar" : "Open full calendar"}
          </button>
        </section>
      </div>

      {calendarOpen && <JobCalendar refresh={refresh} />}
    </div>
  );
};
