/* eslint-disable no-await-in-loop -- work is done one message at a time, in order, on purpose */
// ── Background worker ─────────────────────────────────────────────────────
//   node src/worker.js
//
// Runs next to the API as its own process (its own container), so slow or
// failing background work never slows down a web request.
//
// Three loops:
//   relay     outbox table ─► SQS            (every second when idle)
//   consumer  SQS ─► handlers (notifications) (long polling, 20 s)
//   reminders visits coming up ─► notifications (every minute)
//
// Without QUEUE_URL there is no SQS: the relay hands each message straight to
// its handler ("inline" mode). Same retries and outbox bookkeeping, just no
// queue in between — handy for local development.
import dotenv from 'dotenv';
import { closePool } from './config/database.js';
import { getRedis, closeRedis } from './config/redis.js';
import { queueUrl, sendBatch } from './queue/sqs.js';
import { relayBatch, BATCH_SIZE } from './queue/relay.js';
import { consumeBatch } from './queue/consumer.js';
import { dispatch } from './queue/handlers.js';
import { remindDue } from './queue/reminders.js';

dotenv.config();


// Live updates are published through Redis (src/live/publish.js). Connect now
// so the first message doesn't find it still connecting.
getRedis();
const IDLE_MS  = 1000;   // relay: pause when the outbox is empty
const REMIND_MS = 60_000;   // how often to look for due reminders
const ERROR_MS = 5000;   // pause after an unexpected error (e.g. database down)

const mode = queueUrl() ? 'sqs' : 'inline';
const stop = new AbortController();

// Resolves after `ms`, or at once when shutdown starts.
const pause = (ms) => new Promise((resolve) => {
  const t = setTimeout(resolve, ms);
  stop.signal.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
});

// Inline mode: run each handler directly; a failure goes back to the outbox
// for a retry with backoff, exactly like a failed SQS send.
async function publishInline(messages) {
  const sent = [];
  const failed = [];
  for (const m of messages) {
    try {
      await dispatch(m);
      sent.push(m.id);
    } catch (err) {
      failed.push({ id: m.id, error: err.message });
    }
  }
  return { sent, failed };
}

async function relayLoop() {
  const publish = mode === 'sqs' ? sendBatch : publishInline;
  while (!stop.signal.aborted) {
    try {
      const n = await relayBatch({ publish });
      if (n > 0) console.log(`→ relayed ${n} message(s) (${mode})`);
      // A full batch means more may be waiting: go again straight away.
      if (n < BATCH_SIZE) await pause(IDLE_MS);
    } catch (err) {
      console.error('❌ Relay error:', err.message);
      await pause(ERROR_MS);
    }
  }
}

async function consumerLoop() {
  while (!stop.signal.aborted) {
    try {
      const { received, handled } = await consumeBatch({ signal: stop.signal });
      if (received > 0) console.log(`← handled ${handled}/${received} message(s)`);
    } catch (err) {
      if (stop.signal.aborted) break;   // the long poll was cancelled by shutdown
      console.error('❌ Consumer error:', err.message);
      await pause(ERROR_MS);
    }
  }
}

async function reminderLoop() {
  while (!stop.signal.aborted) {
    try {
      const n = await remindDue();
      if (n > 0) console.log(`⏰ reminded people about ${n} visit(s)`);
    } catch (err) {
      console.error('❌ Reminder error:', err.message);
    }
    await pause(REMIND_MS);
  }
}

// ── Graceful shutdown ─────────────────────────────────────────────────────
// `docker compose stop` sends SIGTERM. Stop taking new work, let the current
// batch finish (it's inside a transaction, so it either completes or rolls
// back and is retried later), then close the database pool.
let loops = [];
async function shutdown(signal) {
  if (stop.signal.aborted) return;
  console.log(`${signal} received — finishing current work`);
  stop.abort();
  await Promise.allSettled(loops);
  await Promise.all([closePool(), closeRedis()]);
  console.log('✅ Worker stopped');
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT',  () => shutdown('SIGINT'));

console.log(`🛠️  Worker started (${mode === 'sqs' ? 'SQS queue' : 'inline, no queue'})`);
loops = [relayLoop(), reminderLoop(), ...(mode === 'sqs' ? [consumerLoop()] : [])];
