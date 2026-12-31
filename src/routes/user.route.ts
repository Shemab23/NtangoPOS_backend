import { Router } from "express";
import { z } from "zod";
import { getDb } from "../db/client.js";
import {
  createCashierSchema,
  cashierPinSchema,
  uuidSchema,
} from "../config/schemas/index.js";
import { validate, type TypedRequest } from "../middleware/validate.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { registerRoute } from "../lib/openapi.js";
import { userService } from "../services/user.service.js";
import { deletionService } from "../services/deletion.service.js";

const router = Router();

const userIdParamSchema = z.object({ id: uuidSchema });
const resetPinBodySchema = z.object({ newPin: cashierPinSchema });
const emptySchema = z.unknown();

// --- GET /api/users ---
router.get("/", requireAuth(), requireRole("owner"), async (req, res, next) => {
  try {
    const db = getDb();
    const list = await userService.listUsers(db, req.auth!.tenantId);
    res.json({ users: list });
  } catch (err) {
    next(err);
  }
});

registerRoute({
  method: "get",
  path: "/api/users",
  tag: "Users",
  summary: "List all users (owner & cashiers) in the signed-in tenant",
  responses: {
    "200": { description: "List of sanitized tenant users" },
  },
});

// --- POST /api/users/cashiers ---
router.post(
  "/cashiers",
  requireAuth(),
  requireRole("owner"),
  validate({ body: createCashierSchema }),
  async (req: TypedRequest<typeof createCashierSchema>, res, next) => {
    try {
      const db = getDb();
      const created = await db.transaction((tx) =>
        userService.createCashier(tx, req.auth!.tenantId, req.validated!.body),
      );
      res.status(201).json({ user: created });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "post",
  path: "/api/users/cashiers",
  tag: "Users",
  summary: "Create a branch-bound cashier with a hashed PIN",
  requestBodySchema: {
    type: "object",
    required: ["branchId", "name", "pin"],
    properties: {
      branchId: { type: "string", format: "uuid" },
      name: { type: "string" },
      pin: { type: "string", pattern: "^\\d{4,6}$" },
    },
  },
  responses: {
    "201": { description: "Cashier created" },
    "403": { description: "User plan limit reached or branch closed" },
  },
});

// --- PATCH /api/users/:id/pin ---
router.patch(
  "/:id/pin",
  requireAuth(),
  requireRole("owner"),
  validate({ params: userIdParamSchema, body: resetPinBodySchema }),
  async (
    req: TypedRequest<
      typeof resetPinBodySchema,
      typeof emptySchema,
      typeof userIdParamSchema
    >,
    res,
    next,
  ) => {
    try {
      const db = getDb();
      const updated = await db.transaction((tx) =>
        userService.resetCashierPin(tx, req.auth!.tenantId, req.auth!.userId, {
          userId: req.validated!.params.id,
          newPin: req.validated!.body.newPin,
        }),
      );
      res.json({ user: updated });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "patch",
  path: "/api/users/{id}/pin",
  tag: "Users",
  summary: "Reset a cashier's PIN (audited)",
  pathParams: [{ name: "id", description: "Cashier UUID" }],
  requestBodySchema: {
    type: "object",
    required: ["newPin"],
    properties: { newPin: { type: "string", pattern: "^\\d{4,6}$" } },
  },
  responses: {
    "200": { description: "Cashier PIN updated" },
    "404": { description: "Cashier not found in tenant" },
  },
});

// --- POST /api/users/:id/deactivate (Soft Delete) ---
router.post(
  "/:id/deactivate",
  requireAuth(),
  requireRole("owner"),
  validate({ params: userIdParamSchema }),
  async (
    req: TypedRequest<
      typeof emptySchema,
      typeof emptySchema,
      typeof userIdParamSchema
    >,
    res,
    next,
  ) => {
    try {
      const db = getDb();
      const updated = await db.transaction((tx) =>
        userService.setCashierActive(tx, req.auth!.tenantId, {
          userId: req.validated!.params.id,
          isActive: false,
        }),
      );
      res.json({ user: updated });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "post",
  path: "/api/users/{id}/deactivate",
  tag: "Users",
  summary:
    "Soft-delete (deactivate) a cashier without breaking historical sales",
  pathParams: [{ name: "id", description: "Cashier UUID" }],
  responses: {
    "200": { description: "Cashier deactivated (isActive = false)" },
    "404": { description: "Cashier not found" },
  },
});

// --- POST /api/users/:id/reactivate ---
router.post(
  "/:id/reactivate",
  requireAuth(),
  requireRole("owner"),
  validate({ params: userIdParamSchema }),
  async (
    req: TypedRequest<
      typeof emptySchema,
      typeof emptySchema,
      typeof userIdParamSchema
    >,
    res,
    next,
  ) => {
    try {
      const db = getDb();
      const updated = await db.transaction((tx) =>
        userService.setCashierActive(tx, req.auth!.tenantId, {
          userId: req.validated!.params.id,
          isActive: true,
        }),
      );
      res.json({ user: updated });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "post",
  path: "/api/users/{id}/reactivate",
  tag: "Users",
  summary: "Reactivate a previously deactivated cashier",
  pathParams: [{ name: "id", description: "Cashier UUID" }],
  responses: {
    "200": { description: "Cashier reactivated (isActive = true)" },
  },
});

// --- DELETE /api/users/:id (Guarded Hard Delete) ---
router.delete(
  "/:id",
  requireAuth(),
  requireRole("owner"),
  validate({ params: userIdParamSchema }),
  async (
    req: TypedRequest<
      typeof emptySchema,
      typeof emptySchema,
      typeof userIdParamSchema
    >,
    res,
    next,
  ) => {
    try {
      const db = getDb();
      const result = await db.transaction((tx) =>
        deletionService.deleteCashier(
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
  path: "/api/users/{id}",
  tag: "Users",
  summary:
    "Permanently delete a cashier only when they have no sales/stock history and at most 3 linked audit/payment rows (otherwise deactivate)",
  pathParams: [{ name: "id", description: "Cashier UUID" }],
  responses: {
    "200": { description: "Cashier permanently deleted" },
    "409": { description: "HARD_DELETE_BLOCKED: use deactivate instead" },
  },
});

export default router;
