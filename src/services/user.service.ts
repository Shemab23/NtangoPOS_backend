import { and, count, eq, ne } from "drizzle-orm";
import type { DbExecutor } from "../db/types.js";
import { branches, tenants, users } from "../db/schema.js";
import { AppError, firstRow } from "../lib/errors.js";
import { hashSecret, verifySecret } from "../lib/crypto.js";
import {
  ownerLoginSchema,
  changeOwnerPasswordSchema,
  cashierPinLoginSchema,
  staffPinLoginSchema,
  createCashierSchema,
  resetCashierPinSchema,
  toggleCashierStatusSchema,
  type OwnerLoginInput,
  type ChangeOwnerPasswordInput,
  type CashierPinLoginInput,
  type StaffPinLoginInput,
  type CreateCashierInput,
  type ResetCashierPinInput,
} from "../config/schemas/index.js";
import { flagService } from "./flag.service.js";
import { branchService } from "./branch.service.js";
import { auditService } from "./audit.service.js";

function sanitizeUser(user: typeof users.$inferSelect) {
  const { passwordHash: _pw, pinHash: _pin, ...safe } = user;
  return safe;
}

function publicTenant(tenant: typeof tenants.$inferSelect) {
  return {
    id: tenant.id,
    name: tenant.name,
    slug: tenant.slug,
    kind: tenant.kind,
    logoUrl: tenant.logoUrl,
  };
}

/**
 * Staff sign in with only the business they picked and the exact PIN the
 * owner gave them. PINs are unique per tenant, so at most one active cashier
 * matches.
 */
async function verifyPinAvailable(
  db: DbExecutor,
  tenantId: string,
  pin: string,
  exceptUserId?: string,
) {
  const rows = await db
    .select({ id: users.id, pinHash: users.pinHash })
    .from(users)
    .where(
      exceptUserId
        ? and(
            eq(users.tenantId, tenantId),
            eq(users.role, "cashier"),
            ne(users.id, exceptUserId),
          )
        : and(eq(users.tenantId, tenantId), eq(users.role, "cashier")),
    );
  for (const row of rows) {
    if (row.pinHash && verifySecret(pin, row.pinHash)) {
      throw AppError.conflict(
        "PIN_IN_USE",
        "That PIN is already used by another staff member. Choose a different PIN.",
      );
    }
  }
}

export const userService = {
  async loginOwner(db: DbExecutor, rawInput: OwnerLoginInput) {
    const input = ownerLoginSchema.parse(rawInput);

    const user = await db.query.users.findFirst({
      where: and(eq(users.email, input.email), eq(users.role, "owner")),
    });

    if (!user || !user.passwordHash || !user.isActive) {
      throw AppError.unauthorized("Invalid email or password");
    }

    if (!verifySecret(input.password, user.passwordHash)) {
      throw AppError.unauthorized("Invalid email or password");
    }

    const tenant = await db.query.tenants.findFirst({
      where: eq(tenants.id, user.tenantId),
    });
    if (!tenant || tenant.status !== "active") {
      throw AppError.forbidden(
        "TENANT_UNAVAILABLE",
        "This business is not active right now",
      );
    }
    if (input.tenantSlug && tenant.slug !== input.tenantSlug) {
      throw AppError.unauthorized(
        "That email/password does not belong to the selected business",
      );
    }

    await auditService.log(db, {
      tenantId: user.tenantId,
      actorUserId: user.id,
      action: "auth.owner_login",
      entityType: "user",
      entityId: user.id,
    });

    return {
      user: sanitizeUser(user),
      mustChangePassword: user.mustChangePassword,
      tenant: publicTenant(tenant),
    };
  },

  async changeOwnerPassword(
    db: DbExecutor,
    tenantId: string,
    ownerId: string,
    rawInput: ChangeOwnerPasswordInput,
  ) {
    const input = changeOwnerPasswordSchema.parse(rawInput);

    const owner = await db.query.users.findFirst({
      where: and(
        eq(users.tenantId, tenantId),
        eq(users.id, ownerId),
        eq(users.role, "owner"),
      ),
    });

    if (!owner || !owner.passwordHash) throw AppError.notFound("Owner");
    if (!verifySecret(input.currentPassword, owner.passwordHash)) {
      throw AppError.unauthorized("Current password is incorrect");
    }

    const updated = firstRow(
      await db
        .update(users)
        .set({
          passwordHash: hashSecret(input.newPassword),
          mustChangePassword: false,
          updatedAt: new Date(),
        })
        .where(and(eq(users.tenantId, tenantId), eq(users.id, ownerId)))
        .returning(),
      "Owner",
    );

    await auditService.log(db, {
      tenantId,
      actorUserId: ownerId,
      action: "auth.password_changed",
      entityType: "user",
      entityId: ownerId,
    });

    return sanitizeUser(updated);
  },

  async loginCashierPin(db: DbExecutor, rawInput: CashierPinLoginInput) {
    const input = cashierPinLoginSchema.parse(rawInput);

    const tenant = await db.query.tenants.findFirst({
      where: eq(tenants.slug, input.tenantSlug),
    });
    if (!tenant) throw AppError.unauthorized("Invalid credentials");

    const branch = await db.query.branches.findFirst({
      where: and(
        eq(branches.tenantId, tenant.id),
        eq(branches.id, input.branchId),
        eq(branches.status, "active"),
      ),
    });
    if (!branch) {
      throw AppError.forbidden(
        "BRANCH_UNAVAILABLE",
        "Branch is closed or invalid",
      );
    }

    const cashier = await db.query.users.findFirst({
      where: and(
        eq(users.tenantId, tenant.id),
        eq(users.branchId, branch.id),
        eq(users.id, input.userId),
        eq(users.role, "cashier"),
        eq(users.isActive, true),
      ),
    });

    if (
      !cashier ||
      !cashier.pinHash ||
      !verifySecret(input.pin, cashier.pinHash)
    ) {
      throw AppError.unauthorized("Invalid cashier PIN");
    }

    return {
      user: sanitizeUser(cashier),
      branch,
      tenant: publicTenant(tenant),
    };
  },

  async loginStaffPin(db: DbExecutor, rawInput: StaffPinLoginInput) {
    const input = staffPinLoginSchema.parse(rawInput);

    const tenant = await db.query.tenants.findFirst({
      where: eq(tenants.slug, input.tenantSlug),
    });
    if (!tenant || tenant.status !== "active") {
      throw AppError.unauthorized("PIN did not match anyone at this business");
    }

    const candidates = await db
      .select()
      .from(users)
      .where(
        and(
          eq(users.tenantId, tenant.id),
          eq(users.role, "cashier"),
          eq(users.isActive, true),
        ),
      );

    const cashier = candidates.find(
      (row) => row.pinHash && verifySecret(input.pin, row.pinHash),
    );
    if (!cashier || !cashier.branchId) {
      throw AppError.unauthorized("PIN did not match anyone at this business");
    }

    const branch = await db.query.branches.findFirst({
      where: and(
        eq(branches.tenantId, tenant.id),
        eq(branches.id, cashier.branchId),
      ),
    });
    if (!branch) throw AppError.notFound("Branch");
    if (branch.status !== "active") {
      throw AppError.forbidden(
        "BRANCH_UNAVAILABLE",
        "Your branch is closed right now. Ask the owner to reopen or move you.",
      );
    }

    return {
      user: sanitizeUser(cashier),
      branch,
      tenant: publicTenant(tenant),
    };
  },

  async listUsers(db: DbExecutor, tenantId: string) {
    const rows = await db
      .select()
      .from(users)
      .where(eq(users.tenantId, tenantId))
      .orderBy(users.createdAt);
    return rows.map(sanitizeUser);
  },

  async createCashier(
    db: DbExecutor,
    tenantId: string,
    rawInput: CreateCashierInput,
  ) {
    const input = createCashierSchema.parse(rawInput);
    await branchService.getActiveBranch(db, tenantId, input.branchId);

    const countRows = await db
      .select({ value: count() })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.isActive, true)));
    const activeUsers = countRows[0]?.value ?? 0;

    await flagService.assertWithinUserLimit(db, tenantId, activeUsers);
    await verifyPinAvailable(db, tenantId, input.pin);

    const created = firstRow(
      await db
        .insert(users)
        .values({
          tenantId,
          branchId: input.branchId,
          name: input.name,
          pinHash: hashSecret(input.pin),
          role: "cashier",
          isActive: true,
        })
        .returning(),
      "Cashier",
    );

    return sanitizeUser(created);
  },

  async resetCashierPin(
    db: DbExecutor,
    tenantId: string,
    actorUserId: string,
    rawInput: ResetCashierPinInput,
  ) {
    const input = resetCashierPinSchema.parse(rawInput);
    await verifyPinAvailable(db, tenantId, input.newPin, input.userId);

    const updated = firstRow(
      await db
        .update(users)
        .set({ pinHash: hashSecret(input.newPin), updatedAt: new Date() })
        .where(
          and(
            eq(users.tenantId, tenantId),
            eq(users.id, input.userId),
            eq(users.role, "cashier"),
          ),
        )
        .returning(),
      "Cashier",
    );

    await auditService.log(db, {
      tenantId,
      actorUserId,
      action: "auth.cashier_pin_reset",
      entityType: "user",
      entityId: updated.id,
    });

    return sanitizeUser(updated);
  },

  async setCashierActive(
    db: DbExecutor,
    tenantId: string,
    rawInput: { userId: string; isActive: boolean },
  ) {
    const input = toggleCashierStatusSchema.parse(rawInput);

    const updated = firstRow(
      await db
        .update(users)
        .set({ isActive: input.isActive, updatedAt: new Date() })
        .where(
          and(
            eq(users.tenantId, tenantId),
            eq(users.id, input.userId),
            eq(users.role, "cashier"),
          ),
        )
        .returning(),
      "Cashier",
    );

    return sanitizeUser(updated);
  },
};
