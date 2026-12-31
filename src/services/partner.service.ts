import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { DbExecutor } from "../db/types.js";
import {
  branches,
  categories,
  products,
  stockMovements,
  tenants,
} from "../db/schema.js";
import { AppError } from "../lib/errors.js";

// ---------------------------------------------------------------------------
// Public partner directory (no auth).
//
// A shop opts in by setting tenants.is_partner = true (status must be active).
// Customers can then browse the shop's active branches and active products
// with the real till prices, see per-branch availability, and see whether the
// shop accepts online orders (tenants.accepts_online_orders).
// Only public-safe columns leave this service: never TIN, receipts, users,
// customers, costs or internal ids of other kinds.
// ---------------------------------------------------------------------------

export interface PublicPartnerFilters {
  /** Free text: shop name, product name or category name. */
  q?: string;
  /** Only shops that accept online orders. */
  onlineOnly?: boolean;
  /** Branch name/location or shop address contains this text. */
  location?: string;
  /** Shop has at least one active product in this category (name or id). */
  category?: string;
  /** Defined tenant kind (grocery, pharmacy, ...). */
  kind?: string;
  /** Shop has at least one product with positive stock at an active branch. */
  inStockOnly?: boolean;
}

export interface PublicPartnerBranch {
  id: string;
  name: string;
  location: string | null;
  status: "active" | "closed";
}

export interface PublicPartnerSummary {
  id: string;
  name: string;
  slug: string;
  kind: string;
  logoUrl: string | null;
  location: string | null;
  phone: string | null;
  acceptsOnlineOrders: boolean;
  branches: PublicPartnerBranch[];
  productCount: number;
  inStockProductCount: number;
  categories: string[];
  /** Product names matching the search text (empty when no search). */
  matchingProducts: string[];
}

export interface PublicPartnerProduct {
  id: string;
  name: string;
  sku: string | null;
  categoryId: string | null;
  categoryName: string | null;
  unitLabel: string;
  allowFractional: boolean;
  priceRwf: number;
  stockByBranch: Record<string, { currentStock: number; inStock: boolean }>;
}

export interface PublicPartnerDetail extends PublicPartnerSummary {
  categoriesList: Array<{ id: string; name: string }>;
  products: PublicPartnerProduct[];
}

interface TenantRow {
  id: string;
  name: string;
  slug: string;
  kind?: string;
  logoUrl?: string | null;
  businessAddress: string | null;
  businessPhone: string | null;
  acceptsOnlineOrders: boolean;
}

interface BranchRow {
  id: string;
  tenantId: string;
  name: string;
  location: string | null;
  status: "active" | "closed";
}

interface ProductRow {
  id: string;
  tenantId: string;
  name: string;
  sku: string | null;
  categoryId: string | null;
  categoryName: string | null;
  unitLabel: string;
  allowFractional: boolean;
  priceRwf: number;
}

interface StockRow {
  productId: string;
  branchId: string;
  currentStock: string | number;
}

function normalize(value: string): string {
  return value.trim().toLowerCase();
}

function searchTokens(q: string | undefined): string[] {
  if (!q) return [];
  return normalize(q)
    .split(/\s+/)
    .filter((token) => token.length > 0);
}

/**
 * A product counts as available at a branch when the derived stock level
 * (sum of quantity_delta movements) is above zero.
 */
export function isInStockAtBranch(currentStock: number): boolean {
  return Number.isFinite(currentStock) && currentStock > 0;
}

/**
 * Does this shop match every search token? Tokens are checked against the
 * shop name, its branch names and locations, product names and category names.
 */
export function partnerMatchesTokens(
  haystackParts: string[],
  tokens: string[],
): boolean {
  if (tokens.length === 0) return true;
  const haystack = haystackParts.join(" ").toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

/** Shape one row of the public partner list. Pure function, unit tested. */
export function shapePartnerSummary(
  tenant: TenantRow,
  tenantBranches: BranchRow[],
  tenantProducts: ProductRow[],
  filters: PublicPartnerFilters = {},
  stockRows: StockRow[] = [],
): PublicPartnerSummary | null {
  const tokens = searchTokens(filters.q);
  if (filters.onlineOnly && !tenant.acceptsOnlineOrders) return null;

  const tenantKind = tenant.kind ?? "other";
  if (filters.kind && normalize(tenantKind) !== normalize(filters.kind)) {
    return null;
  }

  const branchList: PublicPartnerBranch[] = tenantBranches
    .filter((branch) => branch.status === "active")
    .map((branch) => ({
      id: branch.id,
      name: branch.name,
      location: branch.location ?? null,
      status: branch.status,
    }));

  if (filters.location) {
    const wanted = normalize(filters.location);
    const places = [
      tenant.businessAddress ?? "",
      ...branchList.map((branch) => `${branch.name} ${branch.location ?? ""}`),
    ];
    if (!places.some((place) => place.toLowerCase().includes(wanted))) {
      return null;
    }
  }

  if (filters.category) {
    const wanted = normalize(filters.category);
    const hasCategory = tenantProducts.some(
      (product) =>
        product.categoryId === filters.category ||
        (product.categoryName ?? "").toLowerCase() === wanted,
    );
    if (!hasCategory) return null;
  }

  const activeBranchIds = new Set(branchList.map((branch) => branch.id));
  const productIds = new Set(tenantProducts.map((product) => product.id));
  const inStockProductIds = new Set(
    stockRows
      .filter(
        (row) =>
          activeBranchIds.has(row.branchId) &&
          isInStockAtBranch(Number(row.currentStock) || 0),
      )
      .map((row) => row.productId)
      .filter((productId) => productIds.has(productId)),
  );
  if (filters.inStockOnly && inStockProductIds.size === 0) return null;

  const categoryNames = Array.from(
    new Set(
      tenantProducts
        .map((product) => product.categoryName)
        .filter((name): name is string => Boolean(name)),
    ),
  ).sort((a, b) => a.localeCompare(b));

  const haystackParts = [
    tenant.name,
    tenantKind,
    ...branchList.map((branch) => `${branch.name} ${branch.location ?? ""}`),
    ...tenantProducts.map((product) => `${product.name} ${product.categoryName ?? ""}`),
  ];

  if (!partnerMatchesTokens(haystackParts, tokens)) return null;

  const searchableProducts = filters.inStockOnly
    ? tenantProducts.filter((product) => inStockProductIds.has(product.id))
    : tenantProducts;

  const matchingProducts =
    tokens.length === 0
      ? []
      : searchableProducts
          .filter((product) => {
            const text = `${product.name} ${product.categoryName ?? ""}`.toLowerCase();
            return tokens.some((token) => text.includes(token));
          })
          .map((product) => product.name)
          .slice(0, 6);

  return {
    id: tenant.id,
    name: tenant.name,
    slug: tenant.slug,
    kind: tenantKind,
    logoUrl: tenant.logoUrl ?? null,
    location: tenant.businessAddress ?? null,
    phone: tenant.businessPhone ?? null,
    acceptsOnlineOrders: tenant.acceptsOnlineOrders,
    branches: branchList,
    productCount: tenantProducts.length,
    inStockProductCount: inStockProductIds.size,
    categories: categoryNames,
    matchingProducts,
  };
}

/** Shape the full public catalogue of one shop. Pure function, unit tested. */
export function shapePartnerDetail(
  tenant: TenantRow,
  tenantBranches: BranchRow[],
  tenantProducts: ProductRow[],
  stockRows: StockRow[],
): PublicPartnerDetail {
  const summary = shapePartnerSummary(tenant, tenantBranches, tenantProducts);
  if (!summary) {
    // A shop with no matching rules never gets here; keep the type honest.
    throw AppError.notFound("Partner");
  }

  const activeBranchIds = new Set(summary.branches.map((branch) => branch.id));
  const stockByKey = new Map<string, number>();
  for (const row of stockRows) {
    if (!activeBranchIds.has(row.branchId)) continue;
    stockByKey.set(`${row.productId}:${row.branchId}`, Number(row.currentStock) || 0);
  }

  const productList: PublicPartnerProduct[] = tenantProducts.map((product) => {
    const stockByBranch: PublicPartnerProduct["stockByBranch"] = {};
    for (const branch of summary.branches) {
      const currentStock = stockByKey.get(`${product.id}:${branch.id}`) ?? 0;
      stockByBranch[branch.id] = {
        currentStock,
        inStock: isInStockAtBranch(currentStock),
      };
    }
    return {
      id: product.id,
      name: product.name,
      sku: product.sku ?? null,
      categoryId: product.categoryId ?? null,
      categoryName: product.categoryName ?? null,
      unitLabel: product.unitLabel,
      allowFractional: product.allowFractional,
      priceRwf: product.priceRwf,
      stockByBranch,
    };
  });

  const categoriesList: Array<{ id: string; name: string }> = [];
  const seenCategoryIds = new Set<string>();
  for (const product of tenantProducts) {
    if (!product.categoryId || !product.categoryName) continue;
    if (seenCategoryIds.has(product.categoryId)) continue;
    seenCategoryIds.add(product.categoryId);
    categoriesList.push({ id: product.categoryId, name: product.categoryName });
  }
  categoriesList.sort((a, b) => a.name.localeCompare(b.name));

  return {
    ...summary,
    categoriesList,
    products: productList,
  };
}

// ---------------------------------------------------------------------------
// Database queries
// ---------------------------------------------------------------------------

const tenantColumns = {
  id: tenants.id,
  name: tenants.name,
  slug: tenants.slug,
  kind: tenants.kind,
  logoUrl: tenants.logoUrl,
  businessAddress: tenants.businessAddress,
  businessPhone: tenants.businessPhone,
  acceptsOnlineOrders: tenants.acceptsOnlineOrders,
};

function cleanFilter(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, 120) : undefined;
}

const branchColumns = {
  id: branches.id,
  tenantId: branches.tenantId,
  name: branches.name,
  location: branches.location,
  status: branches.status,
};

const productColumns = {
  id: products.id,
  tenantId: products.tenantId,
  name: products.name,
  sku: products.sku,
  categoryId: products.categoryId,
  categoryName: categories.name,
  unitLabel: products.unitLabel,
  allowFractional: products.allowFractional,
  priceRwf: products.priceRwf,
};

export const partnerService = {
  /** Public list: active, opted-in shops, optionally searched / online-only. */
  async listPublicPartners(
    db: DbExecutor,
    rawFilters: PublicPartnerFilters = {},
  ): Promise<PublicPartnerSummary[]> {
    const filters: PublicPartnerFilters = {
      q: typeof rawFilters.q === "string" ? rawFilters.q.slice(0, 120) : undefined,
      onlineOnly: rawFilters.onlineOnly === true,
      location: cleanFilter(rawFilters.location),
      category: cleanFilter(rawFilters.category),
      kind: cleanFilter(rawFilters.kind),
      inStockOnly: rawFilters.inStockOnly === true,
    };

    const tenantRows = (await db
      .select(tenantColumns)
      .from(tenants)
      .where(and(eq(tenants.isPartner, true), eq(tenants.status, "active")))
      .orderBy(asc(tenants.name))) as TenantRow[];

    if (tenantRows.length === 0) return [];
    const tenantIds = tenantRows.map((tenant) => tenant.id);

    const branchRows = (await db
      .select(branchColumns)
      .from(branches)
      .where(
        and(
          inArray(branches.tenantId, tenantIds),
          eq(branches.status, "active"),
        ),
      )
      .orderBy(asc(branches.name))) as BranchRow[];

    const productRows = (await db
      .select(productColumns)
      .from(products)
      .leftJoin(categories, eq(categories.id, products.categoryId))
      .where(
        and(
          inArray(products.tenantId, tenantIds),
          eq(products.isActive, true),
        ),
      )
      .orderBy(asc(products.name))) as ProductRow[];

    // Aggregate stock so the "in stock" filter and counts reflect real shelf
    // availability at active branches only.
    const stockRows = (await db
      .select({
        tenantId: stockMovements.tenantId,
        productId: stockMovements.productId,
        branchId: stockMovements.branchId,
        currentStock: sql<string>`COALESCE(SUM(${stockMovements.quantityDelta}), 0)`,
      })
      .from(stockMovements)
      .where(inArray(stockMovements.tenantId, tenantIds))
      .groupBy(
        stockMovements.tenantId,
        stockMovements.productId,
        stockMovements.branchId,
      )) as Array<StockRow & { tenantId: string }>;

    const result: PublicPartnerSummary[] = [];
    for (const tenant of tenantRows) {
      const shaped = shapePartnerSummary(
        tenant,
        branchRows.filter((branch) => branch.tenantId === tenant.id),
        productRows.filter((product) => product.tenantId === tenant.id),
        filters,
        stockRows.filter((row) => row.tenantId === tenant.id),
      );
      if (shaped) result.push(shaped);
    }
    return result;
  },

  /** Public detail for one shop by slug, with branches, products and stock. */
  async getPublicPartner(
    db: DbExecutor,
    rawSlug: string,
  ): Promise<PublicPartnerDetail> {
    const slug = rawSlug.trim().toLowerCase();
    if (!slug) throw AppError.notFound("Partner");

    const tenant = (await db.query.tenants.findFirst({
      where: and(
        eq(tenants.slug, slug),
        eq(tenants.isPartner, true),
        eq(tenants.status, "active"),
      ),
      columns: {
        id: true,
        name: true,
        slug: true,
        kind: true,
        logoUrl: true,
        businessAddress: true,
        businessPhone: true,
        acceptsOnlineOrders: true,
      },
    })) as TenantRow | undefined;
    if (!tenant) throw AppError.notFound("Partner");

    const branchRows = (await db
      .select(branchColumns)
      .from(branches)
      .where(
        and(eq(branches.tenantId, tenant.id), eq(branches.status, "active")),
      )
      .orderBy(asc(branches.name))) as BranchRow[];

    const productRows = (await db
      .select(productColumns)
      .from(products)
      .leftJoin(categories, eq(categories.id, products.categoryId))
      .where(
        and(eq(products.tenantId, tenant.id), eq(products.isActive, true)),
      )
      .orderBy(asc(products.name))) as ProductRow[];

    const stockRows = (await db
      .select({
        productId: stockMovements.productId,
        branchId: stockMovements.branchId,
        currentStock: sql<string>`COALESCE(SUM(${stockMovements.quantityDelta}), 0)`,
      })
      .from(stockMovements)
      .where(eq(stockMovements.tenantId, tenant.id))
      .groupBy(stockMovements.productId, stockMovements.branchId)) as StockRow[];

    return shapePartnerDetail(tenant, branchRows, productRows, stockRows);
  },
};
