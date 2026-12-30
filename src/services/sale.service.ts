import { and, desc, eq, gt, gte, lte, sql } from "drizzle-orm";
import type { DbExecutor } from "../db/types.js";
import {
  branches,
  categories,
  customers,
  paymentIntents,
  products,
  saleItems,
  sales,
  taxGroups,
  ussdChannels,
  users,
} from "../db/schema.js";
import { AppError, firstRow } from "../lib/errors.js";
import { roundUpTo100Rwf } from "../lib/money.js";
import {
  uploadSaleSchema,
  syncOutboxSchema,
  deltaPullQuerySchema,
  exportSalesCsvQuerySchema,
  type UploadSaleInput,
  type SyncOutboxInput,
  type ExportSalesCsvQuery,
} from "../config/schemas/index.js";
import { inventoryService } from "./inventory.service.js";
import { customerService } from "./customer.service.js";
import { flagService } from "./flag.service.js";
import { auditService } from "./audit.service.js";

export const saleService = {
  async processSale(
    db: DbExecutor,
    tenantId: string,
    rawInput: UploadSaleInput,
  ) {
    const input = uploadSaleSchema.parse(rawInput);

    const existing = await db.query.sales.findFirst({
      where: and(eq(sales.tenantId, tenantId), eq(sales.id, input.id)),
    });
    if (existing) {
      return { sale: existing, deduplicated: true };
    }

    for (const item of input.items) {
      const expectedRounded = roundUpTo100Rwf(
        item.unitPriceRwf * item.quantity,
      );
      if (item.roundedLineTotalRwf !== expectedRounded) {
        throw AppError.badRequest(
          "INVALID_LINE_ROUNDING",
          `Line "${item.productName}" expected rounded total ${expectedRounded} RWF, got ${item.roundedLineTotalRwf} RWF`,
        );
      }
    }

    if (input.discountRwf > 0) {
      await flagService.assertFeatureEnabled(db, tenantId, "loyaltyDiscounts");
    }

    let resolvedPayerName = input.payerName ?? null;

    if (input.paymentMethod === "ussd" && input.paymentIntentId) {
      const intent = await db.query.paymentIntents.findFirst({
        where: and(
          eq(paymentIntents.tenantId, tenantId),
          eq(paymentIntents.id, input.paymentIntentId),
        ),
      });
      if (!intent || intent.status !== "confirmed") {
        throw AppError.badRequest(
          "UNCONFIRMED_PAYMENT_INTENT",
          "USSD payment intent must be confirmed by a human before recording sale",
        );
      }
      resolvedPayerName = resolvedPayerName ?? intent.payerName;
    }

    let customerId: string | null = null;
    let loyaltyAwarded = false;
    if (resolvedPayerName && resolvedPayerName.trim().length >= 2) {
      const customer = await customerService.awardSaleMark(
        db,
        tenantId,
        resolvedPayerName,
      );
      customerId = customer.id;
      loyaltyAwarded = true;
    }

    const sale = firstRow(
      await db
        .insert(sales)
        .values({
          id: input.id,
          tenantId,
          branchId: input.branchId,
          cashierId: input.cashierId,
          customerId,
          receiptNumber: input.receiptNumber,
          subtotalRwf: input.subtotalRwf,
          discountRwf: input.discountRwf,
          taxTotalRwf: input.taxTotalRwf,
          totalRwf: input.totalRwf,
          paymentMethod: input.paymentMethod,
          cashReceivedRwf: input.cashReceivedRwf ?? null,
          changeGivenRwf: input.changeGivenRwf ?? null,
          loyaltyAwarded,
          deviceCreatedAt: new Date(input.deviceCreatedAt),
        })
        .returning(),
      "Sale",
    );

    await db.insert(saleItems).values(
      input.items.map((item) => ({
        tenantId,
        saleId: sale.id,
        productId: item.productId ?? null,
        productName: item.productName,
        unitLabel: item.unitLabel,
        unitPriceRwf: item.unitPriceRwf,
        quantity: item.quantity.toFixed(3),
        taxName: item.taxName,
        taxRatePercent: item.taxRatePercent.toFixed(2),
        taxMode: item.taxMode,
        taxAmountRwf: item.taxAmountRwf,
        roundedLineTotalRwf: item.roundedLineTotalRwf,
      })),
    );

    await inventoryService.recordSaleMovements(db, {
      tenantId,
      branchId: input.branchId,
      saleId: sale.id,
      receiptNumber: sale.receiptNumber,
      cashierId: input.cashierId,
      items: input.items.map((i) => ({
        productId: i.productId,
        quantity: i.quantity,
      })),
    });

    if (input.paymentMethod === "ussd" && input.paymentIntentId) {
      await db
        .update(paymentIntents)
        .set({ saleId: sale.id })
        .where(
          and(
            eq(paymentIntents.tenantId, tenantId),
            eq(paymentIntents.id, input.paymentIntentId),
          ),
        );
    }

    return { sale, deduplicated: false };
  },

  async syncOutbox(
    db: DbExecutor,
    tenantId: string,
    rawInput: SyncOutboxInput,
  ) {
    const input = syncOutboxSchema.parse(rawInput);
    const results = [];

    for (const salePayload of input.sales) {
      const outcome = await this.processSale(db, tenantId, salePayload);
      results.push({
        id: salePayload.id,
        status: "synced",
        deduplicated: outcome.deduplicated,
      });
    }

    return { processed: results.length, results };
  },

  async pullDeltas(
    db: DbExecutor,
    tenantId: string,
    rawQuery: { branchId: string; cursor?: number },
  ) {
    const { branchId, cursor } = deltaPullQuerySchema.parse(rawQuery);

    const [
      changedBranches,
      changedUsers,
      changedTaxGroups,
      changedCategories,
      changedProducts,
      changedCustomers,
      changedUssdChannels,
      stockLevels,
    ] = await Promise.all([
      db
        .select()
        .from(branches)
        .where(
          and(eq(branches.tenantId, tenantId), gt(branches.syncCursor, cursor)),
        ),
      db
        .select({
          id: users.id,
          branchId: users.branchId,
          name: users.name,
          role: users.role,
          isActive: users.isActive,
          syncCursor: users.syncCursor,
        })
        .from(users)
        .where(and(eq(users.tenantId, tenantId), gt(users.syncCursor, cursor))),
      db
        .select()
        .from(taxGroups)
        .where(
          and(
            eq(taxGroups.tenantId, tenantId),
            gt(taxGroups.syncCursor, cursor),
          ),
        ),
      db
        .select()
        .from(categories)
        .where(
          and(
            eq(categories.tenantId, tenantId),
            gt(categories.syncCursor, cursor),
          ),
        ),
      db
        .select()
        .from(products)
        .where(
          and(eq(products.tenantId, tenantId), gt(products.syncCursor, cursor)),
        ),
      db
        .select()
        .from(customers)
        .where(
          and(
            eq(customers.tenantId, tenantId),
            gt(customers.syncCursor, cursor),
          ),
        ),
      db
        .select()
        .from(ussdChannels)
        .where(
          and(
            eq(ussdChannels.tenantId, tenantId),
            gt(ussdChannels.syncCursor, cursor),
          ),
        ),
      inventoryService.getBranchStockLevels(db, tenantId, branchId, false),
    ]);

    const allCursors = [
      cursor,
      ...changedBranches.map((r) => r.syncCursor),
      ...changedUsers.map((r) => r.syncCursor),
      ...changedTaxGroups.map((r) => r.syncCursor),
      ...changedCategories.map((r) => r.syncCursor),
      ...changedProducts.map((r) => r.syncCursor),
      ...changedCustomers.map((r) => r.syncCursor),
      ...changedUssdChannels.map((r) => r.syncCursor),
    ];

    return {
      nextCursor: Math.max(...allCursors),
      changes: {
        branches: changedBranches,
        users: changedUsers,
        taxGroups: changedTaxGroups,
        categories: changedCategories,
        products: changedProducts,
        customers: changedCustomers,
        ussdChannels: changedUssdChannels,
      },
      branchStockLevels: stockLevels,
    };
  },

  async getDailySummary(
    db: DbExecutor,
    tenantId: string,
    dateIso: string,
    branchId?: string,
  ) {
    const start = new Date(`${dateIso}T00:00:00.000Z`);
    const end = new Date(`${dateIso}T23:59:59.999Z`);

    const conditions = [
      eq(sales.tenantId, tenantId),
      gte(sales.deviceCreatedAt, start),
      lte(sales.deviceCreatedAt, end),
    ];
    if (branchId) conditions.push(eq(sales.branchId, branchId));

    const byPaymentType = await db
      .select({
        paymentMethod: sales.paymentMethod,
        saleCount: sql<number>`COUNT(*)::int`,
        totalRwf: sql<number>`COALESCE(SUM(${sales.totalRwf}), 0)::int`,
        taxTotalRwf: sql<number>`COALESCE(SUM(${sales.taxTotalRwf}), 0)::int`,
      })
      .from(sales)
      .where(and(...conditions))
      .groupBy(sales.paymentMethod);

    const byCashier = await db
      .select({
        cashierId: sales.cashierId,
        cashierName: users.name,
        saleCount: sql<number>`COUNT(*)::int`,
        totalRwf: sql<number>`COALESCE(SUM(${sales.totalRwf}), 0)::int`,
      })
      .from(sales)
      .innerJoin(users, eq(users.id, sales.cashierId))
      .where(and(...conditions))
      .groupBy(sales.cashierId, users.name);

    return {
      date: dateIso,
      branchId: branchId ?? "all",
      byPaymentType,
      byCashier,
    };
  },

  async exportFilteredSalesCsv(
    db: DbExecutor,
    tenantId: string,
    actorUserId: string,
    rawQuery: ExportSalesCsvQuery,
  ) {
    const query = exportSalesCsvQuerySchema.parse(rawQuery);

    const conditions = [eq(sales.tenantId, tenantId)];
    if (query.from)
      conditions.push(gte(sales.deviceCreatedAt, new Date(query.from)));
    if (query.to)
      conditions.push(lte(sales.deviceCreatedAt, new Date(query.to)));
    if (query.branchId) conditions.push(eq(sales.branchId, query.branchId));
    if (query.cashierId) conditions.push(eq(sales.cashierId, query.cashierId));
    if (query.paymentMethod)
      conditions.push(eq(sales.paymentMethod, query.paymentMethod));
    if (query.customerId)
      conditions.push(eq(sales.customerId, query.customerId));
    if (query.saleId) conditions.push(eq(sales.id, query.saleId));
    if (query.productId)
      conditions.push(eq(saleItems.productId, query.productId));
    if (query.categoryId)
      conditions.push(eq(products.categoryId, query.categoryId));

    const rows = await db
      .select({
        saleId: sales.id,
        receiptNumber: sales.receiptNumber,
        date: sales.deviceCreatedAt,
        branchName: branches.name,
        cashierName: users.name,
        customerName: customers.name,
        paymentMethod: sales.paymentMethod,
        productName: saleItems.productName,
        unitLabel: saleItems.unitLabel,
        quantity: saleItems.quantity,
        unitPriceRwf: saleItems.unitPriceRwf,
        taxName: saleItems.taxName,
        taxAmountRwf: saleItems.taxAmountRwf,
        roundedLineTotalRwf: saleItems.roundedLineTotalRwf,
        saleTotalRwf: sales.totalRwf,
      })
      .from(sales)
      .innerJoin(saleItems, eq(saleItems.saleId, sales.id))
      .innerJoin(branches, eq(branches.id, sales.branchId))
      .innerJoin(users, eq(users.id, sales.cashierId))
      .leftJoin(customers, eq(customers.id, sales.customerId))
      .leftJoin(products, eq(products.id, saleItems.productId))
      .where(and(...conditions))
      .orderBy(desc(sales.deviceCreatedAt));

    const header = [
      "sale_id",
      "receipt_number",
      "date_utc",
      "branch",
      "cashier",
      "customer",
      "payment_method",
      "product",
      "unit",
      "quantity",
      "unit_price_rwf",
      "tax_name",
      "tax_amount_rwf",
      "line_total_rwf",
      "sale_total_rwf",
    ].join(",");

    const escapeCsv = (v: unknown) => {
      if (v === null || v === undefined) return "";
      const s = v instanceof Date ? v.toISOString() : String(v);
      return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
    };

    const lines = rows.map((r) =>
      [
        r.saleId,
        r.receiptNumber,
        r.date,
        r.branchName,
        r.cashierName,
        r.customerName,
        r.paymentMethod,
        r.productName,
        r.unitLabel,
        r.quantity,
        r.unitPriceRwf,
        r.taxName,
        r.taxAmountRwf,
        r.roundedLineTotalRwf,
        r.saleTotalRwf,
      ]
        .map(escapeCsv)
        .join(","),
    );

    await auditService.log(db, {
      tenantId,
      actorUserId,
      action: "export.generated",
      entityType: "sales_csv",
      metadata: { filters: query, rowCount: rows.length },
    });

    return [header, ...lines].join("\n");
  },
};
