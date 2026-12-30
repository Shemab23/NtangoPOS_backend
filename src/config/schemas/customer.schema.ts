import { z } from "zod";

// Rule: Customer book keyed by name only (no phone required), score never decreases
export const upsertCustomerSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Customer name must be at least 2 characters")
    .max(140),
});

export const searchCustomerSchema = z.object({
  q: z.string().trim().min(1).max(140).optional(),
});

export type UpsertCustomerInput = z.infer<typeof upsertCustomerSchema>;
