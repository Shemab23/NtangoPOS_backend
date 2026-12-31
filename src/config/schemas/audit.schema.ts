import { z } from "zod";
import { uuidSchema } from "./shared";
import { paymentMethodSchema } from "./sale.schema";

export const auditActionSchema = z.enum([
  "auth.owner_login",
  "auth.password_changed",
  "auth.cashier_pin_reset",
  "branch.created",
  "branch.closed",
  "stock.restocked",
  "stock.adjusted",
  "payment.confirmed",
  "payment.cancelled",
  "settings.updated",
  "export.generated",
  "user.deleted",
  "branch.deleted",
  "product.deleted",
  "category.deleted",
  "tax_group.deleted",
  "channel.deleted",
  "contact.report_received",
]);

// Owner-only filtered CSV export query
export const exportSalesCsvQuerySchema = z.object({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  branchId: uuidSchema.optional(),
  cashierId: uuidSchema.optional(),
  paymentMethod: paymentMethodSchema.optional(),
  productId: uuidSchema.optional(),
  categoryId: uuidSchema.optional(),
  customerId: uuidSchema.optional(),
  saleId: uuidSchema.optional(),
});

export type AuditAction = z.infer<typeof auditActionSchema>;
export type ExportSalesCsvQuery = z.infer<typeof exportSalesCsvQuerySchema>;
