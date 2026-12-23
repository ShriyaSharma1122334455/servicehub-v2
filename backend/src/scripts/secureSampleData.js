// Makes the sample data from db/seeds/dev_seed.sql safe on a public site.
//   npm run demo:secure
//
// The seed's accounts share a password that is written in this repository. This
//   1. gives them new random passwords: one for the admin, another for the
//      sample customers and pros. They're printed once, here, and saved nowhere.
//      Run it again for new ones.
//   2. ends their open logins
//   3. marks the sample pros as demo profiles, like the ones from demo:add
//
// Only the seed's own accounts are touched, found by their fixed ids.
import { randomBytes } from 'node:crypto';
import { hashPassword } from '../auth/passwords.js';
import { closePool, withTransaction } from '../config/database.js';

const SEED_ID = '^01900000-0000-7000-8000-00000000[abc]0[0-9a-f]{2}$';
const newPassword = () => randomBytes(12).toString('base64url');

export async function secureSampleData() {
  const passwords = { admin: newPassword(), others: newPassword() };
  const [adminHash, othersHash] = await Promise.all([hashPassword(passwords.admin), hashPassword(passwords.others)]);

  return withTransaction(async (client) => {
    const { rows: accounts } = await client.query(
      `UPDATE users SET password_hash = CASE WHEN role = 'admin' THEN $2 ELSE $3 END
        WHERE id::text ~ $1 RETURNING email, role`,
      [SEED_ID, adminHash, othersHash],
    );
    await client.query(
      `UPDATE sessions SET revoked_at = now(), revoked_reason = 'password_change'
        WHERE user_id::text ~ $1 AND revoked_at IS NULL`,
      [SEED_ID],
    );
    const { rowCount: labelled } = await client.query(
      `UPDATE providers SET is_demo = true, business_name = business_name || ' (demo)'
        WHERE user_id::text ~ $1 AND NOT is_demo`,
      [SEED_ID],
    );
    return { passwords, accounts, labelled };
  });
}

if (process.argv[1]?.endsWith('secureSampleData.js')) {
  try {
    const { passwords, accounts, labelled } = await secureSampleData();
    if (!accounts.length) {
      console.log('✅ No sample accounts here, nothing to do.');
    } else {
      const has = (admin) => accounts.filter((a) => (a.role === 'admin') === admin).map((a) => a.email).sort().join(', ');
      console.log(`✅ New passwords for ${accounts.length} sample accounts, ${labelled} pros marked "(demo)".`);
      console.log('   Save these somewhere private. They are not shown again.\n');
      console.log(`   Admin      ${passwords.admin}\n              ${has(true)}\n`);
      console.log(`   Everyone   ${passwords.others}\n              ${has(false)}`);
    }
  } catch (err) {
    console.error('❌', err.message);
    process.exitCode = 1;
  } finally {
    await closePool();
  }
}
