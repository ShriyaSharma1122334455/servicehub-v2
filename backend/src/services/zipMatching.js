// ZIP matching: "who travels to this ZIP code?" (tables and functions: 0013).
//
// A provider has a home ZIP and a travel distance. The database keeps the
// square around that area in an indexed column (coverage), so a search is:
//   1. findZip()  the customer's ZIP → a point (primary key lookup)
//   2. COVERS     index: providers whose square contains the point, then the
//                 exact distance for those few (a square's corners are farther
//                 away than its sides)
import { z } from 'zod';
import { query } from '../config/database.js';

export const KM_PER_MILE = 1.609344;
export const toMiles = (km) => Math.round(km / KM_PER_MILE);

// Exactly five digits. Anything else is refused before it gets near the
// database, and what passes still only goes in as a query parameter.
// ([0-9], not \d or a number type: "07105" must keep its leading zero.)
export const zipSchema = z.string().regex(/^[0-9]{5}$/, 'Enter a 5-digit ZIP code');

export async function findZip(zip) {
  const { rows } = await query('SELECT latitude, longitude FROM zip_locations WHERE zip = $1', [zip]);
  return rows[0] ?? null;
}

// The SQL condition, for queries where `p` is providers. The arguments are
// parameter names ('$4', '$5'), never values.
export const COVERS = (lat, lng) => `
  p.coverage @> box(point(${lng}, ${lat}), point(${lng}, ${lat}))
  AND distance_km(p.home_latitude, p.home_longitude, ${lat}, ${lng}) <= p.service_radius_km`;

export const badZip = (res) => res.status(400).json({
  success: false, code: 'ZIP_INVALID', error: 'Enter a 5-digit ZIP code.',
});

// Real ZIPs can be missing: PO boxes and single buildings have no area.
export const unknownZip = (res) => res.status(404).json({
  success: false, code: 'ZIP_UNKNOWN', error: 'We can’t find that ZIP code. Try one close by.',
});
