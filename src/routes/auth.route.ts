import { Router } from "express";
import { getEnv } from "../config/env.js";
import { getDb } from "../db/client.js";
import {
  ownerLoginSchema,
  changeOwnerPasswordSchema,
  cashierPinLoginSchema,
} from "../config/schemas/index.js";
import { validate, type TypedRequest } from "../middleware/validate.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { signAuthToken } from "../lib/token.js";
import { registerRoute } from "../lib/openapi.js";
import { userService } from "../services/user.service.js";

const router = Router();

// --- POST /api/auth/owner/login ---
router.post(
  "/owner/login",
  validate({ body: ownerLoginSchema }),
  async (req: TypedRequest<typeof ownerLoginSchema>, res, next) => {
    try {
      const db = getDb();
      const result = await db.transaction((tx) =>
        userService.loginOwner(tx, req.validated!.body),
      );

      const token = signAuthToken(
        {
          tenantId: result.user.tenantId,
          userId: result.user.id,
          role: "owner",
          branchId: null,
          mustChangePassword: result.mustChangePassword,
        },
        getEnv().AUTH_SECRET,
      );

      res.json({
        token,
        mustChangePassword: result.mustChangePassword,
        user: result.user,
      });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "post",
  path: "/api/auth/owner/login",
  tag: "Auth",
  summary: "Owner email & password login",
  description:
    "Authenticates a tenant owner. If mustChangePassword is true, the returned token can only call /api/auth/owner/change-password.",
  requiresAuth: false,
  requestBodySchema: {
    type: "object",
    required: ["email", "password"],
    properties: {
      email: { type: "string", format: "email" },
      password: { type: "string" },
    },
  },
  responses: {
    "200": { description: "Authenticated owner token and profile" },
    "401": { description: "Invalid email or password" },
  },
});

// --- POST /api/auth/owner/change-password ---
router.post(
  "/owner/change-password",
  requireAuth({ allowPasswordChangeOnly: true }),
  requireRole("owner"),
  validate({ body: changeOwnerPasswordSchema }),
  async (req: TypedRequest<typeof changeOwnerPasswordSchema>, res, next) => {
    try {
      const db = getDb();
      const updated = await db.transaction((tx) =>
        userService.changeOwnerPassword(
          tx,
          req.auth!.tenantId,
          req.auth!.userId,
          req.validated!.body,
        ),
      );

      const token = signAuthToken(
        {
          tenantId: updated.tenantId,
          userId: updated.id,
          role: "owner",
          branchId: null,
          mustChangePassword: false,
        },
        getEnv().AUTH_SECRET,
      );

      res.json({ token, user: updated });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "post",
  path: "/api/auth/owner/change-password",
  tag: "Auth",
  summary: "Change owner password (clears forced first-login flag)",
  requestBodySchema: {
    type: "object",
    required: ["currentPassword", "newPassword"],
    properties: {
      currentPassword: { type: "string" },
      newPassword: { type: "string", minLength: 10 },
    },
  },
  responses: {
    "200": {
      description: "Password updated and fresh unrestricted token issued",
    },
    "401": { description: "Current password incorrect" },
  },
});

// --- POST /api/auth/cashier/login ---
router.post(
  "/cashier/login",
  validate({ body: cashierPinLoginSchema }),
  async (req: TypedRequest<typeof cashierPinLoginSchema>, res, next) => {
    try {
      const db = getDb();
      const result = await userService.loginCashierPin(db, req.validated!.body);

      const token = signAuthToken(
        {
          tenantId: result.tenant.id,
          userId: result.user.id,
          role: "cashier",
          branchId: result.branch.id,
        },
        getEnv().AUTH_SECRET,
      );

      res.json({
        token,
        user: result.user,
        branch: result.branch,
        tenant: result.tenant,
      });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "post",
  path: "/api/auth/cashier/login",
  tag: "Auth",
  summary: "Branch-bound cashier PIN login",
  requiresAuth: false,
  requestBodySchema: {
    type: "object",
    required: ["tenantSlug", "branchId", "userId", "pin"],
    properties: {
      tenantSlug: { type: "string" },
      branchId: { type: "string", format: "uuid" },
      userId: { type: "string", format: "uuid" },
      pin: { type: "string", pattern: "^\\d{4,6}$" },
    },
  },
  responses: {
    "200": { description: "Authenticated cashier session scoped to branch" },
    "401": { description: "Invalid PIN or credentials" },
    "403": { description: "Branch is closed or unavailable" },
  },
});

// --- GET /api/auth/me ---
router.get("/me", requireAuth(), (req, res) => {
  res.json({ auth: req.auth });
});

registerRoute({
  method: "get",
  path: "/api/auth/me",
  tag: "Auth",
  summary: "Inspect current authenticated token claims",
  responses: {
    "200": { description: "Current tenant, user, role, and branch scope" },
  },
});

export default router;
