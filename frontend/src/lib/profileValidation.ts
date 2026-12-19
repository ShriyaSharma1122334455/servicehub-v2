// Checks for the Edit Profile form. They mirror the server's rules
// (backend/src/controllers/userController.js), which have the final say; these
// only let the form point at a mistake before sending.

export type ProfileField =
  | "full_name" | "phone" | "dob"
  | "business_name" | "description" | "years_experience";

export type FormErrors = Partial<Record<ProfileField, string>>;

export type EditProfileFormData = Record<ProfileField, string>;

const FULL_NAME_RE = /^[\p{L}\s'.-]+$/u;

/** "+19735550123" → "(973) 555-0123", for showing a stored number. */
export function formatUsPhone(e164: string | null | undefined): string {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164 ?? "");
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : e164 ?? "";
}

function phoneDigits(phone: string): string | null {
  const d = phone.replace(/\D/g, "");
  if (d.length === 10) return d;
  if (d.length === 11 && d.startsWith("1")) return d.slice(1);
  return null;
}

export function validateField(name: ProfileField, value: string): string | undefined {
  const v = value.trim();
  switch (name) {
    case "full_name":
      if (v.length < 2 || v.length > 100) return "Full name must be 2-100 characters";
      if (!FULL_NAME_RE.test(v)) return "Full name may only contain letters, spaces, hyphens, apostrophes or periods";
      return undefined;
    case "phone":
      return v && !phoneDigits(v) ? "Enter a 10-digit US phone number, e.g. (973) 555-0123" : undefined;
    case "dob": {
      if (!v) return undefined;
      const d = new Date(`${v}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(d.getTime())) return "Date of birth must be a real date";
      if (v < "1900-01-01") return "Date of birth must be after 1900";
      const today = new Date();
      let age = today.getUTCFullYear() - d.getUTCFullYear();
      const m = today.getUTCMonth() - d.getUTCMonth();
      if (m < 0 || (m === 0 && today.getUTCDate() < d.getUTCDate())) age -= 1;
      return age < 18 ? "You must be at least 18 years old" : undefined;
    }
    case "business_name":
      return v.length < 2 || v.length > 120 ? "Business name must be 2-120 characters" : undefined;
    case "description":
      return v.length > 1000 ? "About your business must be at most 1000 characters" : undefined;
    case "years_experience":
      if (!v) return undefined;
      return /^\d+$/.test(v) && Number(v) <= 80 ? undefined : "Years of experience must be 0-80";
  }
}

export function validateEditProfileForm(
  formData: EditProfileFormData,
  fields: ProfileField[],
): { isValid: boolean; errors: FormErrors } {
  const errors: FormErrors = {};
  for (const f of fields) {
    const e = validateField(f, formData[f]);
    if (e) errors[f] = e;
  }
  return { isValid: Object.keys(errors).length === 0, errors };
}
