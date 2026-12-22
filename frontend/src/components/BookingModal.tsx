import React, { useState, useEffect, useRef } from "react";
import {
  X,
  Calendar,
  Clock,
  MapPin,
  ChevronLeft,
  ChevronRight,
  Loader2,
  AlertCircle,
  Camera,
  ClipboardList,
} from "lucide-react";
import { readDamagePrefill, clearDamagePrefill } from "../lib/damagePrefill";
import { API_BASE, authFetch } from "../lib/session";
import { cleanPhoto } from "../lib/cleanPhoto";
import { keyFor, type KeyMemo } from "../lib/idempotency";
import { JobDetailsFields } from "./JobDetailsFields";
import { dollars, keepValidAnswers, type JobAnswers, type Quote } from "../lib/jobDetails";

// ─── Types ────────────────────────────────────────────────────────────────────

interface SlotRaw {
  id: string;
  start_time: string;   // provider's local "HH:MM"
  end_time: string;
  starts_at?: string;   // exact instant (ISO) to book
  is_booked: boolean;
  date?: string;
}

interface Slot {
  id: string;
  startTime: string;
  endTime: string;
  /** Exact start returned by the API; booked as-is so time zones can't shift it. */
  startsAt?: string;
  label: string;
}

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
  servicePrice: number;
  token: string;
  onClose: () => void;
  onSuccess: (bookingId: string) => void;
  /** Book again: the past booking's address, notes and job details. */
  prefill?: BookingPrefill;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────


/** Format a Date as YYYY-MM-DD in local time */
function toLocalDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

/** Build calendar weeks for a given month */
function buildCalendar(year: number, month: number): (Date | null)[][] {
  const first = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const weeks: (Date | null)[][] = [];
  let week: (Date | null)[] = Array(first).fill(null);
  for (let d = 1; d <= daysInMonth; d++) {
    week.push(new Date(year, month, d));
    if (week.length === 7) {
      weeks.push(week);
      week = [];
    }
  }
  if (week.length) {
    while (week.length < 7) week.push(null);
    weeks.push(week);
  }
  return weeks;
}

const MONTH_NAMES = [
  "January","February","March","April","May","June",
  "July","August","September","October","November","December",
];
const DAY_NAMES = ["Su","Mo","Tu","We","Th","Fr","Sa"];

function fmt12h(time24: string): string {
  const [hStr, mStr] = time24.split(":");
  const h = parseInt(hStr, 10);
  const ampm = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 || 12;
  return `${h12}:${mStr} ${ampm}`;
}

// ─── Component ────────────────────────────────────────────────────────────────

export const BookingModal: React.FC<BookingModalProps> = ({
  providerId,
  providerName,
  serviceId,
  serviceName,
  servicePrice,
  token,
  onClose,
  onSuccess,
  prefill,
}) => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  // Calendar state
  const [calYear, setCalYear] = useState(today.getFullYear());
  const [calMonth, setCalMonth] = useState(today.getMonth());
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);

  // Slots state
  const [slots, setSlots] = useState<Slot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<Slot | null>(null);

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
  const [addressZip, setAddressZip] = useState(prefill?.address?.postal_code ?? "");
  const [notes, setNotes] = useState(prefill?.notes ?? "");
  // Optional photo of the problem: the provider gets an AI assessment of it.
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);

  // Submission
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Tracks whether displayed slots are real provider slots or generated fallbacks
  const [usedFallback, setUsedFallback] = useState(false);
  const errorRef = useRef<HTMLDivElement | null>(null);
  // Same booking sent again (network error, double click) → same key → one booking.
  const idempotencyKey = useRef<KeyMemo>(null);

  // Scroll the error into view whenever it appears so users actually see
  // backend rejections instead of staring at a "still nothing" modal.
  useEffect(() => {
    if (error && errorRef.current) {
      errorRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [error]);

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

  // ── Fetch slots when date changes ──────────────────────────────────────────
  useEffect(() => {
    if (!selectedDate) return;
    const controller = new AbortController();

    async function fetchSlots() {
      setSlotsLoading(true);
      setSlots([]);
      setSelectedSlot(null);
      setUsedFallback(false);
      const dateStr = toLocalDate(selectedDate!);
      try {
        const res = await fetch(
          `${API_BASE}/api/availability/${providerId}?date=${dateStr}&service_id=${encodeURIComponent(serviceId)}`,
          {
            headers: { Authorization: `Bearer ${token}` },
            signal: controller.signal,
          }
        );
        const json = await res.json();
        if (json.success && Array.isArray(json.data)) {
          const available: Slot[] = (json.data as SlotRaw[])
            .filter((s) => !s.is_booked)
            .map((s) => ({
              id: s.id,
              startTime: s.start_time,
              endTime: s.end_time,
              startsAt: s.starts_at,
              label: `${fmt12h(s.start_time)} – ${fmt12h(s.end_time)}`,
            }));
          setUsedFallback(false);
          setSlots(available);
        } else {
          // No availability endpoint yet — fall back to generated slots
          setUsedFallback(true);
          setSlots(generateFallbackSlots());
        }
      } catch {
        if (!controller.signal.aborted) {
          setUsedFallback(true);
          setSlots(generateFallbackSlots());
        }
      } finally {
        if (!controller.signal.aborted) setSlotsLoading(false);
      }
    }

    fetchSlots();
    return () => controller.abort();
  }, [selectedDate, providerId, serviceId, token]);

  /** Fallback: generate 9am–5pm hourly slots when no availability API data */
  function generateFallbackSlots(): Slot[] {
    const out: Slot[] = [];
    for (let h = 9; h < 17; h++) {
      const start = `${String(h).padStart(2, "0")}:00`;
      const end = `${String(h + 1).padStart(2, "0")}:00`;
      out.push({
        id: `fallback-${h}`,
        startTime: start,
        endTime: end,
        label: `${fmt12h(start)} – ${fmt12h(end)}`,
      });
    }
    return out;
  }

  // ── Submit booking ─────────────────────────────────────────────────────────
  async function handleBook() {
    if (!selectedDate || !selectedSlot) return;
    setError(null);
    setSubmitting(true);

    // Real slots carry their exact start from the API. Fallback slots (only
    // when availability couldn't load) use the browser's local time.
    let scheduledAtIso = selectedSlot.startsAt;
    if (!scheduledAtIso) {
      const scheduledAt = new Date(selectedDate);
      const [h, m] = selectedSlot.startTime.split(":").map(Number);
      scheduledAt.setHours(h, m, 0, 0);
      scheduledAtIso = scheduledAt.toISOString();
    }

    const usingSaved = addressChoice !== NEW_ADDRESS;
    const body: Record<string, unknown> = {
      provider_id: providerId,
      service_id: serviceId,
      scheduled_at: scheduledAtIso,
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
        setError(firstDetail ? `${json.error} ${firstDetail}` : json.error || "Failed to create booking. Please try again.");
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
      setError("Network error. Please check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  // ── Calendar navigation ────────────────────────────────────────────────────
  function prevMonth() {
    if (calMonth === 0) { setCalYear(y => y - 1); setCalMonth(11); }
    else setCalMonth(m => m - 1);
  }
  function nextMonth() {
    if (calMonth === 11) { setCalYear(y => y + 1); setCalMonth(0); }
    else setCalMonth(m => m + 1);
  }

  const isPastDate = (d: Date) => d < today;
  const weeks = buildCalendar(calYear, calMonth);

  const addressReady =
    addressChoice !== NEW_ADDRESS ||
    (!!addressStreet.trim() && !!addressCity.trim() &&
      /^[A-Za-z]{2}$/.test(addressState.trim()) && /^[0-9]{5}(-[0-9]{4})?$/.test(addressZip.trim()));
  const answersReady = Object.keys(answerErrors).length === 0;

  const canBook =
    !!selectedDate && !!selectedSlot && addressReady && answersReady && !quoteError && !submitting;

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: "rgba(0,0,0,0.45)", backdropFilter: "blur(4px)" }}
    >
      <div className="bg-white rounded-3xl shadow-2xl w-full max-w-2xl max-h-[92vh] overflow-y-auto">

        {/* Header */}
        <div className="flex items-center justify-between px-6 pt-6 pb-4 border-b border-slate-100">
          <div>
            <h2 className="text-xl font-bold text-slate-900">Book Appointment</h2>
            <p className="text-sm text-slate-500 mt-0.5">
              {serviceName} · <span className="font-semibold text-teal-700">{providerName}</span>
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-full hover:bg-slate-100 text-slate-500 transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        <div className="px-6 py-5 space-y-6">

          {/* ── Job details + estimate ─────────────────────────────────────── */}
          {quoteError ? (
            <div role="alert" className="flex items-start gap-2 bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 text-sm">
              <AlertCircle size={16} className="mt-0.5 flex-shrink-0" />
              <span>{quoteError}</span>
            </div>
          ) : quote && quote.questions.length > 0 && (
            <section>
              <div className="flex items-center gap-2 mb-3">
                <ClipboardList size={16} className="text-teal-600" />
                <span className="text-sm font-bold text-slate-700 uppercase tracking-wide">
                  About the job
                </span>
                <span className="ml-auto text-sm font-bold text-teal-700" aria-live="polite">
                  Estimate {dollars(quote.estimate_cents)}
                </span>
              </div>
              <JobDetailsFields
                questions={quote.questions}
                answers={answers}
                onChange={setAnswers}
                errors={answerErrors}
              />
            </section>
          )}

          {/* ── Step 1: Date Picker ────────────────────────────────────────── */}
          <section>
            <div className="flex items-center gap-2 mb-3">
              <Calendar size={16} className="text-teal-600" />
              <span className="text-sm font-bold text-slate-700 uppercase tracking-wide">
                Select Date
              </span>
            </div>

            {/* Month nav */}
            <div className="flex items-center justify-between mb-2">
              <button
                onClick={prevMonth}
                className="p-1.5 rounded-full hover:bg-slate-100 transition-colors"
              >
                <ChevronLeft size={16} className="text-slate-600" />
              </button>
              <span className="text-sm font-bold text-slate-800">
                {MONTH_NAMES[calMonth]} {calYear}
              </span>
              <button
                onClick={nextMonth}
                className="p-1.5 rounded-full hover:bg-slate-100 transition-colors"
              >
                <ChevronRight size={16} className="text-slate-600" />
              </button>
            </div>

            {/* Day headers */}
            <div className="grid grid-cols-7 mb-1">
              {DAY_NAMES.map((d) => (
                <div key={d} className="text-center text-[11px] font-bold text-slate-400 py-1">
                  {d}
                </div>
              ))}
            </div>

            {/* Weeks */}
            {weeks.map((week, wi) => (
              <div key={wi} className="grid grid-cols-7">
                {week.map((day, di) => {
                  if (!day) return <div key={di} />;
                  const past = isPastDate(day);
                  const selected =
                    selectedDate && toLocalDate(day) === toLocalDate(selectedDate);
                  return (
                    <button
                      key={di}
                      disabled={past}
                      onClick={() => { setSelectedDate(day); setSelectedSlot(null); }}
                      className={`
                        m-0.5 rounded-xl py-2 text-sm font-semibold transition-all
                        ${past ? "text-slate-300 cursor-not-allowed" : "hover:bg-teal-50 text-slate-700"}
                        ${selected ? "!bg-teal-600 !text-white shadow-md shadow-teal-200" : ""}
                      `}
                    >
                      {day.getDate()}
                    </button>
                  );
                })}
              </div>
            ))}
          </section>

          {/* ── Step 2: Slot Selector ──────────────────────────────────────── */}
          {selectedDate && (
            <section>
              <div className="flex items-center gap-2 mb-3">
                <Clock size={16} className="text-teal-600" />
                <span className="text-sm font-bold text-slate-700 uppercase tracking-wide">
                  Select Time Slot
                </span>
                <span className="text-xs text-slate-400 ml-1">
                  {toLocalDate(selectedDate)}
                </span>
              </div>

              {slotsLoading ? (
                <div className="flex items-center gap-2 text-slate-400 py-4">
                  <Loader2 size={16} className="animate-spin" />
                  <span className="text-sm">Loading availability…</span>
                </div>
              ) : slots.length === 0 ? (
                <p className="text-sm text-slate-400 py-2">
                  No slots available on this date. Try another day.
                </p>
              ) : (
                <>
                  {usedFallback && (
                    <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2.5 mb-2 text-xs text-amber-800">
                      <span className="mt-0.5">⚠️</span>
                      <span>
                        <span className="font-bold">Suggested times only</span> — this provider hasn't set specific availability. These are general windows. The provider will confirm your chosen time after booking.
                      </span>
                    </div>
                  )}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {slots.map((slot) => (
                    <button
                      key={slot.id}
                      onClick={() => setSelectedSlot(slot)}
                      className={`
                        py-2.5 px-3 rounded-xl text-sm font-semibold border transition-all
                        ${
                          selectedSlot?.id === slot.id
                            ? "bg-teal-600 text-white border-teal-600 shadow-md shadow-teal-100"
                            : "bg-slate-50 text-slate-700 border-slate-200 hover:border-teal-300 hover:bg-teal-50"
                        }
                      `}
                    >
                      {slot.label}
                    </button>
                  ))}
                </div>
                </>
              )}
            </section>
          )}

          {/* ── Step 3: Address ────────────────────────────────────────────── */}
          {selectedSlot && (
            <section>
              <div className="flex items-center gap-2 mb-3">
                <MapPin size={16} className="text-teal-600" />
                <span className="text-sm font-bold text-slate-700 uppercase tracking-wide">
                  Service Address
                </span>
              </div>

              <div className="space-y-3">
                {savedAddresses.length > 0 && (
                  <div className="space-y-2" role="radiogroup" aria-label="Service address">
                    {savedAddresses.map((a) => (
                      <label
                        key={a.id}
                        className={`flex items-start gap-3 px-4 py-2.5 rounded-xl border cursor-pointer text-sm transition ${
                          addressChoice === a.id ? "border-teal-500 bg-teal-50/60" : "border-slate-200 hover:border-teal-300"
                        }`}
                      >
                        <input
                          type="radio"
                          name="address"
                          className="mt-1 accent-teal-600"
                          checked={addressChoice === a.id}
                          onChange={() => setAddressChoice(a.id)}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block font-semibold text-slate-800">
                            {a.label}{a.is_default && <span className="ml-2 text-[10px] font-bold uppercase text-teal-700">Default</span>}
                          </span>
                          <span className="block text-xs text-slate-500 truncate">
                            {a.line1}{a.line2 ? `, ${a.line2}` : ""}, {a.city}, {a.state} {a.postal_code}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={(e) => { e.preventDefault(); removeSavedAddress(a.id); }}
                          className="text-xs text-slate-400 hover:text-red-600"
                          aria-label={`Remove saved address ${a.label}`}
                        >
                          Remove
                        </button>
                      </label>
                    ))}
                    <label
                      className={`flex items-center gap-3 px-4 py-2.5 rounded-xl border cursor-pointer text-sm transition ${
                        addressChoice === NEW_ADDRESS ? "border-teal-500 bg-teal-50/60" : "border-slate-200 hover:border-teal-300"
                      }`}
                    >
                      <input
                        type="radio"
                        name="address"
                        className="accent-teal-600"
                        checked={addressChoice === NEW_ADDRESS}
                        onChange={() => setAddressChoice(NEW_ADDRESS)}
                      />
                      <span className="font-semibold text-slate-800">A different address</span>
                    </label>
                  </div>
                )}

                {addressChoice === NEW_ADDRESS && (<>
                <input
                  type="text"
                  placeholder="Street address"
                  value={addressStreet}
                  onChange={(e) => setAddressStreet(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-400 focus:border-transparent transition"
                />
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="text"
                    placeholder="City"
                    value={addressCity}
                    onChange={(e) => setAddressCity(e.target.value)}
                    className="px-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-400 col-span-1 transition"
                  />
                  <input
                    type="text"
                    placeholder="State (NJ)"
                    maxLength={2}
                    value={addressState}
                    onChange={(e) => setAddressState(e.target.value)}
                    className="px-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-400 transition"
                  />
                  <input
                    type="text"
                    placeholder="ZIP"
                    value={addressZip}
                    onChange={(e) => setAddressZip(e.target.value)}
                    className="px-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-400 transition"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    className="accent-teal-600"
                    checked={saveAddress}
                    onChange={(e) => setSaveAddress(e.target.checked)}
                  />
                  Save this address for next time
                </label>
                </>)}

                {/* Notes */}
                <textarea
                  rows={2}
                  placeholder="Notes for provider (optional)"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-400 resize-none transition"
                />

                {/* Photo (optional) */}
                <label className="flex items-center gap-3 px-4 py-3 rounded-xl border border-dashed border-slate-300 text-sm text-slate-600 cursor-pointer hover:border-teal-400 hover:bg-teal-50/40 transition">
                  <Camera size={18} className="text-teal-600 flex-shrink-0" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-slate-800 truncate">
                      {photo ? photo.name : "Add a photo of the problem (optional)"}
                    </span>
                    <span className="block text-xs text-slate-500">
                      JPEG or PNG, up to 5 MB. The provider sees it with an AI assessment.
                    </span>
                  </span>
                  {photo && (
                    <button
                      type="button"
                      onClick={(e) => { e.preventDefault(); setPhoto(null); }}
                      className="text-xs text-slate-500 hover:text-red-600"
                    >
                      Remove
                    </button>
                  )}
                  <input
                    type="file"
                    accept="image/jpeg,image/png"
                    className="sr-only"
                    aria-label="Photo of the problem (optional)"
                    onChange={(e) => {
                      const file = e.target.files?.[0] ?? null;
                      e.target.value = "";   // picking the same file again still fires
                      if (!file) return;
                      if (!["image/jpeg", "image/png"].includes(file.type)) {
                        setPhotoError("Please choose a JPEG or PNG photo.");
                      } else if (file.size > 5 * 1024 * 1024) {
                        setPhotoError("That photo is over 5 MB. Please choose a smaller one.");
                      } else {
                        setPhotoError(null);
                        setPhoto(file);
                      }
                    }}
                  />
                </label>
                {photoError && <p role="alert" className="text-xs text-red-600">{photoError}</p>}
              </div>
            </section>
          )}

          {/* ── Error ─────────────────────────────────────────────────────── */}
          {error && (
            <div
              ref={errorRef}
              role="alert"
              aria-live="assertive"
              className="flex items-start gap-2 bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 text-sm"
            >
              <AlertCircle size={16} className="mt-0.5 flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* ── Summary + Confirm ──────────────────────────────────────────── */}
          {selectedDate && selectedSlot && (
            <div className="bg-slate-50 rounded-2xl p-4 space-y-1 text-sm">
              <div className="flex justify-between text-slate-600">
                <span>Service</span>
                <span className="font-semibold text-slate-900">{serviceName}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Provider</span>
                <span className="font-semibold text-slate-900">{providerName}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Date</span>
                <span className="font-semibold text-slate-900">
                  {selectedDate.toLocaleDateString("en-US", {
                    weekday: "short", month: "short", day: "numeric",
                  })}
                </span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Time</span>
                <span className="font-semibold text-slate-900">{selectedSlot.label}</span>
              </div>
              {quote ? (
                <>
                  <div className="flex justify-between text-slate-600 pt-1 border-t border-slate-200 mt-1">
                    <span>
                      Base price
                      {quote.price_unit === "hourly" && (
                        <span className="text-xs text-slate-400">
                          {" "}({dollars(quote.price_cents)}/hr × {quote.duration_minutes / 60} hr)
                        </span>
                      )}
                    </span>
                    <span className="font-semibold text-slate-900">{dollars(quote.base_cents)}</span>
                  </div>
                  {quote.lines.map((l) => (
                    <div key={l.label} className="flex justify-between text-slate-600">
                      <span>{l.label}</span>
                      <span className="font-semibold text-slate-900">
                        {l.cents < 0 ? `−${dollars(-l.cents)}` : `+${dollars(l.cents)}`}
                      </span>
                    </div>
                  ))}
                  <div className="flex justify-between text-slate-600 pt-1 border-t border-slate-200 mt-1">
                    <span className="font-bold">Estimated price</span>
                    <span className="font-bold text-teal-700">{dollars(quote.estimate_cents)}</span>
                  </div>
                  <p className="text-[11px] text-slate-400">The provider confirms the final price on site.</p>
                </>
              ) : (
                <div className="flex justify-between text-slate-600 pt-1 border-t border-slate-200 mt-1">
                  <span className="font-bold">Estimated Price</span>
                  <span className="font-bold text-teal-700">${servicePrice}</span>
                </div>
              )}
            </div>
          )}

          {/* ── Validation hint ──────────────────────────────────────────── */}
          {(!selectedDate || !selectedSlot) && (
            <p className="text-xs text-slate-500 -mt-1">
              {!selectedDate
                ? "Pick a date to see available time slots."
                : "Pick a time slot to confirm your booking."}
            </p>
          )}
          {selectedDate && selectedSlot && !addressReady && (
            <p className="text-xs text-slate-500 -mt-1">
              Enter the street, city, 2-letter state and ZIP where the job will happen.
            </p>
          )}

          {/* ── Actions ────────────────────────────────────────────────────── */}
          <div className="flex gap-3 pb-1">
            <button
              onClick={onClose}
              className="flex-1 py-3 rounded-2xl border border-slate-200 text-slate-600 font-semibold text-sm hover:bg-slate-50 transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={handleBook}
              disabled={!canBook}
              className={`
                flex-1 py-3 rounded-2xl font-bold text-sm transition-all flex items-center justify-center gap-2
                ${canBook
                  ? "bg-teal-600 text-white hover:bg-teal-700 shadow-lg shadow-teal-200 active:scale-[0.98]"
                  : "bg-slate-100 text-slate-400 cursor-not-allowed"}
              `}
            >
              {submitting ? (
                <>
                  <Loader2 size={16} className="animate-spin" />
                  Booking…
                </>
              ) : (
                "Confirm Booking"
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
