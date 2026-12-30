import { z } from "zod";
import { rwfIntSchema, uuidSchema } from "./shared";

export const taxModeSchema = z.enum(["inclusive", "exclusive"]);

// Tax Groups
export const createTaxGroupSchema = z.object({
  name: z.string().trim().min(1, "Tax group name is required").max(80),
  ratePercent: z
    .union([z.number(), z.string()])
    .transform((v) => Number(v))
    .refine(
      (n) => !Number.isNaN(n) && n >= 0 && n <= 100,
      "Tax rate must be between 0 and 100",
    ),
  mode: taxModeSchema.default("inclusive"),
  isDefault: z.boolean().default(false),
});

export const updateTaxGroupSchema = createTaxGroupSchema.partial();

// Bulk assign tax group to selected products or entire categories
export const bulkAssignTaxGroupSchema = z
  .object({
    taxGroupId: uuidSchema.nullable(),
    productIds: z.array(uuidSchema).optional(),
    categoryIds: z.array(uuidSchema).optional(),
  })
  .refine(
    (d) =>
      (d.productIds && d.productIds.length > 0) ||
      (d.categoryIds && d.categoryIds.length > 0),
    { message: "Provide at least one productId or categoryId" },
  );

// Categories
export const createCategorySchema = z.object({
  name: z.string().trim().min(1, "Category name is required").max(100),
});

export const updateCategorySchema = createCategorySchema.partial();

// Products
export const createProductSchema = z.object({
  categoryId: uuidSchema.nullable().optional(),
  taxGroupId: uuidSchema.nullable().optional(),
  sku: z.string().trim().max(64).nullable().optional(),
  name: z.string().trim().min(1, "Product name is required").max(160),
  unitLabel: z.string().trim().min(1).max(30).default("piece"),
  allowFractional: z.boolean().default(false),
  priceRwf: rwfIntSchema,
  costRwf: rwfIntSchema.nullable().optional(),
  lowStockThreshold: z
    .union([z.number(), z.string()])
    .transform((v) => Number(v))
    .refine(
      (n) => !Number.isNaN(n) && n >= 0,
      "Low-stock threshold cannot be negative",
    )
    .default(5),
  isActive: z.boolean().default(true),
});

export const updateProductSchema = createProductSchema.partial();

export type CreateTaxGroupInput = z.infer<typeof createTaxGroupSchema>;
export type BulkAssignTaxGroupInput = z.infer<typeof bulkAssignTaxGroupSchema>;
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type CreateProductInput = z.infer<typeof createProductSchema>;
export type UpdateProductInput = z.infer<typeof updateProductSchema>;
