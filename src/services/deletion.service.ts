import { and, count, eq } from "drizzle-orm";
import type { DbExecutor } from "../db/types.js";
import {
  auditLogs,
  branches,
  categories,
  paymentIntents,
  products,
  saleItems,
  sales,
  stockMovements,
  taxGroups,
  ussdChannels,
  users,
} from "../db/schema.js";
import { AppError } from "../lib/errors.js";
import { auditService } from "./audit.service.js";

/**
 * Hard delete is only for cleaning up minor mistakes. A record can be removed
 * when the number of rows that would be detached/deleted stays at or below
 * this limit AND it has no protected ledger references (sales, stock movements).
 * Anything bigger must use the normal soft-delete/close/archive path.
 */
export const HARD_DELETE_CASCADE_LIMIT = 3;

async function countRows(
  db: DbExecutor,
  table: any,
  where: any,
): Promise<number> {
  const rows = await db.select({ value: count() }).from(table).where(where);
  return rows[0]?.value ?? 0;
}

function blocked(entity: string, detail: string): AppError {
  return AppError.conflict(
    "HARD_DELETE_BLOCKED",
    `${entity} cannot be permanently deleted: ${detail} Use the normal close/archive action instead so history stays intact.`,
  );
}

export const deletionService = {
  async deleteCashier(
    db: DbExecutor,
    tenantId: string,
    actorUserId: string,
    userId: string,
  ) {
    const cashier = await db.query.users.findFirst({
      where: and(
        eq(users.tenantId, tenantId),
        eq(users.id, userId),
        eq(users.role, "cashier"),
      ),
    });
    if (!cashier) throw AppError.notFound("Cashier");
    if (cashier.id === actorUserId) {
      throw AppError.forbidden("CANNOT_DELETE_SELF", "You cannot delete your own account");
    }

    const [salesCount, movementCount, intentCount, auditCount] =
      await Promise.all([
        countRows(db, sales, and(eq(sales.tenantId, tenantId), eq(sales.cashierId, userId))),
        countRows(
          db,
          stockMovements,
          and(eq(stockMovements.tenantId, tenantId), eq(stockMovements.createdByUserId, userId)),
        ),
        countRows(
          db,
          paymentIntents,
          and(eq(paymentIntents.tenantId, tenantId), eq(paymentIntents.confirmedByUserId, userId)),
        ),
        countRows(
          db,
          auditLogs,
          and(eq(auditLogs.tenantId, tenantId), eq(auditLogs.actorUserId, userId)),
        ),
      ]);

    if (salesCount + movementCount > 0) {
      throw blocked(
        "This staff member",
        "they have sales or stock movements in the ledger.",
      );
    }
    if (intentCount + auditCount > HARD_DELETE_CASCADE_LIMIT) {
      throw blocked(
        "This staff member",
        `more than ${HARD_DELETE_CASCADE_LIMIT} linked entries would be detached.`,
      );
    }

    await db
      .delete(users)
      .where(
        and(
          eq(users.tenantId, tenantId),
          eq(users.id, userId),
          eq(users.role, "cashier"),
        ),
      );

    await auditService.log(db, {
      tenantId,
      actorUserId,
      action: "user.deleted",
      entityType: "user",
      entityId: userId,
      metadata: { name: cashier.name, detachedEntries: intentCount + auditCount },
    });
    return { deleted: true, id: userId };
  },

  async deleteBranch(
    db: DbExecutor,
    tenantId: string,
    actorUserId: string,
    branchId: string,
  ) {
    const branch = await db.query.branches.findFirst({
      where: and(eq(branches.tenantId, tenantId), eq(branches.id, branchId)),
    });
    if (!branch) throw AppError.notFound("Branch");

    const [salesCount, intentCount, movementCount, userCount, activeBranches] =
      await Promise.all([
        countRows(db, sales, and(eq(sales.tenantId, tenantId), eq(sales.branchId, branchId))),
        countRows(
          db,
          paymentIntents,
          and(eq(paymentIntents.tenantId, tenantId), eq(paymentIntents.branchId, branchId)),
        ),
        countRows(
          db,
          stockMovements,
          and(eq(stockMovements.tenantId, tenantId), eq(stockMovements.branchId, branchId)),
        ),
        countRows(
          db,
          users,
          and(eq(users.tenantId, tenantId), eq(users.branchId, branchId)),
        ),
        countRows(
          db,
          branches,
          and(eq(branches.tenantId, tenantId), eq(branches.status, "active")),
        ),
      ]);

    const linked = salesCount + intentCount + movementCount + userCount;
    if (linked > 0) {
      throw blocked(
        "This branch",
        `${linked} linked record${linked === 1 ? "" : "s"} (sales, payments, stock or staff) would be affected.`,
      );
    }
    if (branch.status === "active" && activeBranches <= 1) {
      throw AppError.conflict(
        "LAST_BRANCH",
        "A shop needs at least one active branch. Add another branch before deleting this one.",
      );
    }

    await db
      .delete(branches)
      .where(and(eq(branches.tenantId, tenantId), eq(branches.id, branchId)));

    await auditService.log(db, {
      tenantId,
      actorUserId,
      action: "branch.deleted",
      entityType: "branch",
      entityId: branchId,
      metadata: { name: branch.name },
    });
    return { deleted: true, id: branchId };
  },

  async deleteProduct(
    db: DbExecutor,
    tenantId: string,
    actorUserId: string,
    productId: string,
  ) {
    const product = await db.query.products.findFirst({
      where: and(eq(products.tenantId, tenantId), eq(products.id, productId)),
    });
    if (!product) throw AppError.notFound("Product");

    const [movementCount, saleItemCount] = await Promise.all([
      countRows(
        db,
        stockMovements,
        and(eq(stockMovements.tenantId, tenantId), eq(stockMovements.productId, productId)),
      ),
      countRows(db, saleItems, eq(saleItems.productId, productId)),
    ]);

    if (movementCount > 0) {
      throw blocked(
        "This product",
        "it has stock movement history in the ledger.",
      );
    }
    if (saleItemCount > HARD_DELETE_CASCADE_LIMIT) {
      throw blocked(
        "This product",
        `${saleItemCount} past sale lines reference it (limit is ${HARD_DELETE_CASCADE_LIMIT}). Archive it instead.`,
      );
    }

    await db
      .delete(products)
      .where(and(eq(products.tenantId, tenantId), eq(products.id, productId)));

    await auditService.log(db, {
      tenantId,
      actorUserId,
      action: "product.deleted",
      entityType: "product",
      entityId: productId,
      metadata: { name: product.name, detachedSaleLines: saleItemCount },
    });
    return { deleted: true, id: productId };
  },

  async deleteCategory(
    db: DbExecutor,
    tenantId: string,
    actorUserId: string,
    categoryId: string,
  ) {
    const category = await db.query.categories.findFirst({
      where: and(eq(categories.tenantId, tenantId), eq(categories.id, categoryId)),
    });
    if (!category) throw AppError.notFound("Category");

    const productCount = await countRows(
      db,
      products,
      and(eq(products.tenantId, tenantId), eq(products.categoryId, categoryId)),
    );
    if (productCount > HARD_DELETE_CASCADE_LIMIT) {
      throw blocked(
        "This category",
        `${productCount} products would lose their category (limit is ${HARD_DELETE_CASCADE_LIMIT}).`,
      );
    }

    await db
      .delete(categories)
      .where(and(eq(categories.tenantId, tenantId), eq(categories.id, categoryId)));

    await auditService.log(db, {
      tenantId,
      actorUserId,
      action: "category.deleted",
      entityType: "category",
      entityId: categoryId,
      metadata: { name: category.name, detachedProducts: productCount },
    });
    return { deleted: true, id: categoryId };
  },

  async deleteTaxGroup(
    db: DbExecutor,
    tenantId: string,
    actorUserId: string,
    taxGroupId: string,
  ) {
    const group = await db.query.taxGroups.findFirst({
      where: and(eq(taxGroups.tenantId, tenantId), eq(taxGroups.id, taxGroupId)),
    });
    if (!group) throw AppError.notFound("TaxGroup");

    const productCount = await countRows(
      db,
      products,
      and(eq(products.tenantId, tenantId), eq(products.taxGroupId, taxGroupId)),
    );
    if (productCount > HARD_DELETE_CASCADE_LIMIT) {
      throw blocked(
        "This tax group",
        `${productCount} products would lose their tax group (limit is ${HARD_DELETE_CASCADE_LIMIT}).`,
      );
    }

    await db
      .delete(taxGroups)
      .where(and(eq(taxGroups.tenantId, tenantId), eq(taxGroups.id, taxGroupId)));

    await auditService.log(db, {
      tenantId,
      actorUserId,
      action: "tax_group.deleted",
      entityType: "tax_group",
      entityId: taxGroupId,
      metadata: { name: group.name, detachedProducts: productCount },
    });
    return { deleted: true, id: taxGroupId };
  },

  async deleteChannel(
    db: DbExecutor,
    tenantId: string,
    actorUserId: string,
    channelId: string,
  ) {
    const channel = await db.query.ussdChannels.findFirst({
      where: and(
        eq(ussdChannels.tenantId, tenantId),
        eq(ussdChannels.id, channelId),
      ),
    });
    if (!channel) throw AppError.notFound("Channel");

    const intentCount = await countRows(
      db,
      paymentIntents,
      and(
        eq(paymentIntents.tenantId, tenantId),
        eq(paymentIntents.ussdChannelId, channelId),
      ),
    );
    if (intentCount > HARD_DELETE_CASCADE_LIMIT) {
      throw blocked(
        "This channel",
        `${intentCount} payment records reference it (limit is ${HARD_DELETE_CASCADE_LIMIT}). Deactivate it instead.`,
      );
    }

    await db
      .delete(ussdChannels)
      .where(
        and(eq(ussdChannels.tenantId, tenantId), eq(ussdChannels.id, channelId)),
      );

    await auditService.log(db, {
      tenantId,
      actorUserId,
      action: "channel.deleted",
      entityType: "ussd_channel",
      entityId: channelId,
      metadata: { label: channel.label, detachedPayments: intentCount },
    });
    return { deleted: true, id: channelId };
  },
};
