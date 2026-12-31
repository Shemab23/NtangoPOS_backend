import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../app.js";
import { AppError } from "../lib/errors.js";
import {
  isInStockAtBranch,
  partnerMatchesTokens,
  shapePartnerDetail,
  shapePartnerSummary,
} from "../services/partner.service.js";
import { partnerService } from "../services/partner.service.js";
import * as dbClient from "../db/client.js";

const tenant = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  name: "ANME Trading Group (Demo)",
  slug: "anme-trading-demo",
  businessAddress: "KN 4 Ave, Kigali",
  businessPhone: "+250 788 000 111",
  acceptsOnlineOrders: true,
};

const branches = [
  {
    id: "b1",
    tenantId: tenant.id,
    name: "Downtown HQ",
    location: "KN 4 Ave",
    status: "active" as const,
  },
  {
    id: "b2",
    tenantId: tenant.id,
    name: "Nyabugogo Branch",
    location: "Nyabugogo",
    status: "active" as const,
  },
  {
    id: "b3",
    tenantId: tenant.id,
    name: "Old closed branch",
    location: null,
    status: "closed" as const,
  },
];

const productRows = [
  {
    id: "p1",
    tenantId: tenant.id,
    name: "Cassava flour 1 kg",
    sku: "FLR-001",
    categoryId: "c1",
    categoryName: "Flour & grains",
    unitLabel: "kg",
    allowFractional: false,
    priceRwf: 1300,
  },
  {
    id: "p2",
    tenantId: tenant.id,
    name: "Fresh milk 1 L",
    sku: null,
    categoryId: "c2",
    categoryName: "Dairy",
    unitLabel: "L",
    allowFractional: false,
    priceRwf: 1200,
  },
];

describe("public partner shaping", () => {
  it("lists only active branches and summarises categories", () => {
    const summary = shapePartnerSummary(tenant, branches, productRows);
    expect(summary).not.toBeNull();
    expect(summary!.branches.map((b) => b.id)).toEqual(["b1", "b2"]);
    expect(summary!.productCount).toBe(2);
    expect(summary!.categories).toEqual(["Dairy", "Flour & grains"]);
    expect(summary!.acceptsOnlineOrders).toBe(true);
    expect(summary!.matchingProducts).toEqual([]);
  });

  it("matches search tokens against product, category, shop and branch names", () => {
    const byProduct = shapePartnerSummary(tenant, branches, productRows, {
      q: "cassava flour",
    });
    expect(byProduct).not.toBeNull();
    expect(byProduct!.matchingProducts).toEqual(["Cassava flour 1 kg"]);

    const byCategory = shapePartnerSummary(tenant, branches, productRows, {
      q: "dairy",
    });
    expect(byCategory).not.toBeNull();
    expect(byCategory!.matchingProducts).toEqual(["Fresh milk 1 L"]);

    const byBranch = shapePartnerSummary(tenant, branches, productRows, {
      q: "nyabugogo",
    });
    expect(byBranch).not.toBeNull();

    const byShop = shapePartnerSummary(tenant, branches, productRows, {
      q: "anme",
    });
    expect(byShop).not.toBeNull();

    const missing = shapePartnerSummary(tenant, branches, productRows, {
      q: "cassava sugar",
    });
    expect(missing).toBeNull();
  });

  it("filters to shops that accept online orders when asked", () => {
    const offlineShop = { ...tenant, acceptsOnlineOrders: false };
    expect(
      shapePartnerSummary(offlineShop, branches, productRows, {
        onlineOnly: true,
      }),
    ).toBeNull();
    expect(
      shapePartnerSummary(offlineShop, branches, productRows, {
        onlineOnly: false,
      })?.acceptsOnlineOrders,
    ).toBe(false);
  });

  it("treats only positive stock as in stock at a branch", () => {
    expect(isInStockAtBranch(3)).toBe(true);
    expect(isInStockAtBranch(0.5)).toBe(true);
    expect(isInStockAtBranch(0)).toBe(false);
    expect(isInStockAtBranch(-2)).toBe(false);
    expect(isInStockAtBranch(Number.NaN)).toBe(false);
  });

  it("shapes per-branch stock for active branches only, defaulting to zero", () => {
    const detail = shapePartnerDetail(tenant, branches, productRows, [
      { productId: "p1", branchId: "b1", currentStock: "12.000" },
      { productId: "p1", branchId: "b2", currentStock: "0.000" },
      { productId: "p2", branchId: "b1", currentStock: "-1.000" },
      // Stock on a closed branch must not leak into the public shape.
      { productId: "p2", branchId: "b3", currentStock: "99.000" },
    ]);

    expect(detail.products.map((p) => p.id)).toEqual(["p1", "p2"]);
    const flour = detail.products[0]!;
    expect(flour.priceRwf).toBe(1300);
    expect(flour.categoryName).toBe("Flour & grains");
    expect(flour.stockByBranch).toEqual({
      b1: { currentStock: 12, inStock: true },
      b2: { currentStock: 0, inStock: false },
    });
    const milk = detail.products[1]!;
    expect(milk.stockByBranch).toEqual({
      b1: { currentStock: -1, inStock: false },
      b2: { currentStock: 0, inStock: false },
    });
    expect(Object.keys(milk.stockByBranch)).not.toContain("b3");
    expect(detail.categoriesList).toEqual([
      { id: "c2", name: "Dairy" },
      { id: "c1", name: "Flour & grains" },
    ]);
  });

  it("filters by location, category, kind and in-stock availability, and exposes logo + kind", () => {
    const branded = {
      ...tenant,
      kind: "grocery",
      logoUrl: "https://cdn.example.com/anme-logo.webp",
    };
    const stock = [
      { productId: "p1", branchId: "b1", currentStock: "0" },
      { productId: "p2", branchId: "b2", currentStock: "4" },
      // Stock on a closed branch does not count.
      { productId: "p1", branchId: "b3", currentStock: "20" },
    ];

    const byKind = shapePartnerSummary(branded, branches, productRows, {
      kind: "grocery",
    });
    expect(byKind!.kind).toBe("grocery");
    expect(byKind!.logoUrl).toBe("https://cdn.example.com/anme-logo.webp");
    expect(byKind!.inStockProductCount).toBe(0);

    expect(
      shapePartnerSummary(branded, branches, productRows, { kind: "pharmacy" }),
    ).toBeNull();
    expect(
      shapePartnerSummary(branded, branches, productRows, { location: "remera" }),
    ).toBeNull();
    expect(
      shapePartnerSummary(branded, branches, productRows, { location: "nyabugogo" }),
    ).not.toBeNull();
    expect(
      shapePartnerSummary(branded, branches, productRows, { category: "Dairy" }),
    ).not.toBeNull();
    expect(
      shapePartnerSummary(branded, branches, productRows, { category: "Bakery" }),
    ).toBeNull();

    // In-stock filter only counts stock at active branches.
    const inStock = shapePartnerSummary(
      branded,
      branches,
      productRows,
      { inStockOnly: true },
      stock,
    );
    expect(inStock).not.toBeNull();
    expect(inStock!.inStockProductCount).toBe(1);

    const notInStock = shapePartnerSummary(
      branded,
      branches,
      productRows,
      { inStockOnly: true },
      [{ productId: "p1", branchId: "b3", currentStock: "20" }],
    );
    expect(notInStock).toBeNull();

    // Stacked filters narrow further: location + in-stock at that location.
    const stacked = shapePartnerSummary(
      branded,
      branches,
      productRows,
      { q: "milk", location: "remera", category: "Dairy", inStockOnly: true },
      stock,
    );
    expect(stacked).toBeNull();
  });

  it("keeps partnerMatchesTokens honest for empty and multi-token queries", () => {
    expect(partnerMatchesTokens(["anme trading"], [])).toBe(true);
    expect(partnerMatchesTokens(["anme trading"], ["anme", "trading"])).toBe(
      true,
    );
    expect(partnerMatchesTokens(["anme trading"], ["anme", "sugar"])).toBe(
      false,
    );
  });
});

describe("public partner routes", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(dbClient, "getDb").mockReturnValue({} as never);
  });

  it("GET /api/public/partners is public and passes q + onlineOnly", async () => {
    const spy = vi.spyOn(partnerService, "listPublicPartners").mockResolvedValue([
      shapePartnerSummary(tenant, branches, productRows)!,
    ]);

    const response = await request(app).get(
      "/api/public/partners?q=flour&onlineOnly=true",
    );

    expect(response.status).toBe(200);
    expect(spy).toHaveBeenCalledWith(expect.anything(), {
      q: "flour",
      onlineOnly: true,
      location: undefined,
      category: undefined,
      kind: undefined,
      inStockOnly: false,
    });
    expect(response.body.partners).toHaveLength(1);
    expect(response.body.partners[0].slug).toBe("anme-trading-demo");
    expect(response.body.partners[0].acceptsOnlineOrders).toBe(true);
  });

  it("GET /api/public/partners treats a missing onlineOnly flag as false", async () => {
    const spy = vi.spyOn(partnerService, "listPublicPartners").mockResolvedValue([]);
    const response = await request(app).get("/api/public/partners");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ partners: [] });
    expect(spy).toHaveBeenCalledWith(expect.anything(), {
      q: undefined,
      onlineOnly: false,
      location: undefined,
      category: undefined,
      kind: undefined,
      inStockOnly: false,
    });
  });

  it("passes stacked location, category, kind and in-stock filters through", async () => {
    const spy = vi
      .spyOn(partnerService, "listPublicPartners")
      .mockResolvedValue([]);

    await request(app).get(
      "/api/public/partners?q=milk&location=remera&category=Dairy&kind=grocery&inStockOnly=true",
    );

    expect(spy).toHaveBeenCalledWith(expect.anything(), {
      q: "milk",
      onlineOnly: false,
      location: "remera",
      category: "Dairy",
      kind: "grocery",
      inStockOnly: true,
    });
  });

  it("GET /api/public/partners/:slug returns the public catalogue", async () => {
    vi.spyOn(partnerService, "getPublicPartner").mockResolvedValue(
      shapePartnerDetail(tenant, branches, productRows, [
        { productId: "p1", branchId: "b1", currentStock: "5" },
      ]),
    );

    const response = await request(app).get("/api/public/partners/anme-trading-demo");

    expect(response.status).toBe(200);
    expect(response.body.partner.name).toBe("ANME Trading Group (Demo)");
    expect(response.body.partner.products).toHaveLength(2);
    expect(response.body.partner.products[0].priceRwf).toBe(1300);
    expect(response.body.partner.branches).toHaveLength(2);
  });

  it("GET /api/public/partners/:slug returns 404 for a shop that is not listed", async () => {
    vi.spyOn(partnerService, "getPublicPartner").mockRejectedValue(
      AppError.notFound("Partner"),
    );

    const response = await request(app).get("/api/public/partners/not-a-partner");

    expect(response.status).toBe(404);
    expect(response.body.error).toBe("NOT_FOUND");
  });

  it("never exposes private fields of the tenant row", async () => {
    const detail = shapePartnerDetail(
      { ...tenant, businessTin: "100000000" } as never,
      branches,
      productRows,
      [],
    );
    expect(JSON.stringify(detail)).not.toContain("100000000");
    expect(JSON.stringify(detail)).not.toContain("businessTin");
  });
});
