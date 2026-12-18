// ── Notifications (the bell icon) ─────────────────────────────────────────
// Written by the background worker (src/queue/handlers.js); read here.
import { query } from '../config/database.js';

const LIMIT = 20;

// GET /api/notifications → the 20 newest, plus how many are unread.
export const listNotifications = async (req, res) => {
  try {
    const [list, unread] = await Promise.all([
      query(
        `SELECT id, kind, title, body, booking_id, read_at, created_at
           FROM notifications
          WHERE user_id = $1
          ORDER BY created_at DESC
          LIMIT $2`,
        [req.user.id, LIMIT],
      ),
      query('SELECT count(*) AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [req.user.id]),
    ]);
    return res.json({ success: true, unread_count: unread.rows[0].n, data: list.rows });
  } catch (err) {
    console.error('listNotifications error:', err);
    return res.status(500).json({ success: false, error: 'Failed to load notifications' });
  }
};

// POST /api/notifications/read → marks all of the user's notifications read.
export const markAllRead = async (req, res) => {
  try {
    const { rowCount } = await query(
      'UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL',
      [req.user.id],
    );
    return res.json({ success: true, marked: rowCount });
  } catch (err) {
    console.error('markAllRead error:', err);
    return res.status(500).json({ success: false, error: 'Failed to update notifications' });
  }
};
