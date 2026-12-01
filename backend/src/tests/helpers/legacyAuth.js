// Adapter for the Supabase-era test suites (app, Sprinta, VDA route).
//
// Those suites describe the logged-in user as a Supabase `auth.getUser()`
// result. This turns that into the new access-token verifier, so they keep
// testing their controllers until each controller is moved to PostgreSQL and
// its tests are rewritten.
import {
  setAccessTokenVerifier,
  resetAccessTokenVerifier,
} from '../../middleware/authMiddleware.js';

export function setSupabaseClient(client) {
  setAccessTokenVerifier(async () => {
    const { data, error } = await client.auth.getUser();
    if (error || !data?.user) throw new Error('Invalid token');
    const user = data.user;
    return {
      id:    user.id,
      email: user.email,
      role:  user.user_metadata?.role || user.app_metadata?.role || 'customer',
    };
  });
}

export const resetSupabaseClient = resetAccessTokenVerifier;
