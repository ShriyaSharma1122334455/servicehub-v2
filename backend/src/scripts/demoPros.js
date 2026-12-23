// Sample profiles around Newark and Jersey City, so a visitor who types a ZIP
// there sees what a busy marketplace looks like.
//   npm run demo:add      add the ones that aren't there yet (safe to repeat)
//   npm run demo:remove   delete them; one with bookings is only switched off,
//                         because a booking must keep pointing at its provider
//
// Kept honest: every name ends in "(demo)", providers.is_demo is set (the site
// then says nobody will come), and they have no reviews, no years of experience
// and no "verified" mark. Nobody can log in as them: the password is random
// and thrown away.
//
// Unlike db/seeds this is meant for the live site too, so it ships in the
// image and has no passwords or fixed ids in it.
import { randomBytes } from 'node:crypto';
import { hashPassword } from '../auth/passwords.js';
import { closePool, withTransaction } from '../config/database.js';
import { KM_PER_MILE } from '../services/zipMatching.js';

// service id → [typical price in dollars, minutes] (hourly services: per hour)
const TRADES = {
  1: { 101: [95, 60], 102: [120, 60], 103: [90, 120], 104: [185, 120] },
  2: { 201: [95, 60], 202: [1800, 240], 203: [105, 120], 204: [115, 60] },
  3: { 301: [45, 120], 302: [55, 240], 303: [310, 240] },
  4: { 401: [125, 60], 402: [165, 90], 403: [85, 60] },
};

// [business name, home ZIP, miles they travel, price compared to typical]
const PROS = {
  1: [
    ['Ferry Street Plumbing', '07105', 10, 0.95], ['Tapwise Plumbing', '07104', 12, 1.05],
    ['Journal Square Pipe Co', '07306', 10, 1.10], ['Dry Floor Plumbing', '07030', 9, 1.20],
    ['Peninsula Plumbing', '07002', 12, 0.90], ['Second Valve Plumbing', '07017', 10, 1.00],
    ['Union Drain & Pipe', '07201', 14, 0.85], ['Palisade Plumbers', '07087', 10, 1.15],
    ['Brookside Plumbing', '07003', 14, 1.00],
  ],
  2: [
    ['Ironbound Electric', '07105', 10, 0.95], ['Grove Street Electric', '07302', 10, 1.15],
    ['Bright Socket Electric', '07032', 12, 1.00], ['Two Wire Electric', '07108', 10, 0.90],
    ['Copperline Electric', '07042', 14, 1.10], ['Heights Electric', '07307', 9, 1.05],
    ['Steady Current Electric', '07202', 14, 0.95], ['Mill Street Electric', '07109', 12, 1.00],
    ['Harbor Light Electric', '07305', 12, 0.90],
  ],
  3: [
    ['Fresh Corner Cleaning', '07102', 10, 1.00], ['Lemon & Linen', '07302', 8, 1.20],
    ['Tidy Block Cleaning', '07107', 12, 0.90], ['Morning Mop', '07029', 10, 0.95],
    ['Clear Counter Cleaning', '07030', 9, 1.15], ['Sunday Reset Cleaning', '07111', 12, 0.90],
    ['Bay Window Cleaning Crew', '07002', 12, 1.00], ['Swept Up Cleaning', '07094', 12, 1.05],
    ['Third Floor Cleaning', '07206', 14, 0.85],
  ],
  4: [
    ['Closed Door Pest Control', '07114', 12, 0.95], ['Quiet Attic Pest Control', '07304', 10, 1.10],
    ['No Crumbs Pest Control', '07104', 12, 1.00], ['Sealed Tight Pest Control', '07047', 12, 1.05],
    ['Garden State Pest Patrol', '07018', 14, 0.90], ['Boardwalk Pest Control', '07002', 12, 1.00],
    ['Backyard Barrier', '07083', 15, 0.95], ['Night Shift Pest Control', '07306', 10, 1.15],
    ['Clean Sill Pest Control', '07110', 14, 1.00],
  ],
};

// Not everybody works the same week: [days, start, end], Monday = 1.
const WEEKS = [
  [[1, 2, 3, 4, 5], '08:00', '16:00'],
  [[1, 2, 3, 4, 5, 6], '09:00', '18:00'],
  [[2, 3, 4, 5, 6, 7], '10:00', '19:00'],
];

const emailOf = (name) => `demo.${name.toLowerCase().replace(/[^a-z]+/g, '-')}@example.com`;
const roundedCents = (dollars) => Math.round(dollars / 5) * 500;

/** Adds the profiles that don't exist yet. Returns how many were added. */
export async function addDemoPros() {
  const passwordHash = await hashPassword(randomBytes(32).toString('hex'));
  const list = Object.entries(PROS).flatMap(([trade, pros]) => pros.map((pro) => [Number(trade), ...pro]));

  return withTransaction(async (client) => {
    let added = 0;
    /* eslint-disable no-await-in-loop -- one connection, a few dozen small inserts */
    for (const [i, [trade, name, zip, miles, level]] of list.entries()) {
      const { rows: [user] } = await client.query(
        `INSERT INTO users (email, password_hash, full_name, role) VALUES ($1, $2, 'Demo profile', 'provider')
         ON CONFLICT (email) WHERE deleted_at IS NULL DO NOTHING RETURNING id`,
        [emailOf(name), passwordHash],
      );
      if (!user) continue;
      added += 1;
      await client.query(
        `INSERT INTO providers (user_id, business_name, description, service_radius_km, home_zip, is_demo)
         VALUES ($1, $2, 'A sample profile that shows how ServiceHub works. This is not a real business.', $3, $4, true)`,
        [user.id, `${name} (demo)`, Math.round(miles * KM_PER_MILE), zip],
      );
      await client.query('INSERT INTO provider_categories (provider_id, category_id) VALUES ($1, $2)', [user.id, trade]);
      const jobs = Object.entries(TRADES[trade]);
      await client.query(
        `INSERT INTO provider_services (provider_id, service_id, category_id, price_cents, duration_minutes)
         SELECT $1, s, $2, c, m FROM unnest($3::smallint[], $4::int[], $5::int[]) AS x(s, c, m)`,
        [user.id, trade, jobs.map(([id]) => Number(id)),
         jobs.map(([, [price]]) => roundedCents(price * level)), jobs.map(([, [, minutes]]) => minutes)],
      );
      const [days, start, end] = WEEKS[i % WEEKS.length];
      await client.query(
        `INSERT INTO provider_working_hours (provider_id, day_of_week, start_time, end_time)
         SELECT $1, d, $3, $4 FROM unnest($2::smallint[]) AS d`,
        [user.id, days, start, end],
      );
    }
    /* eslint-enable no-await-in-loop */
    return added;
  });
}

/** Deletes the demo profiles; those with bookings are only switched off. */
export function removeDemoPros() {
  return withTransaction(async (client) => {
    const { rowCount: off } = await client.query(
      `UPDATE providers p SET is_active = false
        WHERE is_demo AND EXISTS (SELECT 1 FROM bookings b WHERE b.provider_id = p.user_id)`,
    );
    const { rows } = await client.query(
      `SELECT user_id FROM providers p
        WHERE is_demo AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.provider_id = p.user_id)`,
    );
    const ids = rows.map((r) => r.user_id);
    for (const table of ['provider_working_hours', 'provider_services', 'provider_categories', 'providers']) {
      const column = table === 'providers' ? 'user_id' : 'provider_id';
      // eslint-disable-next-line no-await-in-loop
      await client.query(`DELETE FROM ${table} WHERE ${column} = ANY($1::uuid[])`, [ids]);
    }
    await client.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [ids]);
    return { removed: ids.length, off };
  });
}

if (process.argv[1]?.endsWith('demoPros.js')) {
  try {
    if (process.argv[2] === 'add') {
      console.log(`✅ Added ${await addDemoPros()} demo profiles`);
    } else if (process.argv[2] === 'remove') {
      const { removed, off } = await removeDemoPros();
      console.log(`✅ Removed ${removed} demo profiles${off ? `, switched off ${off} that have bookings` : ''}`);
    } else {
      throw new Error('Say "add" or "remove".');
    }
    console.log('   The site shows it within 30 seconds (cached lists run out).');
  } catch (err) {
    console.error('❌', err.message);
    process.exitCode = 1;
  } finally {
    await closePool();
  }
}
