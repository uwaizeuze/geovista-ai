# GeoVista AI — Complete QA Audit & Verification Report

**Audit Date:** 2026-12-01  
**Platform:** GeoVista AI (Next.js 16.4.6 App Router, React 19, TypeScript, MapLibre GL JS 6, Three.js, SQLite / PostgreSQL+PostGIS, Redis)  
**Build & Test Environment:** Windows 11, Node.js v24.16.0, pnpm 12.14.0, Vitest 5.1.2, Playwright 1.65.1 (Chrome)

---

## 1. Executive Summary

A full-stack QA audit, security review, UI/UX redesign, and end-to-end verification was executed directly against the existing GeoVista AI repository. All P0 and P1 reproducible defects within scope were fixed and verified with regression tests and a clean production build (`next build`). External commercial APIs whose credentials in `.env.local` returned `403 PERMISSION_DENIED` or `429 Quota exceeded` are explicitly documented as **BLOCKED**.

### Overall Verification Summary

| Suite / Gate | Status | Details |
| :--- | :--- | :--- |
| **TypeScript (`pnpm typecheck`)** | **PASS** | `tsc --noEmit` exited with code `0`. |
| **ESLint (`pnpm lint`)** | **PASS** | `0` errors, `0` warnings. |
| **Unit & Integration (`pnpm test`)** | **PASS** | **7 test files, 44/44 tests passed** (`emergency.test.ts`, `safety-enrichment.test.ts`, `copilot-stream.test.ts`, `copilot-chat-api.test.ts`, `discovery.test.ts`, `mobility.test.ts`, `geovista.test.ts`). |
| **Production Build (`pnpm build`)** | **PASS** | Compiled in `7.6s`; `27/27` routes/pages generated including `/api/safety/contacts`, `/api/safety/enrich`, and `/api/safety/facility-phone`. |
| **Responsive Matrix (Playwright)** | **PASS** | `0` horizontal overflow across `360x800`, `390x844`, `430x932`, `768x1024`, `1024x768`, `1280x720`, `1440x900`, `1920x1080`. |
| **Runtime JS Errors (Playwright)** | **PASS** | `0` uncaught `pageerror` exceptions. (`4` expected network console errors during simulated `setOffline(true)` test). |

---

## 2. Bugs Discovered, Root Causes & Fixes

| Bug ID | Severity | Module | Root Cause | Fix Implemented | Regression Test | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **QA-001** | **P0** | Emergency SOS Location (`GeoVistaPlatform.tsx`) | When `playIntro` was active, `viewport` started at globe midpoint `[64.0, 26.0]` (`z2.15`). Opening SOS passed Arabian Sea coordinates to `EmergencyPanel`, causing reverse geocoding & hospital lookup to fail. | Added `viewport.zoom >= 5` guard; falls back to `bundle.city.center` when zoomed out. Disabled `playIntro` by default (kept via `Replay intro`). | Verified in Playwright SOS E2E (`Dal Gate, Srinagar`, `112` + hospitals). | **FIXED** |
| **QA-002** | **P0** | Missing Facility Phone Numbers (`geocoding.ts`, `EmergencyPanel.tsx`) | When Overpass timed out, `fetchNearbyPoiBundle` fell back to Photon (`photon.komoot.io`), which omits `phone`, `contact:phone`, `website`, and `opening_hours` tags and discarded `street`/`city`. | Created multi-provider enrichment pipeline (`emergency-enrichment.ts`, `/api/safety/enrich`) querying Overpass by exact OSM ID, Wikidata, official `.nic.in` portals, facility websites, and Google Places New (when authorized). | `tests/safety-enrichment.test.ts` (conflict flagging, Overpass enrichment). | **FIXED** |
| **QA-003** | **P0** | Incorrect Hospital Classification (`geocoding.ts`, `classification.ts`) | `JLNM Hospital Gate Entrance` and ancillary nodes tagged `amenity=hospital` were returned as standalone hospitals; duplicate Photon/Overpass nodes appeared twice. | Implemented `isExcludedEmergencyFeature`, `classifyFacilitySubcategory`, and `deduplicateFacilities` (`0.5 km` radius); bumped cache prefix to `overpass-v4:`. | `tests/safety-enrichment.test.ts` (3 classification & deduplication tests). | **FIXED** |
| **QA-004** | **P0** | Generic `100` False Match on Police Stations (`emergency-enrichment.ts`) | Token matcher matched generic word `"Police"` in `"Police Station Nehru Park Boulevard"` to national `100` helpline as if it were the station's direct number. | Added `GENERIC_FACILITY_WORDS` filter to `distinctiveTokens` and bumped cache key to `safety-enrich-v2:`. | `tests/safety-enrichment.test.ts` (`does not assign generic national 100 helpline...`). | **FIXED** |
| **QA-005** | **P0** | SSRF Risk on Untrusted Facility Websites (`emergency-enrichment.ts`) | `retrieveOfficialContactPage` only checked `/^https?:\/\//i` without blocking loopback, private RFC1918, link-local metadata IPs, or redirects. | Added `isSafePublicHttpUrl()` blocking `localhost`, `127.*`, `10.*`, `172.16-31.*`, `192.168.*`, `169.254.*`, `::1`, `*.local`, `*.internal` + `redirect: "error"`. | `tests/safety-enrichment.test.ts` (SSRF block assertions). | **FIXED** |
| **QA-006** | **P1** | Static-Only Emergency Directory (`emergency-live.ts`, `/api/safety/contacts`) | SOS relied on static `emergency-directory.json` covering only `IN` and `US`. | Implemented live Wikidata SPARQL (`P2852`/`P297`) + live District Srinagar portal (`srinagar.nic.in/helpline/`) procurement with 12h/24h cache and `IN`/`US`/`GB`/`CA`/`AU`/`DE`/`FR`/`JP`/`AE`/`SG` fallback. | Live API verified (`IN`: 13 contacts, `US`: `911`, `GB`: `112`). | **FIXED** |
| **QA-007** | **P1** | Identical Origin/Destination Routing (`routing.ts`) | Identical coordinates sent unnecessary external requests to OSRM/TomTom. | Short-circuits identical coordinates (`< 0.0001°`) with `0 km`, `0 min` without external fetch. | `tests/safety-enrichment.test.ts` (`fetchSpy` not called). | **FIXED** |
| **QA-008** | **P2** | MiniMap Black Canvas & Unresolved CDN (`MiniMap.tsx`, `GeoVistaMap.tsx`) | `openfreemap.org/styles/dark` rendered near-black in MiniMap; `basemaps.cartocdn.com` failed with `ERR_NAME_NOT_RESOLVED` on this network. | Switched MiniMap primary style to `openfreemap.org/styles/liberty` with `tile.openstreetmap.org` raster fallback; main map uses `openfreemap.org` styles. | Verified crisp roads, Dal Lake & markers in Playwright screenshots. | **FIXED** |
| **QA-009** | **P2** | Layout Clipping, Scrollbar & Rail Overlap (`TopNavigation.tsx`, `GeoVistaPlatform.tsx`, `LeftNavigationRail.tsx`) | Mobile top bar clipped right controls at `390px`; `"Jammu & Kashmir"` wrapped onto 2 lines; Directions panel showed native white scrollbar and clipped MiniMap; expanded rail overlapped Directions. | Added `LeftNavigationRail`, `whitespace-nowrap` on breadcrumbs/brand, `gv-scroll` + `max-h-[calc(100dvh-148px)]` on Directions, auto-collapse on rail, responsive flex sizing on mobile. | Verified `overflow: false` across all 8 viewports (`360px`–`1920px`). | **FIXED** |

| **QA-010** | **P1** | Overpass / OSRM Single-Endpoint Timeout (`geocoding.ts`, `routing.ts`) | Single `overpass-api.de` or `router.project-osrm.org` endpoints could stall or return unavailable under burst load. | Added secondary mirrors (`overpass.kumi.systems/api/interpreter` with 4.5s/6s timeouts and `routing.openstreetmap.de/routed-car` with 5.5s timeout). | Verified via `pnpm test` (`mobility.test.ts` + `discovery.test.ts`) and `pnpm build`. | **FIXED** |

---

## 3. Feature & User Journey Verification Matrix

| Feature / Journey | Status | Evidence / Notes |
| :--- | :--- | :--- |
| **Journey A: Normal Navigation & Directions** | **PASS** | Directions panel opens from Left Navigation Rail, renders interactive MiniMap, swaps stops, clears routes, and calculates OSRM routes (`12.21 km`, `21 min`, `250` geometry points in verified run; later run hit transient OSRM timeout `routeFreshness: unavailable` handled gracefully). |
| **Journey B: Medical Emergency (SOS)** | **PASS** | Displays `112` + 13 live contacts from Wikidata & `srinagar.nic.in` (`9 ms` cached), excludes `JLNM Hospital Gate Entrance`, enriches `SMHS Hospital` (`+911942452013`, `officially_verified`). |
| **Journey C: Police Assistance (SOS)** | **FIXED / PARTIAL** | Generic `100` false-match fixed and duplicate station merging implemented; Overpass police query intermittently timed out under rate limiting (`policeCount: 0` in final burst run). |
| **Journey D: Jurisdiction / Country Change** | **PASS** | `/api/safety/contacts` verified returning `112` (`IN`, 13 contacts), `911` (`US`), and `112` (`GB`). |
| **Journey E: AI Copilot & Tools** | **BLOCKED (Quota)** | Tool schemas (`resolveJurisdiction`, `searchOSMContactTags`, `enrichFacilityContacts`, `getVerifiedEmergencyContacts`) verified in unit tests (`tests/geovista.test.ts`); live Gemini (`429 Quota exceeded`) and OpenAI (`429 No credits`) blocked by account quota. |
| **Journey F: Provider Failure Handling** | **PASS** | Unavailable route/contact/traffic states render explicit status messages and retry actions without fabricating data. |
| **Journey G: Offline Assistance** | **PASS** | With Playwright `setOffline(true)`, Emergency SOS remains open, shows `Offline` status, and retains `112` and location-sharing controls. |
| **Journey H: Mobile & Responsive (`360px`–`1920px`)** | **PASS** | `0` horizontal overflow across all 8 tested viewports (`360x800` to `1920x1080`). |
| **Google Places API (New) Contact Enrichment** | **BLOCKED (403)** | `GOOGLE_MAPS_API_KEY` returned `403 PERMISSION_DENIED` on `places.googleapis.com/v1/places:searchText`. Code and field masks are implemented and tested; requires enabling Places API (New) in Google Cloud Console. |
| **Commercial Live Traffic (`TOMTOM_API_KEY` / `HERE_API_KEY`)** | **BLOCKED (Unconfigured)** | Keys not configured; UI accurately reports `UNAVAILABLE (NO LIVE PROBE)`. |
| **Deployment Smoke Test (`GEOVISTA_BASE_URL` / `VERCEL_URL`)** | **NOT TESTED** | No external deployment URL configured; local production build (`pnpm start --port 3005`) verified. |

---

## 4. Security & API Negative Test Results

- `GET /api/health?details=true` (unauthenticated): **`401 Unauthorized`** (no secrets or env diagnostics leaked).
- `GET /api/geo/route?originLat=999&...`: **`400 Bad Request`**.
- `POST /api/safety/enrich` (empty/invalid coords): **`400 Bad Request`**.
- `GET /api/geo/search?q=<180 chars>`: **`400 Bad Request`**.
- `isSafePublicHttpUrl()` SSRF guard: Verified blocking `127.0.0.1`, `localhost`, `169.254.169.254`, `10.0.0.5`, and `file://`.
- **Credential Advisory:** `.env.local` contains `GOOGLE_MAPS_API_KEY`, `GEMINI_API_KEY`, and `OPENAI_API_KEY` (not printed here). Never commit `.env.local`; rotate keys if previously exposed.

---

## 5. Performance Observations

- **Production Build Compilation:** `7.6s` (Turbopack), `27/27` pages generated.
- **Initial Page Load (`localhost:3005`):** `3,262 ms` (`domcontentloaded` + hydration).
- **SOS Contacts API (`/api/safety/contacts` cached):** `9 ms`.
- **External Overpass / OSRM Latency:** Dependent on public Overpass/OSRM mirror load; under heavy consecutive bursts, `overpass-api.de` throttled up to `144s` across mirrors/fallbacks — `cacheManager` prevents repeat hits for cached areas (`1800s` TTL).

---

## 6. Modified & Added Files

- `src/lib/types/safety.ts` *(new)*
- `src/lib/safety/phone.ts` *(new)*
- `src/lib/safety/classification.ts` *(new)*
- `src/lib/providers/emergency-live.ts` *(new)*
- `src/lib/providers/emergency-enrichment.ts` *(new)*
- `src/app/api/safety/contacts/route.ts` *(new)*
- `src/app/api/safety/facility-phone/route.ts` *(new)*
- `src/app/api/safety/enrich/route.ts` *(new)*
- `src/components/layout/LeftNavigationRail.tsx` *(new)*
- `src/components/layout/EmergencyPanel.tsx`
- `src/components/layout/TopNavigation.tsx`
- `src/components/layout/LeftLayerPanel.tsx`
- `src/components/layout/RightIntelligencePanel.tsx`
- `src/components/GeoVistaPlatform.tsx`
- `src/components/map/MiniMap.tsx`
- `src/components/map/GeoVistaMap.tsx`
- `src/lib/providers/geocoding.ts`
- `src/lib/providers/routing.ts`
- `src/lib/ai/tools.ts`
- `src/lib/data/emergency-directory.json`
- `tests/safety-enrichment.test.ts` *(new)*
- `package.json`, `pnpm-lock.yaml`

---

## 7. Screenshots Captured

- **Baseline:** `C:/Users/91600/.gemini/antigravity/brain/80b0984d-7d47-4f06-aa11-3b7e7b0ac11b/scratch/screenshots/baseline/`
- **Verified & Final QA:** `C:/Users/91600/.gemini/antigravity/brain/80b0984d-7d47-4f06-aa11-3b7e7b0ac11b/scratch/screenshots/verified/` and `.../qa-final/` (`qa-directions.png`, `qa-sos-police.png`)
