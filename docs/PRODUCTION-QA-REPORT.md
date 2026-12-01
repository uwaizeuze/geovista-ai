# GeoVista AI — Production Deployment Readiness & QA Report

**Date:** 2026-12-01  
**Target Platform:** Vercel (Next.js 16.4.6 App Router, Node.js Serverless Functions)

---

## 1. Deployment Readiness Summary

- **Codebase Portability:** **PASS** — Zero `localhost`, `127.0.0.1`, `C:\Users\`, or `file://` references in `src/`. Browser components use relative `/api/*` URLs.
- **Next.js Dynamic Configuration:** **PASS** — `next.config.ts` preserves SSR, RSC, streaming AI routes, and dynamic API handlers (`output: "export"` is **not** used). Windows-only Turbopack worker flag is gated to `process.platform === "win32"`.
- **Serverless Storage Safety:** **PASS** — `src/lib/db/database.ts` explicitly uses `:memory:` SQLite when `VERCEL=1` or `AWS_LAMBDA_FUNCTION_NAME` is set, avoiding read-only filesystem errors; durable production state uses Neon PostgreSQL + PostGIS (`DATABASE_URL`) and Upstash Redis (`REDIS_URL`).
- **Centralized Production URL Resolution:** **PASS** — `getAppBaseUrl()` in `src/lib/config/env.ts` supports `GEOVISTA_BASE_URL`, `NEXT_PUBLIC_APP_URL`, `VERCEL_PROJECT_PRODUCTION_URL`, and `VERCEL_URL` with HTTPS normalization and never falls back to `localhost` on Vercel.
- **Build & Automated Tests:** **PASS** — `tsc --noEmit` (0 errors), `eslint` (0 errors, 0 warnings), `vitest run` (8 test files, **47/47 tests passing**), and `pnpm build` (**27/27 routes**).

---

## 2. Feature & Deployment Verification Matrix

| Feature / Check | Status | Notes |
| :--- | :--- | :--- |
| **TypeScript (`pnpm typecheck`)** | **PASS** | 0 errors. |
| **ESLint (`pnpm lint`)** | **PASS** | 0 errors, 0 warnings. |
| **Unit & Integration (`pnpm test`)** | **PASS** | 8 files, 47/47 tests passed (including `tests/deployment-config.test.ts`). |
| **Production Build (`pnpm build`)** | **PASS** | Compiled cleanly; 27/27 pages/routes generated. |
| **Local Production Server (`next start`)** | **PASS** | Verified via Playwright (`360x800` to `1920x1080`, 0 overflow, 0 `pageerror`). |
| **Global Search, 3D Map, Weather, Discovery** | **PASS** | OpenFreeMap, AWS Terrarium DEM, Open-Meteo, Nominatim, Overpass/Photon verified. |
| **Emergency SOS & Contact Enrichment** | **PASS** | Live Wikidata + `srinagar.nic.in` + Overpass + SSRF-hardened website extraction. |
| **GitHub Remote & Vercel Live URL** | **BLOCKED** | No GitHub remote (`git remote -v` empty) and no Vercel deployment URL configured in this environment; step-by-step instructions provided in `docs/VERCEL-DEPLOYMENT.md`. |
| **Neon PostgreSQL / Upstash Redis Live Ping** | **NOT TESTED** | Local `.env.local` does not target live cloud Neon/Upstash instances in this audit. |
| **Google Places API (New) / Gemini / OpenAI** | **BLOCKED** | `.env.local` keys returned `403 PERMISSION_DENIED` (Places New) and `429` (Gemini/OpenAI quota). |

---

## 3. Modified Files for Vercel Portability

- `src/lib/config/env.ts` — Added `getAppBaseUrl()` with HTTPS and Vercel preview/production normalization.
- `next.config.ts` — Gated `experimental.turbopackPluginRuntimeStrategy` to `win32`.
- `src/lib/db/database.ts` — Explicit `:memory:` mode on `VERCEL=1` / `AWS_LAMBDA_FUNCTION_NAME`.
- `.env.example` — Added `GEOVISTA_BASE_URL`, `NEXT_PUBLIC_APP_URL`, and Production/Preview/Public classifications.
- `tests/deployment-config.test.ts` — Added 3 unit tests for `getAppBaseUrl()`.
- `docs/VERCEL-DEPLOYMENT.md` — Full Vercel, Neon, Upstash, and custom domain deployment guide.
