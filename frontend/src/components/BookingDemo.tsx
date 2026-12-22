import React, { useState } from "react";
import { SAMPLE_JOBS } from "../lib/landingJobs";
import styles from "../pages/Home.module.css";

// The clickable "photo to fixed" walkthrough on the landing page. It runs on
// sample data and never calls the API.

const STEPS = ["Price", "Person", "Time", "Follow along"];
const TIMES = ["9:00", "10:30", "1:00", "2:30", "4:00", "5:30"];

/** Tomorrow and the three days after it, so the demo never shows a past date. */
const nextDays = () =>
  [1, 2, 3, 4].map((offset) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return {
      weekday: d.toLocaleDateString("en-US", { weekday: "short" }),
      date: d.getDate(),
    };
  });

interface Props {
  /** Index into SAMPLE_JOBS. Give the component key={jobIndex} so a new photo starts over. */
  jobIndex: number;
  onTryOwnPhoto: () => void;
}

export const BookingDemo: React.FC<Props> = ({ jobIndex, onTryOwnPhoto }) => {
  const [step, setStep] = useState(0);
  const [proIndex, setProIndex] = useState(0);
  const [dayIndex, setDayIndex] = useState(0);
  const [time, setTime] = useState(TIMES[1]);
  const [days] = useState(nextDays);

  const job = SAMPLE_JOBS[jobIndex];
  const pro = job.pros[proIndex];
  const firstName = pro.name.split(" ")[0];
  const day = days[dayIndex];

  const nextLabel = [
    "See who can fix it",
    `Choose a time with ${firstName}`,
    `Book ${day.weekday} at ${time}`,
    "Now try your own photo",
  ][step];

  return (
    <div className={styles.stage}>
      <div className={styles.shot}>
        <img src={job.photo} alt={`Sample photo: ${job.name.toLowerCase()}`} style={{ objectPosition: job.focus }} />
        <div className={`${styles.pin} ${styles.go}`} style={{ left: `${job.pin.x}%`, top: `${job.pin.y}%` }}>
          <svg aria-hidden="true">
            <path d="M0 0C6 40 30 34 62 86" />
          </svg>
          <i />
          <div className={styles.tag}>
            <b>{job.price}</b>
            {job.tag}
          </div>
        </div>
      </div>

      <div className={styles.panel}>
        <div className={styles.steps}>
          {STEPS.map((label, i) => (
            <button
              key={label}
              type="button"
              onClick={() => setStep(i)}
              className={i <= step ? styles.on : undefined}
              aria-current={i === step ? "step" : undefined}
            >
              {label}
            </button>
          ))}
        </div>

        <div className={styles.body} aria-live="polite">
          {step === 0 && (
            <>
              <h3>{job.heading}</h3>
              <p>{job.explanation}</p>
              <ul className={styles.facts}>
                <li><span>Get it fixed</span>{job.urgency}</li>
                <li><span>Service</span>{job.service}</li>
                <li><span>Usually takes</span>{job.duration}</li>
              </ul>
              <p className={styles.fine}>An estimate from one photo, not a quote. Your pro confirms on site.</p>
            </>
          )}

          {step === 1 && (
            <>
              <h3>Who’s coming over?</h3>
              <p>Their price for {job.service.toLowerCase()}, up front.</p>
              {job.pros.map((p, i) => (
                <button
                  key={p.name}
                  type="button"
                  className={styles.pick}
                  aria-pressed={i === proIndex}
                  onClick={() => setProIndex(i)}
                >
                  <img src={p.photo} alt="" style={{ objectPosition: p.focus }} />
                  <span>
                    <strong>{p.name}</strong>
                    <small>Next free {days[0].weekday} 9:00</small>
                  </span>
                  <em>{p.price}</em>
                </button>
              ))}
            </>
          )}

          {step === 2 && (
            <>
              <h3>When suits you?</h3>
              <p>You only see times {firstName} is free.</p>
              <div className={styles.days}>
                {days.map((d, i) => (
                  <button
                    key={d.date}
                    type="button"
                    className={styles.slot}
                    aria-pressed={i === dayIndex}
                    onClick={() => setDayIndex(i)}
                  >
                    {d.weekday}
                    <b>{d.date}</b>
                  </button>
                ))}
              </div>
              <div className={styles.times}>
                {TIMES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={styles.slot}
                    aria-pressed={t === time}
                    onClick={() => setTime(t)}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <h3>{firstName} is on the way</h3>
              <p>The page updates itself. No calling to ask “where are you?”</p>
              <ol className={styles.progress}>
                <li className={styles.done}>
                  <span>Booked<small>{day.weekday} {day.date} at {time}, {pro.price}</small></span>
                </li>
                <li className={styles.done}>
                  <span>Confirmed<small>{firstName} accepted the job</small></span>
                </li>
                <li className={styles.now}>
                  <span>On the way<small>You get a notification at every step</small></span>
                </li>
                <li className={styles.todo}>
                  <span>Fixed<small>Then leave a review</small></span>
                </li>
              </ol>
            </>
          )}
        </div>

        <button
          type="button"
          className={`${styles.btn} ${styles.plum} ${styles.next}`}
          onClick={() => (step < STEPS.length - 1 ? setStep(step + 1) : onTryOwnPhoto())}
        >
          {nextLabel}
        </button>
      </div>
    </div>
  );
};
