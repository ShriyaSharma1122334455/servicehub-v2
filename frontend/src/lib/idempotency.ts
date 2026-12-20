// Idempotency keys for "create" requests (bookings, complaints).
//
// Sending the same request again with the same key is safe: the server answers
// with the first result instead of creating a second booking. So: same body →
// same key (a retry after a network error, a double click); any change → a new
// key (it's a new request, e.g. after picking another time slot).
// The server side is backend/src/services/idempotency.js.

export type KeyMemo = { body: string; key: string } | null;

/** The key for this body, reusing the last one if the body is unchanged. */
export function keyFor(memo: { current: KeyMemo }, body: string): string {
  if (memo.current?.body !== body) {
    memo.current = { body, key: crypto.randomUUID() };
  }
  return memo.current.key;
}
