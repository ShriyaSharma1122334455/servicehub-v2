import { hash, verify } from '@node-rs/argon2';

// Argon2id with OWASP's recommended minimum settings: 19 MiB of memory,
// 2 passes, 1 thread. Memory-hard on purpose, so guessing passwords from a
// leaked hash is slow even on GPUs. (@node-rs/argon2 uses Argon2id by default.)
const ARGON2_OPTIONS = { memoryCost: 19456, timeCost: 2, parallelism: 1 };

export const hashPassword = (password) => hash(password, ARGON2_OPTIONS);

// Never throws: a malformed or placeholder hash simply doesn't match.
export async function verifyPassword(passwordHash, password) {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

// When the email doesn't exist we still run one verify, so "no such user"
// and "wrong password" take about the same time and can't be told apart.
let dummyHash = null;
export async function verifyAgainstDummy(password) {
  dummyHash ??= await hashPassword('servicehub-timing-dummy');
  await verifyPassword(dummyHash, password);
  return false;
}
