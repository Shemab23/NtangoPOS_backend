# Engineering Guidelines for NtangoPOS Backend

This file defines non-negotiable architectural rules and coding conventions for AI agents and contributors working on `NtangoPOS_backend`.

## 1. Domain & Business Hard Rules
- **Tenant Isolation:** Every business table has `tenant_id`. Every service function must accept `tenantId` explicitly and scope all `SELECT`, `UPDATE`, and `DELETE` queries by `tenant_id`. Never trust `tenantId` from request bodies or query strings; always read `req.auth.tenantId`.
- **Survival Never Blocked:** Never attach `requireFeature(...)` or tenant status blocks to sales upload (`/api/sales`), outbox sync (`/api/sales/sync/outbox`), delta pull (`/api/sales/sync/pull`), or basic CSV export (`/api/sales/export.csv`).
- **Integer RWF Money:** Never use `float`, `doublePrecision`, or `numeric` for currency amounts. All RWF amounts are Postgres `integer` and TypeScript `number` (`Number.isInteger`). Line totals must pass through `roundUpTo100Rwf()` in `src/lib/money.ts`.
- **Immutability & Append-Only Ledger:**
  - Never mutate or delete `sales`, `sale_items`, `stock_movements`, `payment_intents` (once resolved), or `audit_logs`.
  - Never overwrite stock totals directly; insert rows into `stock_movements`.
- **Soft-Delete Convention:** Use status/flag transitions (`archived` for tenants, `closed` for branches, `isActive: false` for users/products/USSD channels, `cancelled` for payment intents) rather than SQL `DELETE`. Only `tax_groups` and `categories` permit hard `DELETE` (via `onDelete: "set null"`).
- **USSD & Payments:** Never hardcode `*182*` or mobile-money carrier codes in application logic. QR payloads must use `tel:` with `#` encoded as `%23` and `*` left raw. Payment confirmation requires a human-entered `payerName`; cancelled intents can never be confirmed.
- **No Fiscal Claims:** Never label receipts, endpoints, or docs as EBM/EIS fiscal invoices.
- **No Admin Web Routes:** Do not create `/api/admin/...` endpoints. All tenant onboarding and flag management belong in `src/cli/admin-tui.ts`.

## 2. Codebase Conventions
- **ESM Imports:** Always use `.js` extensions on relative TypeScript imports (e.g., `import { app } from "./app.js"`).
- **Services Accept `DbExecutor`:** Services in `src/services/` must never call `getDb()` internally. Always pass `db: DbExecutor` from the route or CLI caller so multi-step operations compose inside a single `db.transaction((tx) => ...)`.
- **Strict Indexing (`noUncheckedIndexedAccess: true`):** Use `firstRow(rows, "EntityName")` from `src/lib/errors.ts` when unwrapping `.returning()` arrays, and `rows[0]?.value ?? 0` for `count()` queries.
- **Validation & OpenAPI:**
  - Define Zod schemas per domain in `src/config/schemas/`.
  - Validate HTTP inputs using `validate({ body, query, params })` from `src/middleware/validate.ts` and read parsed values from `req.validated!`.
  - Document every new route with `registerRoute(...)` from `src/lib/openapi.ts` immediately below the route handler.

## 3. Definition of Done for Any Change
1. `npm run typecheck` passes with 0 errors.
2. `npm test` passes with tests covering tenant isolation and edge cases.
3. `npm run build` succeeds cleanly.
4. No secrets or `.env` files are staged in git.
