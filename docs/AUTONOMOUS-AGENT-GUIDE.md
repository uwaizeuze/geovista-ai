# GeoVista AI — Autonomous Agent, LangGraph.js, Zero-Cost & n8n Setup Guide

This guide documents GeoVista AI's LangGraph.js autonomous agent pipeline, zero-cost quota guardrails, Agent Control Center, PostgreSQL + SQLite persistence, and optional self-hosted **n8n Community Edition** integration.

---

## 1. LangGraph.js Autonomous Agent Graph

Implemented in `src/lib/ai/langgraph-agent.ts` using `@langchain/langgraph` (`StateGraph` + `Annotation.Root`):

```
START
  └─► plan_node       (Generates multi-step execution plan; persists task row in SQLite + PostgreSQL)
        └─► execute_node  (Runs runAutonomousAgent -> Gemini Free / deterministic geospatial tools)
              └─► validate_node (Checks tool grounding; creates pending approval if requireApproval=true)
                    └─► finalize_node (Optionally dispatches HMAC-signed n8n webhook; records final status)
                          └─► END
```

Every node records step-level telemetry into `agent_runs` and updates `agent_tasks`.

### Persistence Layer
- **Local / Hybrid runtime**: SQLite via `src/lib/db/database.ts` (`agent_tasks`, `agent_runs`, `agent_schedules`, `agent_approvals`).
- **Cloud PostgreSQL (Neon / PostGIS)**: Mirrored asynchronously via `src/lib/db/postgres.ts` (`pgUpsertAgentTask`, `pgRecordAgentRunStep`, `pgUpsertAgentSchedule`, `pgDeleteAgentSchedule`, `pgUpsertAgentApproval`) whenever `DATABASE_URL` is configured.

---

## 2. Zero-Cost Architecture (`₹0 / month`)

Implemented in `src/lib/ai/zero-cost.ts` and `src/lib/config/env.ts`:

- `FREE_ONLY_MODE=true` (enabled by default unless explicitly set to `"false"`):
  - Blocks billed providers via `canUsePaidProvider(...)` (e.g., `google-places` in `src/lib/providers/emergency-enrichment.ts`, `tomtom`, `here`, `weatherapi`, `tomorrow-io`, `openai-paid`).
  - Uses free, unbilled geospatial providers: Open-Meteo (`open-meteo`), OpenStreetMap Overpass/Photon (`osm-overpass`), OSRM (`osrm`), and Wikidata SPARQL / official government helpline directories (`wikidata`).
- **Strict RPM & RPD Request Budgets**:
  - `GEMINI_DAILY_BUDGET` (default `250` requests/day)
  - `GEMINI_RPM_LIMIT` (default `12` requests/minute)
  - Enforced by `consumeFreeQuota(providerId)`.
- **Graceful Quota Exhaustion Fallback**:
  - On HTTP `429` from Gemini (`gemini-free`) or OpenAI (`openai-free`), `markQuotaExhausted(...)` places that provider into a temporary cooldown window (`300s` default) and `runAutonomousAgent(...)` seamlessly executes real grounded geospatial tools deterministically without interrupting the user.

---

## 3. Agent Control Center UI & API

- **UI Component**: `src/components/automation/AgentControlCenter.tsx` (accessible from the **Agent Hub** rail button on tablet/desktop and the **Bot** icon in the mobile bottom control strip).
  - **Tasks**: Run custom LangGraph tasks (with optional human-in-the-loop approval and n8n webhook dispatch) and inspect step-by-step execution traces.
  - **Workflows**: Create, enable/disable, run on demand, and delete persisted scheduled prompts.
  - **Approvals**: Approve or reject pending human-in-the-loop actions (releasing gated n8n dispatches or marking the task failed).
  - **Quotas**: View live `FREE_ONLY_MODE` status (`₹0 / mo`), RPD/RPM usage bars, cooldown timers, and upstream provider health.
- **API Route**: `src/app/api/automation/control-center/route.ts`
  - `GET`: Returns live tasks, run steps, schedules, approvals, recent logs, provider health, zero-cost quota snapshot, and n8n status.
  - `POST`: Handles discriminated actions `run_task`, `create_schedule`, `toggle_schedule`, `run_schedule`, `delete_schedule`, `resolve_approval`, `test_n8n` with same-origin CSRF check (`hasTrustedMutationOrigin`), bounded JSON parsing, Zod validation, and per-IP rate limiting.

---

## 4. Self-Hosted n8n Community Edition Setup

GeoVista AI integrates with **n8n Community Edition** at ₹0 license cost using bidirectional webhooks and ready-to-import DevOps workflows under `n8n/`.

### Step A — Start n8n Community Edition Locally
- **Docker Compose (Oracle Cloud Always Free / VPS)**:
  ```bash
  docker compose -f infra/n8n/compose.yaml up -d
  ```
- **Ubuntu Host Bootstrap**:
  Run `infra/n8n/deploy.sh` after populating `infra/n8n/.env` from `infra/n8n/.env.example`.
Open `https://<your-domain>` in your browser, create an owner account, and import all 10 workflows from `infra/n8n/workflows/`.

### Step B — Configure Environment Variables
Copy `.env.example` to `.env.local` and configure:

```dotenv
FREE_ONLY_MODE=true
GEMINI_MODEL=gemini-3.5-flash-lite
GEMINI_DAILY_BUDGET=50
GEMINI_RPM_LIMIT=5

# --- Production n8n Automation ---
N8N_WEBHOOK_URL=https://ACTUAL_DEPLOYED_HOST/webhook/geovista-agent
N8N_API_KEY=
N8N_WEBHOOK_SECRET=replace-with-a-long-random-secret
```

> **Security Note**: `.env.example` intentionally contains safe `replace-with-...` placeholders only. Never commit `.env.local` or real secrets.

### Step C — Outbound Webhook Signature Verification (`GeoVista AI -> n8n`)
When `dispatchToN8nCommunity(...)` or `testN8nConnection(...)` (`src/lib/automation/n8n.ts`) triggers your n8n webhook:
- Method: `POST` (`Content-Type: application/json`)
- Header `X-GeoVista-Signature`: `sha256=<hex_hmac_sha256_of_raw_body>` (computed using `N8N_WEBHOOK_SECRET`)
- Header `X-N8N-API-KEY`: included if `N8N_API_KEY` is configured

### Step D — Inbound Webhook Callback (`n8n -> GeoVista AI`)
n8n **Schedule Trigger** or **HTTP Request** nodes can trigger autonomous GeoVista runs via:
- **Endpoint**: `POST /api/automation/n8n-callback` (`src/app/api/automation/n8n-callback/route.ts`)
- **Required Header (either)**:
  - `x-geovista-secret: <N8N_WEBHOOK_SECRET>`, **or**
  - `x-geovista-signature: sha256=<hex_hmac_sha256_of_raw_body>` (validated via `crypto.timingSafeEqual`)
- **JSON Body**:
  ```json
  {
    "goal": "Summarize weather, traffic corridors, and hospital readiness in Srinagar",
    "citySlug": "srinagar",
    "requireApproval": false
  }
  ```

---

## 4A. Permanently Free (`₹0/month` Forever) n8n Cloud Alternatives

If you do not want a 14-day expiring `n8n.cloud` trial or a paid SaaS plan:

1. **Built-In GeoVista Native Automation + GitHub Actions Scheduler (`₹0/month` Forever — Recommended Default)**
   - **No external n8n server, `N8N_WEBHOOK_URL`, or `N8N_API_KEY` required**.
   - Built-in signed webhook endpoint: `POST /api/automation/webhook/geovista-agent` (`src/app/api/automation/webhook/geovista-agent/route.ts`).
   - One-click **Load 9 Free Workflows** in Agent Control Center seeds all recurring tasks directly into SQLite + Neon PostgreSQL (`agent_schedules`).
   - `.github/workflows/geovista-autonomous-cron.yml` triggers `POST /api/automation/tick` every 30 minutes (`₹0` unlimited minutes on public GitHub repos; ~2,000 free Linux min/mo on private repos) using GitHub Secret `N8N_WEBHOOK_SECRET`.

2. **Hugging Face Spaces (`cpu-basic` Docker + Neon PostgreSQL — Free, No Credit Card)**
   - Deploy `infra/n8n/Dockerfile.huggingface` on a Hugging Face Docker Space (`7860` port) backed by external PostgreSQL (`DB_TYPE=postgresdb`) so restarts do not wipe local SQLite storage; pair with the GitHub Actions keep-alive/health ping if needed (free CPU Basic Spaces sleep after 48h of inactivity).

3. **Oracle Cloud Always Free (`VM.Standard.A1.Flex` + Caddy HTTPS — Forever `₹0/month`, Never Sleeps)**
   - Deploy `infra/n8n/compose.yaml` + `infra/n8n/deploy.sh` behind DuckDNS and Caddy TLS. Requires cloud account identity/card verification at registration (`₹0` billed inside Always Free limits).

---

## 5. Missing / Quota-Limited Credentials Notes

- **Gemini Free Tier (`GEMINI_API_KEY`)**: If the configured free-tier key reaches HTTP `429` quota exhaustion, GeoVista AI automatically puts `gemini-free` into cooldown and continues serving grounded responses using live Open-Meteo, Overpass, OSRM, and Wikidata tools. Rotate or upgrade quota in Google AI Studio only if you want LLM prose synthesis above free-tier limits.
- **Google Maps / Places (`GOOGLE_MAPS_API_KEY`)**: Intentionally gated off while `FREE_ONLY_MODE=true` so paid Places/Elevation requests cannot incur billing charges.
- **Database & Cache (`DATABASE_URL`, `REDIS_URL`)**: Supported automatically for Neon PostgreSQL/PostGIS and Redis; local SQLite (`data/geovista.db`) + in-memory cache remain active as automatic fallbacks during local development.
