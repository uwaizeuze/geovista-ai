#!/usr/bin/env bash
set -euo pipefail

# GeoVista AI — Safe n8n Persistent Data Backup (keeps last 7 archives, mode 600)
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKUP_DIR="${BACKUP_DIR:-$SCRIPT_DIR/backups}"
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

TS="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="$BACKUP_DIR/geovista-n8n-backup-${TS}.tar.gz"

cd "$SCRIPT_DIR"
VOLUME_NAME="$(docker compose -f compose.yaml config --volumes | grep n8n_data | head -n 1 || true)"
PROJECT_VOL="$(docker volume ls --format '{{.Name}}' | grep 'n8n_data$' | head -n 1)"

if [[ -z "$PROJECT_VOL" ]]; then
  echo "ERROR: Could not locate Docker volume ending in n8n_data."
  exit 1
fi

echo "Creating consistent snapshot by briefly pausing geovista-n8n..."
docker compose -f compose.yaml stop n8n >/dev/null
trap 'docker compose -f compose.yaml start n8n >/dev/null || true' EXIT

docker run --rm \
  -v "${PROJECT_VOL}:/source:ro" \
  -v "${BACKUP_DIR}:/backup" \
  alpine:3.20 \
  tar -czf "/backup/$(basename "$OUT_FILE")" -C /source .

chmod 600 "$OUT_FILE"
docker compose -f compose.yaml start n8n >/dev/null
trap - EXIT

# Prune older backups beyond latest 7
ls -1t "$BACKUP_DIR"/geovista-n8n-backup-*.tar.gz 2>/dev/null | tail -n +8 | xargs -r rm -f
echo "Backup created: $OUT_FILE"
