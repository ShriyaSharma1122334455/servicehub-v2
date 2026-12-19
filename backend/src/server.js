import express from 'express';
import dotenv from 'dotenv';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { checkDatabaseConnection, closePool } from './config/database.js';
import { redisStatus, closeRedis } from './config/redis.js';
import { rateLimitStore } from './middleware/rateLimitStore.js';
import { validateVdaServiceConfig, validateVdaAuthConfig } from './config/vdaServiceConfig.js';
import categoryRoutes from './routes/categoryRoutes.js';
import serviceRoutes from './routes/serviceRoutes.js';
import profileRoutes from './routes/profileRoutes.js';
import providerRoutes from './routes/providerRoutes.js';
import bookingRoutes from './routes/bookingRoutes.js';
import reviewRoutes from './routes/reviewRoutes.js';
import authRoutes from './routes/authRoutes.js';
import availabilityRoutes from './routes/availabilityRoutes.js';
import searchRoutes from './routes/searchRoutes.js';
import notificationRoutes from './routes/notificationRoutes.js';
import eventRoutes from './routes/eventRoutes.js';
import addressRoutes from './routes/addressRoutes.js';
import { closeAllStreams } from './live/hub.js';
import { notAvailable } from './middleware/notAvailable.js';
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
app.use(helmet());
const allowedOrigins = (process.env.CORS_ORIGIN || 'http://localhost:5173')
  .split(',')
  .map(o => o.trim());
app.use(cors({
  origin: (origin, cb) => {
    if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
    cb(new Error(`CORS: ${origin} not allowed`));
  },
  credentials: true,
}));
app.use(compression());
app.use(morgan('dev'));
app.use(express.json());
app.use(cookieParser());
app.use(express.urlencoded({ extended: true }));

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

// Features not moved to PostgreSQL yet answer 501 (see middleware/notAvailable.js).
for (const path of ['/api/chatbot']) {
  app.use(path, notAvailable);
}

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

// ── Global error handler ──────────────────────────────────────────────────
app.use((err, _req, res, _next) => {
  const isDev = process.env.NODE_ENV !== 'production';
  console.error('Unhandled error:', err);

  res.status(err.status || 500).json({
    success: false,
    error:   isDev ? err.message : 'Internal Server Error',
    ...(isDev && { stack: err.stack }),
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