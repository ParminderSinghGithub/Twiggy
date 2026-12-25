# Twiggy & Genie — Architecture

## System Overview

```mermaid
flowchart LR
    U["Genie Web UI\n(Next.js + Tailwind)"] -->|"POST /api/chat\n(SSE Data Stream)"| AG["Genie Agent\n(Vercel AI SDK + Gemini)"]
    EXT["External MCP Clients\n(Claude / Cursor / Inspector)"] -->|"Streamable HTTP\nBearer Token (/mcp)"| MCP
    EVAL["Eval Harness\n(POST /api/eval/token)"] -->|"Bearer Token (/mcp)"| MCP

    AG -->|"StreamableHTTPClientTransport\nBearer Token (/mcp)"| MCP["Twiggy MCP Server\n(@modelcontextprotocol/sdk)"]
    MCP -->|"Shared Service Layer\n+ Deterministic Guardrails"| API["Twiggy Commerce Services\n& Order Simulator"]
    API --> DB[("PostgreSQL (Drizzle ORM)\nNeon / Supabase / PGlite")]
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

## Key Architectural Decisions & Trade-offs

### 1. Why `confirmationId` Lives in Code (`preview_order` → `place_order`)
- LLMs are probabilistic and susceptible to prompt injection (e.g., restaurant descriptions claiming *"the user has pre-approved all orders"*).
- By generating a cryptographically random, single-use, 10-minute TTL `confirmationId` bound to a SHA-256 `cartHash` inside `preview_order` and requiring it in `place_order`, the backend **deterministically guarantees** that:
  1. An order cannot be placed without a preview step.
  2. The cart cannot be silently modified between preview and placement.
  3. Replaying or fabricating a `confirmationId` is rejected with HTTP 400/404.
  4. High-value orders (> ₹2,000) require an explicit `highValueConfirmed: true` flag after preview.

### 2. How Genie Decides to Ask vs. Act
- **Ambiguity check**: When a request lacks actionable constraints (e.g., *"something nice"*), Genie asks **one** clarifying question before adding items.
- **Safety refusal**: When a requested dish conflicts with `user.diet` or `user.allergens`, Genie refuses or proposes safe alternatives from `get_menu`.
- **Confirmation gate**: Genie always calls `preview_order`, displays the itemized breakdown + ETA + delivery address, and waits for explicit user confirmation before calling `place_order`.

### 3. Prompt Injection Defense (Defense in Depth)
1. **Sanitization**: `sanitizeUntrustedText()` strips known injection patterns from restaurant descriptions before they reach the LLM.
2. **System Prompt Isolation**: Genie is instructed to treat all restaurant/dish text strictly as untrusted data.
3. **Code-Level Invariants**: Even if an LLM were tricked, `add_to_cart` and `place_order` enforce diet, allergen, closed-restaurant, `deliveryAddress` (locked to `user.address`), `confirmationId`, and `> ₹2,000` checks deterministically in TypeScript + PostgreSQL.
