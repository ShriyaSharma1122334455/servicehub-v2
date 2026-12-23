import { useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import styles from "../pages/Screens.module.css";

interface OnMyWayButtonProps {
  bookingId: string;
  customer: string;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
  /** Minutes until arrival, or undefined when the pro isn't sure. */
  onGo: (etaMinutes?: 10 | 20 | 30) => void;
}

/** "I'm on my way", then one tap for how long it takes. */
export const OnMyWayButton = ({ bookingId, customer, disabled, className, children, onGo }: OnMyWayButtonProps) => {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = `eta-${bookingId}`;
  const go = (eta?: 10 | 20 | 30) => {
    dialog.current?.close();
    onGo(eta);
  };

  return (
    <>
      <button type="button" disabled={disabled} className={className} onClick={() => dialog.current?.showModal()}>{children}</button>
      {/* Outside the card, so the card's own styles don't reach it. */}
      {createPortal(
        <dialog ref={dialog} className={styles.dialog} aria-labelledby={title}>
          <h2 id={title}>When will you be there?</h2>
          <p>We’ll tell {customer} right away.</p>
          <div className={styles.choices}>
            {([10, 20, 30] as const).map((min) => (
              <button key={min} type="button" className={`${styles.btn} ${styles.plum}`} onClick={() => go(min)}>In {min} minutes</button>
            ))}
            <button type="button" className={`${styles.btn} ${styles.quiet}`} onClick={() => go()}>On my way, not sure when</button>
            <button type="button" className={styles.link} onClick={() => dialog.current?.close()}>Not leaving yet</button>
          </div>
        </dialog>,
        document.body,
      )}
    </>
  );
};
