import { useRef, useState, type FC, type FormEvent } from "react";
import { UserRole } from "../../types";
import cleaner from "../assets/landing/cleaner.jpg";
import electrician from "../assets/landing/electrician.jpg";
import { AuthField } from "../components/AuthField";
import { servicePhoto } from "../lib/servicePhotos";
import styles from "./Auth.module.css";
import shared from "./Screens.module.css";

export interface Registration {
  role: UserRole;
  name: string;
  email: string;
  phone: string;
  password: string;
  /** Pros only. */
  business?: { name: string; description: string; trades: string[] };
}

interface RegisterProps {
  onRegister: (input: Registration) => Promise<{ success: boolean; message?: string }>;
  onLoginClick: () => void;
  /** Which kind of account the form starts on ("Become a pro" links). */
  initialRole?: UserRole;
}

// Category slugs, matched to their ids by the caller.
const TRADES = [
  { slug: "plumbing", name: "Plumbing" },
  { slug: "electrical", name: "Electrical" },
  { slug: "cleaning", name: "Cleaning" },
  { slug: "pest-control", name: "Pest control" },
];
const PASSWORD_RULE = "At least 8 characters, with upper and lower case letters, a number and a symbol.";
const STRONG = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[\W_]).{8,}$/;

type Errors = Partial<Record<"name" | "email" | "phone" | "password" | "adult" | "business" | "trades", string>>;

export const Register: FC<RegisterProps> = ({ onRegister, onLoginClick, initialRole = UserRole.CUSTOMER }) => {
  const [role, setRole] = useState(initialRole);
  const [step, setStep] = useState(1);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [adult, setAdult] = useState(false);
  const [business, setBusiness] = useState("");
  const [about, setAbout] = useState("");
  const [trades, setTrades] = useState<string[]>([]);
  const [errors, setErrors] = useState<Errors>({});
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const isPro = role === UserRole.PROVIDER;

  const check = (): Errors => {
    const found: Errors = {};
    if (step === 1) {
      const digits = phone.replace(/\D/g, "");
      if (!name.trim()) found.name = "Enter your name.";
      if (!/^\S+@\S+\.\S+$/.test(email.trim())) found.email = "Enter an email like name@example.com.";
      if (phone.trim() && (digits.length < 10 || digits.length > 15)) found.phone = "Enter all 10 digits, or leave this empty.";
      if (!STRONG.test(password)) found.password = PASSWORD_RULE;
      if (!adult) found.adult = "You need to be 18 or older to use ServiceHub.";
    } else {
      if (business.trim().length < 2) found.business = "Enter your business name.";
      if (trades.length === 0) found.trades = "Pick at least one.";
    }
    return found;
  };

  const goTo = (next: number) => {
    setStep(next);
    setFailed(null);
    requestAnimationFrame(() => title.current?.focus());
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const found = check();
    setErrors(found);
    setFailed(null);
    if (Object.keys(found).length) {
      requestAnimationFrame(() => form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
      return;
    }
    if (isPro && step === 1) return goTo(2);

    setBusy(true);
    const result = await onRegister({
      role, name, email, phone, password,
      business: isPro ? { name: business, description: about, trades } : undefined,
    });
    setBusy(false);
    if (!result.success) setFailed(result.message ?? "We couldn’t create your account. Please try again.");
  };

  // A corrected box shouldn't keep its old error.
  const edit = (key: keyof Errors, set: (value: string) => void) => (value: string) => {
    set(value);
    setErrors((now) => ({ ...now, [key]: undefined }));
  };

  return (
    <div className={shared.page}>
      <div className={styles.auth}>
        <div className={styles.picture}>
          <img src={isPro ? electrician : cleaner} alt="" style={{ objectPosition: isPro ? "20% 50%" : "50% 30%" }} />
        </div>
        <form ref={form} className={styles.form} onSubmit={submit} noValidate>
          <h1 ref={title} tabIndex={-1}>{step === 1 ? "Create your account" : "Your business"}</h1>
          <p className={styles.lead}>
            {step === 1
              ? <>Already have one? <button type="button" onClick={onLoginClick}>Log in</button></>
              : "Next, you’ll set your prices and hours from your dashboard."}
          </p>

          {step === 1 ? (
            <>
              <div className={styles.who} role="group" aria-label="What brings you here?">
                <button type="button" aria-pressed={!isPro} onClick={() => setRole(UserRole.CUSTOMER)}>I need help at home</button>
                <button type="button" aria-pressed={isPro} onClick={() => setRole(UserRole.PROVIDER)}>I’m a pro</button>
              </div>
              <AuthField label="Full name" autoComplete="name" maxLength={100} value={name} onChange={edit("name", setName)} error={errors.name} />
              <AuthField label="Email" type="email" autoComplete="email" value={email} onChange={edit("email", setEmail)} error={errors.email} />
              <AuthField label="Phone" optional type="tel" autoComplete="tel" value={phone} onChange={edit("phone", setPhone)} error={errors.phone} />
              <AuthField label="Password" type="password" autoComplete="new-password" maxLength={128} value={password} onChange={edit("password", setPassword)} hint={PASSWORD_RULE} error={errors.password} />
              <label className={styles.agree}>
                <input
                  type="checkbox"
                  checked={adult}
                  aria-invalid={!!errors.adult}
                  onChange={(e) => { setAdult(e.target.checked); setErrors((now) => ({ ...now, adult: undefined })); }}
                />
                I’m 18 or older
              </label>
              {errors.adult && <p className={styles.wrong}>{errors.adult}</p>}
            </>
          ) : (
            <>
              <AuthField label="Business name" autoComplete="organization" maxLength={120} value={business} onChange={edit("business", setBusiness)} error={errors.business} />
              <fieldset className={styles.field}>
                <legend>What do you do?</legend>
                <div className={styles.trades}>
                  {TRADES.map((t) => (
                    <button
                      key={t.slug}
                      type="button"
                      aria-pressed={trades.includes(t.slug)}
                      onClick={() => {
                        setTrades((now) => (now.includes(t.slug) ? now.filter((s) => s !== t.slug) : [...now, t.slug]));
                        setErrors((now) => ({ ...now, trades: undefined }));
                      }}
                    >
                      <img src={servicePhoto("", t.slug).src} alt="" />
                      {t.name}
                    </button>
                  ))}
                </div>
                {errors.trades && <p role="alert" className={styles.wrong}>{errors.trades}</p>}
              </fieldset>
              <div className={styles.field}>
                <label htmlFor="about">About your work <span>(optional)</span></label>
                <textarea
                  id="about"
                  rows={3}
                  maxLength={500}
                  value={about}
                  onChange={(e) => setAbout(e.target.value)}
                  placeholder="For example: family business, 12 years in Newark."
                />
              </div>
            </>
          )}

          {failed && <p role="alert" className={shared.error}>{failed}</p>}
          <button type="submit" disabled={busy} className={`${shared.btn} ${shared.plum} ${shared.go}`}>
            {busy ? "Creating your account…" : isPro && step === 1 ? "Continue" : "Create account"}
          </button>
          {step === 2 && <button type="button" className={shared.link} onClick={() => goTo(1)}>Back</button>}
        </form>
      </div>
    </div>
  );
};
