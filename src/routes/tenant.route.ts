import { Router } from "express";
import { getDb } from "../db/client.js";
import { updateTenantSettingsSchema } from "../config/schemas/index.js";
import { validate, type TypedRequest } from "../middleware/validate.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { registerRoute } from "../lib/openapi.js";
import { tenantService } from "../services/tenant.service.js";
import { flagService } from "../services/flag.service.js";
import { auditService } from "../services/audit.service.js";

const router = Router();

// --- GET /api/tenant ---
router.get("/", requireAuth(), async (req, res, next) => {
  try {
    const db = getDb();
    const tenant = await tenantService.getById(db, req.auth!.tenantId);
    res.json({ tenant });
  } catch (err) {
    next(err);
  }
});

registerRoute({
  method: "get",
  path: "/api/tenant",
  tag: "Tenant",
  summary:
    "Get signed-in tenant profile, flags, receipt settings, and loyalty rules",
  responses: { "200": { description: "Tenant configuration" } },
});

// --- GET /api/tenant/flags ---
router.get("/flags", requireAuth(), async (req, res, next) => {
  try {
    const db = getDb();
    const flags = await flagService.getTenantFlags(db, req.auth!.tenantId);
    res.json({ flags });
  } catch (err) {
    next(err);
  }
});

registerRoute({
  method: "get",
  path: "/api/tenant/flags",
  tag: "Tenant",
  summary: "Check current plan limits and feature flags",
  responses: { "200": { description: "Active plan flags" } },
});

// --- PATCH /api/tenant/settings ---
router.patch(
  "/settings",
  requireAuth(),
  requireRole("owner"),
  validate({ body: updateTenantSettingsSchema }),
  async (req: TypedRequest<typeof updateTenantSettingsSchema>, res, next) => {
    try {
      const db = getDb();
      const updated = await db.transaction((tx) =>
        tenantService.updateSettings(
          tx,
          req.auth!.tenantId,
          req.auth!.userId,
          req.validated!.body,
        ),
      );
      res.json({ tenant: updated });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "patch",
  path: "/api/tenant/settings",
  tag: "Tenant",
  summary:
    "Update business name/kind/logo, contact details, receipt header/footer/TIN/visibility or loyalty discount rules (owner only)",
  requestBodySchema: {
    type: "object",
    properties: {
      name: { type: "string" },
      kind: {
        type: "string",
        enum: [
          "grocery",
          "pharmacy",
          "restaurant",
          "boutique",
          "electronics",
          "cosmetics",
          "stationery",
          "hardware",
          "other",
        ],
      },
      logoUrl: { type: "string", nullable: true },
      loyaltyMinScore: { type: "integer" },
      loyaltyMinBasketRwf: { type: "integer" },
      loyaltyDiscountType: { type: "string", enum: ["percent", "fixed"] },
      loyaltyDiscountValue: { type: "integer" },
      receiptLogoUrl: { type: "string", nullable: true },
      receiptHeader: { type: "string", nullable: true },
      receiptFooter: { type: "string", nullable: true },
      businessPhone: { type: "string", nullable: true },
      businessAddress: { type: "string", nullable: true },
      businessTin: { type: "string", nullable: true },
    },
  },
  responses: {
    "200": { description: "Tenant settings updated" },
    "403": {
      description: "Receipt branding flag disabled or insufficient role",
    },
  },
});

// --- GET /api/tenant/audit-logs ---
router.get(
  "/audit-logs",
  requireAuth(),
  requireRole("owner"),
  async (req, res, next) => {
    try {
      const db = getDb();
      const logs = await auditService.listRecent(db, req.auth!.tenantId);
      res.json({ logs });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "get",
  path: "/api/tenant/audit-logs",
  tag: "Tenant",
  summary: "List recent sensitive audit log entries for the tenant",
  responses: { "200": { description: "Audit log list" } },
});

export default router;
