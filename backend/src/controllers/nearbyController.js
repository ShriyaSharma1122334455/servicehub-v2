import { query } from '../config/database.js';
import { zipSchema, findZip, badZip, unknownZip } from '../services/zipMatching.js';
import { findBusinesses, hasTrade, nearbyIsOn } from '../services/nearbyBusinesses.js';
import { limitReached } from '../middleware/nearbyLimits.js';

const unavailable = (res, status, code, center) => res.status(status).json({
  success: false, code, error: 'We can’t show other businesses right now.', center,
});

// Checks everything we can check ourselves, so a mistake never costs a search.
export const checkNearby = async (req, res, next) => {
  if (!nearbyIsOn()) return unavailable(res, 503, 'NEARBY_OFF');
  const serviceId = Number(req.params.serviceId);
  if (!Number.isInteger(serviceId) || serviceId < 1 || serviceId > 32767) {
    return res.status(400).json({ success: false, error: 'serviceId must be a catalog service ID' });
  }
  const zip = zipSchema.safeParse(req.query.zip);
  if (!zip.success) return badZip(res);
  try {
    const [{ rows: [service] }, place] = await Promise.all([
      query(
        `SELECT c.slug AS category
           FROM services s JOIN categories c ON c.id = s.category_id
          WHERE s.id = $1 AND s.is_active`,
        [serviceId],
      ),
      findZip(zip.data),
    ]);
    if (!service) return res.status(404).json({ success: false, error: 'Service not found' });
    if (!place) return unknownZip(res);
    if (!hasTrade(service.category)) return unavailable(res, 503, 'NEARBY_OFF');
    // center: where the ZIP is, from our own table. The page centres its map
    // there, also when the list can't be shown.
    req.nearby = { category: service.category, zip: zip.data, center: place };
    return next();
  } catch (err) {
    console.error('checkNearby error:', err);
    return res.status(500).json({ success: false, error: 'Failed to look for businesses' });
  }
};

// GET /api/nearby/:serviceId?zip=07105
export const getNearby = async (req, res) => {
  const { category, zip, center } = req.nearby;
  try {
    const data = await findBusinesses(category, center);
    res.set('Cache-Control', 'no-store');   // Google's results may not be kept
    return res.json({ success: true, source: 'Google Maps', zip, center, count: data.length, data });
  } catch (err) {
    console.error('Google Places search failed:', err.message);
    return err.code === 'NEARBY_LIMIT' ? limitReached(req, res) : unavailable(res, 502, 'NEARBY_FAILED', center);
  }
};
