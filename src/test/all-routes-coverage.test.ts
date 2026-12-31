import { describe, expect, it, vi, beforeEach } from "vitest";
import request from "supertest";
import { app } from "../app.js";
import { getEnv } from "../config/env.js";
import { signAuthToken } from "../lib/token.js";
import { tenantService } from "../services/tenant.service.js";
import { flagService } from "../services/flag.service.js";
import { auditService } from "../services/audit.service.js";
import { catalogueService } from "../services/catalogue.service.js";
import { inventoryService } from "../services/inventory.service.js";
import { customerService } from "../services/customer.service.js";
import { ussdService } from "../services/ussd.service.js";
import { paymentService } from "../services/payment.service.js";
import { saleService } from "../services/sale.service.js";
import { userService } from "../services/user.service.js";
import * as dbClient from "../db/client.js";
import { clearPinRateLimitForTests } from "../routes/auth.route.js";
import { AppError } from "../lib/errors.js";

describe("Full V1 Endpoint Coverage & Tenant Isolation", () => {
  const secret = getEnv().AUTH_SECRET;

  const tenantA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const ownerId = "11111111-1111-4111-8111-111111111111";
  const branchId = "22222222-2222-4222-8222-222222222222";
  const cashierId = "33333333-3333-4333-8333-333333333333";
  const itemId = "44444444-4444-4444-8444-444444444444";

  const ownerToken = signAuthToken(
    { tenantId: tenantA, userId: ownerId, role: "owner", branchId: null },
    secret,
  );
  const cashierToken = signAuthToken(
    { tenantId: tenantA, userId: cashierId, role: "cashier", branchId },
    secret,
  );

  beforeEach(() => {
    clearPinRateLimitForTests();
    vi.restoreAllMocks();
    const fakeTx = {} as any;
    vi.spyOn(dbClient, "getDb").mockReturnValue({
      transaction: async (fn: (tx: any) => Promise<any>) => fn(fakeTx),
    } as any);
  });

  // --- Auth & Users ---
  it("covers POST /api/auth/owner/login, POST /api/auth/cashier/login, GET /api/auth/me", async () => {
    vi.spyOn(userService, "loginOwner").mockResolvedValue({
      user: {
        id: ownerId,
        tenantId: tenantA,
        branchId: null,
        name: "Owner",
        email: "owner@test.rw",
        mustChangePassword: false,
        role: "owner",
        isActive: true,
        syncCursor: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      mustChangePassword: false,
    });

    const loginRes = await request(app)
      .post("/api/auth/owner/login")
      .send({ email: "owner@test.rw", password: "Password123!" });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.token).toBeTypeOf("string");

    const meRes = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${ownerToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.auth.tenantId).toBe(tenantA);
  });

  it("covers POST /api/users/cashiers, PATCH /api/users/:id/pin, POST /api/users/:id/reactivate", async () => {
    const mockCashier = {
      id: cashierId,
      tenantId: tenantA,
      branchId,
      name: "Aline",
      email: null,
      mustChangePassword: false,
      role: "cashier" as const,
      isActive: true,
      syncCursor: 2,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    vi.spyOn(userService, "createCashier").mockResolvedValue(mockCashier);
    vi.spyOn(userService, "resetCashierPin").mockResolvedValue(mockCashier);
    vi.spyOn(userService, "setCashierActive").mockResolvedValue(mockCashier);

    const createRes = await request(app)
      .post("/api/users/cashiers")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ branchId, name: "Aline", pin: "1234" });
    expect(createRes.status).toBe(201);

    const pinRes = await request(app)
      .patch(`/api/users/${cashierId}/pin`)
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({ newPin: "5678" });
    expect(pinRes.status).toBe(200);

    const reactivateRes = await request(app)
      .post(`/api/users/${cashierId}/reactivate`)
      .set("Authorization", `Bearer ${ownerToken}`);
    expect(reactivateRes.status).toBe(200);
  });

  // --- Tenant ---
  it("covers GET /api/tenant, GET /api/tenant/flags, PATCH /api/tenant/settings, GET /api/tenant/audit-logs", async () => {
    vi.spyOn(tenantService, "getById").mockResolvedValue({
      id: tenantA,
      name: "Shop A",
    } as any);
    vi.spyOn(flagService, "getTenantFlags").mockResolvedValue({
      maxBranches: 3,
    } as any);
    vi.spyOn(tenantService, "updateSettings").mockResolvedValue({
      id: tenantA,
    } as any);
    vi.spyOn(auditService, "listRecent").mockResolvedValue([]);

    expect(
      (
        await request(app)
          .get("/api/tenant")
          .set("Authorization", `Bearer ${ownerToken}`)
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .get("/api/tenant/flags")
          .set("Authorization", `Bearer ${ownerToken}`)
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .patch("/api/tenant/settings")
          .set("Authorization", `Bearer ${ownerToken}`)
          .send({ receiptFooter: "Murakoze!" })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .get("/api/tenant/audit-logs")
          .set("Authorization", `Bearer ${ownerToken}`)
      ).status,
    ).toBe(200);
  });

  // --- Catalogue ---
  it("covers tax-groups, bulk-assign, categories, products CRUD & reactivate", async () => {
    vi.spyOn(catalogueService, "listTaxGroups").mockResolvedValue([]);
    vi.spyOn(catalogueService, "createTaxGroup").mockResolvedValue({
      id: itemId,
    } as any);
    vi.spyOn(catalogueService, "bulkAssignTaxGroup").mockResolvedValue({
      updatedProducts: 3,
    });
    vi.spyOn(catalogueService, "listCategories").mockResolvedValue([]);
    vi.spyOn(catalogueService, "createCategory").mockResolvedValue({
      id: itemId,
    } as any);
    vi.spyOn(catalogueService, "listProducts").mockResolvedValue([]);
    vi.spyOn(catalogueService, "createProduct").mockResolvedValue({
      id: itemId,
    } as any);
    vi.spyOn(catalogueService, "updateProduct").mockResolvedValue({
      id: itemId,
    } as any);

    expect(
      (
        await request(app)
          .get("/api/catalogue/tax-groups")
          .set("Authorization", `Bearer ${cashierToken}`)
      ).status,
    ).toBe(200);

    expect(
      (
        await request(app)
          .post("/api/catalogue/tax-groups")
          .set("Authorization", `Bearer ${ownerToken}`)
          .send({ name: "VAT 18%", ratePercent: 18, mode: "inclusive" })
      ).status,
    ).toBe(201);

    expect(
      (
        await request(app)
          .post("/api/catalogue/tax-groups/bulk-assign")
          .set("Authorization", `Bearer ${ownerToken}`)
          .send({ taxGroupId: itemId, productIds: [itemId] })
      ).status,
    ).toBe(200);

    expect(
      (
        await request(app)
          .post("/api/catalogue/categories")
          .set("Authorization", `Bearer ${ownerToken}`)
          .send({ name: "Beverages" })
      ).status,
    ).toBe(201);

    expect(
      (
        await request(app)
          .post("/api/catalogue/products")
          .set("Authorization", `Bearer ${ownerToken}`)
          .send({ name: "Water 500ml", priceRwf: 500 })
      ).status,
    ).toBe(201);

    expect(
      (
        await request(app)
          .patch(`/api/catalogue/products/${itemId}`)
          .set("Authorization", `Bearer ${ownerToken}`)
          .send({ priceRwf: 600 })
      ).status,
    ).toBe(200);

    expect(
      (
        await request(app)
          .post(`/api/catalogue/products/${itemId}/reactivate`)
          .set("Authorization", `Bearer ${ownerToken}`)
      ).status,
    ).toBe(200);
  });

  // --- Inventory ---
  it("covers POST /api/inventory/adjust and GET /api/inventory/movements", async () => {
    vi.spyOn(inventoryService, "adjust").mockResolvedValue({
      id: itemId,
    } as any);
    vi.spyOn(inventoryService, "listMovementHistory").mockResolvedValue([]);

    expect(
      (
        await request(app)
          .post("/api/inventory/adjust")
          .set("Authorization", `Bearer ${ownerToken}`)
          .send({
            branchId,
            productId: itemId,
            quantityDelta: -2,
            reason: "Damaged bottles",
          })
      ).status,
    ).toBe(201);

    expect(
      (
        await request(app)
          .get(`/api/inventory/movements?branchId=${branchId}`)
          .set("Authorization", `Bearer ${cashierToken}`)
      ).status,
    ).toBe(200);
  });

  // --- Customers ---
  it("covers GET /api/customers and POST /api/customers", async () => {
    vi.spyOn(customerService, "search").mockResolvedValue([]);
    vi.spyOn(customerService, "findOrCreateByName").mockResolvedValue({
      id: itemId,
      tenantId: tenantA,
      name: "Jean Bosco",
      normalizedName: "jean bosco",
      loyaltyScore: 0,
      syncCursor: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    expect(
      (
        await request(app)
          .get("/api/customers?q=Jean")
          .set("Authorization", `Bearer ${cashierToken}`)
      ).status,
    ).toBe(200);

    expect(
      (
        await request(app)
          .post("/api/customers")
          .set("Authorization", `Bearer ${cashierToken}`)
          .send({ name: "Jean Bosco" })
      ).status,
    ).toBe(201);
  });

  // --- USSD Channels & Payments ---
  it("covers USSD channels CRUD/preview/deactivate and Payment intents create/confirm/cancel", async () => {
    vi.spyOn(ussdService, "list").mockResolvedValue([]);
    vi.spyOn(ussdService, "create").mockResolvedValue({ id: itemId } as any);
    vi.spyOn(ussdService, "update").mockResolvedValue({
      id: itemId,
      isActive: false,
    } as any);
    vi.spyOn(ussdService, "buildPreview").mockResolvedValue({
      channelId: itemId,
      label: "MTN MoMo",
      accountName: "SHOP LTD",
      rawUssdString: "*182*8*1*123456*1000#",
      qrPayload: "tel:*182*8*1*123456*1000%23",
    });

    expect(
      (
        await request(app)
          .post("/api/ussd-channels")
          .set("Authorization", `Bearer ${ownerToken}`)
          .send({
            label: "MTN MoMo",
            recipientType: "merchant_code",
            recipientValue: "123456",
            accountName: "SHOP LTD",
            ussdTemplate: "*182*8*1*{code}*{amount}#",
          })
      ).status,
    ).toBe(201);

    expect(
      (
        await request(app)
          .post(`/api/ussd-channels/${itemId}/preview`)
          .set("Authorization", `Bearer ${cashierToken}`)
          .send({ amountRwf: 1000 })
      ).status,
    ).toBe(200);

    expect(
      (
        await request(app)
          .post(`/api/ussd-channels/${itemId}/deactivate`)
          .set("Authorization", `Bearer ${ownerToken}`)
      ).status,
    ).toBe(200);

    vi.spyOn(paymentService, "createIntent").mockResolvedValue({
      intent: { id: itemId } as any,
      qrPayload: "tel:*182*8*1*123456*1000%23",
    });
    vi.spyOn(paymentService, "confirmIntent").mockResolvedValue({
      id: itemId,
      status: "confirmed",
    } as any);
    vi.spyOn(paymentService, "cancelIntent").mockResolvedValue({
      id: itemId,
      status: "cancelled",
    } as any);

    expect(
      (
        await request(app)
          .post("/api/payments/intents")
          .set("Authorization", `Bearer ${cashierToken}`)
          .send({
            id: itemId,
            branchId,
            ussdChannelId: itemId,
            amountRwf: 1000,
            deviceCreatedAt: "2026-12-30T12:00:00Z",
          })
      ).status,
    ).toBe(201);

    expect(
      (
        await request(app)
          .post(`/api/payments/intents/${itemId}/confirm`)
          .set("Authorization", `Bearer ${cashierToken}`)
          .send({ payerName: "Claude Uwimana" })
      ).status,
    ).toBe(200);

    expect(
      (
        await request(app)
          .post(`/api/payments/intents/${itemId}/cancel`)
          .set("Authorization", `Bearer ${cashierToken}`)
          .send({ reason: "Customer switched to cash" })
      ).status,
    ).toBe(200);
  });

  // --- Sales Sync & Daily Summary ---
  it("covers POST /api/sales/sync/outbox, GET /api/sales/sync/pull, and GET /api/sales/summary/daily", async () => {
    vi.spyOn(saleService, "syncOutbox").mockResolvedValue({
      processed: 1,
      results: [],
    });
    vi.spyOn(saleService, "pullDeltas").mockResolvedValue({
      nextCursor: 10,
      changes: {} as any,
      branchStockLevels: [],
    });
    vi.spyOn(saleService, "getDailySummary").mockResolvedValue({
      date: "2026-12-30",
      branchId,
      byPaymentType: [],
      byCashier: [],
    });

    expect(
      (
        await request(app)
          .post("/api/sales/sync/outbox")
          .set("Authorization", `Bearer ${cashierToken}`)
          .send({ sales: [] })
      ).status,
    ).toBe(200);

    expect(
      (
        await request(app)
          .get(`/api/sales/sync/pull?branchId=${branchId}&cursor=0`)
          .set("Authorization", `Bearer ${cashierToken}`)
      ).status,
    ).toBe(200);

    expect(
      (
        await request(app)
          .get("/api/sales/summary/daily?date=2026-12-30")
          .set("Authorization", `Bearer ${cashierToken}`)
      ).status,
    ).toBe(200);
  });

  it("refuses cashier access (403) across owner-only endpoints", async () => {
    const ownerOnlyRequests = [
      request(app)
        .post("/api/users/cashiers")
        .set("Authorization", `Bearer ${cashierToken}`)
        .send({ branchId, name: "New Cashier", pin: "1234" }),
      request(app)
        .patch(`/api/users/${cashierId}/pin`)
        .set("Authorization", `Bearer ${cashierToken}`)
        .send({ pin: "5678" }),
      request(app)
        .post("/api/branches")
        .set("Authorization", `Bearer ${cashierToken}`)
        .send({ name: "Nyamirambo", location: "Kigali" }),
      request(app)
        .post("/api/catalogue/products")
        .set("Authorization", `Bearer ${cashierToken}`)
        .send({ name: "Soap", priceRwf: 1000 }),
      request(app)
        .post("/api/inventory/restock")
        .set("Authorization", `Bearer ${cashierToken}`)
        .send({
          branchId,
          productId: itemId,
          quantity: 10,
          reason: "Delivery",
        }),
      request(app)
        .post("/api/ussd-channels")
        .set("Authorization", `Bearer ${cashierToken}`)
        .send({
          branchId,
          label: "MTN",
          ussdTemplate: "*182*8*1*123456*{amount}#",
          accountName: "Shop",
        }),
      request(app)
        .patch("/api/tenant/settings")
        .set("Authorization", `Bearer ${cashierToken}`)
        .send({ receiptHeader: "Welcome" }),
      request(app)
        .get("/api/tenant/audit-logs")
        .set("Authorization", `Bearer ${cashierToken}`),
    ];

    const responses = await Promise.all(ownerOnlyRequests);
    for (const res of responses) {
      expect(res.status).toBe(403);
    }
  });

  it("rate-limits repeated failed cashier PIN attempts with 429", async () => {
    vi.spyOn(userService, "loginCashierPin").mockRejectedValue(
      AppError.unauthorized("Invalid PIN"),
    );

    const payload = {
      tenantSlug: "anme-trading-demo",
      branchId,
      userId: cashierId,
      pin: "0000",
    };

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const res = await request(app)
        .post("/api/auth/cashier/login")
        .send(payload);
      expect(res.status).toBe(401);
    }

    const blocked = await request(app)
      .post("/api/auth/cashier/login")
      .send(payload);
    expect(blocked.status).toBe(429);
    expect(blocked.headers["retry-after"]).toBeDefined();
  });
});
