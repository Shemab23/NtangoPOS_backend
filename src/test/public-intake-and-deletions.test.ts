import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { app } from "../app.js";
import { getEnv } from "../config/env.js";
import { signAuthToken } from "../lib/token.js";
import { AppError } from "../lib/errors.js";
import { tenantService } from "../services/tenant.service.js";
import { contactService } from "../services/contact.service.js";
import { userService } from "../services/user.service.js";
import { deletionService, HARD_DELETE_CASCADE_LIMIT } from "../services/deletion.service.js";
import * as dbClient from "../db/client.js";
import { clearPinRateLimitForTests } from "../routes/auth.route.js";

const tenantA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ownerId = "11111111-1111-4111-8111-111111111111";
const cashierId = "33333333-3333-4333-8333-333333333333";
const branchId = "22222222-2222-4222-8222-222222222222";
const secret = getEnv().AUTH_SECRET;

const ownerToken = signAuthToken(
  { tenantId: tenantA, userId: ownerId, role: "owner", branchId: null },
  secret,
);
const cashierToken = signAuthToken(
  { tenantId: tenantA, userId: cashierId, role: "cashier", branchId },
  secret,
);

describe("public tenant directory, contact reports and staff PIN login", () => {
  beforeEach(() => {
    clearPinRateLimitForTests();
    vi.restoreAllMocks();
    vi.spyOn(dbClient, "getDb").mockReturnValue({
      transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({}),
    } as never);
  });

  it("GET /api/public/tenants returns the login business picker", async () => {
    const spy = vi.spyOn(tenantService, "listPublicTenants").mockResolvedValue([
      {
        id: tenantA,
        slug: "anme-trading-demo",
        name: "ANME Trading Group (Demo)",
        kind: "grocery",
        logoUrl: "https://cdn.example.com/logo.webp",
        businessAddress: "KN 4 Ave, Kigali",
        branches: [{ id: branchId, name: "Downtown HQ", location: "Nyarugenge" }],
      },
    ]);

    const res = await request(app).get("/api/public/tenants");

    expect(res.status).toBe(200);
    expect(spy).toHaveBeenCalledOnce();
    expect(res.body.tenants[0].slug).toBe("anme-trading-demo");
    expect(res.body.tenants[0].kind).toBe("grocery");
    expect(res.body.tenants[0].branches).toHaveLength(1);
  });

  it("POST /api/public/contact-reports stores a client incident report", async () => {
    const spy = vi.spyOn(contactService, "create").mockResolvedValue({
      id: "99999999-9999-4999-8999-999999999999",
      category: "client_incident",
      createdAt: new Date("2026-01-01T00:00:00Z"),
      tenantId: tenantA,
    });

    const res = await request(app)
      .post("/api/public/contact-reports")
      .send({
        category: "client_incident",
        name: "Aline",
        email: "aline@example.rw",
        tenantSlug: "anme-trading-demo",
        message: "A visiting client was charged twice at the counter.",
      });

    expect(res.status).toBe(201);
    expect(res.body.report.category).toBe("client_incident");
    expect(spy).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        category: "client_incident",
        message: "A visiting client was charged twice at the counter.",
      }),
    );
  });

  it("POST /api/public/contact-reports rejects a too-short message", async () => {
    const spy = vi.spyOn(contactService, "create").mockResolvedValue({} as never);
    const res = await request(app)
      .post("/api/public/contact-reports")
      .send({ category: "bug", message: "oops" });

    expect(res.status).toBe(400);
    expect(spy).not.toHaveBeenCalled();
  });

  it("POST /api/auth/staff/login signs staff in with only business + PIN", async () => {
    const spy = vi.spyOn(userService, "loginStaffPin").mockResolvedValue({
      user: {
        id: cashierId,
        tenantId: tenantA,
        branchId,
        name: "Aline",
        role: "cashier",
        isActive: true,
      } as never,
      branch: { id: branchId, name: "Downtown HQ" } as never,
      tenant: {
        id: tenantA,
        name: "ANME Trading Group (Demo)",
        slug: "anme-trading-demo",
        kind: "grocery",
        logoUrl: null,
      },
    });

    const res = await request(app)
      .post("/api/auth/staff/login")
      .send({ tenantSlug: "anme-trading-demo", pin: "1234" });

    expect(res.status).toBe(200);
    expect(res.body.token).toBeTypeOf("string");
    expect(res.body.branch.id).toBe(branchId);
    expect(res.body.tenant.kind).toBe("grocery");
    expect(spy).toHaveBeenCalledWith(expect.anything(), {
      tenantSlug: "anme-trading-demo",
      pin: "1234",
    });
  });

  it("rate-limits repeated failed staff PIN attempts with 429", async () => {
    vi.spyOn(userService, "loginStaffPin").mockRejectedValue(
      AppError.unauthorized("PIN did not match anyone at this business"),
    );

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const res = await request(app)
        .post("/api/auth/staff/login")
        .send({ tenantSlug: "anme-trading-demo", pin: "0000" });
      expect(res.status).toBe(401);
    }
    const blocked = await request(app)
      .post("/api/auth/staff/login")
      .send({ tenantSlug: "anme-trading-demo", pin: "0000" });
    expect(blocked.status).toBe(429);
  });
});

describe("guarded hard-delete routes", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(dbClient, "getDb").mockReturnValue({
      transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({}),
    } as never);
  });

  it("wires owner-only DELETE endpoints to the guarded deletion service", async () => {
    const userSpy = vi
      .spyOn(deletionService, "deleteCashier")
      .mockResolvedValue({ deleted: true, id: cashierId });
    const branchSpy = vi
      .spyOn(deletionService, "deleteBranch")
      .mockResolvedValue({ deleted: true, id: branchId });
    const productSpy = vi
      .spyOn(deletionService, "deleteProduct")
      .mockResolvedValue({ deleted: true, id: branchId });
    const categorySpy = vi
      .spyOn(deletionService, "deleteCategory")
      .mockResolvedValue({ deleted: true, id: branchId });
    const taxSpy = vi
      .spyOn(deletionService, "deleteTaxGroup")
      .mockResolvedValue({ deleted: true, id: branchId });
    const channelSpy = vi
      .spyOn(deletionService, "deleteChannel")
      .mockResolvedValue({ deleted: true, id: branchId });

    const requests = [
      request(app).delete(`/api/users/${cashierId}`),
      request(app).delete(`/api/branches/${branchId}`),
      request(app).delete(`/api/catalogue/products/${branchId}`),
      request(app).delete(`/api/catalogue/categories/${branchId}`),
      request(app).delete(`/api/catalogue/tax-groups/${branchId}`),
      request(app).delete(`/api/ussd-channels/${branchId}`),
    ];
    for (const req of requests) {
      const res = await req.set("Authorization", `Bearer ${ownerToken}`);
      expect(res.status).toBe(200);
      expect(res.body.deleted).toBe(true);
    }

    expect(userSpy).toHaveBeenCalledWith(
      expect.anything(),
      tenantA,
      ownerId,
      cashierId,
    );
    expect(branchSpy).toHaveBeenCalledWith(
      expect.anything(),
      tenantA,
      ownerId,
      branchId,
    );
    expect(productSpy).toHaveBeenCalled();
    expect(categorySpy).toHaveBeenCalled();
    expect(taxSpy).toHaveBeenCalled();
    expect(channelSpy).toHaveBeenCalled();

    const forbidden = await request(app)
      .delete(`/api/users/${cashierId}`)
      .set("Authorization", `Bearer ${cashierToken}`);
    expect(forbidden.status).toBe(403);
  });

  it("keeps the cascade threshold small", () => {
    expect(HARD_DELETE_CASCADE_LIMIT).toBe(3);
  });

  function fakeDb(record: unknown, counts: number[]) {
    let index = 0;
    const deleted: unknown[] = [];
    const db = {
      query: {
        users: { findFirst: async () => record },
      },
      select: () => ({
        from: () => ({
          where: async () => [{ value: counts[index++] ?? 0 }],
        }),
      }),
      delete: () => ({
        where: async (where: unknown) => {
          deleted.push(where);
          return [];
        },
      }),
      insert: () => ({
        values: () => ({
          returning: async () => [{ id: "audit-1" }],
        }),
      }),
    };
    return { db, deleted };
  }

  const cashierRow = {
    id: cashierId,
    tenantId: tenantA,
    role: "cashier",
    name: "Aline",
  };

  it("blocks deleting staff with sales history or more than 3 linked rows", async () => {
    const withSales = fakeDb(cashierRow, [1, 0, 0, 0]);
    await expect(
      deletionService.deleteCashier(
        withSales.db as never,
        tenantA,
        ownerId,
        cashierId,
      ),
    ).rejects.toMatchObject({ code: "HARD_DELETE_BLOCKED" });
    expect(withSales.deleted).toHaveLength(0);

    const tooManyLinked = fakeDb(cashierRow, [0, 0, 2, 2]);
    await expect(
      deletionService.deleteCashier(
        tooManyLinked.db as never,
        tenantA,
        ownerId,
        cashierId,
      ),
    ).rejects.toMatchObject({ code: "HARD_DELETE_BLOCKED" });
    expect(tooManyLinked.deleted).toHaveLength(0);
  });

  it("permanently deletes a minor staff mistake within the threshold and audits it", async () => {
    const minor = fakeDb(cashierRow, [0, 0, 1, 1]);
    const result = await deletionService.deleteCashier(
      minor.db as never,
      tenantA,
      ownerId,
      cashierId,
    );
    expect(result).toEqual({ deleted: true, id: cashierId });
    expect(minor.deleted).toHaveLength(1);
  });
});
