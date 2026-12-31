import { Router } from "express";
import { z } from "zod";
import { getDb } from "../db/client.js";
import {
  createUssdChannelSchema,
  updateUssdChannelSchema,
  positiveRwfIntSchema,
  uuidSchema,
} from "../config/schemas/index.js";
import { validate, type TypedRequest } from "../middleware/validate.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { registerRoute } from "../lib/openapi.js";
import { ussdService } from "../services/ussd.service.js";
import { deletionService } from "../services/deletion.service.js";

const router = Router();
const idParamSchema = z.object({ id: uuidSchema });
const previewBodySchema = z.object({ amountRwf: positiveRwfIntSchema });
const emptySchema = z.unknown();

// --- GET /api/ussd-channels ---
router.get("/", requireAuth(), async (req, res, next) => {
  try {
    const db = getDb();
    const activeOnly = req.query.activeOnly === "true";
    const channels = await ussdService.list(db, req.auth!.tenantId, activeOnly);
    res.json({ channels });
  } catch (err) {
    next(err);
  }
});

registerRoute({
  method: "get",
  path: "/api/ussd-channels",
  tag: "USSD Channels",
  summary: "List configured data-driven USSD channels for the tenant",
  queryParams: [{ name: "activeOnly", required: false }],
  responses: { "200": { description: "Tenant USSD channels" } },
});

// --- POST /api/ussd-channels ---
router.post(
  "/",
  requireAuth(),
  requireRole("owner"),
  validate({ body: createUssdChannelSchema }),
  async (req: TypedRequest<typeof createUssdChannelSchema>, res, next) => {
    try {
      const db = getDb();
      const created = await db.transaction((tx) =>
        ussdService.create(tx, req.auth!.tenantId, req.validated!.body),
      );
      res.status(201).json({ channel: created });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "post",
  path: "/api/ussd-channels",
  tag: "USSD Channels",
  summary: "Create a data-driven USSD payment channel template",
  requestBodySchema: {
    type: "object",
    required: [
      "label",
      "recipientType",
      "recipientValue",
      "accountName",
      "ussdTemplate",
    ],
    properties: {
      label: { type: "string" },
      recipientType: {
        type: "string",
        enum: ["merchant_code", "phone_number"],
      },
      recipientValue: { type: "string" },
      accountName: { type: "string" },
      ussdTemplate: { type: "string" },
    },
  },
  responses: { "201": { description: "USSD channel created" } },
});

// --- PATCH /api/ussd-channels/:id ---
router.patch(
  "/:id",
  requireAuth(),
  requireRole("owner"),
  validate({ params: idParamSchema, body: updateUssdChannelSchema }),
  async (
    req: TypedRequest<
      typeof updateUssdChannelSchema,
      typeof emptySchema,
      typeof idParamSchema
    >,
    res,
    next,
  ) => {
    try {
      const db = getDb();
      const updated = await db.transaction((tx) =>
        ussdService.update(
          tx,
          req.auth!.tenantId,
          req.validated!.params.id,
          req.validated!.body,
        ),
      );
      res.json({ channel: updated });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "patch",
  path: "/api/ussd-channels/{id}",
  tag: "USSD Channels",
  summary: "Edit USSD channel template, recipient value, or account name",
  pathParams: [{ name: "id", description: "USSD Channel UUID" }],
  responses: { "200": { description: "USSD channel updated" } },
});

// --- POST /api/ussd-channels/:id/deactivate (Soft Delete) ---
router.post(
  "/:id/deactivate",
  requireAuth(),
  requireRole("owner"),
  validate({ params: idParamSchema }),
  async (
    req: TypedRequest<
      typeof emptySchema,
      typeof emptySchema,
      typeof idParamSchema
    >,
    res,
    next,
  ) => {
    try {
      const db = getDb();
      const updated = await db.transaction((tx) =>
        ussdService.update(tx, req.auth!.tenantId, req.validated!.params.id, {
          isActive: false,
        }),
      );
      res.json({ channel: updated });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "post",
  path: "/api/ussd-channels/{id}/deactivate",
  tag: "USSD Channels",
  summary: "Soft-delete (deactivate) a USSD channel",
  pathParams: [{ name: "id", description: "USSD Channel UUID" }],
  responses: { "200": { description: "USSD channel deactivated" } },
});

// --- POST /api/ussd-channels/:id/preview ---
router.post(
  "/:id/preview",
  requireAuth(),
  validate({ params: idParamSchema, body: previewBodySchema }),
  async (
    req: TypedRequest<
      typeof previewBodySchema,
      typeof emptySchema,
      typeof idParamSchema
    >,
    res,
    next,
  ) => {
    try {
      const db = getDb();
      const preview = await ussdService.buildPreview(
        db,
        req.auth!.tenantId,
        req.validated!.params.id,
        req.validated!.body.amountRwf,
      );
      res.json({ preview });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "post",
  path: "/api/ussd-channels/{id}/preview",
  tag: "USSD Channels",
  summary:
    "Render raw USSD string, account name, and tel: QR payload (# encoded as %23)",
  pathParams: [{ name: "id", description: "USSD Channel UUID" }],
  requestBodySchema: {
    type: "object",
    required: ["amountRwf"],
    properties: { amountRwf: { type: "integer" } },
  },
  responses: { "200": { description: "Rendered USSD string and QR payload" } },
});

// --- DELETE /api/ussd-channels/:id (Guarded Hard Delete) ---
router.delete(
  "/:id",
  requireAuth(),
  requireRole("owner"),
  validate({ params: idParamSchema }),
  async (
    req: TypedRequest<
      typeof emptySchema,
      typeof emptySchema,
      typeof idParamSchema
    >,
    res,
    next,
  ) => {
    try {
      const db = getDb();
      const result = await db.transaction((tx) =>
        deletionService.deleteChannel(
          tx,
          req.auth!.tenantId,
          req.auth!.userId,
          req.validated!.params.id,
        ),
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "delete",
  path: "/api/ussd-channels/{id}",
  tag: "USSD Channels",
  summary:
    "Permanently delete a channel referenced by at most 3 payment records (otherwise deactivate it)",
  pathParams: [{ name: "id", description: "USSD Channel UUID" }],
  responses: {
    "200": { description: "USSD channel permanently deleted" },
    "409": { description: "HARD_DELETE_BLOCKED: deactivate it instead" },
  },
});

export default router;
