#!/usr/bin/env bash
# Deploy the latest main to this server and the website to S3.
#   ./deploy.sh            (run from anywhere; takes ~3–5 minutes)
#
# 1. Pull the latest code.
# 2. Rebuild and restart the API, worker and VDA. Migrations run when the API starts.
# 3. Build the website and upload it to S3, then tell CloudFront to fetch the
#    new index.html.
set -euo pipefail
cd "$(dirname "$0")"

if [[ ! -f .env ]]; then
  echo "❌ deploy/aws/.env is missing. Copy .env.example to .env and fill it in." >&2
  exit 1
fi

# Internal secret shared by the API and the VDA container. Nobody types it, so
# create it here the first time instead of asking for it.
if ! grep -qE '^VDA_SERVICE_API_KEY=.+' .env; then
  sed -i '/^VDA_SERVICE_API_KEY=/d' .env
  echo "VDA_SERVICE_API_KEY=$(openssl rand -hex 32)" >> .env
  echo "▶ Generated VDA_SERVICE_API_KEY in .env"
fi

set -a; source .env; set +a

echo "▶ Pulling the latest code"
git -C ../.. pull --ff-only

echo "▶ Building and starting the API, worker and VDA"
docker compose up -d --build --remove-orphans

echo "▶ Waiting for the API to report healthy"
for _ in $(seq 1 30); do
  if curl -fsS http://localhost/api/health > /dev/null; then break; fi
  sleep 2
done
curl -fsS http://localhost/api/health && echo

if [[ -z "${SITE_BUCKET:-}" ]]; then
  echo "ℹ️  SITE_BUCKET not set yet: skipping the website upload."
  exit 0
fi

echo "▶ Building the website"
site_dir=$(mktemp -d)
trap 'rm -rf "$site_dir"' EXIT
# Only the build stage of frontend/Dockerfile: it outputs the static files.
docker build --target build -t servicehub-web-build \
  --build-arg VITE_GOOGLE_MAPS_KEY="${GOOGLE_MAPS_BROWSER_KEY:-}" ../../frontend
container=$(docker create servicehub-web-build)
docker cp "$container:/app/dist/." "$site_dir"
docker rm "$container" > /dev/null

echo "▶ Uploading to s3://$SITE_BUCKET"
# File names under assets/ contain a hash of their content, so browsers and
# CloudFront may keep them for a year. Old ones are kept so a visitor who
# loaded the previous version can still fetch its files.
aws s3 sync "$site_dir/assets" "s3://$SITE_BUCKET/assets" \
  --cache-control "public,max-age=31536000,immutable"
# Everything else (index.html above all) must be checked on every visit, or
# people keep the old app after a deploy.
aws s3 sync "$site_dir" "s3://$SITE_BUCKET" --delete --exclude "assets/*" \
  --cache-control "no-cache"

if [[ -n "${DISTRIBUTION_ID:-}" ]]; then
  echo "▶ Asking CloudFront to refresh index.html"
  aws cloudfront create-invalidation --distribution-id "$DISTRIBUTION_ID" \
    --paths "/" "/index.html" --query 'Invalidation.Id' --output text
fi

echo "✅ Deployed: $SITE_URL"
