import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
dotenv.config();

// ── Legacy Supabase client ────────────────────────────────────────────────
// Only the features still switched off (chatbot, complaints, ID verification,
// addresses, service editing — all answer 501) use this. Everything live runs
// on PostgreSQL. So Supabase is optional: production doesn't have it, and a
// missing key must not stop the server from starting.
//
// Without SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY this exports a placeholder
// that throws a clear error only if old code actually tries to use it.
const supabaseUrl    = process.env.SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

export const isSupabaseConfigured = Boolean(supabaseUrl && serviceRoleKey);

function notConfigured() {
  return new Proxy({}, {
    get(_target, prop) {
      // Lets `await import(...)`, logging and similar code inspect the
      // object without tripping the error.
      if (prop === 'then' || typeof prop === 'symbol') return undefined;
      throw new Error(
        `Supabase is not configured (tried to use supabase.${String(prop)}). ` +
        'This feature is switched off until it moves to PostgreSQL.',
      );
    },
  });
}

const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, serviceRoleKey, {
      auth: {
        persistSession:   false,   // backend has no session to persist
        autoRefreshToken: false,   // no token refresh needed server-side
      },
    })
  : notConfigured();

export default supabase;
