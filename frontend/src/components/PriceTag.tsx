import styles from "../pages/Screens.module.css";

// The price tag from the logo, hanging on a string from the top of a photo.
// The parent needs `position: relative`.
export const PriceTag = ({ above, price, below }: { above: string; price: string; below: string }) => (
  <div className={styles.hang}>
    <div className={styles.tag}>
      <svg viewBox="0 0 270 230" preserveAspectRatio="none" aria-hidden="true">
        <path d="M135 14 256 92V216H14V92Z" fill="#ffd55a" stroke="#ffd55a" strokeWidth="24" strokeLinejoin="round" />
        <circle cx="135" cy="32" r="9" fill="#3b1238" />
      </svg>
      <span>{above}</span>
      {/* Long prices ("$1,200–$2,400") get smaller letters so they fit. */}
      <b className={price.length > 9 ? styles.long : undefined}>{price}</b>
      <span>{below}</span>
    </div>
  </div>
);
