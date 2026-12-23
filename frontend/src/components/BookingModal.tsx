import { useEffect, useRef, useState, type FC } from "react";
import { Camera, X } from "lucide-react";
import { readDamagePrefill, clearDamagePrefill } from "../lib/damagePrefill";
import { API_BASE, authFetch } from "../lib/session";
import { cleanPhoto } from "../lib/cleanPhoto";
import { keyFor, type KeyMemo } from "../lib/idempotency";
import { photoProblem } from "../lib/pendingPhoto";
import { addDays, dateKey } from "../lib/providerJobs";
import { dollars, keepValidAnswers, type JobAnswers, type Quote } from "../lib/jobDetails";
import { timeText } from "../lib/when";
import { savedZip } from "../lib/zip";
import shared from "../pages/Screens.module.css";
import styles from "./Booking.module.css";
import { JobDetailsFields } from "./JobDetailsFields";

/** The API gives free times for at most this many days per request. */
const DAYS_PER_LOAD = 14;

interface SavedAddress {
  id: string;
  label: string;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  postal_code: string;
  is_default: boolean;
}

/** What "Book again" fills in from a past booking. */
export interface BookingPrefill {
  address?: { line1: string; line2?: string | null; city: string; state: string; postal_code: string } | null;
  notes?: string | null;
  answers?: JobAnswers;
}

const sameAddress = (a: SavedAddress, b: NonNullable<BookingPrefill["address"]>) =>
  a.line1.trim().toLowerCase() === b.line1.trim().toLowerCase() &&
  (a.line2 ?? "").trim().toLowerCase() === (b.line2 ?? "").trim().toLowerCase() &&
  a.city.trim().toLowerCase() === b.city.trim().toLowerCase() &&
  a.state === b.state && a.postal_code === b.postal_code;

const NEW_ADDRESS = "new";

interface BookingModalProps {
  /** Provider's internal DB id (uuid) */
  providerId: string;
  providerName: string;
  serviceId: string;
  serviceName: string;
  /** Shown until the server has worked out the estimate. */
  servicePrice: number;
  onClose: () => void;
  onSuccess: (bookingId: string) => void;
  /** Book again: the past booking's address, notes and job details. */
  prefill?: BookingPrefill;
}

/** Free start times by the viewer's own date: "2026-12-24" → ["2026-12-24T14:00:00Z", …] */
type FreeTimes = Map<string, string[]>;

async function loadFreeTimes(providerId: string, serviceId: string, from: Date): Promise<FreeTimes> {
  const params = new URLSearchParams({
    start: dateKey(from),
    end: dateKey(addDays(from, DAYS_PER_LOAD - 1)),
    service_id: serviceId,
  });
  const res = await authFetch(`${API_BASE}/api/availability/${providerId}/range?${params}`);
  const json = await res.json();
  if (!res.ok || !json.success) throw new Error(json.error);
  const days: FreeTimes = new Map();
  for (const slot of (Object.values(json.data) as { starts_at: string }[][]).flat()) {
    const day = dateKey(new Date(slot.starts_at));
    days.set(day, [...(days.get(day) ?? []), slot.starts_at]);
  }
  return days;
}



export const BookingModal: FC<BookingModalProps> = ({
  providerId,
  providerName,
  serviceId,
  serviceName,
  servicePrice,
  onClose,
  onSuccess,
  prefill,
}) => {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);

  // When: only times the pro is really free, two weeks at a time
  const [free, setFree] = useState<FreeTimes>(new Map());
  const [weeks, setWeeks] = useState(1);          // how many two-week blocks to show
  const [reload, setReload] = useState(0);
  const [timesState, setTimesState] = useState<"loading" | "ready" | "failed">("loading");
  const [day, setDay] = useState<string | null>(null);
  const [time, setTime] = useState<string | null>(null);

  // Job details and the estimate (worked out by the server from the answers)
  const [answers, setAnswers] = useState<JobAnswers>({});
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [answerErrors, setAnswerErrors] = useState<Record<string, string>>({});
  const prefillApplied = useRef(false);

  // Address: a saved one, or a new one typed in (and saved if ticked)
  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>([]);
  const [addressChoice, setAddressChoice] = useState<string>(NEW_ADDRESS);
  const [saveAddress, setSaveAddress] = useState(true);
  const [addressStreet, setAddressStreet] = useState(prefill?.address?.line1 ?? "");
  const [addressCity, setAddressCity] = useState(prefill?.address?.city ?? "");
  const [addressState, setAddressState] = useState(prefill?.address?.state ?? "");
  const [addressZip, setAddressZip] = useState(prefill?.address?.postal_code ?? savedZip() ?? "");
  const [notes, setNotes] = useState(prefill?.notes ?? "");
  // Optional photo of the problem: the provider gets an AI assessment of it.
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);

  // Submission
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Same booking sent again (network error, double click) → same key → one booking.
  const idempotencyKey = useRef<KeyMemo>(null);

  // ── Saved addresses: pick the one this job was at before, else the default ──
  useEffect(() => {
    let cancelled = false;
    authFetch(`${API_BASE}/api/addresses`)
      .then((r) => r.json())
      .then((json) => {
        if (cancelled || !Array.isArray(json.data)) return;
        const list = json.data as SavedAddress[];
        setSavedAddresses(list);
        const before = prefill?.address;
        const match = before ? list.find((a) => sameAddress(a, before)) : undefined;
        if (match) setAddressChoice(match.id);
        else if (!before && list.length) setAddressChoice((list.find((a) => a.is_default) ?? list[0]).id);
      })
      .catch(() => {});
    return () => { cancelled = true; };
    // Once per opening: the prefill doesn't change while the modal is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function removeSavedAddress(id: string) {
    const res = await authFetch(`${API_BASE}/api/addresses/${id}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) return;
    setSavedAddresses((list) => list.filter((a) => a.id !== id));
    if (addressChoice === id) setAddressChoice(NEW_ADDRESS);
  }

  // ── The estimate: asked again (briefly debounced) whenever an answer changes ──
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await authFetch(`${API_BASE}/api/bookings/estimate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ provider_id: providerId, service_id: serviceId, job_details: answers }),
          signal: controller.signal,
        });
        const json = await res.json();
        if (res.ok && json.success) {
          const q = json.data as Quote;
          // Book again: the first answer of the questions brings in the past
          // booking's answers that still fit them; that change asks again.
          if (!prefillApplied.current) {
            prefillApplied.current = true;
            const kept = keepValidAnswers(q.questions, prefill?.answers ?? {});
            if (Object.keys(kept).length) { setAnswers(kept); return; }
          }
          setQuote(q);
          setQuoteError(null);
          setAnswerErrors({});
        } else if (res.status === 400 && Array.isArray(json.details)) {
          const errs: Record<string, string> = {};
          for (const d of json.details as { field: string; message: string }[]) errs[d.field] = d.message;
          setAnswerErrors(errs);
        } else {
          setQuoteError(json.error || "Couldn't work out the price.");
        }
      } catch {
        if (!controller.signal.aborted) setQuoteError("Couldn't work out the price. Check your connection.");
      }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providerId, serviceId, answers]);

  useEffect(() => {
    if (prefill?.notes) return;   // Book again keeps the past booking's notes
    const p = readDamagePrefill();
    if (!p?.job_description) return;
    if (p.service_id != null && p.service_id !== serviceId) return;
    setNotes(p.job_description);
  }, [serviceId, providerId, prefill?.notes]);

  // ── The pro's free times ───────────────────────────────────────────────────
  useEffect(() => {
    let current = true;
    const from = addDays(new Date(), (weeks - 1) * DAYS_PER_LOAD);
    loadFreeTimes(providerId, serviceId, from)
      .then((found) => {
        if (!current) return;
        setFree((now) => new Map([...now, ...found]));
        setDay((now) => now ?? [...found.keys()].sort()[0] ?? null);
        setTimesState("ready");
      })
      .catch(() => current && setTimesState("failed"));
    return () => { current = false; };
  }, [providerId, serviceId, weeks, reload]);

  const refreshTimes = () => {
    setFree(new Map());
    setDay(null);
    setTime(null);
    setTimesState("loading");
    setWeeks(1);
    setReload((n) => n + 1);
  };

  // A small preview of the chosen photo; the memory is freed when it changes.
  const [preview, setPreview] = useState<string | null>(null);
  const choosePhoto = (file: File | null) => {
    if (preview) URL.revokeObjectURL(preview);
    setPreview(file && URL.createObjectURL(file));
    setPhoto(file);
  };

  // ── Submit booking ─────────────────────────────────────────────────────────
  async function handleBook() {
    const missing = whatIsMissing();
    setError(missing);
    if (missing || submitting) return;
    setSubmitting(true);

    const usingSaved = addressChoice !== NEW_ADDRESS;
    const body: Record<string, unknown> = {
      provider_id: providerId,
      service_id: serviceId,
      scheduled_at: time,
      notes: notes.trim() || undefined,
      job_details: answers,
      ...(usingSaved
        ? { address_id: addressChoice }
        : {
            address_street: addressStreet.trim(),
            address_city: addressCity.trim(),
            address_state: addressState.trim().toUpperCase(),
            address_zip: addressZip.trim(),
            save_address: saveAddress,
            address_label: savedAddresses.length ? "Other" : "Home",
          }),
    };

    try {
      const payload = JSON.stringify(body);
      const res = await authFetch(`${API_BASE}/api/bookings`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": keyFor(idempotencyKey, payload) },
        body: payload,
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        const firstDetail = Array.isArray(json.details) ? json.details[0]?.message : null;
        // Someone else took it while this form was open: show what's left.
        if (json.code === "SLOT_UNAVAILABLE") refreshTimes();
        setError(firstDetail ? `${json.error} ${firstDetail}` : json.error || "We couldn’t send your request. Please try again.");
        return;
      }
      clearDamagePrefill();
      // The booking is made. The photo goes up separately; if that fails the
      // booking still stands, the provider just won't see a photo.
      if (photo) {
        const form = new FormData();
        form.append("photo", await cleanPhoto(photo));
        await authFetch(`${API_BASE}/api/bookings/${json.data.id}/photo`, {
          method: "POST",
          body: form,
        }).catch(() => {});
      }
      onSuccess(json.data.id as string);
    } catch {
      setError("We couldn’t reach ServiceHub. Check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  const whatIsMissing = (): string | null => {
    if (quoteError) return quoteError;
    if (Object.keys(answerErrors).length) return "Check your answers about the job.";
    if (!time) return "Pick a day and a time.";
    if (addressChoice !== NEW_ADDRESS) return null;
    if (!addressStreet.trim() || !addressCity.trim()) return "Add the street and city.";
    if (!/^[A-Za-z]{2}$/.test(addressState.trim())) return "Write the state as two letters, like NJ.";
    if (!/^[0-9]{5}(-[0-9]{4})?$/.test(addressZip.trim())) return "The ZIP needs 5 digits.";
    return null;
  };

  const days = [...free.keys()].sort();
  // The estimate is in whole dollars, so the lines can be a few cents off it.
  const rounding = quote ? quote.estimate_cents - quote.base_cents - quote.lines.reduce((sum, l) => sum + l.cents, 0) : 0;
  const signed = (cents: number) => (cents < 0 ? `−${dollars(-cents)}` : `+${dollars(cents)}`);
  const price = quote ? dollars(quote.estimate_cents) : dollars(Math.round(servicePrice * 100));

  return (
    <dialog ref={dialog} className={`${shared.sheet} ${styles.form}`} aria-labelledby="book-title" onClose={onClose}>
      <header>
        <div>
          <h2 id="book-title">{serviceName}</h2>
          <p>with {providerName}</p>
        </div>
        <button type="button" aria-label="Close" className={shared.close} onClick={() => dialog.current?.close()}><X /></button>
      </header>

      {quote?.is_demo && (
        <p className={shared.notice} style={{ marginTop: 0 }}>This is a sample profile for trying ServiceHub. You can send a request, but nobody will come.</p>
      )}

      {quote && quote.questions.length > 0 && (
        <section>
          <h3 style={{ marginTop: 8 }}>About the job</h3>
          <JobDetailsFields questions={quote.questions} answers={answers} onChange={setAnswers} errors={answerErrors} />
        </section>
      )}

      <section>
        <h3>When?</h3>
        {timesState === "failed" ? (
          <div role="alert" className={shared.notice} style={{ marginTop: 0 }}>
            We couldn’t load {providerName}’s free times.
            <div className={shared.acts}>
              <button type="button" className={`${shared.btn} ${shared.plum}`} onClick={refreshTimes}>Try again</button>
            </div>
          </div>
        ) : timesState === "loading" && days.length === 0 ? (
          <div role="status" aria-label="Loading free times" className={styles.waiting} />
        ) : (
          <>
            {days.length === 0 && <p>Nothing free in the next {weeks * 2} weeks.</p>}
            <div className={styles.days} role="group" aria-label="Days with free times">
              {days.map((key) => {
                const date = new Date(`${key}T12:00:00`);
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={key === day}
                    aria-label={date.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}
                    onClick={() => { setDay(key); setTime(null); }}
                  >
                    {date.toLocaleDateString("en-US", { weekday: "short" })}
                    <b>{date.getDate()}</b>
                    {date.toLocaleDateString("en-US", { month: "short" })}
                  </button>
                );
              })}
              {weeks < 4 && (
                <button
                  type="button"
                  className={styles.more}
                  disabled={timesState === "loading"}
                  onClick={() => { setTimesState("loading"); setWeeks((n) => n + 1); }}
                >
                  {timesState === "loading" ? "Loading…" : "Later days"}
                </button>
              )}
            </div>
            {day && (
              <div className={`${styles.options} ${styles.times}`} role="group" aria-label="Start time">
                {(free.get(day) ?? []).map((t) => (
                  <button key={t} type="button" className={styles.option} aria-pressed={t === time} onClick={() => { setTime(t); setError(null); }}>
                    {timeText(t)}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </section>

      <section>
        <h3>Where?</h3>
        {savedAddresses.length > 0 && (
          <div role="radiogroup" aria-label="Address">
            {savedAddresses.map((a) => (
              <label key={a.id} className={styles.place}>
                <input type="radio" name="address" checked={addressChoice === a.id} onChange={() => setAddressChoice(a.id)} />
                <span>
                  <b>{a.label}</b>
                  <small>{a.line1}{a.line2 ? `, ${a.line2}` : ""}, {a.city}, {a.state} {a.postal_code}</small>
                </span>
                <button
                  type="button"
                  aria-label={`Remove saved address ${a.label}`}
                  onClick={(e) => { e.preventDefault(); void removeSavedAddress(a.id); }}
                >
                  Remove
                </button>
              </label>
            ))}
            <label className={styles.place}>
              <input type="radio" name="address" checked={addressChoice === NEW_ADDRESS} onChange={() => setAddressChoice(NEW_ADDRESS)} />
              <span><b>A different address</b></span>
            </label>
          </div>
        )}
        {addressChoice === NEW_ADDRESS && (
          <>
            <div className={styles.address}>
              <label>Street<input autoComplete="address-line1" maxLength={200} value={addressStreet} onChange={(e) => setAddressStreet(e.target.value)} /></label>
              <label>City<input autoComplete="address-level2" maxLength={100} value={addressCity} onChange={(e) => setAddressCity(e.target.value)} /></label>
              <label>State<input autoComplete="address-level1" maxLength={2} placeholder="NJ" value={addressState} onChange={(e) => setAddressState(e.target.value)} /></label>
              <label>ZIP<input autoComplete="postal-code" inputMode="numeric" maxLength={10} value={addressZip} onChange={(e) => setAddressZip(e.target.value)} /></label>
            </div>
            <label className={styles.save}>
              <input type="checkbox" checked={saveAddress} onChange={(e) => setSaveAddress(e.target.checked)} />
              Save this address for next time
            </label>
          </>
        )}
      </section>

      <section>
        <h3>Anything the pro should know?</h3>
        <textarea
          rows={3}
          maxLength={2000}
          aria-label="Notes for the pro (optional)"
          placeholder="Optional. For example: it drips all night, park on the street."
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
        <label className={styles.photo}>
          {preview ? <img src={preview} alt="" /> : <Camera size={28} aria-hidden />}
          <span>
            {photo ? "Your photo" : "Add a photo of the problem"}
            <small>{photo ? photo.name : "Optional. Your pro sees it with the request."}</small>
          </span>
          {photo && <button type="button" onClick={(e) => { e.preventDefault(); choosePhoto(null); }}>Remove</button>}
          <input
            type="file"
            accept="image/jpeg,image/png"
            className="sr-only"
            aria-label="Photo of the problem (optional)"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";   // picking the same file again still fires
              if (!file) return;
              const problem = photoProblem(file);
              setPhotoError(problem);
              if (!problem) choosePhoto(file);
            }}
          />
        </label>
        {photoError && <p role="alert" className={shared.error}>{photoError}</p>}
      </section>

      <div className={styles.bar}>
        {(error || quoteError) && <p role="alert" className={styles.problem}>{error || quoteError}</p>}
        <div className={styles.pay}>
          <div aria-live="polite">
            <b>{price}</b>
            <small>{time
              ? `${new Date(time).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}, ${timeText(time)}`
              : "Estimate, pay when done"}</small>
          </div>
          <button type="button" disabled={submitting} className={`${shared.btn} ${shared.plum}`} onClick={() => void handleBook()}>
            {submitting ? "Sending…" : "Send request"}
          </button>
        </div>
        {quote && (
          <details>
            <summary>How we got this price</summary>
            <dl>
              <div>
                <dt>{quote.price_unit === "hourly" ? `${dollars(quote.price_cents)} an hour for ${quote.duration_minutes / 60} hours` : `${providerName}’s price`}</dt>
                <dd>{dollars(quote.base_cents)}</dd>
              </div>
              {quote.lines.map((l) => (
                <div key={l.label}><dt>{l.label}</dt><dd>{signed(l.cents)}</dd></div>
              ))}
              {rounding !== 0 && <div><dt>Rounded to the dollar</dt><dd>{signed(rounding)}</dd></div>}
            </dl>
            <p>Your pro confirms the final price before starting.</p>
          </details>
        )}
      </div>
    </dialog>
  );
};
