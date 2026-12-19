import { query, withTransaction } from '../config/database.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── GET /api/addresses ────────────────────────────────────────────────────
// The signed-in user's saved addresses, default first, then newest.
export const listAddresses = async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT id, label, line1, line2, city, state, postal_code, is_default
         FROM addresses
        WHERE user_id = $1
        ORDER BY is_default DESC, created_at DESC`,
      [req.user.id],
    );
    return res.json({ success: true, count: rows.length, data: rows });
  } catch (err) {
    console.error('listAddresses error:', err);
    return res.status(500).json({ success: false, error: 'Failed to load addresses' });
  }
};

// ── DELETE /api/addresses/:id ─────────────────────────────────────────────
// Past bookings keep their own copy of the address (bookings.address_*), and
// their address_id becomes NULL (ON DELETE SET NULL), so deleting is safe.
// If the default goes, the newest remaining address becomes the default.
export const deleteAddress = async (req, res) => {
  if (!UUID_RE.test(req.params.id)) {
    return res.status(404).json({ success: false, error: 'Address not found' });
  }
  try {
    const deleted = await withTransaction(async (client) => {
      const { rows } = await client.query(
        'DELETE FROM addresses WHERE id = $1 AND user_id = $2 RETURNING is_default',
        [req.params.id, req.user.id],
      );
      if (!rows[0]) return false;
      if (rows[0].is_default) {
        await client.query(
          `UPDATE addresses SET is_default = true
            WHERE id = (SELECT id FROM addresses WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1)`,
          [req.user.id],
        );
      }
      return true;
    }, { actorId: req.user.id });

    if (!deleted) return res.status(404).json({ success: false, error: 'Address not found' });
    return res.json({ success: true });
  } catch (err) {
    console.error('deleteAddress error:', err);
    return res.status(500).json({ success: false, error: 'Failed to delete address' });
  }
};
