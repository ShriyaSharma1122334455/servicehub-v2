# syntax=docker/dockerfile:1

# ── build: compile the React app into static files ──────────────────────────
FROM node:25-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Empty = the API is on the same site (nginx below forwards /api to it).
# Set it only if the API lives on another domain.
ARG VITE_API_BASE_URL=""
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL
RUN npm run build

# ── production: nginx serves the files and forwards /api to the backend ────
FROM nginx:1.28.0-alpine AS production
# The official image fills in ${API_UPSTREAM} from the environment at start.
ENV API_UPSTREAM=http://backend:3000
COPY nginx.conf.template /etc/nginx/templates/default.conf.template
COPY security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
