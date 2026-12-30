import { z } from "zod";

// UUID v4 / standard UUID (used for tenant_id, device-generated sale/intent IDs)
export const uuidSchema = z.string().uuid("Must be a valid UUID");

// Rule 3: Money is strictly integer RWF (no floats)
export const rwfIntSchema = z
  .number({ message: "Amount must be a number" })
  .int("RWF money must be a whole integer (no decimals)")
  .min(0, "Amount cannot be negative");

// Positive integer RWF (e.g., payment amounts > 0)
export const positiveRwfIntSchema = z
  .number()
  .int("RWF money must be a whole integer")
  .positive("Amount must be greater than 0");

// Quantities allow fractional up to 3 decimal places (e.g., 0.5 kg)
export const quantitySchema = z
  .union([z.number(), z.string()])
  .transform((val) => Number(val))
  .refine(
    (num) => !Number.isNaN(num) && num > 0,
    "Quantity must be greater than 0",
  )
  .refine(
    (num) => Math.round(num * 1000) === num * 1000,
    "Quantity supports at most 3 decimal places",
  );

// Signed quantity delta for stock movements (can be negative or positive, never 0)
export const quantityDeltaSchema = z
  .union([z.number(), z.string()])
  .transform((val) => Number(val))
  .refine(
    (num) => !Number.isNaN(num) && num !== 0,
    "Quantity delta cannot be zero",
  )
  .refine(
    (num) => Math.round(num * 1000) === num * 1000,
    "Quantity delta supports at most 3 decimal places",
  );

// Strong owner password & 4-6 digit cashier PIN
export const ownerPasswordSchema = z
  .string()
  .min(10, "Password must be at least 10 characters")
  .max(128, "Password cannot exceed 128 characters")
  .regex(/[A-Z]/, "Password must contain at least one uppercase letter")
  .regex(/[a-z]/, "Password must contain at least one lowercase letter")
  .regex(/[0-9]/, "Password must contain at least one number");

export const cashierPinSchema = z
  .string()
  .regex(/^\d{4,6}$/, "Cashier PIN must be 4 to 6 digits");

// Sync cursor for delta pulls
export const syncCursorSchema = z.coerce.number().int().min(0).default(0);
