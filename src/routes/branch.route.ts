import { Router } from "express";
import { z } from "zod";
import { getDb } from "../db/client.js";
import {
  createBranchSchema,
  updateBranchSchema,
  uuidSchema,
} from "../config/schemas/index.js";
import { validate, type TypedRequest } from "../middleware/validate.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { registerRoute } from "../lib/openapi.js";
import { branchService } from "../services/branch.service.js";
import { deletionService } from "../services/deletion.service.js";

const router = Router();
const branchIdParamSchema = z.object({ id: uuidSchema });
const closeBranchBodySchema = z.object({ confirmClose: z.literal(true) });
const emptySchema = z.unknown();

// --- GET /api/branches ---
router.get("/", requireAuth(), async (req, res, next) => {
  try {
    const db = getDb();
    const list = await branchService.list(db, req.auth!.tenantId);
    res.json({ branches: list });
  } catch (err) {
    next(err);
  }
});

registerRoute({
  method: "get",
  path: "/api/branches",
  tag: "Branches",
  summary: "List all active and closed branches for the signed-in tenant",
  responses: {
    "200": { description: "Tenant branches" },
  },
});

// --- POST /api/branches ---
router.post(
  "/",
  requireAuth(),
  requireRole("owner"),
  validate({ body: createBranchSchema }),
  async (req: TypedRequest<typeof createBranchSchema>, res, next) => {
    try {
      const db = getDb();
      const created = await db.transaction((tx) =>
        branchService.create(
          tx,
          req.auth!.tenantId,
          req.auth!.userId,
          req.validated!.body,
        ),
      );
      res.status(201).json({ branch: created });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "post",
  path: "/api/branches",
  tag: "Branches",
  summary: "Create a new active branch (enforces maxBranches plan limit)",
  requestBodySchema: {
    type: "object",
    required: ["name"],
    properties: {
      name: { type: "string" },
      location: { type: "string" },
    },
  },
  responses: {
    "201": { description: "Branch created" },
    "403": { description: "Branch plan limit reached" },
  },
});

// --- PATCH /api/branches/:id ---
router.patch(
  "/:id",
  requireAuth(),
  requireRole("owner"),
  validate({ params: branchIdParamSchema, body: updateBranchSchema }),
  async (
    req: TypedRequest<
      typeof updateBranchSchema,
      typeof emptySchema,
      typeof branchIdParamSchema
    >,
    res,
    next,
  ) => {
    try {
      const db = getDb();
      const updated = await db.transaction((tx) =>
        branchService.update(
          tx,
          req.auth!.tenantId,
          req.validated!.params.id,
          req.validated!.body,
        ),
      );
      res.json({ branch: updated });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "patch",
  path: "/api/branches/{id}",
  tag: "Branches",
  summary: "Update branch name or location (fails if branch is closed)",
  pathParams: [{ name: "id", description: "Branch UUID" }],
  requestBodySchema: {
    type: "object",
    properties: {
      name: { type: "string" },
      location: { type: "string" },
    },
  },
  responses: {
    "200": { description: "Branch updated" },
    "403": { description: "Branch is closed and read-only" },
  },
});

// --- POST /api/branches/:id/close (Soft Delete) ---
router.post(
  "/:id/close",
  requireAuth(),
  requireRole("owner"),
  validate({ params: branchIdParamSchema, body: closeBranchBodySchema }),
  async (
    req: TypedRequest<
      typeof closeBranchBodySchema,
      typeof emptySchema,
      typeof branchIdParamSchema
    >,
    res,
    next,
  ) => {
    try {
      const db = getDb();
      const closed = await db.transaction((tx) =>
        branchService.close(tx, req.auth!.tenantId, req.auth!.userId, {
          branchId: req.validated!.params.id,
          confirmClose: req.validated!.body.confirmClose,
        }),
      );
      res.json({ branch: closed });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "post",
  path: "/api/branches/{id}/close",
  tag: "Branches",
  summary:
    "Soft-delete (permanently close) a branch so it remains read-only in history",
  pathParams: [{ name: "id", description: "Branch UUID" }],
  requestBodySchema: {
    type: "object",
    required: ["confirmClose"],
    properties: { confirmClose: { type: "boolean", enum: [true] } },
  },
  responses: {
    "200": { description: "Branch closed and locked read-only" },
    "403": { description: "Branch already closed" },
  },
});

// --- DELETE /api/branches/:id (Guarded Hard Delete) ---
router.delete(
  "/:id",
  requireAuth(),
  requireRole("owner"),
  validate({ params: branchIdParamSchema }),
  async (
    req: TypedRequest<
      typeof emptySchema,
      typeof emptySchema,
      typeof branchIdParamSchema
    >,
    res,
    next,
  ) => {
    try {
      const db = getDb();
      const result = await db.transaction((tx) =>
        deletionService.deleteBranch(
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
  path: "/api/branches/{id}",
  tag: "Branches",
  summary:
    "Permanently delete an unused branch (no sales, payments, stock movements or staff, and not the last active branch); otherwise close it",
  pathParams: [{ name: "id", description: "Branch UUID" }],
  responses: {
    "200": { description: "Branch permanently deleted" },
    "409": { description: "HARD_DELETE_BLOCKED or LAST_BRANCH" },
  },
});

export default router;
