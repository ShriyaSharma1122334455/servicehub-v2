import React, { useState, useEffect } from "react";
import { ArrowLeft, Loader2, Save, User as UserIcon, CheckCircle, AlertCircle, Briefcase } from "lucide-react";
import { API_BASE, authFetch } from "../lib/session";
import {
  formatUsPhone,
  validateField,
  validateEditProfileForm,
  type EditProfileFormData,
  type FormErrors,
  type ProfileField,
} from "../lib/profileValidation";

// Edit your own profile (PUT /api/users/me). Everyone: name, phone, date of
// birth. Providers also: business name, about, years of experience. Only the
// fields that changed are sent; clearing an optional field sends "".

interface EditProfileProps {
  onNavigate: (path: string) => void;
  currentUser?: { email?: string; role?: string } | null;
  onProfileUpdate?: (newName: string) => void;
}

type Me = {
  type: "user" | "provider";
  full_name?: string | null;
  email?: string | null;
  phone?: string | null;
  dob?: string | null;
  business_name?: string | null;
  description?: string | null;
  years_experience?: number | null;
};

const USER_FIELDS: ProfileField[] = ["full_name", "phone", "dob"];
const PROVIDER_FIELDS: ProfileField[] = ["business_name", "description", "years_experience"];

const EMPTY: EditProfileFormData = {
  full_name: "", phone: "", dob: "", business_name: "", description: "", years_experience: "",
};

const toForm = (me: Me): EditProfileFormData => ({
  full_name: me.full_name ?? "",
  phone: formatUsPhone(me.phone),
  dob: me.dob ?? "",
  business_name: me.business_name ?? "",
  description: me.description ?? "",
  years_experience: me.years_experience == null ? "" : String(me.years_experience),
});

const inputClass = (bad: boolean) =>
  `w-full px-4 py-3 rounded-2xl border text-slate-800 placeholder-slate-300 focus:outline-none focus:ring-2 focus:ring-teal-400 focus:border-transparent transition ${
    bad ? "border-red-400 bg-red-50" : "border-slate-200 bg-white"
  }`;

const Label: React.FC<{ htmlFor: string; optional?: boolean; children: React.ReactNode }> = ({ htmlFor, optional, children }) => (
  <label htmlFor={htmlFor} className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">
    {children}{" "}
    {optional ? (
      <span className="text-slate-300 font-normal normal-case">(optional)</span>
    ) : (
      <span className="text-red-400">*</span>
    )}
  </label>
);

export const EditProfile: React.FC<EditProfileProps> = ({ onNavigate, currentUser, onProfileUpdate }) => {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isProvider, setIsProvider] = useState(false);
  const [email, setEmail] = useState("");
  const [formData, setFormData] = useState<EditProfileFormData>(EMPTY);
  const [initialData, setInitialData] = useState<EditProfileFormData | null>(null);
  const [errors, setErrors] = useState<FormErrors>({});
  const [touched, setTouched] = useState<Partial<Record<ProfileField, boolean>>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const fields = isProvider ? [...USER_FIELDS, ...PROVIDER_FIELDS] : USER_FIELDS;

  useEffect(() => {
    if (!currentUser?.email) {
      onNavigate("/login");
      return;
    }
    let cancelled = false;
    (async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const res = await authFetch(`${API_BASE}/api/users/me`);
        const json = await res.json();
        if (cancelled) return;
        if (!res.ok || !json.success) throw new Error(json.error || "Failed to load profile");
        const me = json.data as Me;
        setIsProvider(me.type === "provider");
        setEmail(me.email ?? currentUser.email ?? "");
        const initial = toForm(me);
        setFormData(initial);
        setInitialData(initial);
      } catch (err) {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : "Failed to load profile");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
    // onNavigate is a stable navigation helper — not a data dependency
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.email]);

  const changed = initialData ? fields.filter((f) => formData[f].trim() !== initialData[f].trim()) : [];
  const hasChanges = changed.length > 0;

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const name = e.target.name as ProfileField;
    const { value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    setSuccessMessage(null);
    setSubmitError(null);
    if (touched[name]) setErrors((prev) => ({ ...prev, [name]: validateField(name, value) }));
  };

  const handleBlur = (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const name = e.target.name as ProfileField;
    setTouched((prev) => ({ ...prev, [name]: true }));
    setErrors((prev) => ({ ...prev, [name]: validateField(name, e.target.value) }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(Object.fromEntries(fields.map((f) => [f, true])));
    const { isValid, errors: found } = validateEditProfileForm(formData, fields);
    setErrors(found);
    if (!isValid || !initialData) return;

    const payload: Record<string, string | number> = {};
    for (const f of changed) {
      const v = formData[f].trim();
      payload[f] = f === "years_experience" && v !== "" ? Number(v) : v;
    }

    setIsSubmitting(true);
    setSubmitError(null);
    setSuccessMessage(null);
    try {
      const res = await authFetch(`${API_BASE}/api/users/me`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        if (json.errors) setErrors(json.errors as FormErrors);
        setSubmitError(json.error || "Failed to update profile. Please try again.");
        return;
      }
      // Show what the server saved (e.g. the phone as it formats it).
      const saved = toForm(json.data as Me);
      setFormData(saved);
      setInitialData(saved);
      setSuccessMessage("Profile updated.");
      if (payload.full_name !== undefined) onProfileUpdate?.(saved.full_name);
      setTimeout(() => onNavigate("/profile/me"), 1200);
    } catch {
      setSubmitError("Network error. Please check your connection and try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-[calc(100vh-140px)] flex flex-col items-center justify-center">
        <Loader2 className="h-10 w-10 text-teal-600 animate-spin" />
        <p className="mt-4 text-slate-500 font-medium">Loading profile…</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="min-h-[calc(100vh-140px)] flex flex-col items-center justify-center px-4">
        <div className="glass-panel p-8 rounded-[3rem] text-center max-w-md">
          <div className="h-16 w-16 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <AlertCircle className="h-8 w-8 text-red-600" />
          </div>
          <h2 className="text-2xl font-bold text-slate-900 mb-2">Could Not Load Profile</h2>
          <p className="text-slate-500 mb-6">{loadError}</p>
          <button
            onClick={() => onNavigate("/profile/me")}
            className="px-6 py-3 bg-slate-900 text-white rounded-full font-bold hover:bg-slate-800 transition-all"
          >
            Back to Profile
          </button>
        </div>
      </div>
    );
  }

  const showError = (f: ProfileField) => (touched[f] && errors[f] ? errors[f] : undefined);
  const fieldError = (f: ProfileField) => {
    const msg = showError(f);
    return msg ? <p id={`${f}-error`} className="mt-1.5 text-xs text-red-500 font-medium">{msg}</p> : null;
  };
  const aria = (f: ProfileField) => ({
    "aria-invalid": !!showError(f),
    "aria-describedby": showError(f) ? `${f}-error` : undefined,
  });

  const aboutLength = formData.description.length;
  const isDisabled = isSubmitting || !hasChanges || Object.values(errors).some(Boolean);

  return (
    <div className="min-h-[calc(100vh-140px)] py-12 px-4">
      <div className="max-w-2xl mx-auto">
        <button
          onClick={() => onNavigate("/profile/me")}
          className="flex items-center gap-2 text-slate-500 hover:text-slate-900 font-medium mb-8 transition-colors"
        >
          <ArrowLeft className="h-5 w-5" />
          Back to Profile
        </button>

        <div className="glass-panel rounded-[3rem] overflow-hidden">
          <div className="bg-gradient-to-r from-slate-900 to-slate-700 h-24 flex items-center px-8">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-full bg-white/10 flex items-center justify-center">
                <UserIcon className="h-5 w-5 text-white" />
              </div>
              <h1 className="text-2xl font-bold text-white">Edit Profile</h1>
            </div>
          </div>

          <form onSubmit={handleSubmit} noValidate className="px-8 py-8 space-y-6">
            {successMessage && (
              <div role="status" className="flex items-center gap-3 p-4 bg-emerald-50 border border-emerald-200 rounded-2xl">
                <CheckCircle className="h-5 w-5 text-emerald-500 shrink-0" />
                <p className="text-sm font-semibold text-emerald-700">{successMessage}</p>
              </div>
            )}
            {submitError && (
              <div role="alert" className="flex items-center gap-3 p-4 bg-red-50 border border-red-200 rounded-2xl">
                <AlertCircle className="h-5 w-5 text-red-500 shrink-0" />
                <p className="text-sm font-semibold text-red-700">{submitError}</p>
              </div>
            )}

            <div>
              <Label htmlFor="full_name">Full Name</Label>
              <input
                id="full_name" name="full_name" type="text" autoComplete="name" maxLength={100}
                value={formData.full_name} onChange={handleChange} onBlur={handleBlur}
                placeholder="Your full name" className={inputClass(!!showError("full_name"))} {...aria("full_name")}
              />
              {fieldError("full_name")}
            </div>

            <div>
              <label htmlFor="email" className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">
                Email
              </label>
              <input
                id="email" type="email" value={email} readOnly disabled
                className="w-full px-4 py-3 rounded-2xl border border-slate-100 bg-slate-50 text-slate-400 cursor-not-allowed"
              />
              <p className="mt-1.5 text-xs text-slate-400">Your email is your login, so it can't be changed here.</p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <div>
                <Label htmlFor="phone" optional>Phone</Label>
                <input
                  id="phone" name="phone" type="tel" autoComplete="tel"
                  value={formData.phone} onChange={handleChange} onBlur={handleBlur}
                  placeholder="(973) 555-0123" className={inputClass(!!showError("phone"))} {...aria("phone")}
                />
                {fieldError("phone")}
              </div>
              <div>
                <Label htmlFor="dob" optional>Date of Birth</Label>
                <input
                  id="dob" name="dob" type="date" autoComplete="bday"
                  value={formData.dob} onChange={handleChange} onBlur={handleBlur}
                  className={inputClass(!!showError("dob"))} {...aria("dob")}
                />
                {fieldError("dob")}
              </div>
            </div>

            {isProvider && (
              <fieldset className="space-y-6 pt-2 border-t border-slate-100">
                <legend className="flex items-center gap-2 text-sm font-bold text-slate-800 pt-6">
                  <Briefcase className="h-4 w-4 text-teal-600" />
                  Your business
                </legend>

                <div>
                  <Label htmlFor="business_name">Business Name</Label>
                  <input
                    id="business_name" name="business_name" type="text" autoComplete="organization" maxLength={120}
                    value={formData.business_name} onChange={handleChange} onBlur={handleBlur}
                    className={inputClass(!!showError("business_name"))} {...aria("business_name")}
                  />
                  {fieldError("business_name")}
                </div>

                <div>
                  <Label htmlFor="years_experience" optional>Years of Experience</Label>
                  <input
                    id="years_experience" name="years_experience" type="number" inputMode="numeric" min={0} max={80}
                    value={formData.years_experience} onChange={handleChange} onBlur={handleBlur}
                    className={`${inputClass(!!showError("years_experience"))} sm:max-w-[10rem]`} {...aria("years_experience")}
                  />
                  {fieldError("years_experience")}
                </div>

                <div>
                  <Label htmlFor="description" optional>About Your Business</Label>
                  <textarea
                    id="description" name="description" rows={5} maxLength={1000}
                    value={formData.description} onChange={handleChange} onBlur={handleBlur}
                    placeholder="What you do, where you work, what customers can expect…"
                    className={`${inputClass(!!showError("description"))} resize-none`} {...aria("description")}
                  />
                  <div className="flex items-center justify-between mt-1.5">
                    {fieldError("description") ?? <span />}
                    <p className={`text-xs font-medium ${aboutLength > 900 ? "text-amber-500" : "text-slate-400"}`}>
                      {aboutLength}/1000
                    </p>
                  </div>
                </div>
              </fieldset>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => onNavigate("/profile/me")}
                className="px-6 py-3 rounded-full font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 transition-all"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isDisabled}
                className="inline-flex items-center gap-2 px-6 py-3 bg-teal-600 text-white font-bold rounded-full hover:bg-teal-700 disabled:opacity-40 disabled:cursor-not-allowed transition-all shadow-md hover:shadow-lg"
              >
                {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                {isSubmitting ? "Saving…" : "Save Changes"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
