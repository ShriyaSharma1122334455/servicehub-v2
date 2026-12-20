import express from 'express';
import dotenv from 'dotenv';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { randomUUID } from 'node:crypto';
import { checkDatabaseConnection, closePool } from './config/database.js';
import { redisStatus, closeRedis } from './config/redis.js';
import { rateLimitStore } from './middleware/rateLimitStore.js';
import { validateVdaServiceConfig, validateVdaAuthConfig } from './config/vdaServiceConfig.js';
import categoryRoutes from './routes/categoryRoutes.js';
import serviceRoutes from './routes/serviceRoutes.js';
import profileRoutes from './routes/profileRoutes.js';
import providerRoutes from './routes/providerRoutes.js';
import providerSetupRoutes from './routes/providerSetupRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import bookingRoutes from './routes/bookingRoutes.js';
import reviewRoutes from './routes/reviewRoutes.js';
import authRoutes from './routes/authRoutes.js';
import availabilityRoutes from './routes/availabilityRoutes.js';
import searchRoutes from './routes/searchRoutes.js';
import notificationRoutes from './routes/notificationRoutes.js';
import eventRoutes from './routes/eventRoutes.js';
import addressRoutes from './routes/addressRoutes.js';
import { chatbotRouter, complaintRouter } from './routes/chatbotRoutes.js';
import { closeAllStreams } from './live/hub.js';
import assessmentRoutes  from './routes/assessmentRoutes.js';
import dashboardRoutes   from './routes/dashboardRoutes.js';

dotenv.config();

const app = express();

// Behind a load balancer or hosting proxy, the client's real IP arrives in
// X-Forwarded-For. TRUST_PROXY = how many proxies sit in front (e.g. 1), so
// rate limits apply per client instead of to the proxy. Unset = trust none.
if (process.env.TRUST_PROXY) {
  app.set('trust proxy', Number(process.env.TRUST_PROXY));
}

if (process.env.NODE_ENV !== 'test') {
  checkDatabaseConnection().then((db) => {
    if (db.ok) console.log(`✅ PostgreSQL ${db.version} connected (${db.latencyMs} ms)`);
    else       console.error('❌ PostgreSQL connection failed:', db.error);
  });
  validateVdaServiceConfig();
  validateVdaAuthConfig();
  // The booking-reminder and auto-complete jobs still use the old Supabase
  // code, so they're off until they move to the queue worker (docs/roadmap.md).
}

// ── Rate limiters ─────────────────────────────────────────────────────────
// Counters live in Redis so every API instance shares them (one instance
// counting alone would let a client make N× the attempts behind N instances).
// See src/middleware/rateLimitStore.js for what happens when Redis is down.

const loginLimiter = rateLimit({
  store:          rateLimitStore('login'),
  windowMs:       15 * 60 * 1000,   // 15 minutes
  max:            10,
  standardHeaders: true,
  legacyHeaders:  false,
  message:        { success: false, error: 'Too many login attempts. Please try again in 15 minutes.' },
});

const registerLimiter = rateLimit({
  store:          rateLimitStore('register'),
  windowMs:       2 * 60 * 1000,    // 2 minutes
  max:            5,
  standardHeaders: true,
  legacyHeaders:  false,
  message:        { success: false, message: 'Too many registration attempts. Please try again in 2 minutes.' },
});

const refreshLimiter = rateLimit({
  store:          rateLimitStore('refresh'),
  windowMs:       15 * 60 * 1000,   // 15 minutes
  max:            60,                // a normal tab refreshes ~4 times an hour
  standardHeaders: true,
  legacyHeaders:  false,
  message:        { success: false, error: 'Too many session refreshes. Please log in again later.' },
});

// Search is the most expensive public read (text matching + availability),
// so it gets its own limit. A person typing never gets close: the UI waits
// until they stop typing before it searches.
const searchLimiter = rateLimit({
  store:          rateLimitStore('search'),
  windowMs:       60 * 1000,        // 1 minute
  max:            120,
  standardHeaders: true,
  legacyHeaders:  false,
  message:        { success: false, error: 'Too many searches. Please slow down for a minute.' },
});


// ── Security & utility middleware ─────────────────────────────────────────
const isProduction = process.env.NODE_ENV === 'production';

// Request id: one id per request, sent back as X-Request-Id and written in the
// log line and in 500 answers. A user can quote it ("error abc123") and we can
// find that exact request in the logs. An id from the load balancer is kept.
app.use((req, res, next) => {
  const incoming = req.get('X-Request-Id');
  req.id = incoming && /^[A-Za-z0-9-]{8,64}$/.test(incoming) ? incoming : randomUUID();
  res.set('X-Request-Id', req.id);
  next();
});

// Security headers on every API answer (helmet's defaults): no sniffing of
// content types, no framing, HSTS, a strict Content-Security-Policy (the API
// only returns JSON), no X-Powered-By. The website's own headers are set by
// CloudFront (docs/deploy-aws.md, Step 16).
app.use(helmet());

// CORS: only our own website may call the API from a browser. Other origins
// get no CORS headers, so the browser blocks the response (403 for clarity).
const allowedOrigins = (process.env.CORS_ORIGIN || 'http://localhost:5173')
  .split(',')
  .map(o => o.trim())
  .filter(Boolean);
app.use(cors({
  origin: (origin, cb) => {
    // No Origin header = not a cross-site browser request (curl, same origin).
    if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
    cb(Object.assign(new Error(`Origin ${origin} is not allowed`), { status: 403, expose: true }));
  },
  credentials: true,
  maxAge: 600,   // browsers may cache the preflight answer for 10 minutes
}));
app.use(compression());
morgan.token('id', (req) => req.id);
app.use(isProduction
  // One line per request, with the id; health checks every few seconds are skipped.
  ? morgan(':remote-addr :method :url :status :res[content-length] - :response-time ms id=:id', {
      skip: (req) => req.originalUrl === '/api/health',
    })
  : morgan('dev'));
// Request bodies are small JSON; anything bigger is refused (413) before parsing.
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());

// Set to true when shutdown starts (see "Graceful shutdown" below).
let shuttingDown = false;

// During shutdown, tell clients (e.g. nginx) to close the connection after
// this response instead of reusing it for another request.
app.use((_req, res, next) => {
  if (shuttingDown) res.set('Connection', 'close');
  next();
});

// ── Rate-limit auth endpoints ─────────────────────────────────────────────
app.use('/api/auth/login',    loginLimiter);
app.use('/api/auth/register', registerLimiter);   // ← A-09: new
app.use('/api/auth/refresh', refreshLimiter);

// ── API routes ────────────────────────────────────────────────────────────
app.use('/api/auth',         authRoutes);
app.use('/api/categories',   categoryRoutes);
app.use('/api/users',        profileRoutes);
app.use('/api/services',     serviceRoutes);
app.use('/api/providers/me', providerSetupRoutes);   // before /api/providers/:id
app.use('/api/admin', adminRoutes);
app.use('/api/providers',    providerRoutes);
app.use('/api/bookings',     bookingRoutes);
app.use('/api/dashboard',    dashboardRoutes);
app.use('/api/reviews',      reviewRoutes);
app.use('/api/assessments',  assessmentRoutes);
app.use('/api/availability', availabilityRoutes);
app.use('/api/search',       searchLimiter, searchRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/events',       eventRoutes);
app.use('/api/addresses',    addressRoutes);

app.use('/api/chatbot',      chatbotRouter);
app.use('/api/complaints',   complaintRouter);

// ── Utility endpoints ─────────────────────────────────────────────────────
app.get('/', (_req, res) => {
  res.json({ message: 'Welcome to ServiceHub API', version: '1.0.0', status: 'running' });
});

// Reports 503 when the database is unreachable, so Docker and load balancers
// stop sending traffic to this instance.
app.get('/api/health', async (_req, res) => {
  if (shuttingDown) {
    return res.status(503).json({ status: 'shutting_down', timestamp: new Date().toISOString() });
  }
  const db = await checkDatabaseConnection();
  // Redis being down doesn't fail the check: the app keeps working without it
  // (see src/config/redis.js), so the load balancer should keep this instance.
  res.status(db.ok ? 200 : 503).json({
    status:    db.ok ? 'healthy' : 'unhealthy',
    database:  db.ok ? 'up' : 'down',
    redis:     redisStatus(),
    timestamp: new Date().toISOString(),
  });
});

// Unknown API paths answer JSON, not Express's HTML page.
app.use('/api', (req, res) => {
  res.status(404).json({ success: false, error: `No API route for ${req.method} ${req.baseUrl}${req.path}` });
});

// ── Global error handler ──────────────────────────────────────────────────
// Errors a client caused (bad JSON, body too big, CORS) get their 4xx and a
// plain message. Anything else is our bug: 500, logged with the request id,
// and in production the client sees only the id, never the internal message
// or stack trace (they can reveal table names, file paths, library versions).
const CLIENT_ERRORS = {
  'entity.parse.failed':    'The request body is not valid JSON.',
  'entity.too.large':       'The request body is too large.',
  'encoding.unsupported':   'Unsupported request encoding.',
};
app.use((err, req, res, _next) => {
  const status = Number.isInteger(err.status) && err.status >= 400 && err.status < 600 ? err.status : 500;
  if (status < 500) {
    return res.status(status).json({
      success: false,
      error: CLIENT_ERRORS[err.type] ?? (err.expose ? err.message : 'Bad request'),
    });
  }
  console.error(`Unhandled error (request ${req.id}):`, err);
  return res.status(status).json({
    success:    false,
    error:      isProduction ? 'Something went wrong on our side. Please try again.' : err.message,
    request_id: req.id,
    ...(!isProduction && { stack: err.stack }),
  });
});

// ── Start listening ───────────────────────────────────────────────────────
// Tests import `app` and call it through supertest, which needs no real port.
// Listening anyway left a server open that kept Jest from ever exiting, so
// only listen (and handle shutdown signals) when actually running the API.
function startServer() {
  const PORT = process.env.PORT || 3000;
  const server = app.listen(PORT, () => {
    console.log(`🚀 Server running on port ${PORT}`);
  });

  // ── Graceful shutdown ─────────────────────────────────────────────────────
  // `docker compose stop` sends SIGTERM: finish in-flight requests, close the
  // database pool, then exit — before Docker's 10 s force-kill.
  const SHUTDOWN_TIMEOUT_MS = 8000;

  const shutdown = (signal) => {
    if (shuttingDown) return;         // a second signal (e.g. Ctrl+C twice) does nothing
    shuttingDown = true;
    console.log(`${signal} received — shutting down`);

    // Live update streams never finish on their own: end them now (browsers
    // reconnect by themselves) or server.close() would wait for the timeout.
    closeAllStreams();

    // Stop accepting new connections. The callback runs once every open
    // connection has closed.
    server.close(async () => {
      await Promise.all([closePool(), closeRedis()]);
      console.log('✅ Shutdown complete');
      process.exit(0);
    });

    // Close keep-alive connections as soon as they go idle. Requests already
    // running when shutdown began didn't get the Connection: close header, so
    // their connections would otherwise sit idle for the 5 s keep-alive timeout.
    server.closeIdleConnections();
    setInterval(() => server.closeIdleConnections(), 250).unref();

    // Safety net: if something still hangs, close everything ourselves
    // before Docker force-kills the process.
    setTimeout(() => {
      console.error('⚠️  Shutdown timed out — closing remaining connections');
      server.closeAllConnections();
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT',  () => shutdown('SIGINT'));
}

if (process.env.NODE_ENV !== 'test') startServer();

export default app;