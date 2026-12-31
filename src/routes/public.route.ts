import { Router } from "express";
import { getDb } from "../db/client.js";
import { createContactReportSchema } from "../config/schemas/index.js";
import { validate, type TypedRequest } from "../middleware/validate.js";
import { registerRoute } from "../lib/openapi.js";
import { contactService } from "../services/contact.service.js";
import { partnerService } from "../services/partner.service.js";
import { tenantService } from "../services/tenant.service.js";

// Public, read-only directory + intake endpoints. No auth middleware on
// purpose: these are what the marketing site (/partners, /login, contact form)
// reads and submits.

const router = Router();

function queryText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function queryFlag(value: unknown): boolean {
  return value === "true" || value === "1";
}

// --- GET /api/public/tenants ---
// Business picker for /login. Safe fields only (no owners/emails/TIN).
router.get("/tenants", async (_req, res, next) => {
  try {
    const tenants = await tenantService.listPublicTenants(getDb());
    res.json({ tenants });
  } catch (err) {
    next(err);
  }
});

registerRoute({
  method: "get",
  path: "/api/public/tenants",
  tag: "Public",
  summary:
    "List active businesses for the login picker (logo, name, kind, address, active branches)",
  requiresAuth: false,
  responses: { "200": { description: "Public tenant directory" } },
});

// --- GET /api/public/partners?q=&onlineOnly=&location=&category=&kind=&inStockOnly= ---
router.get("/partners", async (req, res, next) => {
  try {
    const partners = await partnerService.listPublicPartners(getDb(), {
      q: queryText(req.query.q),
      onlineOnly: queryFlag(req.query.onlineOnly),
      location: queryText(req.query.location),
      category: queryText(req.query.category),
      kind: queryText(req.query.kind),
      inStockOnly: queryFlag(req.query.inStockOnly),
    });
    res.json({ partners });
  } catch (err) {
    next(err);
  }
});

registerRoute({
  method: "get",
  path: "/api/public/partners",
  tag: "Public",
  summary:
    "Browse partner shops (opt-in directory). Stack search text, online orders, location, category, shop kind and in-stock filters",
  requiresAuth: false,
  queryParams: [
    { name: "q", description: "Shop name, branch, product name or category" },
    {
      name: "onlineOnly",
      description: "true to list only shops that accept online orders",
    },
    {
      name: "location",
      description: "Branch name/location or shop address contains this text",
    },
    {
      name: "category",
      description: "Shop stocks at least one product in this category",
    },
    {
      name: "kind",
      description:
        "Defined shop kind (grocery, pharmacy, restaurant, boutique, electronics, cosmetics, stationery, hardware, other)",
    },
    {
      name: "inStockOnly",
      description: "true to list only shops with positive stock at an active branch",
    },
  ],
  responses: { "200": { description: "Public partner summaries" } },
});

// --- GET /api/public/partners/:slug ---
router.get("/partners/:slug", async (req, res, next) => {
  try {
    const slug = Array.isArray(req.params.slug)
      ? req.params.slug[0]
      : req.params.slug;
    const partner = await partnerService.getPublicPartner(getDb(), slug ?? "");
    res.json({ partner });
  } catch (err) {
    next(err);
  }
});

registerRoute({
  method: "get",
  path: "/api/public/partners/{slug}",
  tag: "Public",
  summary:
    "Public partner shop: logo, branches, active products with real prices, per-branch stock and online-order availability",
  requiresAuth: false,
  pathParams: [{ name: "slug", description: "Shop slug (e.g. anme-trading-demo)" }],
  responses: {
    "200": { description: "Partner detail with catalogue" },
    "404": { description: "Shop is not a listed partner" },
  },
});

// --- POST /api/public/contact-reports ---
// Bug reports, setup questions and incidents involving a visiting client.
// Stored in contact_reports; read by the platform team from the database.
router.post(
  "/contact-reports",
  validate({ body: createContactReportSchema }),
  async (
    req: TypedRequest<typeof createContactReportSchema>,
    res,
    next,
  ) => {
    try {
      const db = getDb();
      const report = await db.transaction((tx) =>
        contactService.create(tx, req.validated!.body),
      );
      res.status(201).json({ report });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "post",
  path: "/api/public/contact-reports",
  tag: "Public",
  summary:
    "Report a bug, setup question or something that happened to a visiting client",
  requiresAuth: false,
  requestBodySchema: {
    type: "object",
    required: ["message"],
    properties: {
      category: {
        type: "string",
        enum: ["bug", "client_incident", "setup", "other"],
      },
      name: { type: "string" },
      email: { type: "string", format: "email" },
      phone: { type: "string" },
      shopName: { type: "string" },
      tenantSlug: { type: "string" },
      pagePath: { type: "string" },
      message: { type: "string" },
    },
  },
  responses: {
    "201": { description: "Report stored for the NtangoPOS team" },
    "400": { description: "Validation error" },
  },
});

export default router;
