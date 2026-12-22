# Twiggy & Genie — AI Food Delivery & MCP Platform

Full-stack TypeScript monorepo implementing the **Twiggy Commerce API**, a per-user authenticated **Streamable HTTP MCP Server (`/mcp`)**, and **Genie** (Next.js + Vercel AI SDK streaming agent) with deterministic code-level guardrails.

## Architecture & Tech Stack
- **Monorepo**: npm workspaces (`packages/shared`, `apps/api`, `apps/web`)
- **Backend & MCP**: Node.js, TypeScript, Express, `@modelcontextprotocol/sdk` (`StreamableHTTPServerTransport`), Drizzle ORM, PostgreSQL (Neon/Supabase via `DATABASE_URL`, or zero-config local PGlite)
- **Web Agent**: Next.js 15 (App Router), Tailwind CSS, Vercel AI SDK (`ai`, `@ai-sdk/google`, `@ai-sdk/react`), Web Speech API (Voice In/Out)
- **Testing & Evals**: Vitest + Supertest (`apps/api/tests`), End-to-End M6 Eval Harness (`evals/run_evals.ts`)

See [ARCHITECTURE.md](./ARCHITECTURE.md) for system diagrams and design decisions.

---

## Quick Start

### 1. Environment Setup
```bash
cp .env.example .env
# Add your GOOGLE_GENERATIVE_AI_API_KEY (and optional DATABASE_URL for Neon/Supabase)
```

### 2. Install & Seed
```bash
npm install
npm run build --workspace=packages/shared
npm run seed
```
*(Note: The API also auto-seeds the 120 restaurants, 3,000 dishes, and `demo@twiggy.in` / `password123` on startup if empty.)*

### 3. Run Locally
```bash
# Terminal 1 — Commerce API + /mcp + Order Simulator (port 4000)
npm run dev:api

# Terminal 2 — Genie Web App (port 3000)
npm run dev:web
```

---

## Automated Testing & MCP Client Usage

### Getting a Test Bearer Token
```bash
curl -X POST http://localhost:4000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```
Returns `{"token": "...", "user": {...}}`. Pass `Authorization: Bearer <token>` to `/mcp` (Streamable HTTP) or `/api/*`.

### Exposed MCP Tools (`/mcp`)
1. `search_restaurants`
2. `get_menu`
3. `add_to_cart`
4. `view_cart`
5. `preview_order` *(returns `confirmationId`)*
6. `place_order` *(requires valid `confirmationId`, plus `highValueConfirmed: true` above ₹2,000)*
7. `track_order`
8. `cancel_order`

---

## Verification & Evals

### Integration Tests (API, Guardrails, Simulator, `/mcp`)
```bash
npm test
```
Verified **10/10 tests passing** in `apps/api/tests/api-and-mcp.test.ts`:
- `POST /api/eval/token` isolated user creation & `/api/profile` auth
- Per-user isolation across carts and orders
- Code-level diet (`veg`/`jain`/`eggetarian`/`nonveg`) & allergen (`peanut`) rejection on `add_to_cart`
- Closed-restaurant (`is_open: false`) order blocking
- `preview_order` `confirmationId` enforcement, cart-modification invalidation (`CART_MODIFIED`), single-use check, and `> ₹2,000` second confirmation trap
- Order lifecycle simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) & cancel rules
- Prompt-injection sanitization on restaurant descriptions & live `/mcp` `tools/list` + `tools/call`

### End-to-End Agent Evals (M6)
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

*(Note: Initial eval run failed at `1/25 (4.0%)` with `tools=0` due to missing `thought_signature` round-tripping in `@ai-sdk/google@1.2.x`; upgrading to AI SDK v5 (`ai@^5.0.303`, `@ai-sdk/google@^2.0.116`) resolved multi-step tool calling to `25/25 (100.0%)`.)*
