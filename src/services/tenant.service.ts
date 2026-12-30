import { eq } from "drizzle-orm";
import type { DbExecutor } from "../db/types.js";
import { tenants } from "../db/schema.js";
import { AppError, firstRow } from "../lib/errors.js";
import {
  updateTenantSettingsSchema,
  type UpdateTenantSettingsInput,
} from "../config/schemas/index.js";
import { auditService } from "./audit.service.js";
import { flagService } from "./flag.service.js";

export const tenantService = {
  async getById(db: DbExecutor, tenantId: string) {
    const tenant = await db.query.tenants.findFirst({
      where: eq(tenants.id, tenantId),
    });
    if (!tenant) throw AppError.notFound("Tenant");
    return tenant;
  },

  async updateSettings(
    db: DbExecutor,
    tenantId: string,
    actorUserId: string,
    rawInput: UpdateTenantSettingsInput,
  ) {
    const input = updateTenantSettingsSchema.parse(rawInput);
    const existing = await this.getById(db, tenantId);

    if (
      (input.receiptLogoUrl !== undefined ||
        input.receiptHeader !== undefined) &&
      !existing.receiptBranding
    ) {
      await flagService.assertFeatureEnabled(db, tenantId, "receiptBranding");
    }

    const updated = firstRow(
      await db
        .update(tenants)
        .set({
          ...input,
          receiptVisibility: input.receiptVisibility
            ? { ...existing.receiptVisibility, ...input.receiptVisibility }
            : existing.receiptVisibility,
          updatedAt: new Date(),
        })
        .where(eq(tenants.id, tenantId))
        .returning(),
      "Tenant",
    );

    await auditService.log(db, {
      tenantId,
      actorUserId,
      action: "settings.updated",
      entityType: "tenant",
      entityId: tenantId,
      metadata: { updatedKeys: Object.keys(input) },
    });

    return updated;
  },
};
