import { eq } from "drizzle-orm";
import type { DbExecutor } from "../db/types.js";
import { tenants } from "../db/schema.js";
import { AppError } from "../lib/errors.js";

export type FeatureFlagKey =
  | "receiptBranding"
  | "loyaltyDiscounts"
  | "advancedExports";

export const flagService = {
  async getTenantFlags(db: DbExecutor, tenantId: string) {
    const tenant = await db.query.tenants.findFirst({
      where: eq(tenants.id, tenantId),
    });
    if (!tenant) throw AppError.notFound("Tenant");

    return {
      status: tenant.status,
      planName: tenant.planName,
      maxBranches: tenant.maxBranches,
      maxUsers: tenant.maxUsers,
      historyDays: tenant.historyDays,
      receiptBranding: tenant.receiptBranding,
      loyaltyDiscounts: tenant.loyaltyDiscounts,
      advancedExports: tenant.advancedExports,
    };
  },

  async assertFeatureEnabled(
    db: DbExecutor,
    tenantId: string,
    flag: FeatureFlagKey,
  ) {
    const flags = await this.getTenantFlags(db, tenantId);
    if (!flags[flag]) {
      throw AppError.forbidden(
        "FEATURE_LOCKED",
        `Feature "${flag}" is not enabled on your current plan`,
      );
    }
    return flags;
  },

  async assertWithinBranchLimit(
    db: DbExecutor,
    tenantId: string,
    currentActiveBranches: number,
  ) {
    const flags = await this.getTenantFlags(db, tenantId);
    if (currentActiveBranches >= flags.maxBranches) {
      throw AppError.forbidden(
        "BRANCH_LIMIT_REACHED",
        `Branch limit (${flags.maxBranches}) reached for current plan`,
      );
    }
  },

  async assertWithinUserLimit(
    db: DbExecutor,
    tenantId: string,
    currentActiveUsers: number,
  ) {
    const flags = await this.getTenantFlags(db, tenantId);
    if (currentActiveUsers >= flags.maxUsers) {
      throw AppError.forbidden(
        "USER_LIMIT_REACHED",
        `User limit (${flags.maxUsers}) reached for current plan`,
      );
    }
  },
};
