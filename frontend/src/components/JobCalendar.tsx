import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { addDays, dateKey, loadOverview, type Job } from "../lib/providerJobs";
import { timeText } from "../lib/when";
import shared from "../pages/Screens.module.css";
import styles from "../pages/ProviderDashboard.module.css";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const LABEL: Partial<Record<Job["status"], string>> = {
  pending: "Waiting for you", confirmed: "Accepted", on_the_way: "On the way", in_progress: "Working", completed: "Done",
};

/** A month of jobs. Tap a day to see what's on it. */
export const JobCalendar = ({ refresh }: { refresh: number }) => {
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [picked, setPicked] = useState(() => dateKey(new Date()));
  const [days, setDays] = useState<Map<string, Job[]>>(new Map());
  const [failed, setFailed] = useState(false);

  // Whole weeks, Monday first, that cover the month.
  const first = addDays(month, -((month.getDay() + 6) % 7));
  const last = new Date(month.getFullYear(), month.getMonth() + 1, 0);
  const cells: Date[] = [];
  for (let d = first; d <= last || cells.length % 7 !== 0; d = addDays(d, 1)) cells.push(d);

  useEffect(() => {
    let current = true;   // an older month's answer must not replace a newer one
    const from = addDays(month, -6);
    const to = addDays(month, 41);
    loadOverview(from, to, ["pending", "confirmed", "on_the_way", "in_progress", "completed"])
      .then((data) => {
        if (!current) return;
        setDays(new Map(data.calendar.map((day) => [day.date, day.items])));
        setFailed(false);
      })
      .catch(() => current && setFailed(true));
    return () => { current = false; };
  }, [month, refresh]);

  const move = (by: number) => {
    const next = new Date(month.getFullYear(), month.getMonth() + by, 1);
    setMonth(next);
    setPicked(dateKey(next));
  };
  const today = dateKey(new Date());
  const onDay = days.get(picked) ?? [];
  const pickedDate = new Date(`${picked}T12:00:00`);

  return (
    <section className={styles.calendar} aria-label="Calendar">
      <div className={styles.calendarTop}>
        <h2>{month.toLocaleDateString("en-US", { month: "long", year: "numeric" })}</h2>
        <button type="button" aria-label="Previous month" onClick={() => move(-1)} className={shared.close}><ChevronLeft /></button>
        <button type="button" aria-label="Next month" onClick={() => move(1)} className={shared.close}><ChevronRight /></button>
      </div>
      {failed && <p role="alert" className={shared.error}>We couldn’t load this month. Try again in a moment.</p>}
      <div className={styles.month}>
        {WEEKDAYS.map((d) => <span key={d} className={styles.weekday} aria-hidden>{d}</span>)}
        {cells.map((d) => {
          const key = dateKey(d);
          const jobs = days.get(key) ?? [];
          return (
            <button
              key={key}
              type="button"
              aria-pressed={key === picked}
              aria-current={key === today ? "date" : undefined}
              aria-label={`${d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}, ${jobs.length} ${jobs.length === 1 ? "job" : "jobs"}`}
              onClick={() => setPicked(key)}
              className={`${styles.cell} ${d.getMonth() === month.getMonth() ? "" : styles.outside}`}
            >
              {d.getDate()}
              {jobs.length > 0 && <i>{jobs.length}</i>}
            </button>
          );
        })}
      </div>
      <h3>{pickedDate.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</h3>
      {onDay.length === 0 ? <p className={shared.fine}>Nothing booked.</p> : (
        <ul className={styles.week}>
          {onDay.map((job) => (
            <li key={job.id}>
              <b>{timeText(job.scheduled_at)}</b>
              <span>{job.service_name} for {job.customer_name}<br /><small>{LABEL[job.status]}</small></span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
