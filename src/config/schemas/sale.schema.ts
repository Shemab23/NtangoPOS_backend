import { z } from "zod";
import {
  quantitySchema,
  rwfIntSchema,
  syncCursorSchema,
  uuidSchema,
} from "./shared";
import { taxModeSchema } from "./catalogue.schema";

export const paymentMethodSchema = z.enum(["cash", "ussd"]);

// Rule 4: Immutable sale line snapshot
export const saleItemSnapshotSchema = z.object({
  productId: uuidSchema.nullable().optional(),
  productName: z.string().trim().min(1).max(160),
  unitLabel: z.string().trim().min(1).max(30),
  unitPriceRwf: rwfIntSchema,
  quantity: quantitySchema,
  taxName: z.string().trim().min(1).max(80),
  taxRatePercent: z.union([z.number(), z.string()]).transform((v) => Number(v)),
  taxMode: taxModeSchema,
  taxAmountRwf: rwfIntSchema,
  roundedLineTotalRwf: rwfIntSchema.refine(
    (val) => val % 100 === 0,
    "Each sale line total must be rounded up to the next 100 RWF",
  ),
});

// Rule 6: Device-generated UUID for offline idempotency
export const uploadSaleSchema = z
  .object({
    id: uuidSchema, // Device-generated UUID
    branchId: uuidSchema,
    cashierId: uuidSchema,
    receiptNumber: z.string().trim().min(1).max(60),
    payerName: z.string().trim().min(2).max(140).nullable().optional(), // Awards +1 loyalty mark if present
    subtotalRwf: rwfIntSchema,
    discountRwf: rwfIntSchema.default(0),
    taxTotalRwf: rwfIntSchema,
    totalRwf: rwfIntSchema,
    paymentMethod: paymentMethodSchema,
    cashReceivedRwf: rwfIntSchema.nullable().optional(),
    changeGivenRwf: rwfIntSchema.nullable().optional(),
    paymentIntentId: uuidSchema.nullable().optional(), // Required when paymentMethod === "ussd"
    deviceCreatedAt: z.string().datetime({ offset: true }),
    items: z
      .array(saleItemSnapshotSchema)
      .min(1, "A sale must contain at least one item"),
  })
  .refine(
    (d) =>
      d.paymentMethod !== "cash" ||
      (d.cashReceivedRwf != null && d.cashReceivedRwf >= d.totalRwf),
    {
      message: "Cash received must be provided and at least equal to totalRwf",
      path: ["cashReceivedRwf"],
    },
  )
  .refine((d) => d.paymentMethod !== "ussd" || d.paymentIntentId != null, {
    message: "USSD sales must reference a confirmed paymentIntentId",
    path: ["paymentIntentId"],
  });

// Batch outbox upload from device
export const syncOutboxSchema = z.object({
  sales: z.array(uploadSaleSchema).max(200).default([]),
});

// Delta pull cursor query
export const deltaPullQuerySchema = z.object({
  branchId: uuidSchema,
  cursor: syncCursorSchema,
});

export type SaleItemSnapshotInput = z.infer<typeof saleItemSnapshotSchema>;
export type UploadSaleInput = z.infer<typeof uploadSaleSchema>;
export type SyncOutboxInput = z.infer<typeof syncOutboxSchema>;
