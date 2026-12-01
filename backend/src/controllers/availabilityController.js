import { query } from '../config/database.js';
import { getFreeSlots, DEFAULT_DURATION_MINUTES } from '../services/availability.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 14;

const isValidDate = (s) => DATE_RE.test(s ?? '') && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

// How long the job takes: the provider's own duration for this catalog
// service if they offer it, otherwise the default.
async function resolveDuration(providerId, serviceId) {
  const id = Number(serviceId);
  if (!Number.isInteger(id) || id < 1 || id > 32767) return DEFAULT_DURATION_MINUTES;
  const { rows } = await query(
    `SELECT duration_minutes FROM provider_services
      WHERE provider_id = $1 AND service_id = $2 AND is_active`,
    [providerId, id],
  );
  return rows[0]?.duration_minutes ?? DEFAULT_DURATION_MINUTES;
}

// Slot shape kept compatible with the booking window: start_time/end_time are
// the provider's local "HH:MM"; starts_at/ends_at are exact instants to book.
const toSlot = (row) => ({
  id:         row.starts_at.toISOString(),
  start_time: row.start_time,
  end_time:   row.end_time,
  starts_at:  row.starts_at,
  ends_at:    row.ends_at,
  is_booked:  false,
});

// GET /api/availability/:providerId?date=YYYY-MM-DD&service_id=102
export const getProviderAvailability = async (req, res) => {
  try {
    const { providerId } = req.params;
    const { date, service_id: serviceId } = req.query;

    if (!UUID_RE.test(providerId)) {
      return res.status(400).json({ success: false, error: 'providerId must be a valid id' });
    }
    if (!isValidDate(date)) {
      return res.status(400).json({ success: false, error: 'date must be YYYY-MM-DD' });
    }

    const duration = await resolveDuration(providerId, serviceId);
    const rows = await getFreeSlots(providerId, date, duration);
    return res.json({ success: true, duration_minutes: duration, data: rows.map(toSlot) });
  } catch (err) {
    console.error('getProviderAvailability error:', err);
    return res.status(500).json({ success: false, error: 'Failed to load availability' });
  }
};

// GET /api/availability/:providerId/range?start=YYYY-MM-DD&end=YYYY-MM-DD&service_id=102
// Free slots per day, for at most MAX_RANGE_DAYS days.
export const getProviderAvailabilityRange = async (req, res) => {
  try {
    const { providerId } = req.params;
    const { start, end, service_id: serviceId } = req.query;

    if (!UUID_RE.test(providerId)) {
      return res.status(400).json({ success: false, error: 'providerId must be a valid id' });
    }
    if (!isValidDate(start) || !isValidDate(end) || end < start) {
      return res.status(400).json({ success: false, error: 'start and end must be YYYY-MM-DD, with end on or after start' });
    }
    const days = (Date.parse(end) - Date.parse(start)) / 86_400_000 + 1;
    if (days > MAX_RANGE_DAYS) {
      return res.status(400).json({ success: false, error: `Range can be at most ${MAX_RANGE_DAYS} days` });
    }

    const duration = await resolveDuration(providerId, serviceId);
    const byDate = {};
    for (let i = 0; i < days; i += 1) {
      const date = new Date(Date.parse(`${start}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10);
      // Sequential on purpose: at most 14 small queries, and it keeps the pool free.
      // eslint-disable-next-line no-await-in-loop
      byDate[date] = (await getFreeSlots(providerId, date, duration)).map(toSlot);
    }
    return res.json({ success: true, duration_minutes: duration, data: byDate });
  } catch (err) {
    console.error('getProviderAvailabilityRange error:', err);
    return res.status(500).json({ success: false, error: 'Failed to load availability' });
  }
};

export default { getProviderAvailability, getProviderAvailabilityRange };
