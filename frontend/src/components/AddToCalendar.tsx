import { useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { downloadIcs, googleCalendarUrl, type CalendarEvent } from "../lib/calendar";
import styles from "../pages/Screens.module.css";

interface AddToCalendarProps {
  event: CalendarEvent;
  className?: string;
  children?: ReactNode;
}

/** Puts an accepted visit in the person's own calendar. */
export const AddToCalendar = ({ event, className, children = "Add to calendar" }: AddToCalendarProps) => {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = () => dialog.current?.close();
  const title = `calendar-${event.id}`;

  return (
    <>
      <button type="button" className={className} onClick={() => dialog.current?.showModal()}>{children}</button>
      {/* Outside the card, so the card's own styles don't reach it. */}
      {createPortal(
        <dialog ref={dialog} className={styles.dialog} aria-labelledby={title}>
          <h2 id={title}>Add to your calendar</h2>
          <p>If the visit is cancelled later, remove it from your calendar too.</p>
          <div className={styles.choices}>
            <a className={`${styles.btn} ${styles.plum}`} href={googleCalendarUrl(event)} target="_blank" rel="noreferrer" onClick={close}>
              Google Calendar
            </a>
            <button type="button" className={`${styles.btn} ${styles.plum}`} onClick={() => { downloadIcs(event); close(); }}>
              Apple or Outlook
            </button>
            <button type="button" className={`${styles.btn} ${styles.quiet}`} onClick={close}>Not now</button>
          </div>
        </dialog>,
        document.body,
      )}
    </>
  );
};
