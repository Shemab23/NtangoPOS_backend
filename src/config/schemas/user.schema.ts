import { z } from "zod";
import { cashierPinSchema, ownerPasswordSchema, uuidSchema } from "./shared.js";

export const userRoleSchema = z.enum(["owner", "cashier"]);

// Owner authentication
export const ownerLoginSchema = z.object({
  email: z.email("Valid email is required"),
  password: z.string().min(1, "Password is required"),
  /** Optional business picked on the login screen; must match the owner's tenant. */
  tenantSlug: z.string().trim().toLowerCase().min(2).max(80).optional(),
});

export const changeOwnerPasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Current password is required"),
    newPassword: ownerPasswordSchema,
  })
  .refine((d) => d.currentPassword !== d.newPassword, {
    message: "New password must differ from current password",
    path: ["newPassword"],
  });

// Cashier PIN authentication (bound to tenant + branch)
export const cashierPinLoginSchema = z.object({
  tenantSlug: z.string().trim().toLowerCase().min(2),
  branchId: uuidSchema,
  userId: uuidSchema,
  pin: cashierPinSchema,
});

// Simple staff sign-in from the business picker: the selected tenant plus the
// exact PIN the owner gave the staff member. No branch/user UUIDs needed.
export const staffPinLoginSchema = z.object({
  tenantSlug: z.string().trim().toLowerCase().min(2, "Choose your business first"),
  pin: cashierPinSchema,
});

// Owner managing cashiers
export const createCashierSchema = z.object({
  branchId: uuidSchema,
  name: z.string().trim().min(2, "Cashier name is required").max(120),
  pin: cashierPinSchema,
});

export const resetCashierPinSchema = z.object({
  userId: uuidSchema,
  newPin: cashierPinSchema,
});

export const toggleCashierStatusSchema = z.object({
  userId: uuidSchema,
  isActive: z.boolean(),
});

// CLI-only provisioning schema (Rule 11)
export const cliProvisionTenantOwnerSchema = z.object({
  tenantName: z.string().trim().min(2).max(120),
  tenantSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9-]+$/),
  ownerName: z.string().trim().min(2).max(120),
  ownerEmail: z.string().trim().toLowerCase().email(),
  temporaryPassword: ownerPasswordSchema,
  initialBranchName: z.string().trim().min(2).max(120).default("Main Branch"),
  kind: z
    .enum([
      "grocery",
      "pharmacy",
      "restaurant",
      "boutique",
      "electronics",
      "cosmetics",
      "stationery",
      "hardware",
      "other",
    ])
    .default("grocery"),
  logoUrl: z.string().trim().url().max(500).nullable().optional(),
});

export type OwnerLoginInput = z.infer<typeof ownerLoginSchema>;
export type ChangeOwnerPasswordInput = z.infer<
  typeof changeOwnerPasswordSchema
>;
export type CashierPinLoginInput = z.infer<typeof cashierPinLoginSchema>;
export type StaffPinLoginInput = z.infer<typeof staffPinLoginSchema>;
export type CreateCashierInput = z.infer<typeof createCashierSchema>;
export type ResetCashierPinInput = z.infer<typeof resetCashierPinSchema>;
export type CliProvisionTenantOwnerInput = z.infer<
  typeof cliProvisionTenantOwnerSchema
>;
