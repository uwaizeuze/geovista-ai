#!/usr/bin/env bash
set -euo pipefail

# GeoVista AI — n8n Persistent Volume Restore Script
if [[ $# -lt 1 ]]; then
  echo "Usage: $0 /path/to/geovista-n8n-backup-YYYYMMDDTHHMMSSZ.tar.gz"
  exit 1
fi

ARCHIVE="$1"
if [[ ! -f "$ARCHIVE" ]]; then
  echo "ERROR: Backup archive not found: $ARCHIVE"
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKUP_ABS="$(cd "$(dirname "$ARCHIVE")" && pwd)/$(basename "$ARCHIVE")"

echo "Verifying archive integrity..."
tar -tzf "$BACKUP_ABS" >/dev/null

cd "$SCRIPT_DIR"
PROJECT_VOL="$(docker volume ls --format '{{.Name}}' | grep 'n8n_data$' | head -n 1)"
if [[ -z "$PROJECT_VOL" ]]; then
  docker compose -f compose.yaml up --no-start n8n
  PROJECT_VOL="$(docker volume ls --format '{{.Name}}' | grep 'n8n_data$' | head -n 1)"
fi

echo "Stopping n8n and restoring volume ${PROJECT_VOL}..."
docker compose -f compose.yaml stop n8n >/dev/null
docker run --rm \
  -v "${PROJECT_VOL}:/target" \
  -v "$(dirname "$BACKUP_ABS"):/backup:ro" \
  alpine:3.20 \
  sh -c "rm -rf /target/* && tar -xzf /backup/$(basename "$BACKUP_ABS") -C /target"

docker compose -f compose.yaml start n8n
echo "Restore complete. Remember to verify N8N_ENCRYPTION_KEY in .env matches the original instance."
