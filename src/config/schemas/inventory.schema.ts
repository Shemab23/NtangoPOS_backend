import { z } from "zod";
import { quantityDeltaSchema, quantitySchema, uuidSchema } from "./shared";

// Rule 5: Stock only moves via movement rows; restock & adjustment require a reason
export const restockInventorySchema = z.object({
  branchId: uuidSchema,
  productId: uuidSchema,
  quantity: quantitySchema, // Always positive for receiving/restock
  reason: z
    .string()
    .trim()
    .min(3, "A clear reason is required for restocking")
    .max(300),
});

export const adjustInventorySchema = z.object({
  branchId: uuidSchema,
  productId: uuidSchema,
  quantityDelta: quantityDeltaSchema, // Positive (found stock) or negative (damaged/expired)
  reason: z
    .string()
    .trim()
    .min(3, "A clear reason is required for stock adjustments")
    .max(300),
});

export const inventoryQuerySchema = z.object({
  branchId: uuidSchema,
  lowStockOnly: z.coerce.boolean().optional().default(false),
});

export type RestockInventoryInput = z.infer<typeof restockInventorySchema>;
export type AdjustInventoryInput = z.infer<typeof adjustInventorySchema>;
