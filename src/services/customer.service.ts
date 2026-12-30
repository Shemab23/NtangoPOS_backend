import { and, eq, ilike, sql } from "drizzle-orm";
import type { DbExecutor } from "../db/types.js";
import { customers } from "../db/schema.js";
import { firstRow } from "../lib/errors.js";
import { upsertCustomerSchema } from "../config/schemas/index.js";

function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

export const customerService = {
  async search(db: DbExecutor, tenantId: string, query?: string) {
    if (!query || !query.trim()) {
      return db
        .select()
        .from(customers)
        .where(eq(customers.tenantId, tenantId))
        .limit(100);
    }

    return db
      .select()
      .from(customers)
      .where(
        and(
          eq(customers.tenantId, tenantId),
          ilike(customers.normalizedName, `%${normalizeName(query)}%`),
        ),
      )
      .limit(50);
  },

  async findOrCreateByName(db: DbExecutor, tenantId: string, rawName: string) {
    const { name } = upsertCustomerSchema.parse({ name: rawName });
    const norm = normalizeName(name);

    const existing = await db.query.customers.findFirst({
      where: and(
        eq(customers.tenantId, tenantId),
        eq(customers.normalizedName, norm),
      ),
    });

    if (existing) return existing;

    return firstRow(
      await db
        .insert(customers)
        .values({
          tenantId,
          name: name.trim(),
          normalizedName: norm,
          loyaltyScore: 0,
        })
        .returning(),
      "Customer",
    );
  },

  async awardSaleMark(db: DbExecutor, tenantId: string, payerName: string) {
    const customer = await this.findOrCreateByName(db, tenantId, payerName);

    return firstRow(
      await db
        .update(customers)
        .set({
          loyaltyScore: sql`${customers.loyaltyScore} + 1`,
          updatedAt: new Date(),
        })
        .where(
          and(eq(customers.tenantId, tenantId), eq(customers.id, customer.id)),
        )
        .returning(),
      "Customer",
    );
  },
};
