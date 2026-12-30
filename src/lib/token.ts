import { createHmac, timingSafeEqual } from "node:crypto";
import { AppError } from "./errors";

export interface AuthClaims {
  tenantId: string;
  userId: string;
  role: "owner" | "cashier";
  branchId: string | null;
  mustChangePassword?: boolean;
  exp: number;
}

function base64UrlEncode(input: string): string {
  return Buffer.from(input, "utf8").toString("base64url");
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, "base64url").toString("utf8");
}

export function signAuthToken(
  payload: Omit<AuthClaims, "exp">,
  secret: string,
  ttlSeconds = 60 * 60 * 12, // 12-hour shift default
): string {
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const claims: AuthClaims = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const body = base64UrlEncode(JSON.stringify(claims));
  const signature = createHmac("sha256", secret)
    .update(`${header}.${body}`)
    .digest("base64url");

  return `${header}.${body}.${signature}`;
}

export function verifyAuthToken(token: string, secret: string): AuthClaims {
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw AppError.unauthorized("Malformed authentication token");
  }

  const [header, body, signature] = parts;
  if (!header || !body || !signature) {
    throw AppError.unauthorized("Malformed authentication token");
  }

  const expectedSig = createHmac("sha256", secret)
    .update(`${header}.${body}`)
    .digest("base64url");

  const sigBuf = Buffer.from(signature, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");

  if (
    sigBuf.length !== expectedBuf.length ||
    !timingSafeEqual(sigBuf, expectedBuf)
  ) {
    throw AppError.unauthorized("Invalid authentication token");
  }

  const claims = JSON.parse(base64UrlDecode(body)) as AuthClaims;
  if (!claims.exp || claims.exp < Math.floor(Date.now() / 1000)) {
    throw AppError.unauthorized("Authentication token expired");
  }

  return claims;
}
