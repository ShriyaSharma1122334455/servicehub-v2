# syntax=docker/dockerfile:1

# ── base: shared by every stage ─────────────────────────────────────────────
FROM node:25-alpine AS base
WORKDIR /app
COPY package.json package-lock.json ./

# ── development: all dependencies, hot reload ───────────────────────────────
FROM base AS development
RUN npm ci
COPY . .
EXPOSE 3000
CMD ["npx", "nodemon", "--legacy-watch", "src/server.js"]

# ── production dependencies only ────────────────────────────────────────────
FROM base AS prod-deps
RUN npm ci --omit=dev

# ── production: small image, non-root user ──────────────────────────────────
FROM node:25-alpine AS production
ENV NODE_ENV=production
WORKDIR /app
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json ./
COPY --chown=node:node src ./src
# Migrations ship with the image so `npm run db:migrate` works at deploy time.
# Seeds and SQL tests stay out of production.
COPY --chown=node:node db/migrations ./db/migrations
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://localhost:${PORT:-3000}/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
# Apply pending migrations, then start the API. Hosts without a "pre-deploy"
# step (e.g. Render's free plan) still get the schema updated on every
# deploy. Safe with several instances: the migrator holds a Postgres advisory
# lock, so only one applies a migration and the others wait and skip it.
# `exec` replaces the shell with node, so node itself receives SIGTERM and
# the graceful shutdown in server.js runs.
CMD ["sh", "-c", "node src/scripts/migrate.js && exec node src/server.js"]