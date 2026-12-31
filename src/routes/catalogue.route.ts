import { Router } from "express";
import { z } from "zod";
import { getDb } from "../db/client.js";
import {
  createTaxGroupSchema,
  bulkAssignTaxGroupSchema,
  createCategorySchema,
  createProductSchema,
  updateProductSchema,
  uuidSchema,
} from "../config/schemas/index.js";
import { validate, type TypedRequest } from "../middleware/validate.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { registerRoute } from "../lib/openapi.js";
import { catalogueService } from "../services/catalogue.service.js";
import { deletionService } from "../services/deletion.service.js";

const router = Router();
const idParamSchema = z.object({ id: uuidSchema });
const emptySchema = z.unknown();

// --- GET /api/catalogue/tax-groups ---
router.get("/tax-groups", requireAuth(), async (req, res, next) => {
  try {
    const db = getDb();
    const taxGroups = await catalogueService.listTaxGroups(
      db,
      req.auth!.tenantId,
    );
    res.json({ taxGroups });
  } catch (err) {
    next(err);
  }
});

registerRoute({
  method: "get",
  path: "/api/catalogue/tax-groups",
  tag: "Catalogue",
  summary: "List tenant tax groups (e.g. VAT 18%, Exempt)",
  responses: { "200": { description: "Tax groups list" } },
});

// --- POST /api/catalogue/tax-groups ---
router.post(
  "/tax-groups",
  requireAuth(),
  requireRole("owner"),
  validate({ body: createTaxGroupSchema }),
  async (req: TypedRequest<typeof createTaxGroupSchema>, res, next) => {
    try {
      const db = getDb();
      const created = await db.transaction((tx) =>
        catalogueService.createTaxGroup(
          tx,
          req.auth!.tenantId,
          req.validated!.body,
        ),
      );
      res.status(201).json({ taxGroup: created });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "post",
  path: "/api/catalogue/tax-groups",
  tag: "Catalogue",
  summary: "Create a tax group (inclusive or exclusive)",
  requestBodySchema: {
    type: "object",
    required: ["name", "ratePercent"],
    properties: {
      name: { type: "string" },
      ratePercent: { type: "number" },
      mode: { type: "string", enum: ["inclusive", "exclusive"] },
      isDefault: { type: "boolean" },
    },
  },
  responses: { "201": { description: "Tax group created" } },
});

// --- POST /api/catalogue/tax-groups/bulk-assign ---
router.post(
  "/tax-groups/bulk-assign",
  requireAuth(),
  requireRole("owner"),
  validate({ body: bulkAssignTaxGroupSchema }),
  async (req: TypedRequest<typeof bulkAssignTaxGroupSchema>, res, next) => {
    try {
      const db = getDb();
      const result = await db.transaction((tx) =>
        catalogueService.bulkAssignTaxGroup(
          tx,
          req.auth!.tenantId,
          req.validated!.body,
        ),
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "post",
  path: "/api/catalogue/tax-groups/bulk-assign",
  tag: "Catalogue",
  summary: "Bulk-assign a tax group to selected products or entire categories",
  requestBodySchema: {
    type: "object",
    required: ["taxGroupId"],
    properties: {
      taxGroupId: { type: "string", format: "uuid", nullable: true },
      productIds: { type: "array", items: { type: "string", format: "uuid" } },
      categoryIds: { type: "array", items: { type: "string", format: "uuid" } },
    },
  },
  responses: { "200": { description: "Count of updated products" } },
});

// --- GET /api/catalogue/categories ---
router.get("/categories", requireAuth(), async (req, res, next) => {
  try {
    const db = getDb();
    const categories = await catalogueService.listCategories(
      db,
      req.auth!.tenantId,
    );
    res.json({ categories });
  } catch (err) {
    next(err);
  }
});

registerRoute({
  method: "get",
  path: "/api/catalogue/categories",
  tag: "Catalogue",
  summary: "List product categories",
  responses: { "200": { description: "Categories list" } },
});

// --- POST /api/catalogue/categories ---
router.post(
  "/categories",
  requireAuth(),
  requireRole("owner"),
  validate({ body: createCategorySchema }),
  async (req: TypedRequest<typeof createCategorySchema>, res, next) => {
    try {
      const db = getDb();
      const created = await db.transaction((tx) =>
        catalogueService.createCategory(
          tx,
          req.auth!.tenantId,
          req.validated!.body,
        ),
      );
      res.status(201).json({ category: created });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "post",
  path: "/api/catalogue/categories",
  tag: "Catalogue",
  summary: "Create a product category",
  requestBodySchema: {
    type: "object",
    required: ["name"],
    properties: { name: { type: "string" } },
  },
  responses: { "201": { description: "Category created" } },
});

// --- GET /api/catalogue/products ---
router.get("/products", requireAuth(), async (req, res, next) => {
  try {
    const db = getDb();
    const products = await catalogueService.listProducts(
      db,
      req.auth!.tenantId,
    );
    res.json({ products });
  } catch (err) {
    next(err);
  }
});

registerRoute({
  method: "get",
  path: "/api/catalogue/products",
  tag: "Catalogue",
  summary: "List tenant products with integer RWF prices and unit labels",
  responses: { "200": { description: "Products list" } },
});

// --- POST /api/catalogue/products ---
router.post(
  "/products",
  requireAuth(),
  requireRole("owner"),
  validate({ body: createProductSchema }),
  async (req: TypedRequest<typeof createProductSchema>, res, next) => {
    try {
      const db = getDb();
      const created = await db.transaction((tx) =>
        catalogueService.createProduct(
          tx,
          req.auth!.tenantId,
          req.validated!.body,
        ),
      );
      res.status(201).json({ product: created });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "post",
  path: "/api/catalogue/products",
  tag: "Catalogue",
  summary: "Create a product with integer RWF price and unit configuration",
  requestBodySchema: {
    type: "object",
    required: ["name", "priceRwf"],
    properties: {
      categoryId: { type: "string", format: "uuid", nullable: true },
      taxGroupId: { type: "string", format: "uuid", nullable: true },
      sku: { type: "string", nullable: true },
      name: { type: "string" },
      unitLabel: { type: "string" },
      allowFractional: { type: "boolean" },
      priceRwf: { type: "integer" },
      costRwf: { type: "integer", nullable: true },
      lowStockThreshold: { type: "number" },
    },
  },
  responses: { "201": { description: "Product created" } },
});

// --- PATCH /api/catalogue/products/:id ---
router.patch(
  "/products/:id",
  requireAuth(),
  requireRole("owner"),
  validate({ params: idParamSchema, body: updateProductSchema }),
  async (
    req: TypedRequest<
      typeof updateProductSchema,
      typeof emptySchema,
      typeof idParamSchema
    >,
    res,
    next,
  ) => {
    try {
      const db = getDb();
      const updated = await db.transaction((tx) =>
        catalogueService.updateProduct(
          tx,
          req.auth!.tenantId,
          req.validated!.params.id,
          req.validated!.body,
        ),
      );
      res.json({ product: updated });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "patch",
  path: "/api/catalogue/products/{id}",
  tag: "Catalogue",
  summary: "Update product details or price",
  pathParams: [{ name: "id", description: "Product UUID" }],
  responses: { "200": { description: "Product updated" } },
});

// --- POST /api/catalogue/products/:id/deactivate (Soft Delete) ---
router.post(
  "/products/:id/deactivate",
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
        catalogueService.updateProduct(
          tx,
          req.auth!.tenantId,
          req.validated!.params.id,
          {
            isActive: false,
          },
        ),
      );
      res.json({ product: updated });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "post",
  path: "/api/catalogue/products/{id}/deactivate",
  tag: "Catalogue",
  summary:
    "Soft-delete (archive) a product so historical sales and stock rows stay intact",
  pathParams: [{ name: "id", description: "Product UUID" }],
  responses: { "200": { description: "Product archived (isActive = false)" } },
});

// --- POST /api/catalogue/products/:id/reactivate ---
router.post(
  "/products/:id/reactivate",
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
        catalogueService.updateProduct(
          tx,
          req.auth!.tenantId,
          req.validated!.params.id,
          {
            isActive: true,
          },
        ),
      );
      res.json({ product: updated });
    } catch (err) {
      next(err);
    }
  },
);

registerRoute({
  method: "post",
  path: "/api/catalogue/products/{id}/reactivate",
  tag: "Catalogue",
  summary: "Reactivate an archived product",
  pathParams: [{ name: "id", description: "Product UUID" }],
  responses: {
    "200": { description: "Product reactivated (isActive = true)" },
  },
});

// --- DELETE /api/catalogue/products/:id (Guarded Hard Delete) ---
router.delete(
  "/products/:id",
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
        deletionService.deleteProduct(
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
  path: "/api/catalogue/products/{id}",
  tag: "Catalogue",
  summary:
    "Permanently delete a product with no stock movements and at most 3 past sale lines (otherwise deactivate)",
  pathParams: [{ name: "id", description: "Product UUID" }],
  responses: {
    "200": { description: "Product permanently deleted" },
    "409": { description: "HARD_DELETE_BLOCKED: archive it instead" },
  },
});

// --- DELETE /api/catalogue/categories/:id (Guarded Hard Delete) ---
router.delete(
  "/categories/:id",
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
        deletionService.deleteCategory(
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
  path: "/api/catalogue/categories/{id}",
  tag: "Catalogue",
  summary:
    "Permanently delete a category with at most 3 products (products lose the category; otherwise keep it)",
  pathParams: [{ name: "id", description: "Category UUID" }],
  responses: {
    "200": { description: "Category permanently deleted" },
    "409": { description: "HARD_DELETE_BLOCKED" },
  },
});

// --- DELETE /api/catalogue/tax-groups/:id (Guarded Hard Delete) ---
router.delete(
  "/tax-groups/:id",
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
        deletionService.deleteTaxGroup(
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
  path: "/api/catalogue/tax-groups/{id}",
  tag: "Catalogue",
  summary:
    "Permanently delete a tax group with at most 3 products (products lose the tax group; otherwise keep it)",
  pathParams: [{ name: "id", description: "Tax group UUID" }],
  responses: {
    "200": { description: "Tax group permanently deleted" },
    "409": { description: "HARD_DELETE_BLOCKED" },
  },
});

export default router;
