# GeoVista AI — Self-Hosted Cloud n8n Infrastructure (`₹0/month`)

Production deployment stack for **n8n Community Edition (`n8nio/n8n:3.5.2`)** behind **Caddy (`caddy:2.11.9-alpine`)** with automatic Let's Encrypt HTTPS certificates on **Oracle Cloud Always Free** (Ubuntu LTS, `VM.Standard.A1.Flex`, `₹0/month`).

---

## Architecture & Security

- **Always-On Cloud Compute**: Oracle Cloud Always Free `VM.Standard.A1.Flex` (`1 OCPU / 6 GB RAM` or up to `2 OCPUs / 12 GB RAM` total free tenancy limit, `47+ GB` boot volume from the `200 GB` Always Free pool).
- **Port Isolation**: `n8n` binds ONLY to `127.0.0.1:5678`. Public traffic hits Caddy on ports `80`/`443` with automatic TLS and HSTS headers.
- **Zero-Secret Repo Policy**: `N8N_ENCRYPTION_KEY` and `N8N_WEBHOOK_SECRET` stay strictly separate, reside in host-local `.env` (`chmod 600`), and are never committed.
- **GeoVista Integration**:
  - Outbound webhook (`GeoVista AI -> n8n`): `https://<domain>/webhook/geovista-agent` signed with `X-Webhook-Secret` and HMAC-SHA256 `X-GeoVista-Signature`.
  - Inbound trigger (`n8n -> GeoVista AI`): `POST https://geovista-ai.vercel.app/api/automation/n8n-callback` authenticated via `x-geovista-secret` / `x-webhook-secret` / `x-geovista-signature`.

---

## Always Free Cost Breakdown

| Component | Tier | Monthly Spend |
|---|---|---|
| Oracle Cloud `VM.Standard.A1.Flex` (Ubuntu LTS) | Always Free (`<= 2 OCPU / 12 GB RAM`) | `₹0` |
| Always Free Boot Volume (`50 GB` from `200 GB` pool) | Always Free | `₹0` |
| Ephemeral Public IPv4 attached to active VM | Always Free (do not leave unattached reserved IPs) | `₹0` |
| DuckDNS subdomain (`geovista-n8n.duckdns.org`) | Free DNS | `₹0` |
| Caddy + Let's Encrypt TLS | Open Source / Free ACME | `₹0` |
| n8n Community Edition (`n8nio/n8n:3.5.2`, SQLite) | Community Self-Hosted | `₹0` |
| **Total Monthly Cloud Spend** | | **`₹0 / month`** |

---

## Quick Deploy on Provisioned Ubuntu LTS VM

1. Open OCI VCN Security List ingress ONLY for TCP `22` (your IP), `80`, and `443`.
2. Copy `infra/n8n/` to `/opt/geovista-n8n` on the VM.
3. Configure `.env` from `.env.example`:
   ```bash
   cp .env.example .env && chmod 600 .env
   ```
   Set `N8N_DOMAIN`, `ACME_EMAIL`, `DUCKDNS_SUBDOMAIN`, `DUCKDNS_TOKEN`, and the shared `N8N_WEBHOOK_SECRET` generated in GeoVista `.env.local`.
4. Run deploy:
   ```bash
   ./deploy.sh
   ```
5. Open `https://<N8N_DOMAIN>`, create your n8n owner login, create Header Auth credential (`X-Webhook-Secret`), and import all 10 workflows from `infra/n8n/workflows/`.

---

## Backup & Restore

- Manual/cron backup: `./backup.sh` (snapshots `n8n_data` cleanly and keeps the 7 latest archives under `backups/`).
- Restore: `./restore.sh backups/geovista-n8n-backup-<timestamp>.tar.gz` (ensure `.env` preserves the original `N8N_ENCRYPTION_KEY`).
