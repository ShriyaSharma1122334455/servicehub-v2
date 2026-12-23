import styles from "../pages/Screens.module.css";
import { STEP_OF, STEPS } from "../lib/visits";

/** Requested → Accepted → On the way → Working → Done. */
export const VisitTrack = ({ status }: { status: string }) => {
  const step = STEP_OF[status] ?? 0;
  return (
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
  );
};
