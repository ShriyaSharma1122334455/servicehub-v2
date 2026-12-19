// Complaints about a booking. Two steps, on purpose:
//   1. checkComplaint: the chat assistant drafts one (nothing is saved)
//   2. fileComplaint:  the customer presses "File complaint" (POST /api/complaints)
// The assistant can only ever do step 1, so a tricked or confused model can't
// file anything; a person always confirms. Both steps run the same checks.
import { z } from 'zod';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// What went wrong → how the support queue treats it (complaints.type, .priority).
export const COMPLAINT_CATEGORIES = {
  no_show: { label: 'Provider didn\'t show up', type: 'complaint', priority: 'high' },
  late:    { label: 'Provider was very late',   type: 'complaint', priority: 'medium' },
  quality: { label: 'Poor quality of work',     type: 'complaint', priority: 'medium' },
  damage:  { label: 'Damage to my home',        type: 'incident',  priority: 'high' },
  billing: { label: 'Price or billing problem', type: 'complaint', priority: 'medium' },
  safety:  { label: 'Safety or conduct concern', type: 'incident', priority: 'urgent' },
  other:   { label: 'Something else',           type: 'complaint', priority: 'low' },
};

export const complaintSchema = z.object({
  booking_id:  z.string().regex(UUID_RE, 'booking_id must be a valid id'),
  category:    z.enum(Object.keys(COMPLAINT_CATEGORIES)),
  subject:     z.string().trim().min(5, 'Subject must be 5-120 characters').max(120, 'Subject must be 5-120 characters'),
  description: z.string().trim().min(10, 'Please describe what happened (at least 10 characters)').max(2000),
});

/**
 * Checks a complaint without saving it: the booking must be this customer's.
 * @returns {{ ok: true, draft } | { ok: false, error }}
 *   draft = the input plus booking_label ("Drain cleaning · Rivera Plumbing · Dec 8")
 */
export async function checkComplaint(db, userId, input) {
  const parsed = complaintSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
  }
  const c = parsed.data;
  const { rows } = await db.query(
    `SELECT s.name AS service, p.business_name AS provider,
            to_char(lower(b.scheduled_period) AT TIME ZONE p.time_zone, 'Mon FMDD, YYYY') AS day
       FROM bookings b
       JOIN provider_services ps ON ps.id = b.provider_service_id
       JOIN services s  ON s.id = ps.service_id
       JOIN providers p ON p.user_id = b.provider_id
      WHERE b.id = $1 AND b.customer_id = $2`,
    [c.booking_id, userId],
  );
  // Someone else's booking looks the same as a missing one.
  if (!rows[0]) return { ok: false, error: 'No booking with that id belongs to this customer.' };
  const b = rows[0];
  return { ok: true, draft: { ...c, booking_label: `${b.service} · ${b.provider} · ${b.day}` } };
}

/** Saves a checked complaint. Returns { id, reference, status }. */
export async function fileComplaint(db, userId, draft) {
  const cat = COMPLAINT_CATEGORIES[draft.category];
  const { rows } = await db.query(
    `INSERT INTO complaints (user_id, booking_id, type, priority, subject, description)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, reference, status, created_at`,
    [userId, draft.booking_id, cat.type, cat.priority,
     `[${cat.label}] ${draft.subject}`.slice(0, 200), draft.description],
  );
  return rows[0];
}
