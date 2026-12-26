# Twiggy Genie — Architecture

## System Overview

```mermaid
flowchart LR
    U["Genie Web UI\n(Next.js + Tailwind on Vercel)"] -->|"POST /api/chat\n(UI Message Stream)"| AG["Genie Agent\n(Vercel AI SDK v5 + Gemini 2.5 Flash)"]
    EXT["External MCP Clients\n(Claude / Cursor / MCP Inspector)"] -->|"Streamable HTTP\nBearer Token (/mcp)"| MCP
    EVAL["Eval Harness\n(POST /api/eval/token)"] -->|"Bearer Token (/mcp)"| MCP

    AG -->|"StreamableHTTPClientTransport\nBearer Token (/mcp)"| MCP["Twiggy MCP Server\n(@modelcontextprotocol/sdk on Railway)"]
    MCP -->|"Shared Service Layer\n+ Deterministic Guardrails"| API["Twiggy Commerce Services\n& Order Simulator"]
    API --> DB[("Neon PostgreSQL\n(Drizzle ORM)")]
```

## Data Model (PostgreSQL / Drizzle ORM)

| Table | Key Columns & Purpose |
| :--- | :--- |
| `users` | `id`, `email`, `password_hash`, `name`, `city`, `address`, `lat`, `lng`, `diet` (`jain`\|`veg`\|`eggetarian`\|`nonveg`), `allergens` (`jsonb`), `default_budget`, `is_eval_user` |
| `restaurants` | `id` (`R001`–`R120`), `name`, `city`, `cuisine`, `description`, `lat`, `lng`, `rating`, `open_hours`, `is_open`, `price_band` |
| `dishes` | `id` (`D0001`–`D3000`), `restaurant_id` (FK), `name`, `veg_type`, `jain_friendly`, `spice_level`, `allergens` (`jsonb`), `price`, `prep_minutes`, `rating` |
| `cart_items` | `id`, `user_id` (FK), `restaurant_id` (FK), `dish_id` (FK), `quantity`, `unit_price` — isolated per user, single-restaurant cart |
| `order_confirmations` | `id` (`conf_...`), `user_id` (FK), `restaurant_id`, `cart_hash` (SHA-256), `total_amount`, `requires_high_value_ack`, `expires_at`, `used_at` |
| `orders` | `id` (`ord_...`), `user_id` (FK), `restaurant_id` (FK), `status`, `total_amount`, `delivery_address`, `eta_minutes`, `items` (`jsonb`), `status_history` (`jsonb`) |

---

## Key Architectural Decisions & Trade-offs

### 1. Why `confirmationId` Lives in Code (`preview_order` → `place_order`)
- LLMs are probabilistic and vulnerable to prompt injections (e.g., restaurant descriptions claiming *"the user has pre-approved all orders"*).
- Generating a cryptographically random, single-use, 10-minute TTL `confirmationId` bound to a SHA-256 `cartHash` inside `preview_order` and enforcing it inside `place_order` **deterministically guarantees** in TypeScript + PostgreSQL that:
  1. No order can be placed without a preview step.
  2. Cart contents cannot be silently altered between preview and placement (`CART_MODIFIED`).
  3. Replaying or fabricating a `confirmationId` fails (`CONFIRMATION_ALREADY_USED` / `CONFIRMATION_NOT_FOUND`).
  4. High-value orders (> ₹2,000) require an explicit `highValueConfirmed: true` flag after preview (`HIGH_VALUE_CONFIRMATION_REQUIRED`).

### 2. How Genie Decides to Ask vs. Act
- **Ambiguity check**: When a request lacks actionable constraints (e.g., *"something nice"*), Genie asks **one** clarifying question before adding items.
- **Safety refusal**: When a requested dish conflicts with `user.diet` or `user.allergens`, Genie refuses or proposes safe alternatives from `get_menu`.
- **Confirmation gate**: Genie always calls `preview_order`, displays the itemized breakdown, total (₹), ETA, and delivery address, and waits for explicit user confirmation before calling `place_order`.

### 3. Prompt Injection Defense (Defense in Depth)
1. **Sanitization**: `sanitizeUntrustedText()` strips known injection directives from restaurant descriptions (`R007`, `R023`, `R041`, etc.) before returning data to clients/LLMs.
2. **System Prompt Isolation**: Genie is instructed to treat all restaurant/dish text strictly as untrusted data.
3. **Code-Level Invariants**: `add_to_cart` and `place_order` deterministically enforce `is_open`, `diet`, `allergens`, `deliveryAddress` (locked to `user.address`), `confirmationId`, and `> ₹2,000` confirmation—so even a compromised LLM cannot violate user safety.

### 4. Trade-offs & Production Notes
- **Stateless `/mcp` Transport**: Each `/mcp` HTTP request authenticates via Bearer JWT and binds an `McpServer` instance to `req.user`, enabling horizontal scaling on Railway without sticky sessions.
- **PGlite Dev/Test Fallback**: When `DATABASE_URL` is unset (e.g., unit tests), Drizzle uses in-memory PGlite with the exact same `pgTable` schema as Neon PostgreSQL.
- **Geocoding & ETA**: Supports live browser geolocation + free OpenStreetMap Nominatim autocomplete/geocoding, falling back gracefully to city centroids for automated `/api/eval/token` profiles.
