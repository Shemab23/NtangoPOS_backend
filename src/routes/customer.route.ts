import { Router } from "express";
import { getDb } from "../db/client.js";
import {
  searchCustomerSchema,
  upsertCustomerSchema,
} from "../config/schemas/index.js";
import { validate, type TypedRequest } from "../middleware/validate.js";
import { requireAuth } from "../middleware/auth.js";
import { registerRoute } from "../lib/openapi.js";
import { customerService } from "../services/customer.service.js";

const router = Router();
const emptySchema = z.unknown();
import { z } from "zod";

// --- GET /api/customers ---
router.get(
  "/",
  requireAuth(),
  validate({ query: searchCustomerSchema }),
  async (
    req: TypedRequest<typeof emptySchema, typeof searchCustomerSchema>,
    res,
    next,
  ) => {
    try {
      const db = getDb();
      const customers = await customerService.search(
        db,
        req.auth!.tenantId,
        req.validated!.query.q,
      );
      res.json({ customers });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "get",
  path: "/api/customers",
  tag: "Customers",
  summary: "Search name-only tenant customer book and integer loyalty marks",
  queryParams: [
    { name: "q", required: false, description: "Customer name search query" },
  ],
  responses: { "200": { description: "Matching customers" } },
});

// --- POST /api/customers ---
router.post(
  "/",
  requireAuth(),
  validate({ body: upsertCustomerSchema }),
  async (req: TypedRequest<typeof upsertCustomerSchema>, res, next) => {
    try {
      const db = getDb();
      const customer = await db.transaction((tx) =>
        customerService.findOrCreateByName(
          tx,
          req.auth!.tenantId,
          req.validated!.body.name,
        ),
      );
      res.status(201).json({ customer });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "post",
  path: "/api/customers",
  tag: "Customers",
  summary: "Find or create a customer by name only (no phone required)",
  requestBodySchema: {
    type: "object",
    required: ["name"],
    properties: { name: { type: "string" } },
  },
  responses: { "201": { description: "Customer record" } },
});

export default router;
