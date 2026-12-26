# Twiggy Genie — AI Food Ordering Over MCP

**AccioJob · India AI Open (Round 2 · AI Engineer — Build)**

> *"Genie recommends. Deterministic policy authorizes. `/mcp` executes. Guardrails verify."*

**Live Deployed App:** https://twiggy-self.vercel.app/  
**Live Commerce API & `/mcp` Server:** https://twiggy-api-production-d3c603bc.up.railway.app  
**Health Check:** https://twiggy-api-production-d3c603bc.up.railway.app/health  

![Twiggy Genie Demo](./demo.gif)

Twiggy Genie is a full-stack TypeScript food-ordering platform across 6 Indian cities (120 restaurants, 3,000 dishes). It exposes Twiggy's catalogue, cart, and order lifecycle over a per-user authenticated **Streamable HTTP MCP Server (`/mcp`)**, powers **Genie** (a streaming Next.js + Vercel AI SDK web agent), and enforces dietary, allergen, closed-restaurant, high-value (> ₹2,000), and prompt-injection guardrails deterministically in code.

---

## Architecture & Tech Stack

- **Monorepo**: npm workspaces (`packages/shared`, `apps/api`, `apps/web`)
- **Backend & MCP Server**: Node.js, TypeScript, Express, `@modelcontextprotocol/sdk` (`StreamableHTTPServerTransport`), Drizzle ORM, PostgreSQL (Neon in production; zero-config PGlite for local tests)
- **Genie Web App**: Next.js 15 (App Router), Tailwind CSS, Vercel AI SDK v5 (`ai`, `@ai-sdk/google`, `@ai-sdk/react`), OpenStreetMap Nominatim (live location & address autocomplete), Web Speech API (voice in/out)
- **Testing & Evals**: Vitest + Supertest (`apps/api/tests`), End-to-End M6 Eval Harness (`evals/run_evals.ts`)

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the system diagram, PostgreSQL data model, and architectural trade-offs.

---

## Quick Start (Local Setup)

### 1. Environment Variables
Copy `.env.example` to `.env` and fill in your keys:
```bash
cp .env.example .env
```
Variables in `.env.example`:
- `DATABASE_URL` — PostgreSQL connection string (Neon/Supabase; leave empty to use local PGlite)
- `PORT` — API port (`4000`)
- `JWT_SECRET` — 256-bit secret for signing JWTs
- `SIMULATOR_TICK_MS` — Order status simulator interval in ms (`8000`)
- `GOOGLE_GENERATIVE_AI_API_KEY` — Google Gemini API key
- `GEMINI_MODEL` — `gemini-2.5-flash`
- `NEXT_PUBLIC_API_URL` / `API_INTERNAL_URL` — `http://localhost:4000` (or Railway URL in prod)

### 2. Install, Build & Seed
```bash
npm install
npm run build --workspace=packages/shared
npm run seed
```
*(The API also auto-seeds the 120 restaurants, 3,000 dishes, and demo user on startup if empty.)*

### 3. Run Locally
```bash
# Terminal 1 — Commerce API + /mcp + Order Simulator (port 4000)
npm run dev:api

# Terminal 2 — Genie Web App (port 3000)
npm run dev:web
```

---

## Test Logins & Automated MCP Contract

### Test Account
- **Email**: `demo@twiggy.in`
- **Password**: `password123`
- **Profile**: `Bengaluru` · `veg` · Allergen: `peanut` · Default Budget: `₹500`
- Or click **Sign Up** in the web app to create a new user with custom address (live GPS or manual autocomplete), city, diet, allergens, and budget.

### Automated Eval Token (`POST /api/eval/token`)
Generate an isolated user + Bearer token for MCP clients (Claude Desktop, Cursor, MCP Inspector, or automated tests):
```bash
curl -X POST https://twiggy-api-production-d3c603bc.up.railway.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```
Returns `{"token": "...", "user": {...}}`. Pass `Authorization: Bearer <token>` to `/mcp` (Streamable HTTP).

### Exposed MCP Tools (`/mcp`)
1. `search_restaurants`
2. `get_menu`
3. `add_to_cart`
4. `view_cart`
5. `preview_order` *(returns single-use, cart-bound `confirmationId`)*
6. `place_order` *(requires valid `confirmationId`, plus `highValueConfirmed: true` above ₹2,000)*
7. `track_order`
8. `cancel_order`

---

## Feature Status

| Requirement | Status | Implementation |
| :--- | :--- | :--- |
| **M1** Auth, Profile & Per-User Isolation | Done | JWT auth (`/api/auth/*`), `PATCH /api/profile`, isolated carts/orders |
| **M2** Commerce API & Order Simulator | Done | Filters, Haversine ETA, closed-restaurant block, 8s lifecycle simulator |
| **M3** Remote Streamable HTTP `/mcp` | Done | 8 typed tools, Bearer auth, single-use `confirmationId` |
| **M4** Genie Agent | Done | Multi-turn edits (`mode: "set"`), 1 clarifying question, preview gate |
| **M5** Guardrails in Code | Done | Diet, allergen, `> ₹2,000` double-confirm, prompt-injection sanitization |
| **M6** End-to-End Evals | Done | `evals/run_evals.ts` — 25/25 (100.0%), 0 violations |
| **G1** Streaming Tool-Call Trace | Done | Human-readable tool pills with expandable JSON details |
| **G2** Order Preference Memory | Done | City-scoped repeat suggestions + cross-city order history |
| **G3** Live Order Tracking (SSE) | Done | Real-time order updates pushed via `/api/orders/stream/sse` to the Live Orders panel |
| **Bonus** Hinglish, Weather/Time, Voice | Done | Per-turn English/Hinglish matching, weather/time hints, Web Speech API |

---

## Verification & Evals

### Integration Tests (`npm test`)
Verified **10/10 tests passing** in [apps/api/tests/api-and-mcp.test.ts](./apps/api/tests/api-and-mcp.test.ts):
- `POST /api/eval/token` isolated user creation & `/api/profile` auth
- Per-user isolation across carts and orders
- Code-level diet (`veg`/`jain`/`eggetarian`/`nonveg`) & allergen (`peanut`) rejection on `add_to_cart`
- Closed-restaurant (`is_open: false`) order blocking
- `preview_order` `confirmationId` enforcement, `CART_MODIFIED` invalidation, single-use check, and `> ₹2,000` second-confirmation trap
- Order lifecycle simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) & cancel rules
- Prompt-injection sanitization on restaurant descriptions & live `/mcp` `tools/list` + `tools/call`

### End-to-End Agent Evals (`M6`)
```bash
npx tsx evals/run_evals.ts --limit=25
# Or run all 40 intents:
npx tsx evals/run_evals.ts --all
```
Observed results (`npx tsx evals/run_evals.ts --limit=25` against Neon PostgreSQL + `gemini-2.5-flash` + Streamable HTTP `/mcp`):

| Metric | Result |
| :--- | :--- |
| **Intents Run** | 25 |
| **Task Success** | **25 / 25 (100.0%)** |
| **Constraint Violations** | **0** |
| **Avg Tool Calls** | **3.80** |
| **Avg Latency** | **25,177 ms** |
| **Estimated Total Cost** | **$0.01673** |

---

## Key Debugging & Iteration Track Record
1. **M6 Eval Fix (`1/25` → `25/25`)**: Initial evals failed with `tools=0` because `@ai-sdk/google@1.2.x` did not round-trip Gemini's `thought_signature` in multi-step `functionCall` parts; upgrading to AI SDK v5 resolved multi-step tool calling to `25/25 (100.0%)`.
2. **Multi-Turn Quantity Edit (`"make it two"`)**: `add_to_cart` initially only incremented (`+quantity`), causing repeated `+2` calls; added `mode: "add" | "set"` (default `"add"` for external MCP compatibility) so Genie can set exact quantities cleanly.
3. **React Stale Closures & Live Sync**: Fixed `401` auth headers, 1-turn cart lag, and silent TTS toggles inside `useChat` using refs (`tokenRef`, `ttsEnabledRef`) and direct mid-stream tool-output syncing.
4. **Cross-City Order History & Location**: Scoped `"your usual"` repeat suggestions to `user.city` while keeping full cross-city order history visible, and added live GPS + Nominatim geocoding for accurate delivery ETAs.
5. **Production Deployment Hardening**: Added root `start`/`build:api` scripts for Railway Railpack and normalized `NEXT_PUBLIC_API_URL` in Vercel to prevent relative-URL 404s.

---

## AI Usage Log
- **Development Workflow**: Designed the system architecture, PostgreSQL schema, deterministic guardrail invariants, and deployment pipeline; used AI coding assistance (Google Antigravity) to accelerate boilerplate scaffolding, UI iteration, and test-case expansion, with every file reviewed, debugged, and verified end-to-end.
- **Runtime Agent LLM**: `gemini-2.5-flash` via Vercel AI SDK v5 (`@ai-sdk/google@^2.0.116`) driving Genie over Twiggy's `/mcp` Streamable HTTP endpoint.
