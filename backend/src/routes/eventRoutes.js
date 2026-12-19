// GET /api/events — a Server-Sent Events stream of live updates for the
// signed-in user (booking status changes, new notifications).
//
// SSE is one long HTTP response the server keeps writing to. Simpler than
// WebSockets for server → browser only: plain HTTP, works through CloudFront.
// The browser reads it with fetch() so it can send the login token (the
// built-in EventSource can't send headers).
import express from 'express';
import { authenticate } from '../middleware/authMiddleware.js';
import { addStream, sendEvent } from '../live/hub.js';

const router = express.Router();

router.get('/', authenticate, async (req, res) => {
  let remove;
  try {
    remove = await addStream(req.user.id, res);
  } catch {
    // No Redis: the app still works, pages just update on refresh/poll.
    return res.status(503).json({ success: false, error: 'Live updates are unavailable right now.' });
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    // no-transform: the compression middleware (and proxies) must not buffer
    // the stream, or events would sit in a buffer instead of arriving.
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',   // same, for nginx in the prod rehearsal
  });
  // retry: how long the browser waits before reconnecting after a drop.
  res.write('retry: 5000\n\n');
  sendEvent(res, 'ready', { type: 'ready' });

  // The tab may have closed while we were subscribing.
  if (req.destroyed) return remove();
  req.on('close', () => { remove(); });
});

export default router;
