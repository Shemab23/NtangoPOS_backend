import { and, eq, inArray } from "drizzle-orm";
import type { DbExecutor } from "../db/types.js";
import { categories, products, taxGroups } from "../db/schema.js";
import { AppError, firstRow } from "../lib/errors.js";
import {
  createTaxGroupSchema,
  bulkAssignTaxGroupSchema,
  createCategorySchema,
  createProductSchema,
  updateProductSchema,
  type CreateTaxGroupInput,
  type BulkAssignTaxGroupInput,
  type CreateCategoryInput,
  type CreateProductInput,
  type UpdateProductInput,
} from "../config/schemas/index.js";

export const catalogueService = {
  async listTaxGroups(db: DbExecutor, tenantId: string) {
    return db.select().from(taxGroups).where(eq(taxGroups.tenantId, tenantId));
  },

  async createTaxGroup(
    db: DbExecutor,
    tenantId: string,
    rawInput: CreateTaxGroupInput,
  ) {
    const input = createTaxGroupSchema.parse(rawInput);

    if (input.isDefault) {
      await db
        .update(taxGroups)
        .set({ isDefault: false })
        .where(eq(taxGroups.tenantId, tenantId));
    }

    return firstRow(
      await db
        .insert(taxGroups)
        .values({
          tenantId,
          name: input.name,
          ratePercent: input.ratePercent.toFixed(2),
          mode: input.mode,
          isDefault: input.isDefault,
        })
        .returning(),
      "TaxGroup",
    );
  },

  async bulkAssignTaxGroup(
    db: DbExecutor,
    tenantId: string,
    rawInput: BulkAssignTaxGroupInput,
  ) {
    const input = bulkAssignTaxGroupSchema.parse(rawInput);

    if (input.taxGroupId) {
      const group = await db.query.taxGroups.findFirst({
        where: and(
          eq(taxGroups.tenantId, tenantId),
          eq(taxGroups.id, input.taxGroupId),
        ),
      });
      if (!group) throw AppError.notFound("TaxGroup");
    }

    let updatedCount = 0;

    if (input.productIds && input.productIds.length > 0) {
      const res = await db
        .update(products)
        .set({ taxGroupId: input.taxGroupId, updatedAt: new Date() })
        .where(
          and(
            eq(products.tenantId, tenantId),
            inArray(products.id, input.productIds),
          ),
        )
        .returning({ id: products.id });
      updatedCount += res.length;
    }

    if (input.categoryIds && input.categoryIds.length > 0) {
      const res = await db
        .update(products)
        .set({ taxGroupId: input.taxGroupId, updatedAt: new Date() })
        .where(
          and(
            eq(products.tenantId, tenantId),
            inArray(products.categoryId, input.categoryIds),
          ),
        )
        .returning({ id: products.id });
      updatedCount += res.length;
    }

    return { updatedProducts: updatedCount };
  },

  async listCategories(db: DbExecutor, tenantId: string) {
    return db
      .select()
      .from(categories)
      .where(eq(categories.tenantId, tenantId));
  },

  async createCategory(
    db: DbExecutor,
    tenantId: string,
    rawInput: CreateCategoryInput,
  ) {
    const input = createCategorySchema.parse(rawInput);
    return firstRow(
      await db
        .insert(categories)
        .values({ tenantId, name: input.name })
        .returning(),
      "Category",
    );
  },

  async listProducts(db: DbExecutor, tenantId: string) {
    return db
      .select()
      .from(products)
      .where(eq(products.tenantId, tenantId))
      .orderBy(products.name);
  },

  async createProduct(
    db: DbExecutor,
    tenantId: string,
    rawInput: CreateProductInput,
  ) {
    const input = createProductSchema.parse(rawInput);

    return firstRow(
      await db
        .insert(products)
        .values({
          tenantId,
          categoryId: input.categoryId ?? null,
          taxGroupId: input.taxGroupId ?? null,
          sku: input.sku ?? null,
          name: input.name,
          unitLabel: input.unitLabel,
          allowFractional: input.allowFractional,
          priceRwf: input.priceRwf,
          costRwf: input.costRwf ?? null,
          lowStockThreshold: input.lowStockThreshold.toFixed(3),
          isActive: input.isActive,
        })
        .returning(),
      "Product",
    );
  },

  async updateProduct(
    db: DbExecutor,
    tenantId: string,
    productId: string,
    rawInput: UpdateProductInput,
  ) {
    const input = updateProductSchema.parse(rawInput);

    return firstRow(
      await db
        .update(products)
        .set({
          ...input,
          lowStockThreshold:
            input.lowStockThreshold !== undefined
              ? input.lowStockThreshold.toFixed(3)
              : undefined,
          updatedAt: new Date(),
        })
        .where(and(eq(products.tenantId, tenantId), eq(products.id, productId)))
        .returning(),
      "Product",
    );
  },
};
