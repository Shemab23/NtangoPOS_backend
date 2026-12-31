import { Router } from "express";
import { getEnv } from "../config/env.js";
import { getDb } from "../db/client.js";
import {
  ownerLoginSchema,
  changeOwnerPasswordSchema,
  cashierPinLoginSchema,
  staffPinLoginSchema,
} from "../config/schemas/index.js";
import { validate, type TypedRequest } from "../middleware/validate.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { signAuthToken } from "../lib/token.js";
import { registerRoute } from "../lib/openapi.js";
import { userService } from "../services/user.service.js";

const router = Router();

// Sliding-window PIN attempt limiter to prevent brute-forcing 4-6 digit PINs.
const PIN_WINDOW_MS = 15 * 60 * 1000;
const PIN_MAX_ATTEMPTS = 5;
const pinAttempts = new Map<string, { count: number; resetAt: number }>();

export function clearPinRateLimitForTests(): void {
  pinAttempts.clear();
}

function pinAttemptKey(
  tenantSlug: string,
  branchId: string,
  userId: string,
): string {
  return `${tenantSlug.trim().toLowerCase()}:${branchId}:${userId}`;
}

function checkPinRateLimit(key: string, now = Date.now()): number | null {
  const entry = pinAttempts.get(key);
  if (!entry) return null;
  if (now >= entry.resetAt) {
    pinAttempts.delete(key);
    return null;
  }
  if (entry.count >= PIN_MAX_ATTEMPTS) {
    return Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
  }
  return null;
}

function recordFailedPinAttempt(key: string, now = Date.now()): void {
  const existing = pinAttempts.get(key);
  if (!existing || now >= existing.resetAt) {
    pinAttempts.set(key, { count: 1, resetAt: now + PIN_WINDOW_MS });
    return;
  }
  existing.count += 1;
}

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
        tenant: result.tenant,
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
      tenantSlug: {
        type: "string",
        description:
          "Optional business picked on the login screen; must match the owner's business",
      },
    },
  },
  responses: {
    "200": { description: "Authenticated owner token, profile and business" },
    "401": { description: "Invalid email or password" },
    "403": { description: "Business is not active" },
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
    const body = req.validated!.body;
    const attemptKey = pinAttemptKey(
      body.tenantSlug,
      body.branchId,
      body.userId,
    );
    const retryAfterSec = checkPinRateLimit(attemptKey);
    if (retryAfterSec !== null) {
      res.setHeader("Retry-After", String(retryAfterSec));
      res.status(429).json({
        error: {
          code: "TOO_MANY_ATTEMPTS",
          message:
            "Too many failed PIN attempts. Wait 15 minutes or ask your manager to reset your PIN.",
        },
      });
      return;
    }

    try {
      const db = getDb();
      const result = await userService.loginCashierPin(db, body);
      pinAttempts.delete(attemptKey);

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
      recordFailedPinAttempt(attemptKey);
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
    "429": { description: "Too many failed PIN attempts" },
  },
});

// --- POST /api/auth/staff/login ---
// Staff sign in from the business picker with only the exact PIN the owner
// gave them. Rate-limited per business so 4-6 digit PINs cannot be brute-forced.
router.post(
  "/staff/login",
  validate({ body: staffPinLoginSchema }),
  async (req: TypedRequest<typeof staffPinLoginSchema>, res, next) => {
    const body = req.validated!.body;
    const attemptKey = `${body.tenantSlug}:staff`;
    const retryAfterSec = checkPinRateLimit(attemptKey);
    if (retryAfterSec !== null) {
      res.setHeader("Retry-After", String(retryAfterSec));
      res.status(429).json({
        error: {
          code: "TOO_MANY_ATTEMPTS",
          message:
            "Too many failed PIN attempts. Wait 15 minutes or ask your owner to reset your PIN.",
        },
      });
      return;
    }

    try {
      const db = getDb();
      const result = await db.transaction((tx) =>
        userService.loginStaffPin(tx, body),
      );
      pinAttempts.delete(attemptKey);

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
      recordFailedPinAttempt(attemptKey);
      next(err);
    }
  },
);

registerRoute({
  method: "post",
  path: "/api/auth/staff/login",
  tag: "Auth",
  summary:
    "Staff PIN sign-in for the selected business (only the PIN the owner gave them)",
  requiresAuth: false,
  requestBodySchema: {
    type: "object",
    required: ["tenantSlug", "pin"],
    properties: {
      tenantSlug: { type: "string" },
      pin: { type: "string", pattern: "^\\d{4,6}$" },
    },
  },
  responses: {
    "200": { description: "Authenticated staff session scoped to their branch" },
    "401": { description: "PIN did not match anyone at this business" },
    "403": { description: "Branch is closed or unavailable" },
    "429": { description: "Too many failed PIN attempts" },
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
