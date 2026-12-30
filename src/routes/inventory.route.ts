import { Router } from "express";
import { z } from "zod";
import { getDb } from "../db/client.js";
import {
  inventoryQuerySchema,
  restockInventorySchema,
  adjustInventorySchema,
  uuidSchema,
} from "../config/schemas/index.js";
import { validate, type TypedRequest } from "../middleware/validate.js";
import {
  requireAuth,
  requireBranchScope,
  requireRole,
} from "../middleware/auth.js";
import { registerRoute } from "../lib/openapi.js";
import { inventoryService } from "../services/inventory.service.js";

const router = Router();
const historyQuerySchema = z.object({ branchId: uuidSchema });
const emptySchema = z.unknown();

// --- GET /api/inventory/levels ---
router.get(
  "/levels",
  requireAuth(),
  validate({ query: inventoryQuerySchema }),
  requireBranchScope(
    (req) => (req.validated?.query as { branchId?: string })?.branchId,
  ),
  async (
    req: TypedRequest<typeof emptySchema, typeof inventoryQuerySchema>,
    res,
    next,
  ) => {
    try {
      const db = getDb();
      const { branchId, lowStockOnly } = req.validated!.query;
      const levels = await inventoryService.getBranchStockLevels(
        db,
        req.auth!.tenantId,
        branchId,
        lowStockOnly,
      );
      res.json({ branchId, levels });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "get",
  path: "/api/inventory/levels",
  tag: "Inventory",
  summary: "Derived per-branch stock levels and low-stock flags",
  queryParams: [
    { name: "branchId", required: true, description: "Branch UUID" },
    {
      name: "lowStockOnly",
      required: false,
      description: "Filter to low-stock items only",
    },
  ],
  responses: { "200": { description: "Derived branch stock levels" } },
});

// --- POST /api/inventory/restock ---
router.post(
  "/restock",
  requireAuth(),
  requireRole("owner"),
  validate({ body: restockInventorySchema }),
  async (req: TypedRequest<typeof restockInventorySchema>, res, next) => {
    try {
      const db = getDb();
      const movement = await db.transaction((tx) =>
        inventoryService.restock(
          tx,
          req.auth!.tenantId,
          req.auth!.userId,
          req.validated!.body,
        ),
      );
      res.status(201).json({ movement });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "post",
  path: "/api/inventory/restock",
  tag: "Inventory",
  summary: "Record incoming stock restock movement with required reason",
  requestBodySchema: {
    type: "object",
    required: ["branchId", "productId", "quantity", "reason"],
    properties: {
      branchId: { type: "string", format: "uuid" },
      productId: { type: "string", format: "uuid" },
      quantity: { type: "number" },
      reason: { type: "string" },
    },
  },
  responses: { "201": { description: "Stock movement recorded" } },
});

// --- POST /api/inventory/adjust ---
router.post(
  "/adjust",
  requireAuth(),
  requireRole("owner"),
  validate({ body: adjustInventorySchema }),
  async (req: TypedRequest<typeof adjustInventorySchema>, res, next) => {
    try {
      const db = getDb();
      const movement = await db.transaction((tx) =>
        inventoryService.adjust(
          tx,
          req.auth!.tenantId,
          req.auth!.userId,
          req.validated!.body,
        ),
      );
      res.status(201).json({ movement });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "post",
  path: "/api/inventory/adjust",
  tag: "Inventory",
  summary: "Record signed stock adjustment (+ or -) with required reason",
  requestBodySchema: {
    type: "object",
    required: ["branchId", "productId", "quantityDelta", "reason"],
    properties: {
      branchId: { type: "string", format: "uuid" },
      productId: { type: "string", format: "uuid" },
      quantityDelta: { type: "number" },
      reason: { type: "string" },
    },
  },
  responses: { "201": { description: "Adjustment movement recorded" } },
});

// --- GET /api/inventory/movements ---
router.get(
  "/movements",
  requireAuth(),
  validate({ query: historyQuerySchema }),
  requireBranchScope(
    (req) => (req.validated?.query as { branchId?: string })?.branchId,
  ),
  async (
    req: TypedRequest<typeof emptySchema, typeof historyQuerySchema>,
    res,
    next,
  ) => {
    try {
      const db = getDb();
      const movements = await inventoryService.listMovementHistory(
        db,
        req.auth!.tenantId,
        req.validated!.query.branchId,
      );
      res.json({ movements });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "get",
  path: "/api/inventory/movements",
  tag: "Inventory",
  summary: "List full append-only stock movement history for a branch",
  queryParams: [
    { name: "branchId", required: true, description: "Branch UUID" },
  ],
  responses: { "200": { description: "Stock movement audit trail" } },
});

export default router;
