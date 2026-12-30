import { z } from "zod";
import { positiveRwfIntSchema, uuidSchema } from "./shared";

export const intentStatusSchema = z.enum(["pending", "confirmed", "cancelled"]);

// Creating a USSD payment intent (device-generated UUID)
export const createPaymentIntentSchema = z.object({
  id: uuidSchema,
  branchId: uuidSchema,
  ussdChannelId: uuidSchema,
  amountRwf: positiveRwfIntSchema,
  deviceCreatedAt: z.string().datetime({ offset: true }),
});

// Rule 8: Payment confirmed by a human, requires payer's name
export const confirmPaymentIntentSchema = z.object({
  intentId: uuidSchema,
  payerName: z
    .string()
    .trim()
    .min(2, "Payer's full name is required to confirm a payment")
    .max(140),
  saleId: uuidSchema.optional(),
});

// Rule 8: Cancelled intents can never be confirmed later and are logged
export const cancelPaymentIntentSchema = z.object({
  intentId: uuidSchema,
  reason: z.string().trim().min(3, "Cancellation reason is required").max(300),
});

export type CreatePaymentIntentInput = z.infer<
  typeof createPaymentIntentSchema
>;
export type ConfirmPaymentIntentInput = z.infer<
  typeof confirmPaymentIntentSchema
>;
export type CancelPaymentIntentInput = z.infer<
  typeof cancelPaymentIntentSchema
>;
