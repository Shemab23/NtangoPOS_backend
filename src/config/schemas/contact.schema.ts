import { z } from "zod";

export const contactReportCategorySchema = z.enum([
  "bug",
  "client_incident",
  "setup",
  "other",
]);

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => (value && value.length > 0 ? value : undefined));

export const createContactReportSchema = z.object({
  category: contactReportCategorySchema.default("other"),
  name: optionalText(120),
  email: z
    .string()
    .trim()
    .max(160)
    .optional()
    .transform((value) => (value && value.length > 0 ? value : undefined))
    .pipe(z.email("Enter a valid email address").optional()),
  phone: optionalText(40),
  shopName: optionalText(120),
  tenantSlug: optionalText(80),
  pagePath: optionalText(200),
  message: z
    .string()
    .trim()
    .min(5, "Tell us what happened in a few words")
    .max(4000, "Keep the report under 4000 characters"),
});

export type CreateContactReportInput = z.infer<
  typeof createContactReportSchema
>;
