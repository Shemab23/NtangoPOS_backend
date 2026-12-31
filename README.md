# NtangoPOS Backend (Split 1 — V1 Pilot API)

Multi-tenant, offline-first POS backend built for Rwanda retail shops. Owns business rules, tenant isolation, inventory movements, USSD payment intent tracking, and device sync contracts.

## Tech Stack
- **Runtime & Language:** Node.js `>=22` (ESM), strict TypeScript
- **HTTP & Docs:** Express 5, Zod, Helmet, CORS, Scalar OpenAPI Reference (`/docs`, `/openapi.json`)
- **Database & ORM:** Supabase Postgres (`pg`), Drizzle ORM, Drizzle Kit
- **Testing & Build:** Vitest, Supertest, `tsx`, `tsup`

## Core Architecture & Non-Negotiables
1. **Strict Tenant Isolation:** Every business table includes `tenant_id`. All queries and mutations are scoped to `req.auth.tenantId` derived from signed Bearer tokens.
2. **Flags Lock Extras, Never Survival:** `maxBranches`, `maxUsers`, `historyDays`, `receiptBranding`, `loyaltyDiscounts`, and `advancedExports` gate optional features. Selling, syncing, and basic CSV exports are never blocked.
3. **Integer RWF Money Only:** Zero floating-point money. Every sale line total is rounded up to the next `100 RWF` via `roundUpTo100Rwf` (e.g., `1,230 -> 1,300`; `1,300 -> 1,300`).
4. **Immutable Sales & Append-Only Stock:** Sale lines snapshot product names, units, prices, tax rates, and rounded totals. Stock levels are derived strictly from `stock_movements` rows.
5. **Offline Idempotency & Delta Sync:** Sales and USSD payment intents carry device-generated UUIDs so retries deduplicate cleanly. Tills pull incremental changes using integer `syncCursor` values.
6. **Data-Driven USSD & Human Payment Confirmation:** USSD channels store editable templates (`{code}`, `{phone}`, `{amount}`) and generate `tel:` QR payloads (`#` encoded as `%23`, `*` raw). Payments require human confirmation with the payer's name; cancelled intents are permanently locked.
7. **No Fiscal Claims:** Receipts and tax summaries are business records only, not RRA EBM/EIS fiscal invoices.
8. **Manual Administration Only:** No admin web UI or admin API exists. Tenant provisioning, flag updates, password resets, and soft-archiving happen exclusively via the CLI TUI.

## Project Structure
```text
src/
  app.ts                  # Express app, routes, Scalar /docs, error handler
  server.ts               # HTTP listener & graceful shutdown
  config/
    env.ts                # Zod environment validation
    schemas/              # Per-domain Zod request/credential schemas
  db/
    client.ts             # Lazy pg pool + Drizzle client
    schema.ts             # V1 multi-tenant Postgres schema
    types.ts              # Shared DbExecutor transaction type
  lib/                    # Pure helpers (money, crypto, token, ussd, openapi, errors)
  middleware/             # Auth, role, branch scope, feature flags, Zod validation
  routes/                 # REST endpoints + OpenAPI registrations
  services/               # Transaction-composable business logic
  cli/
    admin-tui.ts          # Interactive manual administration TUI
    demo-data.ts          # Idempotent demo seed & --wipe script
    keepalive.ts          # Supabase free-tier keep-alive ping
test/                     # Vitest + Supertest unit and route suites
Use code with caution.
```

## Quick Start


1. Environment Setup

Copy .env.example to .env and fill in your values (never commit .env):
```
cp .env.example .env
```
> Use code with caution.

**Required variables:**
- DATABASE_URL — Supabase pooled connection string
- DIRECT_DATABASE_URL — Supabase direct connection string (for Drizzle migrations)
- AUTH_SECRET — Random 32+ character secret for signing auth tokens
- CORS_ORIGINS — Comma-separated allowed frontend origins

1. Install, Migrate & Run
```
npm install
npm run db:generate
npm run db:migrate
npm run dev
```

- Health / Welcome Page: http://localhost:4000/
- Interactive Scalar API Docs: http://localhost:4000/docs
- OpenAPI 3.1 Spec: http://localhost:4000/openapi.json

1. CLI & Verification Scripts

```
npm run admin:tui       # Interactive TUI to provision/inspect/archive pilot tenants
npm run db:seed:demo    # Seed synthetic 3-branch demo tenant (anme-trading-demo)
npm run db:wipe:demo    # Wipe synthetic demo tenant
npm run typecheck       # Strict TypeScript check
npm test                # Run Vitest suite
npm run build           # Production tsup bundle
```

## Public Partner Directory (opt-in)

Listed partner shops are public and read-only: no auth, and nothing beyond what the shop opts in to publish.

- **Opt-in flags:** `tenants.is_partner` (default `false`) and `tenants.accepts_online_orders` (default `false`), added by `drizzle/0002_partner_directory.sql`. Only `active` tenants with `is_partner = true` are exposed, and only their active branches and active products.
- **`GET /api/public/partners?q=&onlineOnly=`** → `{ partners: PublicPartnerSummary[] }`. `q` matches shop name, branch names/locations, product names and category names; `onlineOnly=true` keeps only shops that accept online orders. Each summary carries the branch list (for location and filtering), product count, categories, `acceptsOnlineOrders` and up to 6 `matchingProducts`.
- **`GET /api/public/partners/:slug`** → `{ partner: PublicPartnerDetail }`, or `404` when the slug is not a listed partner. Adds `categoriesList` and `products` (`priceRwf`, `unitLabel`, `categoryName`, `allowFractional`, and `stockByBranch[branchId] = { currentStock, inStock }`). Stock is derived from `stock_movements` (`COALESCE(SUM(quantity_delta), 0)`; in stock when `> 0`).
- **Owner control:** `PATCH /api/tenant/settings` accepts optional `isPartner` and `acceptsOnlineOrders` (owner only). The frontend exposes both under Owner desk → Plan & device; it disables the online-orders toggle until the shop is listed, so set `isPartner: true` when enabling online orders.
- Both routes are registered in OpenAPI (`/docs`, `/openapi.json`, tag `Public`) and covered by `src/test/public-partners.test.ts`. `npm run db:seed:demo` marks `anme-trading-demo` as a listed partner that accepts online orders.
- The production Render service must be redeployed after these routes/migration exist; older deployments return `404` on `/api/public/partners`.

**Render Deployment**

- Build Command: npm ci && npm run build
- Start Command: npm start
- Health Check Path: /
