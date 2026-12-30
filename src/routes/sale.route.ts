import { Router } from "express";
import { z } from "zod";
import { getDb } from "../db/client.js";
import {
  uploadSaleSchema,
  syncOutboxSchema,
  deltaPullQuerySchema,
  exportSalesCsvQuerySchema,
  uuidSchema,
} from "../config/schemas/index.js";
import { validate, type TypedRequest } from "../middleware/validate.js";
import {
  requireAuth,
  requireBranchScope,
  requireRole,
} from "../middleware/auth.js";
import { registerRoute } from "../lib/openapi.js";
import { saleService } from "../services/sale.service.js";

const router = Router();
const summaryQuerySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD"),
  branchId: uuidSchema.optional(),
});
const emptySchema = z.unknown();

// --- POST /api/sales (Rule 2: Never blocked by flags) ---
router.post(
  "/",
  requireAuth(),
  validate({ body: uploadSaleSchema }),
  requireBranchScope(
    (req) => (req.validated?.body as { branchId?: string })?.branchId,
  ),
  async (req: TypedRequest<typeof uploadSaleSchema>, res, next) => {
    try {
      const db = getDb();
      const outcome = await db.transaction((tx) =>
        saleService.processSale(tx, req.auth!.tenantId, req.validated!.body),
      );
      res.status(outcome.deduplicated ? 200 : 201).json(outcome);
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "post",
  path: "/api/sales",
  tag: "Sales & Sync",
  summary: "Record or idempotently replay a sale by device UUID",
  requestBodySchema: {
    type: "object",
    required: [
      "id",
      "branchId",
      "cashierId",
      "receiptNumber",
      "subtotalRwf",
      "taxTotalRwf",
      "totalRwf",
      "paymentMethod",
      "deviceCreatedAt",
      "items",
    ],
    properties: {
      id: { type: "string", format: "uuid" },
      branchId: { type: "string", format: "uuid" },
      cashierId: { type: "string", format: "uuid" },
      receiptNumber: { type: "string" },
      payerName: { type: "string", nullable: true },
      subtotalRwf: { type: "integer" },
      discountRwf: { type: "integer" },
      taxTotalRwf: { type: "integer" },
      totalRwf: { type: "integer" },
      paymentMethod: { type: "string", enum: ["cash", "ussd"] },
      cashReceivedRwf: { type: "integer", nullable: true },
      changeGivenRwf: { type: "integer", nullable: true },
      paymentIntentId: { type: "string", format: "uuid", nullable: true },
      deviceCreatedAt: { type: "string", format: "date-time" },
      items: { type: "array", items: { type: "object" } },
    },
  },
  responses: {
    "200": { description: "Sale already synced (idempotent replay)" },
    "201": {
      description: "Sale recorded with stock movements and loyalty mark",
    },
  },
});

// --- POST /api/sales/sync/outbox ---
router.post(
  "/sync/outbox",
  requireAuth(),
  validate({ body: syncOutboxSchema }),
  async (req: TypedRequest<typeof syncOutboxSchema>, res, next) => {
    try {
      const db = getDb();
      const result = await db.transaction((tx) =>
        saleService.syncOutbox(tx, req.auth!.tenantId, req.validated!.body),
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "post",
  path: "/api/sales/sync/outbox",
  tag: "Sales & Sync",
  summary: "Batch upload offline device outbox sales idempotently",
  requestBodySchema: {
    type: "object",
    required: ["sales"],
    properties: { sales: { type: "array", items: { type: "object" } } },
  },
  responses: { "200": { description: "Outbox batch sync results" } },
});

// --- GET /api/sales/sync/pull ---
router.get(
  "/sync/pull",
  requireAuth(),
  validate({ query: deltaPullQuerySchema }),
  requireBranchScope(
    (req) => (req.validated?.query as { branchId?: string })?.branchId,
  ),
  async (
    req: TypedRequest<typeof emptySchema, typeof deltaPullQuerySchema>,
    res,
    next,
  ) => {
    try {
      const db = getDb();
      const delta = await saleService.pullDeltas(
        db,
        req.auth!.tenantId,
        req.validated!.query,
      );
      res.json(delta);
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "get",
  path: "/api/sales/sync/pull",
  tag: "Sales & Sync",
  summary:
    "Cursor-based delta pull for offline till working set & branch stock levels",
  queryParams: [
    { name: "branchId", required: true, description: "Branch UUID" },
    {
      name: "cursor",
      required: false,
      description: "Last seen integer sync cursor",
    },
  ],
  responses: { "200": { description: "Delta updates and nextCursor" } },
});

// --- GET /api/sales/summary/daily ---
router.get(
  "/summary/daily",
  requireAuth(),
  validate({ query: summaryQuerySchema }),
  async (
    req: TypedRequest<typeof emptySchema, typeof summaryQuerySchema>,
    res,
    next,
  ) => {
    try {
      const db = getDb();
      const { date, branchId } = req.validated!.query;
      const scopedBranchId =
        req.auth!.role === "cashier"
          ? (req.auth!.branchId ?? undefined)
          : branchId;
      const summary = await saleService.getDailySummary(
        db,
        req.auth!.tenantId,
        date,
        scopedBranchId,
      );
      res.json({ summary });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "get",
  path: "/api/sales/summary/daily",
  tag: "Reports & Exports",
  summary: "Daily sales summary grouped by payment type and cashier",
  queryParams: [
    { name: "date", required: true, description: "YYYY-MM-DD" },
    { name: "branchId", required: false, description: "Optional Branch UUID" },
  ],
  responses: { "200": { description: "Daily sales summary" } },
});

// --- GET /api/sales/export.csv (Rule 2: Basic export always works) ---
router.get(
  "/export.csv",
  requireAuth(),
  requireRole("owner"),
  validate({ query: exportSalesCsvQuerySchema }),
  async (
    req: TypedRequest<typeof emptySchema, typeof exportSalesCsvQuerySchema>,
    res,
    next,
  ) => {
    try {
      const db = getDb();
      const csv = await db.transaction((tx) =>
        saleService.exportFilteredSalesCsv(
          tx,
          req.auth!.tenantId,
          req.auth!.userId,
          req.validated!.query,
        ),
      );
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        'attachment; filename="ntangopos-sales.csv"',
      );
      res.send(csv);
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "get",
  path: "/api/sales/export.csv",
  tag: "Reports & Exports",
  summary:
    "Owner-only filtered CSV export built from joined sale, branch, cashier, and product tables",
  queryParams: [
    { name: "from", required: false },
    { name: "to", required: false },
    { name: "branchId", required: false },
    { name: "cashierId", required: false },
    { name: "paymentMethod", required: false },
    { name: "productId", required: false },
    { name: "categoryId", required: false },
    { name: "customerId", required: false },
    { name: "saleId", required: false },
  ],
  responses: { "200": { description: "CSV file download" } },
});

export default router;
