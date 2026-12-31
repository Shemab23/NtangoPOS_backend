import { eq } from "drizzle-orm";
import type { DbExecutor } from "../db/types.js";
import {
  auditLogs,
  branches,
  categories,
  contactReports,
  customers,
  paymentIntents,
  products,
  saleItems,
  sales,
  stockMovements,
  taxGroups,
  tenants,
  ussdChannels,
  users,
} from "../db/schema.js";

/**
 * Counts of rows removed while wiping a tenant. `contactReportsDetached` holds
 * reports that were only unlinked (the report itself survives a tenant wipe).
 */
export interface TenantWipeCounts {
  paymentIntents: number;
  saleItems: number;
  sales: number;
  stockMovements: number;
  auditLogs: number;
  customers: number;
  products: number;
  categories: number;
  taxGroups: number;
  ussdChannels: number;
  users: number;
  branches: number;
  contactReportsDetached: number;
}

export interface TenantWipeResult {
  tenant: { id: string; name: string; slug: string };
  counts: TenantWipeCounts;
}

/**
 * Permanently remove a tenant and every row it owns, in foreign-key safe
 * order. A plain `DELETE FROM tenants` is not enough because several
 * tenant-scoped tables reference each other with ON DELETE RESTRICT
 * (sales/stock movements/payment intents → branches/users/products), so
 * Postgres can reject the cascade depending on deletion order. This deletes
 * the dependent rows explicitly first, then the tenant itself.
 *
 * Intended for the admin TUI hard-delete action only — never expose as an API
 * route. Call inside a transaction so a failure leaves the tenant intact.
 */
export async function wipeTenantData(
  db: DbExecutor,
  tenantId: string,
): Promise<TenantWipeCounts> {
  // 1. Ledger + payment rows that RESTRICT branches/users/products.
  const paymentIntentsRows = await db
    .delete(paymentIntents)
    .where(eq(paymentIntents.tenantId, tenantId))
    .returning({ id: paymentIntents.id });
  const saleItemsRows = await db
    .delete(saleItems)
    .where(eq(saleItems.tenantId, tenantId))
    .returning({ id: saleItems.id });
  const salesRows = await db
    .delete(sales)
    .where(eq(sales.tenantId, tenantId))
    .returning({ id: sales.id });
  const stockMovementsRows = await db
    .delete(stockMovements)
    .where(eq(stockMovements.tenantId, tenantId))
    .returning({ id: stockMovements.id });

  // 2. Audit log references users (set null), tenant (cascade).
  const auditLogsRows = await db
    .delete(auditLogs)
    .where(eq(auditLogs.tenantId, tenantId))
    .returning({ id: auditLogs.id });

  // 3. Catalogue and customer master data.
  const customersRows = await db
    .delete(customers)
    .where(eq(customers.tenantId, tenantId))
    .returning({ id: customers.id });
  const productsRows = await db
    .delete(products)
    .where(eq(products.tenantId, tenantId))
    .returning({ id: products.id });
  const categoriesRows = await db
    .delete(categories)
    .where(eq(categories.tenantId, tenantId))
    .returning({ id: categories.id });
  const taxGroupsRows = await db
    .delete(taxGroups)
    .where(eq(taxGroups.tenantId, tenantId))
    .returning({ id: taxGroups.id });
  const ussdChannelsRows = await db
    .delete(ussdChannels)
    .where(eq(ussdChannels.tenantId, tenantId))
    .returning({ id: ussdChannels.id });

  // 4. Users before branches (users.branch_id is RESTRICT), then branches.
  const usersRows = await db
    .delete(users)
    .where(eq(users.tenantId, tenantId))
    .returning({ id: users.id });
  const branchesRows = await db
    .delete(branches)
    .where(eq(branches.tenantId, tenantId))
    .returning({ id: branches.id });

  // 5. Contact reports survive a tenant wipe (tenant_id becomes null).
  const detachedReports = await db
    .update(contactReports)
    .set({ tenantId: null })
    .where(eq(contactReports.tenantId, tenantId))
    .returning({ id: contactReports.id });

  // 6. The tenant row itself.
  await db.delete(tenants).where(eq(tenants.id, tenantId));

  return {
    paymentIntents: paymentIntentsRows.length,
    saleItems: saleItemsRows.length,
    sales: salesRows.length,
    stockMovements: stockMovementsRows.length,
    auditLogs: auditLogsRows.length,
    customers: customersRows.length,
    products: productsRows.length,
    categories: categoriesRows.length,
    taxGroups: taxGroupsRows.length,
    ussdChannels: ussdChannelsRows.length,
    users: usersRows.length,
    branches: branchesRows.length,
    contactReportsDetached: detachedReports.length,
  };
}

/**
 * Look up a tenant by slug and wipe everything it has. Returns null when no
 * tenant with that slug exists so callers can report "nothing to wipe".
 */
export async function wipeTenantDataBySlug(
  db: DbExecutor,
  slug: string,
): Promise<TenantWipeResult | null> {
  const tenant = await db.query.tenants.findFirst({
    where: eq(tenants.slug, slug),
  });
  if (!tenant) return null;

  const counts = await wipeTenantData(db, tenant.id);
  return {
    tenant: { id: tenant.id, name: tenant.name, slug: tenant.slug },
    counts,
  };
}

/** Human-readable table summary used by the CLI scripts. */
export function formatTenantWipeCounts(counts: TenantWipeCounts): string {
  const parts: string[] = [];
  for (const [table, value] of Object.entries(counts)) {
    if (value > 0) parts.push(`${table}=${value}`);
  }
  return parts.length > 0 ? parts.join(", ") : "no rows";
}
