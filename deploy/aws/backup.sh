#!/usr/bin/env bash
# Copy a full database backup to S3.
#   ./backup.sh          (cron runs it nightly; see docs/deploy-aws.md)
#
# pg_dump takes a consistent snapshot while the app keeps running. The
# "custom" format is compressed and lets pg_restore restore single tables.
# The backup bucket deletes files after 14 days (a lifecycle rule).
set -euo pipefail
cd "$(dirname "$0")"
set -a; source .env; set +a

stamp=$(date -u +%Y-%m-%dT%H%MZ)
key="postgres/servicehub-$stamp.dump"

# Stream straight to S3: nothing is written to the server's disk. pipefail
# makes the script fail if pg_dump fails, not only if the upload does.
docker compose exec -T postgres pg_dump -U servicehub -d servicehub --format=custom \
  | aws s3 cp - "s3://$BACKUP_BUCKET/$key"

echo "✅ Backup uploaded: s3://$BACKUP_BUCKET/$key"
