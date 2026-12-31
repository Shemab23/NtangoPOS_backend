import { z } from "zod";
import { rwfIntSchema, uuidSchema } from "./shared";

export const tenantStatusSchema = z.enum(["active", "suspended"]);
export const tenantKindSchema = z.enum([
  "grocery",
  "pharmacy",
  "restaurant",
  "boutique",
  "electronics",
  "cosmetics",
  "stationery",
  "hardware",
  "other",
]);
export const TENANT_KINDS = tenantKindSchema.options;
export const loyaltyDiscountTypeSchema = z.enum(["percent", "fixed"]);
export const logoUrlSchema = z
  .string()
  .trim()
  .url("Logo URL must be a full https:// address")
  .max(500)
  .refine((value) => /^https?:\/\//i.test(value), "Logo URL must start with https://");

export const receiptVisibilitySchema = z.object({
  showTin: z.boolean().default(true),
  showPhone: z.boolean().default(true),
  showAddress: z.boolean().default(true),
  showTaxBreakdown: z.boolean().default(true),
});

export const tenantFlagsSchema = z.object({
  maxBranches: z.number().int().min(1),
  maxUsers: z.number().int().min(1),
  historyDays: z.number().int().min(1),
  receiptBranding: z.boolean(),
  loyaltyDiscounts: z.boolean(),
  advancedExports: z.boolean(),
});

export const tenantSchema = z.object({
  id: uuidSchema,
  name: z.string().trim().min(2).max(120),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(3)
    .max(80)
    .regex(
      /^[a-z0-9-]+$/,
      "Slug can only contain lowercase letters, numbers, and hyphens",
    ),
  status: tenantStatusSchema,
  planName: z.string().trim().min(1).max(50), // needs to be pilot ,
  kind: tenantKindSchema.default("grocery"),
  logoUrl: logoUrlSchema.nullable().optional(),
  isPartner: z.boolean().default(false),
  acceptsOnlineOrders: z.boolean().default(false),
  ...tenantFlagsSchema.shape,
  loyaltyMinScore: z.number().int().min(1).default(5),
  loyaltyMinBasketRwf: rwfIntSchema.default(10000),
  loyaltyDiscountType: loyaltyDiscountTypeSchema.default("percent"),
  loyaltyDiscountValue: z.number().int().min(1).default(5),
  receiptLogoUrl: z.string().url().nullable().optional(),
  receiptHeader: z.string().max(500).nullable().optional(),
  receiptFooter: z.string().max(500).nullable().optional(),
  businessPhone: z.string().max(40).nullable().optional(),
  businessAddress: z.string().max(300).nullable().optional(),
  businessTin: z.string().max(40).nullable().optional(),
  receiptVisibility: receiptVisibilitySchema,
});

// Owner-editable receipt & loyalty settings (flags/status are CLI-only per Rule 11)
export const updateTenantSettingsSchema = z
  .object({
    name: z.string().trim().min(2, "Business name is required").max(120).optional(),
    kind: tenantKindSchema.optional(),
    logoUrl: logoUrlSchema.nullable().optional(),
    loyaltyMinScore: z.number().int().min(1).optional(),
    loyaltyMinBasketRwf: rwfIntSchema.optional(),
    loyaltyDiscountType: loyaltyDiscountTypeSchema.optional(),
    loyaltyDiscountValue: z.number().int().min(1).optional(),
    receiptLogoUrl: z.string().url().nullable().optional(),
    receiptHeader: z.string().max(500).nullable().optional(),
    receiptFooter: z.string().max(500).nullable().optional(),
    businessPhone: z.string().max(40).nullable().optional(),
    businessAddress: z.string().max(300).nullable().optional(),
    businessTin: z.string().max(40).nullable().optional(),
    receiptVisibility: receiptVisibilitySchema.partial().optional(),
    // Public directory: show the shop and its catalogue on the NtangoPOS site.
    isPartner: z.boolean().optional(),
    acceptsOnlineOrders: z.boolean().optional(),
  })
  .refine(
    (data) =>
      !(
        data.loyaltyDiscountType === "percent" &&
        (data.loyaltyDiscountValue ?? 0) > 100
      ),
    {
      message: "Percentage loyalty discount cannot exceed 100%",
      path: ["loyaltyDiscountValue"],
    },
  );

export type TenantInput = z.infer<typeof tenantSchema>;
export type UpdateTenantSettingsInput = z.infer<
  typeof updateTenantSettingsSchema
>;
