# GeoVista AI — Vercel Production Deployment Guide

This guide covers deploying **GeoVista AI** as a dynamic, full-stack Next.js 16 (App Router) application on **Vercel** with Neon PostgreSQL + PostGIS, Upstash Redis, and external geospatial/AI APIs.

> **Important:** Do **not** configure `output: "export"`. GeoVista AI relies on server-side API routes (`/api/geo/*`, `/api/safety/*`, `/api/ai/*`, `/api/auth/*`, `/api/user/*`), SSR, and dynamic telemetry.

---

## 1. Prerequisites

- GitHub account with this repository pushed to your target branch (e.g., `main` or `master`).
- Vercel account ([vercel.com/dashboard](https://vercel.com/dashboard)).
- **Neon PostgreSQL + PostGIS** database (`DATABASE_URL`) — required for durable production persistence (`users`, `saved_locations`, `itineraries`, `user_reports`, spatial queries).
- **Upstash Redis** (`REDIS_URL` using `rediss://...`) — recommended for distributed serverless caching across Vercel Functions.

---

## 2. Environment Variables

Configure these in **Vercel Dashboard → Project → Settings → Environment Variables** for **Production** and **Preview** (never commit `.env.local` or secrets to Git).

### Required in Production
| Variable | Scope | Notes |
| :--- | :--- | :--- |
| `AUTH_SECRET` | Server-only | 32+ char random secret (`openssl rand -hex 32`). |
| `ADMIN_EMAIL` | Server-only | Admin console login email. |
| `ADMIN_PASSWORD` | Server-only | Strong 12+ char password (do not use dev defaults). |
| `DATABASE_URL` | Server-only | Neon PostgreSQL connection string (`?sslmode=require`). |

### Recommended Production Infrastructure
| Variable | Scope | Notes |
| :--- | :--- | :--- |
| `REDIS_URL` | Server-only | Upstash Redis TLS URL (`rediss://default:...@...upstash.io:6379`). Do **not** paste a `redis-cli` command. |
| `GEOVISTA_BASE_URL` | Server-only | Canonical HTTPS origin (e.g., `https://geovistaai.com`). Auto-falls back to `VERCEL_PROJECT_PRODUCTION_URL` / `VERCEL_URL` when unset. |
| `NEXT_PUBLIC_APP_URL` | Public | Optional public HTTPS origin (browser uses relative `/api/*` paths by default). |

### Optional Provider Keys (Free Fallbacks Work Without Keys)
| Variable | Scope | Fallback Without Key |
| :--- | :--- | :--- |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Server-only | AI Copilot reports unavailable; SOS & maps remain 100% functional. |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | Server-only | Secondary AI provider. |
| `GOOGLE_MAPS_API_KEY` | Server-only | Enable **Places API (New)** for commercial phone enrichment; Overpass/Wikidata/`.nic.in` work free. |
| `TOMTOM_API_KEY`, `HERE_API_KEY` | Server-only | OSRM free driving routes work; live traffic probes report `unavailable` transparently. |
| `OPENWEATHER_API_KEY`, `WEATHERAPI_KEY`, `TOMORROW_IO_API_KEY` | Server-only | Open-Meteo works free without a key. |
| `NEXT_PUBLIC_MAPTILER_API_KEY`, `NEXT_PUBLIC_GEOVISTA_TILE_STYLE` | Public | OpenFreeMap & AWS Terrarium DEM work free without a key. |

---

## 3. Database & Redis Setup

1. **Neon PostgreSQL + PostGIS**:
   - Create a Neon project and copy the pooled connection string into `DATABASE_URL`.
   - `src/lib/db/postgres.ts` automatically initializes `CREATE EXTENSION IF NOT EXISTS postgis;` and idempotent DDL migrations on first connection, and normalizes `sslmode=require` to `sslmode=verify-full`.
   - Note: In serverless mode (`VERCEL=1`), local SQLite (`src/lib/db/database.ts`) automatically runs in `:memory:` mode for seed metadata so no writes to the read-only `/var/task` bundle occur.
2. **Upstash Redis**:
   - Create an Upstash Redis database and copy the `rediss://...` URL into `REDIS_URL`.

---

## 4. GitHub & Vercel Deployment Steps

### Step 1 — Push Repository to GitHub
```bash
git status
git add .
git commit -m "Prepare GeoVista AI for Vercel production deployment"
git remote add origin https://github.com/<your-org>/geovista-ai.git
git push -u origin master
```

### Step 2 — Import Project in Vercel
1. Open [https://vercel.com/new](https://vercel.com/new) and sign in with GitHub.
2. Select the `geovista-ai` repository.
3. Verify settings:
   - **Framework Preset:** `Next.js`
   - **Root Directory:** `./`
   - **Install Command:** `pnpm install --frozen-lockfile`
   - **Build Command:** `pnpm build`
   - **Output Directory:** *(Next.js default `.next`)*

### Step 3 — Deploy Preview & Production (CLI or Dashboard)
```bash
npx vercel login
npx vercel link
npx vercel            # Preview deployment
npx vercel --prod     # Production deployment after preview QA
```

---

## 5. Custom Domain & DNS Configuration

1. Go to **Vercel Dashboard → GeoVista AI → Settings → Domains → Add Domain** (e.g., `geovistaai.com`, `www.geovistaai.com`, or `geovistaai.in`).
2. Add the DNS records provided by Vercel at your registrar:
   - Apex (`@`): `A` record → `76.76.21.21` (or Vercel-assigned IP)
   - Subdomain (`www`): `CNAME` record → `cname.vercel-dns.com`
3. Wait for SSL/TLS provisioning (automatic HTTPS).
4. Set `GEOVISTA_BASE_URL=https://yourdomain.com` and `NEXT_PUBLIC_APP_URL=https://yourdomain.com` in Vercel Environment Variables and redeploy.
5. If using Google Maps/Places API restrictions, add `https://yourdomain.com/*` and `https://*.vercel.app/*` to allowed HTTP referrers (or server IP restrictions).

---

## 6. Post-Deployment Smoke Test, Redeployment & Rollback

- **Smoke Check:**
  - Open `https://<your-deployment>/api/health` → expect `{"status":"ok",...}`.
  - Open `https://<your-deployment>/api/safety/contacts?countryCode=IN&city=Srinagar` → expect `112` + live contacts.
- **Redeployment:** Push to your production branch on GitHub or run `npx vercel --prod`.
- **Rollback:** In **Vercel Dashboard → Deployments**, select the previous healthy deployment and click **Promote to Production**.
