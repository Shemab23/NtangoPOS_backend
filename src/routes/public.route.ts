import { Router } from "express";
import { getDb } from "../db/client.js";
import { registerRoute } from "../lib/openapi.js";
import { partnerService } from "../services/partner.service.js";

// Public, read-only directory endpoints. No auth middleware on purpose: these
// are what the marketing site (/partners) reads to show partner shops.

const router = Router();

// --- GET /api/public/partners?q=&onlineOnly= ---
router.get("/partners", async (req, res, next) => {
  try {
    const q = typeof req.query.q === "string" ? req.query.q : undefined;
    const onlineOnly =
      req.query.onlineOnly === "true" || req.query.onlineOnly === "1";
    const partners = await partnerService.listPublicPartners(getDb(), {
      q,
      onlineOnly,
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
    "Browse partner shops (opt-in directory). Filter by search text and shops that accept online orders",
  requiresAuth: false,
  queryParams: [
    { name: "q", description: "Shop name, product name or category" },
    {
      name: "onlineOnly",
      description: "true to list only shops that accept online orders",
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
    "Public partner shop: branches, active products with real prices, per-branch stock and online-order availability",
  requiresAuth: false,
  pathParams: [{ name: "slug", description: "Shop slug (e.g. anme-trading-demo)" }],
  responses: {
    "200": { description: "Partner detail with catalogue" },
    "404": { description: "Shop is not a listed partner" },
  },
});

export default router;
