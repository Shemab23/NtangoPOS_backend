import { Router } from "express";
import { z } from "zod";
import { getDb } from "../db/client.js";
import {
  createPaymentIntentSchema,
  uuidSchema,
} from "../config/schemas/index.js";
import { validate, type TypedRequest } from "../middleware/validate.js";
import { requireAuth, requireBranchScope } from "../middleware/auth.js";
import { registerRoute } from "../lib/openapi.js";
import { paymentService } from "../services/payment.service.js";

const router = Router();
const idParamSchema = z.object({ id: uuidSchema });
const confirmBodySchema = z.object({
  payerName: z.string().trim().min(2).max(140),
  saleId: uuidSchema.optional(),
});
const cancelBodySchema = z.object({
  reason: z.string().trim().min(3).max(300),
});
const emptySchema = z.unknown();

// --- POST /api/payments/intents ---
router.post(
  "/intents",
  requireAuth(),
  validate({ body: createPaymentIntentSchema }),
  requireBranchScope(
    (req) => (req.validated?.body as { branchId?: string })?.branchId,
  ),
  async (req: TypedRequest<typeof createPaymentIntentSchema>, res, next) => {
    try {
      const db = getDb();
      const result = await db.transaction((tx) =>
        paymentService.createIntent(
          tx,
          req.auth!.tenantId,
          req.validated!.body,
        ),
      );
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "post",
  path: "/api/payments/intents",
  tag: "Payments",
  summary: "Create or replay an idempotent USSD payment intent with QR payload",
  requestBodySchema: {
    type: "object",
    required: [
      "id",
      "branchId",
      "ussdChannelId",
      "amountRwf",
      "deviceCreatedAt",
    ],
    properties: {
      id: { type: "string", format: "uuid" },
      branchId: { type: "string", format: "uuid" },
      ussdChannelId: { type: "string", format: "uuid" },
      amountRwf: { type: "integer" },
      deviceCreatedAt: { type: "string", format: "date-time" },
    },
  },
  responses: { "201": { description: "Payment intent and tel: QR payload" } },
});

// --- POST /api/payments/intents/:id/confirm ---
router.post(
  "/intents/:id/confirm",
  requireAuth(),
  validate({ params: idParamSchema, body: confirmBodySchema }),
  async (
    req: TypedRequest<
      typeof confirmBodySchema,
      typeof emptySchema,
      typeof idParamSchema
    >,
    res,
    next,
  ) => {
    try {
      const db = getDb();
      const confirmed = await db.transaction((tx) =>
        paymentService.confirmIntent(tx, req.auth!.tenantId, req.auth!.userId, {
          intentId: req.validated!.params.id,
          payerName: req.validated!.body.payerName,
          saleId: req.validated!.body.saleId,
        }),
      );
      res.json({ intent: confirmed });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "post",
  path: "/api/payments/intents/{id}/confirm",
  tag: "Payments",
  summary:
    "Human-confirm a pending USSD payment intent (requires payerName; fails if cancelled)",
  pathParams: [{ name: "id", description: "Payment Intent UUID" }],
  requestBodySchema: {
    type: "object",
    required: ["payerName"],
    properties: {
      payerName: { type: "string" },
      saleId: { type: "string", format: "uuid" },
    },
  },
  responses: {
    "200": { description: "Payment confirmed" },
    "409": { description: "Cancelled payment intents can never be confirmed" },
  },
});

// --- POST /api/payments/intents/:id/cancel ---
router.post(
  "/intents/:id/cancel",
  requireAuth(),
  validate({ params: idParamSchema, body: cancelBodySchema }),
  async (
    req: TypedRequest<
      typeof cancelBodySchema,
      typeof emptySchema,
      typeof idParamSchema
    >,
    res,
    next,
  ) => {
    try {
      const db = getDb();
      const cancelled = await db.transaction((tx) =>
        paymentService.cancelIntent(tx, req.auth!.tenantId, req.auth!.userId, {
          intentId: req.validated!.params.id,
          reason: req.validated!.body.reason,
        }),
      );
      res.json({ intent: cancelled });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "post",
  path: "/api/payments/intents/{id}/cancel",
  tag: "Payments",
  summary: "Permanently cancel and audit-log a pending USSD payment intent",
  pathParams: [{ name: "id", description: "Payment Intent UUID" }],
  requestBodySchema: {
    type: "object",
    required: ["reason"],
    properties: { reason: { type: "string" } },
  },
  responses: {
    "200": { description: "Payment intent permanently cancelled" },
    "409": { description: "Confirmed intent cannot be cancelled" },
  },
});

export default router;
