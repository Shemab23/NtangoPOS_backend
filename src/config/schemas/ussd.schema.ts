import { z } from "zod";

export const ussdRecipientTypeSchema = z.enum(["merchant_code", "phone_number"]);

// Rule 7: USSD channels are data, not code; templates use {code}/{phone}/{amount}
export const createUssdChannelSchema = z
  .object({
    label: z.string().trim().min(2, "Channel label is required").max(80),
    recipientType: ussdRecipientTypeSchema,
    recipientValue: z
      .string()
      .trim()
      .min(3)
      .max(60)
      .regex(/^[0-9+]+$/, "Recipient code/phone must contain only digits or +"),
    accountName: z
      .string()
      .trim()
      .min(2, "Recipient account name is required for cashier verification")
      .max(120),
    ussdTemplate: z
      .string()
      .trim()
      .min(5)
      .max(160)
      .refine(
        (tpl) => tpl.includes("{amount}") && (tpl.includes("{code}") || tpl.includes("{phone}")),
        "Template must contain {amount} and either {code} or {phone}"
      ),
    isActive: z.boolean().default(true),
  })
  .refine(
    (d) =>
      (d.recipientType === "merchant_code" && d.ussdTemplate.includes("{code}")) ||
      (d.recipientType === "phone_number" && d.ussdTemplate.includes("{phone}")),
    {
      message: "Template placeholder must match recipientType ({code} or {phone})",
      path: ["ussdTemplate"],
    }
  );

export const updateUssdChannelSchema = z.object({
  label: z.string().trim().min(2).max(80).optional(),
  recipientType: ussdRecipientTypeSchema.optional(),
  recipientValue: z.string().trim().min(3).max(60).regex(/^[0-9+]+$/).optional(),
  accountName: z.string().trim().min(2).max(120).optional(),
  ussdTemplate: z.string().trim().min(5).max(160).optional(),
  isActive: z.boolean().optional(),
});

export type CreateUssdChannelInput = z.infer<typeof createUssdChannelSchema>;
export type UpdateUssdChannelInput = z.infer<typeof updateUssdChannelSchema>;
