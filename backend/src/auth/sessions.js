import { randomUUID } from 'node:crypto';
import { query, withTransaction } from '../config/database.js';
import { generateRefreshToken, hashToken, REFRESH_TOKEN_TTL_DAYS } from './tokens.js';

// One row in `sessions` = one logged-in device. Each refresh swaps the
// refresh token for a new one ("rotation"); all tokens from the same login
// share a family_id.

// Creates a session and returns the raw refresh token (only ever sent to the
// client, never stored). Pass a transaction client as `db` to join one.
export async function createSession({ userId, userAgent, ip, familyId = randomUUID() }, db = { query }) {
  const refreshToken = generateRefreshToken();
  const { rows } = await db.query(
    `INSERT INTO sessions (user_id, refresh_token_hash, family_id, user_agent, ip_address,
                           last_used_at, expires_at)
     VALUES ($1, $2, $3, $4, $5, now(), now() + make_interval(days => $6))
     RETURNING id, expires_at`,
    [userId, hashToken(refreshToken), familyId, userAgent?.slice(0, 500) ?? null, ip ?? null,
     REFRESH_TOKEN_TTL_DAYS],
  );
  return { refreshToken, sessionId: rows[0].id, expiresAt: rows[0].expires_at };
}

// Exchanges a refresh token for a new one. Returns one of:
//   { status: 'ok', user, refreshToken, expiresAt }
//   { status: 'invalid' }   unknown, expired, revoked, or user deleted
//   { status: 'reuse' }     an already-rotated token came back: it was probably
//                           stolen, so every session from that login is revoked
export function rotateSession(refreshToken, { userAgent, ip }) {
  return withTransaction(async (client) => {
    // FOR UPDATE locks the row, so two refreshes with the same token can't
    // both succeed.
    const { rows } = await client.query(
      `SELECT s.id, s.user_id, s.family_id, s.expires_at, s.revoked_at, s.revoked_reason,
              u.email, u.role, u.deleted_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.refresh_token_hash = $1
          FOR UPDATE OF s`,
      [hashToken(refreshToken)],
    );
    const session = rows[0];
    if (!session) return { status: 'invalid' };

    if (session.revoked_at) {
      if (session.revoked_reason === 'rotated') {
        await client.query(
          `UPDATE sessions SET revoked_at = now(), revoked_reason = 'reuse_detected'
            WHERE family_id = $1 AND revoked_at IS NULL`,
          [session.family_id],
        );
        return { status: 'reuse' };
      }
      return { status: 'invalid' };
    }

    if (session.deleted_at || new Date(session.expires_at) <= new Date()) {
      return { status: 'invalid' };
    }

    await client.query(
      `UPDATE sessions SET revoked_at = now(), revoked_reason = 'rotated', last_used_at = now()
        WHERE id = $1`,
      [session.id],
    );
    const next = await createSession(
      { userId: session.user_id, userAgent, ip, familyId: session.family_id },
      client,
    );

    return {
      status: 'ok',
      user: { id: session.user_id, email: session.email, role: session.role },
      refreshToken: next.refreshToken,
      expiresAt: next.expiresAt,
    };
  });
}

// Revokes one session by its refresh token (logout). Unknown tokens are ignored.
export async function revokeSession(refreshToken, reason = 'logout') {
  await query(
    `UPDATE sessions SET revoked_at = now(), revoked_reason = $2
      WHERE refresh_token_hash = $1 AND revoked_at IS NULL`,
    [hashToken(refreshToken), reason],
  );
}

// Revokes every active session of a user ("log out of all devices").
export async function revokeAllSessions(userId, reason = 'logout_all') {
  const { rowCount } = await query(
    `UPDATE sessions SET revoked_at = now(), revoked_reason = $2
      WHERE user_id = $1 AND revoked_at IS NULL`,
    [userId, reason],
  );
  return rowCount;
}
