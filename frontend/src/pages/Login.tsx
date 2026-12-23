import { useState, type FC, type FormEvent } from "react";
import cleaners from "../assets/landing/cleaners.jpg";
import { AuthField } from "../components/AuthField";
import styles from "./Auth.module.css";
import shared from "./Screens.module.css";

interface LoginProps {
  onLogin: (email: string, password: string) => Promise<{ success: boolean; message?: string }>;
  onRegisterClick: () => void;
}

/** One form for everyone: the server knows if it's a customer, a pro or an admin. */
export const Login: FC<LoginProps> = ({ onLogin, onRegisterClick }) => {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const result = await onLogin(email, password);
    setBusy(false);
    if (!result.success) setError(result.message ?? "We couldn’t log you in. Please try again.");
  };

  return (
    <div className={shared.page}>
      <div className={styles.auth}>
        <div className={styles.picture}><img src={cleaners} alt="" style={{ objectPosition: "60% 50%" }} /></div>
        <form className={styles.form} onSubmit={submit}>
          <h1>Welcome back</h1>
          <p className={styles.lead}>New here? <button type="button" onClick={onRegisterClick}>Create an account</button></p>
          <AuthField label="Email" type="email" autoComplete="email" required value={email} onChange={setEmail} />
          <AuthField label="Password" type="password" autoComplete="current-password" required value={password} onChange={setPassword} />
          {error && <p role="alert" className={shared.error}>{error}</p>}
          <button type="submit" disabled={busy} className={`${shared.btn} ${shared.plum} ${shared.go}`}>
            {busy ? "Logging in…" : "Log in"}
          </button>
        </form>
      </div>
    </div>
  );
};
