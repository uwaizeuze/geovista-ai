#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

if [[ -f .env ]]; then
  set -a
  source ./.env
  set +a
fi

echo "--- Docker Container Status ---"
docker compose -f compose.yaml ps

echo "--- Local n8n Loopback Health (/healthz) ---"
curl -fsS --max-time 5 http://127.0.0.1:5678/healthz
echo ""

if [[ -n "${N8N_DOMAIN:-}" && "${N8N_DOMAIN}" != replace-with-* ]]; then
  echo "--- Public HTTPS Health (https://${N8N_DOMAIN}/healthz) ---"
  curl -fsS --max-time 10 "https://${N8N_DOMAIN}/healthz"
  echo ""

  echo "--- TLS Certificate Expiry ---"
  echo | openssl s_client -servername "${N8N_DOMAIN}" -connect "${N8N_DOMAIN}:443" 2>/dev/null \
    | openssl x509 -noout -subject -issuer -dates || true

  echo "--- Webhook Security Gate Check (unauthenticated MUST be non-200) ---"
  unauth_code="$(curl -s -o /dev/null -w "%{http_code}" --max-time 8 -X POST "https://${N8N_DOMAIN}/webhook/geovista-agent" -H "Content-Type: application/json" -d '{"probe":true}')"
  echo "Unauthenticated webhook HTTP status: ${unauth_code}"
fi
