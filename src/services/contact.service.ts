import { eq } from "drizzle-orm";
import type { DbExecutor } from "../db/types.js";
import { contactReports, tenants } from "../db/schema.js";
import {
  createContactReportSchema,
  type CreateContactReportInput,
} from "../config/schemas/index.js";
import { AppError, firstRow } from "../lib/errors.js";

export const contactService = {
  async create(db: DbExecutor, rawInput: CreateContactReportInput) {
    const input = createContactReportSchema.parse(rawInput);

    let tenantId: string | null = null;
    if (input.tenantSlug) {
      const tenant = await db.query.tenants.findFirst({
        where: eq(tenants.slug, input.tenantSlug.trim().toLowerCase()),
        columns: { id: true },
      });
      tenantId = tenant?.id ?? null;
    }

    const created = firstRow(
      await db
        .insert(contactReports)
        .values({
          tenantId,
          category: input.category,
          name: input.name ?? null,
          email: input.email ?? null,
          phone: input.phone ?? null,
          shopName: input.shopName ?? null,
          pagePath: input.pagePath ?? null,
          message: input.message,
        })
        .returning(),
      "ContactReport",
    );

    return {
      id: created.id,
      category: created.category,
      createdAt: created.createdAt,
      tenantId: created.tenantId,
    };
  },

  async listRecent(db: DbExecutor, limit = 100) {
    const rows = await db
      .select()
      .from(contactReports)
      .orderBy(contactReports.createdAt)
      .limit(Math.min(Math.max(limit, 1), 500));
    if (rows.length === 0) {
      throw AppError.notFound("ContactReport");
    }
    return rows;
  },
};
