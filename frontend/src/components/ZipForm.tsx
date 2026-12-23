import { useId, useState, type FC, type FormEvent } from "react";
import { isZip, savedZip, saveZip } from "../lib/zip";
import styles from "../pages/Screens.module.css";

interface ZipFormProps {
  label: string;
  button: string;
  /** A problem the server found, e.g. a ZIP that doesn't exist. */
  problem?: string | null;
  onZip: (zip: string) => void;
}

/** Asks where the job is. Remembers the answer for the other pages. */
export const ZipForm: FC<ZipFormProps> = ({ label, button, problem, onZip }) => {
  const id = useId();
  const [zip, setZip] = useState(() => savedZip() ?? "");
  const [error, setError] = useState<string | null>(null);
  const shown = error ?? problem;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!isZip(zip)) return setError("Enter the 5 digits of your ZIP code.");
    setError(null);
    saveZip(zip);
    onZip(zip);
  };

  return (
    <form className={styles.zip} onSubmit={submit} noValidate>
      <label htmlFor={id}>{label}</label>
      <div>
        <input
          id={id}
          inputMode="numeric"
          autoComplete="postal-code"
          maxLength={5}
          placeholder="ZIP"
          value={zip}
          aria-invalid={!!shown}
          aria-describedby={shown ? `${id}-error` : undefined}
          onChange={(e) => { setZip(e.target.value.replace(/[^0-9]/g, "")); setError(null); }}
        />
        <button type="submit" className={`${styles.btn} ${styles.butter}`}>{button}</button>
      </div>
      {shown && <p id={`${id}-error`} role="alert" className={styles.error}>{shown}</p>}
    </form>
  );
};
