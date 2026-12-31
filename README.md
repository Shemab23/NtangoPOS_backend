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
8. **Manual Administration Only:** No admin web UI or admin API exists. Tenant provisioning, flag updates, password resets, and soft-archiving happen exclusively via the CLI TUI (`npm run admin:tui`).
9. **Guarded Hard Deletes Only:** Soft-delete/close/deactivate is the default. Owner-only `DELETE` routes exist only to clean up minor mistakes; `deletion.service.ts` blocks any delete with protected ledger history (sales, stock movements, resolved payment intents, audit logs) or a cascade larger than `HARD_DELETE_CASCADE_LIMIT = 3` with `409 HARD_DELETE_BLOCKED`. `LAST_BRANCH` and `CANNOT_DELETE_SELF` are also enforced.
10. **Brand logos come from R2:** `tenants.logo_url` (public `https://` URL, max 500 chars) is entered by hand in the admin TUI or the owner Business profile. `receipt_logo_url` is an optional receipt-only override.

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
  services/               # Transaction-composable business logic (deletion.service.ts, tenant-wipe.service.ts)
  cli/
    admin-tui.ts          # Interactive manual administration TUI: provision, inspect, flags, reset password, archive/restore, hard-delete
    keepalive.ts          # Supabase free-tier keep-alive ping
test/                     # Vitest + Supertest unit and route suites
drizzle/                  # SQL migrations 0000…0003 (0003_mute_wraith.sql: kind, logo_url, contact_reports)
```

## Quick Start

### 1. Environment setup
Copy `.env.example` to `.env` and fill in your values (never commit `.env`):
```powershell
Copy-Item .env.example .env
```

**Required variables:**
- `DATABASE_URL` — Supabase pooled connection string
- `DIRECT_DATABASE_URL` — Supabase direct connection string (for Drizzle migrations)
- `AUTH_SECRET` — Random 32+ character secret for signing auth tokens
- `CORS_ORIGINS` — Comma-separated allowed frontend origins

There is no demo seed. Every tenant is provisioned by hand in the admin TUI.

### 2. Install, migrate & run
```powershell
npm install
npm run db:migrate
npm run admin:tui        # provision a tenant + owner (and hard-delete old tenants)
npm run dev
```

- Health / Welcome Page: <http://localhost:4000/>
- Interactive Scalar API Docs: <http://localhost:4000/docs>
- OpenAPI 3.1 Spec: <http://localhost:4000/openapi.json>

### 3. CLI & verification scripts

```powershell
npm run admin:tui       # Provision/inspect/edit flags/reset password/archive/hard-delete tenants
npm run db:migrate      # Apply pending Drizzle migrations (incl. 0003_mute_wraith.sql)
npm run typecheck       # Strict TypeScript check
npm test                # Run Vitest suite
npm run build           # Production tsup bundle
```

The admin TUI's **Provision new pilot tenant + owner** asks for business name, slug, **shop kind** from the defined list, **logo URL from R2**, initial branch, owner name/email and a temporary password. It seeds default tax groups `VAT 18%` and `Exempt`; the owner is forced to change the password on first login.

The TUI menu also includes **6. Hard-delete tenant (permanently wipe all its data)** — there is no standalone wipe script. It first prints every tenant in the database, then asks for a **slug or name** (blank cancels). Exact slug/name matches win; partial matches show a picker when several tenants match; no match deletes nothing. The chosen tenant is re-read to verify it still exists, its row counts are shown, and you must type the **exact slug** and confirm a final yes/no. Only then does `wipeTenantDataBySlug` run in one transaction: every tenant-owned row in foreign-key-safe order (`payment_intents`, `sale_items`, `sales`, `stock_movements`, `audit_logs`, `customers`, `products`, `categories`, `tax_groups`, `ussd_channels`, `users`, `branches`, then the tenant), contact reports kept but unlinked, other tenants untouched — and prints the per-table row counts. The schema must be migrated first (`npm run db:migrate`).

## Tenant kinds and brand logo
- `tenants.kind` is the Postgres enum `tenant_kind`: `grocery | pharmacy | restaurant | boutique | electronics | cosmetics | stationery | hardware | other` (default `grocery`). Validated by Zod and editable in the TUI and `PATCH /api/tenant/settings`.
- `tenants.logo_url` is the single brand logo reused by the app shell, login picker, partner directory, owner header and receipts. Set it via the TUI or in Owner → Profile (`PATCH /api/tenant/settings`).

## Auth highlights
- `POST /api/auth/login` — owner email/password; accepts optional `tenantSlug`; returns `{ token, mustChangePassword, user, tenant: { id, name, slug, kind, logoUrl } }`. First login forces a password change.
- `POST /api/auth/staff/login` — staff PIN login for the selected business: `{ tenantSlug, pin }` only. Returns the cashier login shape with `branch` + `tenant`. PINs are unique per tenant among active cashiers (`PIN_IN_USE` on collision).
- `GET /api/public/tenants` — public business picker: active tenants only, exposing `id, slug, name, kind, logoUrl, businessAddress, branches[{id,name,location}]`.

## Public endpoints (no auth)
### Partner directory (opt-in)
Listed partner shops are public and read-only: nothing beyond what the shop opts in to publish.

- **Opt-in flags:** `tenants.is_partner` (default `false`) and `tenants.accepts_online_orders` (default `false`). Only `active` tenants with `is_partner = true` are exposed, and only their active branches and active products.
- **`GET /api/public/partners?q=&onlineOnly=&location=&category=&kind=&inStockOnly=`** → `{ partners: PublicPartnerSummary[] }`. Filters stack server-side:
  - `q` matches shop name, branch names/locations, product names and category names
  - `location` matches branch name/location or the shop address
  - `category` matches shops stocking a product in that category (name or id)
  - `kind` matches the defined shop kind
  - `onlineOnly=true` keeps shops that accept online orders
  - `inStockOnly=true` keeps shops with positive stock in at least one active branch
  Each summary carries `kind`, `logoUrl`, `inStockProductCount`, branch list, product count, categories, `acceptsOnlineOrders` and up to 6 matching products.
- **`GET /api/public/partners/:slug`** → `{ partner: PublicPartnerDetail }`, or `404` when the slug is not a listed partner. Adds `categoriesList` and `products` (`priceRwf`, `unitLabel`, `categoryName`, `allowFractional`, `stockByBranch[branchId] = { currentStock, inStock }`). Stock is derived from `stock_movements` (`COALESCE(SUM(quantity_delta), 0)`; in stock when `> 0`).
- **Owner control:** `PATCH /api/tenant/settings` accepts optional `isPartner` and `acceptsOnlineOrders` (owner only). The frontend exposes both under Owner desk → Plan & change log → Partner directory listing; it disables the online-orders toggle until the shop is listed.
- Both routes are registered in OpenAPI (`/docs`, `/openapi.json`, tag `Public`) and covered by tests.

### Contact reports
- **`POST /api/public/contact-reports`** → `{ report: { id, category, message } }`. Stores the report in `contact_reports` for the platform team: `category` (`bug | client_incident | setup | other`, default `other`), optional `name`, `email`, `phone`, `shopName`, `pagePath`, and required `message` (min 5 chars). No auth and no admin web route by design; read the table directly.

## Owner desk endpoints added for guarded cleanup
- `DELETE /api/users/:id` (cashier) — blocked with `CANNOT_DELETE_SELF` for the owner; `HARD_DELETE_BLOCKED` when sales/movements/intents/audit rows reference the cashier or detach > 3 rows.
- `DELETE /api/branches/:id` — `LAST_BRANCH` for the last active branch; `HARD_DELETE_BLOCKED` when sales/movements reference it or detach > 3 rows (close instead).
- `DELETE /api/catalogue/products/:id`, `/api/catalogue/categories/:id`, `/api/catalogue/tax-groups/:id`, `/api/ussd-channels/:id` — `HARD_DELETE_BLOCKED` when protected history or more than 3 detached rows exist (deactivate/archive instead).
- All deletes are owner-only, tenant-scoped, audited, and the frontend shows the API message verbatim.

## Tenant provisioning and hard delete (admin TUI only)
- There is **no seed script and no wipe script**. The admin TUI (`npm run admin:tui`) governs the tenant lifecycle:
  - **1. Provision new pilot tenant + owner** — creates the tenant (active, `pilot`, chosen kind + R2 logo URL), its first branch, the owner (temporary password, forced change on first login) and default tax groups `VAT 18%` / `Exempt`. Everything else (staff PINs, catalogue, stock, channels) is added from the owner desk.
  - **6. Hard-delete tenant (permanently wipe all its data)** — lists all tenants, then accepts a slug or name (exact match wins; multiple partial matches show a picker; no match deletes nothing), re-reads the tenant, shows row counts, requires typing the exact slug + final yes/no, then runs `wipeTenantDataBySlug` (`tenant-wipe.service.ts`) in one transaction: every tenant-owned row in foreign-key-safe order (`payment_intents`, `sale_items`, `sales`, `stock_movements`, `audit_logs`, `customers`, `products`, `categories`, `tax_groups`, `ussd_channels`, `users`, `branches`, then the tenant). Other tenants are untouched and `contact_reports` rows survive (`tenant_id` set to null).
- Run `npm run db:migrate` first if the schema is behind.

**Render Deployment**

- Build Command: `npm ci && npm run build`
- Start Command: `npm start`
- Health Check Path: `/`
- Required env: `DATABASE_URL`, `DIRECT_DATABASE_URL`, `AUTH_SECRET`, `CORS_ORIGINS`. Redeploy after new migrations/routes exist.
