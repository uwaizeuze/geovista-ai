#!/usr/bin/env bash
set -euo pipefail

# GeoVista AI — Idempotent n8n Community Edition + Caddy Deploy Script (Ubuntu LTS / ARM64 or x86_64)
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "[1/6] Checking Docker Engine & Compose v2..."
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sudo sh
  sudo systemctl enable --now docker
  sudo usermod -aG docker "$USER" || true
fi

if ! docker compose version >/dev/null 2>&1; then
  sudo apt-get update -y && sudo apt-get install -y docker-compose-plugin
fi

echo "[2/6] Configuring Ubuntu UFW firewall (22, 80, 443 ONLY — port 5678 kept internal)..."
if command -v ufw >/dev/null 2>&1; then
  sudo ufw allow OpenSSH >/dev/null 2>&1 || sudo ufw allow 22/tcp >/dev/null 2>&1 || true
  sudo ufw allow 80/tcp >/dev/null 2>&1 || true
  sudo ufw allow 443/tcp >/dev/null 2>&1 || true
  sudo ufw allow 443/udp >/dev/null 2>&1 || true
  sudo ufw deny 5678/tcp >/dev/null 2>&1 || true
  sudo ufw --force enable >/dev/null 2>&1 || true
fi

echo "[3/6] Validating .env configuration..."
if [[ ! -f .env ]]; then
  echo "ERROR: $SCRIPT_DIR/.env is missing. Copy .env.example to .env, populate ACME_EMAIL, N8N_DOMAIN, and N8N_WEBHOOK_SECRET, then re-run."
  exit 1
fi

chmod 600 .env
set -a
source ./.env
set +a

if [[ -z "${N8N_DOMAIN:-}" || "${N8N_DOMAIN}" == replace-with-* ]]; then
  echo "ERROR: N8N_DOMAIN must be set to your verified DuckDNS/public domain."
  exit 1
fi
if [[ -z "${ACME_EMAIL:-}" || "${ACME_EMAIL}" == replace-with-* ]]; then
  echo "ERROR: ACME_EMAIL must be set for Caddy TLS certificates."
  exit 1
fi
if [[ -z "${N8N_ENCRYPTION_KEY:-}" || "${N8N_ENCRYPTION_KEY}" == replace-with-* ]]; then
  generated_enc="$(openssl rand -hex 32)"
  sed -i "s|^N8N_ENCRYPTION_KEY=.*|N8N_ENCRYPTION_KEY=${generated_enc}|" .env
  export N8N_ENCRYPTION_KEY="$generated_enc"
  echo "Generated fresh N8N_ENCRYPTION_KEY into .env (mode 600)."
fi
if [[ -z "${N8N_WEBHOOK_SECRET:-}" || "${N8N_WEBHOOK_SECRET}" == replace-with-* ]]; then
  echo "ERROR: N8N_WEBHOOK_SECRET must be configured and distinct from N8N_ENCRYPTION_KEY."
  exit 1
fi
if [[ "${N8N_ENCRYPTION_KEY}" == "${N8N_WEBHOOK_SECRET}" ]]; then
  echo "ERROR: Security violation — N8N_WEBHOOK_SECRET must NOT match N8N_ENCRYPTION_KEY."
  exit 1
fi

if [[ -n "${DUCKDNS_TOKEN:-}" && -n "${DUCKDNS_SUBDOMAIN:-}" ]]; then
  echo "[4/6] Updating DuckDNS A record for ${DUCKDNS_SUBDOMAIN}.duckdns.org..."
  duck_status="$(curl -fsS --max-time 10 "https://www.duckdns.org/update?domains=${DUCKDNS_SUBDOMAIN}&token=${DUCKDNS_TOKEN}&ip=")"
  echo "DuckDNS update result: ${duck_status}"
else
  echo "[4/6] Skipping DuckDNS auto-update (DUCKDNS_TOKEN not set; assuming DNS already points here)."
fi

echo "[5/6] Pulling pinned container images and starting n8n + Caddy..."
docker compose -f compose.yaml pull
docker compose -f compose.yaml up -d --remove-orphans

echo "[6/6] Running post-deploy health checks..."
chmod +x ./health-check.sh ./backup.sh ./restore.sh || true
sleep 8
./health-check.sh
