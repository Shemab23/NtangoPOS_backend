import { and, desc, eq, sql } from "drizzle-orm";
import type { DbExecutor } from "../db/types.js";
import { products, stockMovements } from "../db/schema.js";
import { AppError, firstRow } from "../lib/errors.js";
import {
  restockInventorySchema,
  adjustInventorySchema,
  type RestockInventoryInput,
  type AdjustInventoryInput,
} from "../config/schemas/index.js";
import { branchService } from "./branch.service.js";
import { auditService } from "./audit.service.js";

export const inventoryService = {
  async getBranchStockLevels(
    db: DbExecutor,
    tenantId: string,
    branchId: string,
    lowStockOnly = false,
  ) {
    const rows = await db
      .select({
        productId: products.id,
        sku: products.sku,
        name: products.name,
        unitLabel: products.unitLabel,
        priceRwf: products.priceRwf,
        lowStockThreshold: products.lowStockThreshold,
        currentStock: sql<string>`COALESCE(SUM(${stockMovements.quantityDelta}), 0)`,
      })
      .from(products)
      .leftJoin(
        stockMovements,
        and(
          eq(stockMovements.productId, products.id),
          eq(stockMovements.branchId, branchId),
          eq(stockMovements.tenantId, tenantId),
        ),
      )
      .where(and(eq(products.tenantId, tenantId), eq(products.isActive, true)))
      .groupBy(products.id);

    const mapped = rows.map((r) => {
      const stock = Number(r.currentStock);
      const threshold = Number(r.lowStockThreshold);
      return {
        ...r,
        currentStock: stock,
        lowStockThreshold: threshold,
        isLowStock: stock <= threshold,
      };
    });

    return lowStockOnly ? mapped.filter((m) => m.isLowStock) : mapped;
  },

  async restock(
    db: DbExecutor,
    tenantId: string,
    actorUserId: string,
    rawInput: RestockInventoryInput,
  ) {
    const input = restockInventorySchema.parse(rawInput);
    await branchService.getActiveBranch(db, tenantId, input.branchId);

    const product = await db.query.products.findFirst({
      where: and(
        eq(products.tenantId, tenantId),
        eq(products.id, input.productId),
      ),
    });
    if (!product) throw AppError.notFound("Product");

    const movement = firstRow(
      await db
        .insert(stockMovements)
        .values({
          tenantId,
          branchId: input.branchId,
          productId: input.productId,
          type: "restock",
          quantityDelta: input.quantity.toFixed(3),
          reason: input.reason,
          createdByUserId: actorUserId,
        })
        .returning(),
      "StockMovement",
    );

    await auditService.log(db, {
      tenantId,
      actorUserId,
      action: "stock.restocked",
      entityType: "stock_movement",
      entityId: movement.id,
      metadata: {
        branchId: input.branchId,
        productId: input.productId,
        quantity: input.quantity,
        reason: input.reason,
      },
    });

    return movement;
  },

  async adjust(
    db: DbExecutor,
    tenantId: string,
    actorUserId: string,
    rawInput: AdjustInventoryInput,
  ) {
    const input = adjustInventorySchema.parse(rawInput);
    await branchService.getActiveBranch(db, tenantId, input.branchId);

    const product = await db.query.products.findFirst({
      where: and(
        eq(products.tenantId, tenantId),
        eq(products.id, input.productId),
      ),
    });
    if (!product) throw AppError.notFound("Product");

    const movement = firstRow(
      await db
        .insert(stockMovements)
        .values({
          tenantId,
          branchId: input.branchId,
          productId: input.productId,
          type: "adjustment",
          quantityDelta: input.quantityDelta.toFixed(3),
          reason: input.reason,
          createdByUserId: actorUserId,
        })
        .returning(),
      "StockMovement",
    );

    await auditService.log(db, {
      tenantId,
      actorUserId,
      action: "stock.adjusted",
      entityType: "stock_movement",
      entityId: movement.id,
      metadata: {
        branchId: input.branchId,
        productId: input.productId,
        quantityDelta: input.quantityDelta,
        reason: input.reason,
      },
    });

    return movement;
  },

  async recordSaleMovements(
    db: DbExecutor,
    params: {
      tenantId: string;
      branchId: string;
      saleId: string;
      receiptNumber: string;
      cashierId: string;
      items: Array<{ productId?: string | null; quantity: number }>;
    },
  ) {
    const trackedItems = params.items.filter((i) => Boolean(i.productId));
    if (trackedItems.length === 0) return [];

    const existing = await db.query.stockMovements.findFirst({
      where: and(
        eq(stockMovements.tenantId, params.tenantId),
        eq(stockMovements.referenceSaleId, params.saleId),
      ),
    });
    if (existing) return [];

    return db
      .insert(stockMovements)
      .values(
        trackedItems.map((item) => ({
          tenantId: params.tenantId,
          branchId: params.branchId,
          productId: item.productId!,
          type: "sale" as const,
          quantityDelta: (-Math.abs(item.quantity)).toFixed(3),
          reason: `POS Sale ${params.receiptNumber}`,
          referenceSaleId: params.saleId,
          createdByUserId: params.cashierId,
        })),
      )
      .returning();
  },

  async listMovementHistory(
    db: DbExecutor,
    tenantId: string,
    branchId: string,
    limit = 100,
  ) {
    return db
      .select()
      .from(stockMovements)
      .where(
        and(
          eq(stockMovements.tenantId, tenantId),
          eq(stockMovements.branchId, branchId),
        ),
      )
      .orderBy(desc(stockMovements.createdAt))
      .limit(Math.min(limit, 500));
  },
};
