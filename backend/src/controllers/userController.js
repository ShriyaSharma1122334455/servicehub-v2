import { z } from 'zod';
import { query, withTransaction } from '../config/database.js';
import { PROFILE_NOT_FOUND_MESSAGE } from '../utils/internalUser.js';

// getMe — GET /api/users/me (PostgreSQL)
// The logged-in user's profile. Providers also get their business details and
// trades. req.user.id is the users.id from our own access token.

export const getMe = async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT u.id, u.email, u.full_name, u.phone, u.dob, u.avatar_url, u.role,
              u.verification_status, u.email_verified_at, u.created_at,
              p.user_id IS NOT NULL                  AS has_provider_profile,
              p.business_name, p.description, p.years_experience, p.service_radius_km,
              p.rating_count,
              CASE WHEN p.rating_count > 0
                   THEN round(p.rating_sum::numeric / p.rating_count, 2)::float8
              END                                    AS rating_avg,
              coalesce((SELECT json_agg(json_build_object('category_id', pc.category_id)
                                        ORDER BY pc.category_id)
                          FROM provider_categories pc
                         WHERE pc.provider_id = u.id), '[]'::json) AS service_categories
         FROM users u
         LEFT JOIN providers p ON p.user_id = u.id
        WHERE u.id = $1 AND u.deleted_at IS NULL`,
      [req.user.id],
    );
    const user = rows[0];
    if (!user) {
      return res.status(404).json({ success: false, error: PROFILE_NOT_FOUND_MESSAGE });
    }

    const common = {
      full_name:          user.full_name,
      email:              user.email,
      phone:              user.phone,
      dob:                user.dob,
      bio:                null,
      avatar_url:         user.avatar_url,
      role:               user.role,
      verificationStatus: user.verification_status,
      emailVerified:      user.email_verified_at !== null,
    };

    if (user.role === 'provider') {
      return res.json({
        success: true,
        data: {
          type:               'provider',
          id:                 user.has_provider_profile ? user.id : null,
          business_name:      user.business_name,
          description:        user.description,
          years_experience:   user.years_experience,
          service_radius_km:  user.service_radius_km,
          rating_avg:         user.rating_avg,
          rating_count:       user.rating_count,
          service_categories: user.service_categories,
          ...common,
          profile_incomplete: !user.has_provider_profile,
        },
      });
    }

    return res.json({
      success: true,
      data: {
        type:                'user',
        id:                  user.id,
        verification_status: user.verification_status,
        created_at:          user.created_at,
        ...common,
      },
    });
  } catch (err) {
    console.error('Error fetching me:', err);
    res.status(500).json({ success: false, error: 'Failed to fetch profile' });
  }
};

// ── PUT /api/users/me (PostgreSQL) ─────────────────────────────────────────
// Edit your own profile. Send only the fields that changed; an empty string
// clears an optional field. Providers can also edit their business details.
// Email can't be changed here (it is the login), nor can the role.

// "(973) 555-0123", "973-555-0123", "+1 973 555 0123" → "+19735550123", the
// E.164 form the users.phone check expects. US numbers only, like addresses.
export function normalizeUsPhone(raw) {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return null;
}

// Whole years between a YYYY-MM-DD birthday and today (UTC).
export function ageOn(dob, today = new Date()) {
  const d = new Date(`${dob}T00:00:00Z`);
  let age = today.getUTCFullYear() - d.getUTCFullYear();
  const m = today.getUTCMonth() - d.getUTCMonth();
  if (m < 0 || (m === 0 && today.getUTCDate() < d.getUTCDate())) age -= 1;
  return age;
}

// '' or null clears an optional field. '' is turned into null first (rather
// than a union with z.literal('')), so a bad value gets one clear message.
const optional = (schema) => z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
  schema.nullable(),
).optional();

export const updateMeSchema = z.object({
  full_name: z.string().trim()
    .min(2, 'Full name must be 2-100 characters').max(100, 'Full name must be 2-100 characters')
    .regex(/^[\p{L}\s'.-]+$/u, 'Full name may only contain letters, spaces, hyphens, apostrophes or periods')
    .optional(),
  phone: optional(z.string().trim().transform((v, ctx) => {
    const e164 = normalizeUsPhone(v);
    if (!e164) ctx.addIssue({ code: 'custom', message: 'Enter a 10-digit US phone number, e.g. (973) 555-0123' });
    return e164 ?? v;
  })),
  // One check that stops at the first problem, so a bad date gets one message.
  dob: optional(z.string().trim().superRefine((d, ctx) => {
    const real = /^\d{4}-\d{2}-\d{2}$/.test(d)
      && !Number.isNaN(Date.parse(`${d}T00:00:00Z`))
      && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;   // no Feb 31
    const message = !real ? 'Date of birth must be a real date (YYYY-MM-DD)'
      : d < '1900-01-01' ? 'Date of birth must be after 1900'
      : ageOn(d) < 18 ? 'You must be at least 18 years old'
      : null;
    if (message) ctx.addIssue({ code: 'custom', message });
  })),
  // Providers only
  business_name: z.string().trim()
    .min(2, 'Business name must be 2-120 characters').max(120, 'Business name must be 2-120 characters')
    .optional(),
  description: optional(z.string().trim().max(1000, 'About your business must be at most 1000 characters')),
  years_experience: optional(z.coerce.number().int('Years of experience must be a whole number')
    .min(0, 'Years of experience must be 0-80').max(80, 'Years of experience must be 0-80')),
}).strict();   // email, role or anything else → 400, not silently ignored

const USER_FIELDS = ['full_name', 'phone', 'dob'];
const PROVIDER_FIELDS = ['business_name', 'description', 'years_experience'];

export const updateMe = async (req, res) => {
  const parsed = updateMeSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    // { field: message }, so the form can show each error next to its field.
    const errors = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path[0] ?? 'form';
      errors[field] ??= issue.code === 'unrecognized_keys'
        ? `These can't be changed here: ${issue.keys.join(', ')}`
        : issue.message;
    }
    return res.status(400).json({ success: false, error: 'Please check the highlighted fields.', errors });
  }
  const input = parsed.data;

  const userSet = USER_FIELDS.filter((f) => input[f] !== undefined);
  const providerSet = PROVIDER_FIELDS.filter((f) => input[f] !== undefined);

  if (!userSet.length && !providerSet.length) {
    return res.status(400).json({ success: false, error: 'Nothing to update.' });
  }
  if (providerSet.length && req.user.role !== 'provider') {
    return res.status(403).json({ success: false, error: 'Only providers have business details.' });
  }

  try {
    // One transaction: a provider's name and business details change together or not at all.
    await withTransaction(async (client) => {
      // Column names come from the fixed lists above, never from the request.
      if (userSet.length) {
        await client.query(
          `UPDATE users SET ${userSet.map((f, i) => `${f} = $${i + 2}`).join(', ')}
            WHERE id = $1 AND deleted_at IS NULL`,
          [req.user.id, ...userSet.map((f) => input[f])],
        );
      }
      if (providerSet.length) {
        await client.query(
          `UPDATE providers SET ${providerSet.map((f, i) => `${f} = $${i + 2}`).join(', ')}
            WHERE user_id = $1`,
          [req.user.id, ...providerSet.map((f) => input[f])],
        );
      }
    }, { actorId: req.user.id });
  } catch (err) {
    console.error('updateMe error:', err);
    return res.status(500).json({ success: false, error: 'Failed to update profile' });
  }

  // Answer with the same shape as GET /me, so the page shows the saved values.
  return getMe(req, res);
};
