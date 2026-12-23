import { useEffect, useRef, useState } from "react";
import { PriceTag } from "../components/PriceTag";
import { SnapCard } from "../components/SnapCard";
import { ZipForm } from "../components/ZipForm";
import { postFormData } from "../lib/api";
import { cleanPhoto } from "../lib/cleanPhoto";
import { formatDuration } from "../lib/catalog";
import { saveDamagePrefill } from "../lib/damagePrefill";
import { clearPendingPhoto, getPendingPhoto } from "../lib/pendingPhoto";
import styles from "./Screens.module.css";

interface VisualDamageAssessmentProps {
  onNavigate: (path: string) => void;
  /** Not signed in: one free check a day, on its own endpoint. */
  isGuest: boolean;
}

type VdaPayload = {
  vda: {
    /** Short headline; empty when the AI left it out. */
    title?: string;
    assessment: string;
    recommendation: string;
    estimated_cost_usd: string;
    confidence_score: string;
  };
  quote: {
    fair_min_usd: number;
    recommended_usd: number;
    ceiling_usd: number;
    confidence: "low" | "medium" | "high";
    rationale: string;
    negotiation_guidance: string;
  };
  recommended_services: Array<{
    id: string;
    name: string;
    description: string | null;
    base_price: number;
    duration_minutes: number;
    category: { slug: string; name: string } | null;
  }>;
  job_description: string;
};

const usd = (n: number) => `$${n.toLocaleString("en-US")}`;

/** "Your tap has a worn-out washer", or the best heading we can make without a title. */
const headline = ({ vda, recommended_services: [service] }: VdaPayload) =>
  vda.title || (service ? `This looks like a job for ${service.name.toLowerCase()}` : "Here’s what we see");

const HOW_SURE = {
  high: "The photo is clear, so we’re fairly sure about this.",
  medium: "We can’t see everything in one photo, so the real price may differ a bit.",
  low: "We’re not very sure from this photo. A closer, brighter one gives a better price.",
};

export const VisualDamageAssessment = ({ onNavigate, isGuest }: VisualDamageAssessmentProps) => {
  const [task, setTask] = useState("");
  const [file, setFile] = useState<File | null>(getPendingPhoto);
  const [previewUrl, setPreviewUrl] = useState<string | null>(() =>
    file ? URL.createObjectURL(file) : null,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VdaPayload | null>(null);
  // The free check is used up: offer an account instead of an error.
  const [needsAccount, setNeedsAccount] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  // The photo from the landing page or dashboard is ours now (it's in state above).
  useEffect(() => clearPendingPhoto(), []);

  // The answer replaces the form: take keyboard and screen reader users to it.
  useEffect(() => {
    if (result) heading.current?.focus({ preventScroll: true });
  }, [result]);

  const showPhoto = (next: File | null) => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setError(null);
    setResult(null);
    setFile(next);
    setPreviewUrl(next ? URL.createObjectURL(next) : null);
  };

  const runAssessment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setLoading(true);
    setError(null);

    const form = new FormData();
    form.append("image", await cleanPhoto(file));
    if (task.trim()) form.append("task", task.trim());

    const res = await postFormData<VdaPayload>(
      isGuest ? "/assessments/guest" : "/assessments/visual",
      form,
    );
    setLoading(false);

    if (!res.success) {
      if (res.code === "GUEST_LIMIT" || res.code === "GUEST_SITE_LIMIT") setNeedsAccount(res.error);
      else setError(res.error || "We couldn’t check that photo. Please try again.");
      return;
    }
    setResult(res.data);
  };

  const book = (serviceId: string) => {
    if (result) saveDamagePrefill({ job_description: result.job_description, service_id: serviceId });
    onNavigate(`/book/${serviceId}`);
  };

  // No number from the AI means no price: don't show the stand-in range.
  const hasPrice = !!result && /\d/.test(result.vda.estimated_cost_usd);
  const price = !result ? "$?"
    : hasPrice ? `${usd(result.quote.fair_min_usd)}–${usd(result.quote.ceiling_usd)}`
    : "Ask a pro";

  const renderForm = () => (
    <form className={styles.found} onSubmit={runAssessment}>
      <h1>What’s broken?</h1>
      <p className={styles.what}>
        Add a clear photo. We’ll tell you what we see, what it should cost and who can fix it.
        {isGuest && " Your first check today is free, no account needed."}
      </p>

      <label htmlFor="focus">Anything we should know? (optional)</label>
      <textarea
        id="focus"
        rows={2}
        maxLength={500}
        value={task}
        onChange={(e) => setTask(e.target.value)}
        placeholder="It started dripping last night"
      />

      {needsAccount && (
        <div role="alert" className={styles.notice}>
          <b>{needsAccount}</b>
          <div className={styles.acts}>
            <button type="button" onClick={() => onNavigate("/register")} className={`${styles.btn} ${styles.plum}`}>
              Create a free account
            </button>
            <button type="button" onClick={() => onNavigate("/login")} className={styles.link}>
              Log in
            </button>
          </div>
        </div>
      )}
      {error && <p role="alert" className={styles.error}>{error}</p>}

      <button
        type="submit"
        disabled={loading || !file || needsAccount !== null}
        className={`${styles.btn} ${styles.butter} ${styles.go}`}
      >
        {loading ? "Checking your photo…" : "Get my price"}
      </button>
      <p className={styles.fine}>
        An AI service (Google Gemini) reads the photo, so leave out faces and personal papers. We
        don’t keep a copy.
      </p>
    </form>
  );

  const renderResult = (r: VdaPayload) => {
    const [service, ...others] = r.recommended_services;
    return (
      <div className={styles.found}>
        <h1 ref={heading} tabIndex={-1}>{headline(r)}</h1>
        <p className={styles.what}>{r.vda.assessment}</p>
        <div className={styles.next}>
          <b>What to do now</b>
          {r.vda.recommendation}
        </div>

        {service ? (
          <ZipForm label="Get exact prices near you" button="See who can fix it" onZip={() => book(service.id)} />
        ) : (
          <button
            type="button"
            onClick={() => onNavigate("/browse-services")}
            className={`${styles.btn} ${styles.butter} ${styles.go}`}
          >
            Browse all services
          </button>
        )}

        {hasPrice && (
          <details>
            <summary>Why this price?</summary>
            <div>
              It covers parts and labor for a professional. About {usd(r.quote.recommended_usd)} is a
              fair amount to agree on. If a pro asks for more than {usd(r.quote.ceiling_usd)}, ask
              what else needs doing. {HOW_SURE[r.quote.confidence]}
            </div>
          </details>
        )}
        {others.length > 0 && (
          <details>
            <summary>Not quite right? See other jobs</summary>
            <div>
              {others.map((s) => (
                <div key={s.id} className={styles.alt}>
                  <span>
                    {s.name}
                    <small>From {usd(s.base_price)}, about {formatDuration(s.duration_minutes)}</small>
                  </span>
                  <button type="button" onClick={() => book(s.id)} className={styles.link} aria-label={`Choose ${s.name}`}>
                    Choose
                  </button>
                </div>
              ))}
            </div>
          </details>
        )}
        <p className={styles.fine}>
          This is an estimate from your photo. Your pro confirms the price before starting.
        </p>
      </div>
    );
  };

  return (
    <div className={`${styles.page} ${styles.check}`}>
      {previewUrl ? (
        <div className={`${styles.photo} ${loading ? styles.scan : ""}`}>
          <img src={previewUrl} alt="The photo you added" />
          {/* key: the tag swings again when the price arrives */}
          <PriceTag
            key={price}
            above={hasPrice || !result ? "Should cost" : "Price"}
            price={price}
            below={hasPrice ? "parts and labor" : result ? "after a visit" : "let’s find out"}
          />
          {!loading && (
            <button type="button" onClick={() => showPhoto(null)} className={`${styles.btn} ${styles.again}`}>
              Try another photo
            </button>
          )}
        </div>
      ) : (
        <SnapCard large title="Add a photo" text="Take one or choose one. JPEG or PNG, up to 10 MB." onPhoto={showPhoto} />
      )}
      {result ? renderResult(result) : renderForm()}
    </div>
  );
};
