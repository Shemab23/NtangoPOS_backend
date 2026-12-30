import type { Request, Response, NextFunction, RequestHandler } from "express";
import { getEnv } from "../config/env.js";
import { getDb } from "../db/client.js";
import { AppError } from "../lib/errors.js";
import { verifyAuthToken, type AuthClaims } from "../lib/token.js";
import { flagService, type FeatureFlagKey } from "../services/flag.service.js";

declare global {
  namespace Express {
    interface Request {
      auth?: AuthClaims;
    }
  }
}

export function requireAuth(options?: {
  allowPasswordChangeOnly?: boolean;
}): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      const header = req.headers.authorization;
      if (!header || !header.startsWith("Bearer ")) {
        throw AppError.unauthorized("Missing Bearer token");
      }

      const token = header.slice(7).trim();
      const claims = verifyAuthToken(token, getEnv().AUTH_SECRET);

      if (claims.mustChangePassword && !options?.allowPasswordChangeOnly) {
        throw AppError.forbidden(
          "PASSWORD_CHANGE_REQUIRED",
          "You must change your temporary password before accessing other endpoints",
        );
      }

      req.auth = claims;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requireRole(
  ...allowedRoles: Array<"owner" | "cashier">
): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(AppError.unauthorized());
      return;
    }
    if (!allowedRoles.includes(req.auth.role)) {
      next(
        AppError.forbidden(
          "INSUFFICIENT_ROLE",
          `This action requires role: ${allowedRoles.join(" or ")}`,
        ),
      );
      return;
    }
    next();
  };
}

export function requireBranchScope(
  getBranchId: (req: Request) => string | undefined,
): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(AppError.unauthorized());
      return;
    }
    if (req.auth.role === "owner") {
      next();
      return;
    }

    const targetBranchId = getBranchId(req);
    if (targetBranchId && req.auth.branchId !== targetBranchId) {
      next(
        AppError.forbidden(
          "BRANCH_SCOPE_MISMATCH",
          "Cashier is not authorized for this branch",
        ),
      );
      return;
    }
    next();
  };
}

export function requireFeature(flag: FeatureFlagKey): RequestHandler {
  return async (
    req: Request,
    _res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.auth) throw AppError.unauthorized();
      const db = getDb();
      await flagService.assertFeatureEnabled(db, req.auth.tenantId, flag);
      next();
    } catch (err) {
      next(err);
    }
  };
}
