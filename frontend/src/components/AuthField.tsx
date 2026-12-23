import { useId, useState, type InputHTMLAttributes } from "react";
import styles from "../pages/Auth.module.css";

interface AuthFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value"> {
  label: string;
  value: string;
  onChange: (value: string) => void;
  optional?: boolean;
  hint?: string;
  error?: string;
}

/** One labelled box on the login and sign up forms. Passwords get a Show button. */
export const AuthField = ({ label, value, onChange, optional, hint, error, type = "text", ...input }: AuthFieldProps) => {
  const id = useId();
  const [shown, setShown] = useState(false);
  const isPassword = type === "password";

  return (
    <div className={styles.field}>
      <label htmlFor={id}>{label}{optional && <span> (optional)</span>}</label>
      <div className={isPassword ? styles.box : undefined}>
        <input
          {...input}
          id={id}
          type={isPassword && shown ? "text" : type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={!!error}
          aria-describedby={error || hint ? `${id}-help` : undefined}
        />
        {isPassword && (
          <button type="button" aria-label={shown ? "Hide password" : "Show password"} onClick={() => setShown(!shown)}>
            {shown ? "Hide" : "Show"}
          </button>
        )}
      </div>
      {(error || hint) && (
        <p id={`${id}-help`} className={error ? styles.wrong : styles.hint}>{error || hint}</p>
      )}
    </div>
  );
};
