import { getTableName } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  formatTenantWipeCounts,
  wipeTenantDataBySlug,
} from "../services/tenant-wipe.service.js";

const TENANT_SLUG = "kigali-fresh";
const tenantRow = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  name: "Kigali Fresh",
  slug: TENANT_SLUG,
};

function fakeDb(options: { tenant?: unknown; detachedReports?: number } = {}) {
  const operations: string[] = [];
  const db = {
    query: {
      tenants: {
        findFirst: async () => ("tenant" in options ? options.tenant : tenantRow),
      },
    },
    delete: (table: unknown) => ({
      where: () => {
        operations.push(`delete:${getTableName(table as never)}`);
        return {
          returning: async () => [{ id: "removed" }],
        };
      },
    }),
    update: (table: unknown) => ({
      set: () => ({
        where: () => {
          operations.push(`detach:${getTableName(table as never)}`);
          return {
            returning: async () =>
              Array.from({ length: options.detachedReports ?? 0 }, (_, i) => ({
                id: `report-${i}`,
              })),
          };
        },
      }),
    }),
  };
  return { db, operations };
}

describe("tenant hard-delete wipe", () => {
  it("returns null when the demo tenant does not exist", async () => {
    const { db, operations } = fakeDb({ tenant: undefined });
    const result = await wipeTenantDataBySlug(db as never, TENANT_SLUG);
    expect(result).toBeNull();
    expect(operations).toEqual([]);
  });

  it("removes every tenant-owned row in foreign-key safe order, tenants last", async () => {
    const { db, operations } = fakeDb({ detachedReports: 2 });
    const result = await wipeTenantDataBySlug(db as never, TENANT_SLUG);

    expect(result?.tenant).toMatchObject({ id: tenantRow.id, slug: TENANT_SLUG });
    expect(operations).toEqual([
      // ledger + payment rows before the branches/users/products they restrict
      "delete:payment_intents",
      "delete:sale_items",
      "delete:sales",
      "delete:stock_movements",
      "delete:audit_logs",
      "delete:customers",
      "delete:products",
      "delete:categories",
      "delete:tax_groups",
      "delete:ussd_channels",
      // users before branches (users.branch_id is RESTRICT)
      "delete:users",
      "delete:branches",
      // reports survive, only detached
      "detach:contact_reports",
      // tenant row last
      "delete:tenants",
    ]);

    expect(result?.counts).toMatchObject({
      paymentIntents: 1,
      saleItems: 1,
      sales: 1,
      stockMovements: 1,
      auditLogs: 1,
      customers: 1,
      products: 1,
      categories: 1,
      taxGroups: 1,
      ussdChannels: 1,
      users: 1,
      branches: 1,
      contactReportsDetached: 2,
    });
    expect(formatTenantWipeCounts(result!.counts)).toContain("branches=1");
    expect(formatTenantWipeCounts(result!.counts)).toContain(
      "contactReportsDetached=2",
    );
  });

  it("formats an empty wipe summary cleanly", () => {
    expect(
      formatTenantWipeCounts({
        paymentIntents: 0,
        saleItems: 0,
        sales: 0,
        stockMovements: 0,
        auditLogs: 0,
        customers: 0,
        products: 0,
        categories: 0,
        taxGroups: 0,
        ussdChannels: 0,
        users: 0,
        branches: 0,
        contactReportsDetached: 0,
      }),
    ).toBe("no rows");
  });
});
