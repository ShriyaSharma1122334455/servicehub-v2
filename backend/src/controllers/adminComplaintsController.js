// Support queue: admins work through the complaints customers file from the chat.
//
//   GET   /api/admin/complaints?status=&type=&q=   the queue, with counts per status
//   PATCH /api/admin/complaints/:id                 status, priority, taking it, resolution note
//
// When the status changes, the person who filed it gets an in-app
// notification, and the chat assistant can read them the resolution note.
import { z } from 'zod';
import { query, withTransaction } from '../config/database.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const STATUSES = ['open', 'in_progress', 'resolved', 'closed'];
const ACTIVE = ['open', 'in_progress'];
const PRIORITIES = ['low', 'medium', 'high', 'urgent'];
const TYPES = ['complaint', 'incident', 'feedback'];

const fail = (res, status, error, extra = {}) => res.status(status).json({ success: false, error, ...extra });
const zodFail = (res, err) => fail(res, 400, err.issues[0]?.message ?? 'Invalid input', {
  details: err.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
});

// One complaint with who filed it, the booking it's about and who has it.
const SELECT_COMPLAINT = `
  SELECT c.id, c.reference, c.type, c.subject, c.description, c.priority, c.status,
         c.resolution_note, c.created_at, c.updated_at, c.resolved_at,
         json_build_object('id', u.id, 'name', u.full_name, 'email', u.email, 'role', u.role) AS filed_by,
         CASE WHEN b.id IS NULL THEN NULL ELSE json_build_object(
           'id', b.id, 'status', b.status, 'starts_at', lower(b.scheduled_period),
           'service', s.name, 'provider', p.business_name, 'customer', cu.full_name
         ) END AS booking,
         CASE WHEN a.id IS NULL THEN NULL ELSE json_build_object('id', a.id, 'name', a.full_name) END AS assigned_to
    FROM complaints c
    JOIN users u                   ON u.id = c.user_id
    LEFT JOIN bookings b           ON b.id = c.booking_id
    LEFT JOIN provider_services ps ON ps.id = b.provider_service_id
    LEFT JOIN services s           ON s.id = ps.service_id
    LEFT JOIN providers p          ON p.user_id = b.provider_id
    LEFT JOIN users cu             ON cu.id = b.customer_id
    LEFT JOIN users a              ON a.id = c.assigned_to`;

// ── GET /api/admin/complaints ─────────────────────────────────────────────
const listSchema = z.object({
  // "active" = open + in progress, the default view.
  status: z.enum(['active', 'all', ...STATUSES]).default('active'),
  type:   z.enum(TYPES).optional(),
  q:      z.string().trim().max(100).optional(),
});

export const listComplaints = async (req, res) => {
  const parsed = listSchema.safeParse(req.query);
  if (!parsed.success) return zodFail(res, parsed.error);
  const { status, type, q } = parsed.data;

  const where = [];
  const params = [];
  const add = (sql, value) => { params.push(value); where.push(sql.replace('?', `$${params.length}`)); };
  if (status === 'active') add('c.status = ANY(?::complaint_status[])', ACTIVE);
  else if (status !== 'all') add('c.status = ?::complaint_status', status);
  if (type) add('c.type = ?::complaint_type', type);
  if (q) {
    // Typed text is matched literally: % and _ aren't wildcards here.
    params.push(`%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`);
    const p = `$${params.length}`;
    where.push(`(c.reference ILIKE ${p} OR c.subject ILIKE ${p} OR u.email ILIKE ${p} OR u.full_name ILIKE ${p})`);
  }

  try {
    const [list, counts] = await Promise.all([
      query(
        `${SELECT_COMPLAINT}
         ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
         ORDER BY (c.status IN ('open', 'in_progress')) DESC,
                  -- Waiting work: most urgent first, then oldest first.
                  CASE WHEN c.status IN ('open', 'in_progress') THEN c.priority END DESC,
                  CASE WHEN c.status IN ('open', 'in_progress') THEN c.created_at END ASC,
                  c.updated_at DESC
         LIMIT 100`,
        params,
      ),
      query('SELECT status, count(*)::int AS n FROM complaints GROUP BY status'),
    ]);
    const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0]));
    for (const r of counts.rows) byStatus[r.status] = r.n;
    return res.json({ success: true, data: { complaints: list.rows, counts: byStatus } });
  } catch (err) {
    console.error('listComplaints error:', err);
    return fail(res, 500, 'Could not load complaints');
  }
};

// ── PATCH /api/admin/complaints/:id ───────────────────────────────────────
const updateSchema = z.strictObject({
  status:          z.enum(STATUSES).optional(),
  priority:        z.enum(PRIORITIES).optional(),
  // Shown to the customer, so it's required to resolve or close.
  resolution_note: z.string().trim().max(2000).transform((s) => s || null).nullable().optional(),
  assigned_to_me:  z.boolean().optional(),
}).refine((b) => Object.keys(b).length > 0, { message: 'Nothing to change' });

const STATUS_TITLES = {
  open:        'is open again',
  in_progress: 'is being looked at',
  resolved:    'is resolved',
  closed:      'is closed',
};

export const updateComplaint = async (req, res) => {
  const { id } = req.params;
  if (!UUID_RE.test(id)) return fail(res, 404, 'Complaint not found');
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) return zodFail(res, parsed.error);
  const input = parsed.data;
  const me = req.user.id;

  try {
    const outcome = await withTransaction(async (client) => {
      // Locked, so two admins saving at once apply one after the other.
      const { rows } = await client.query(
        'SELECT id, reference, user_id, booking_id, status, priority, resolution_note, assigned_to FROM complaints WHERE id = $1 FOR UPDATE',
        [id],
      );
      const cur = rows[0];
      if (!cur) return { status: 404, error: 'Complaint not found' };

      const status = input.status ?? cur.status;
      const note = input.resolution_note !== undefined ? input.resolution_note : cur.resolution_note;
      if (!ACTIVE.includes(status) && !note) {
        return { status: 400, error: `Write a resolution note before marking it ${status}. The customer sees it.` };
      }

      let assignedTo = cur.assigned_to;
      if (input.assigned_to_me === true) assignedTo = me;
      else if (input.assigned_to_me === false) assignedTo = null;
      else if (status === 'in_progress' && !cur.assigned_to) assignedTo = me;   // picking it up

      await client.query(
        `UPDATE complaints
            SET status = $2::complaint_status, priority = $3::complaint_priority,
                resolution_note = $4, assigned_to = $5,
                -- Reopened: no longer resolved. Resolved/closed: the trigger stamps it.
                resolved_at = CASE WHEN $2 IN ('open', 'in_progress') THEN NULL ELSE resolved_at END
          WHERE id = $1`,
        [id, status, input.priority ?? cur.priority, note, assignedTo],
      );

      if (status !== cur.status) {
        await client.query(
          `INSERT INTO notifications (user_id, booking_id, kind, title, body)
           VALUES ($1, $2, $3, $4, $5)`,
          [
            cur.user_id, cur.booking_id, `complaint_${status}`,
            `Your complaint ${cur.reference} ${STATUS_TITLES[status]}`,
            ACTIVE.includes(status) ? 'Our support team will update you here.' : note.slice(0, 1000),
          ],
        );
      }

      const updated = await client.query(`${SELECT_COMPLAINT} WHERE c.id = $1`, [id]);
      return { status: 200, data: updated.rows[0] };
    });

    if (outcome.error) return fail(res, outcome.status, outcome.error);
    return res.json({ success: true, data: outcome.data });
  } catch (err) {
    console.error('updateComplaint error:', err);
    return fail(res, 500, 'Could not update the complaint');
  }
};
