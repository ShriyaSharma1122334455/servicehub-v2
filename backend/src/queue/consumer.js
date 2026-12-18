/* eslint-disable no-await-in-loop -- work is done one message at a time, in order, on purpose */
// ── SQS consumer ──────────────────────────────────────────────────────────
// Receives messages, runs their handler, then deletes them from the queue.
//
// A message is only deleted after its handler succeeded. If the handler
// throws (or the worker crashes), the message stays in the queue and becomes
// visible again after the queue's visibility timeout, so it is retried. After
// too many tries (maxReceiveCount on the queue), SQS moves it to the
// dead-letter queue (DLQ) instead of retrying forever.
import { receive, remove } from './sqs.js';
import { dispatch } from './handlers.js';

export async function consumeBatch({ signal, waitSeconds = 20, log = console } = {}) {
  const messages = await receive({ signal, waitSeconds });
  let handled = 0;
  for (const m of messages) {
    const tries = Number(m.Attributes?.ApproximateReceiveCount ?? 1);
    try {
      await dispatch(JSON.parse(m.Body));
      await remove(m.ReceiptHandle);
      handled += 1;
    } catch (err) {
      log.error(`❌ Message ${m.MessageId} failed (try ${tries}): ${err.message}`);
    }
  }
  return { received: messages.length, handled };
}
