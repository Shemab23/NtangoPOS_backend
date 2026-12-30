import { describe, expect, it, vi } from "vitest";
import { saleService } from "../services/sale.service";
import { paymentService } from "../services/payment.service";
import { customerService } from "../services/customer.service";
import { inventoryService } from "../services/inventory.service";

describe("Core V1 Service Business Rules", () => {
  const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const branchId = "22222222-2222-4222-8222-222222222222";
  const cashierId = "33333333-3333-4333-8333-333333333333";
  const saleId = "66666666-6666-4666-8666-666666666666";

  it("replaying the same sale UUID returns deduplicated: true without re-applying stock or loyalty", async () => {
    const existingSale = { id: saleId, tenantId, receiptNumber: "HQ-001" };
    const fakeDb = {
      query: {
        sales: { findFirst: vi.fn().mockResolvedValue(existingSale) },
      },
    } as any;

    const loyaltySpy = vi.spyOn(customerService, "awardSaleMark");
    const stockSpy = vi.spyOn(inventoryService, "recordSaleMovements");

    const result = await saleService.processSale(fakeDb, tenantId, {
      id: saleId,
      branchId,
      cashierId,
      receiptNumber: "HQ-001",
      payerName: "Alice",
      subtotalRwf: 1300,
      discountRwf: 0,
      taxTotalRwf: 0,
      totalRwf: 1300,
      paymentMethod: "cash",
      cashReceivedRwf: 2000,
      changeGivenRwf: 700,
      deviceCreatedAt: "2026-12-30T10:00:00Z",
      items: [
        {
          productName: "Rice",
          unitLabel: "kg",
          unitPriceRwf: 1800,
          quantity: 0.7,
          taxName: "Exempt",
          taxRatePercent: 0,
          taxMode: "inclusive",
          taxAmountRwf: 0,
          roundedLineTotalRwf: 1300,
        },
      ],
    });

    expect(result.deduplicated).toBe(true);
    expect(loyaltySpy).not.toHaveBeenCalled();
    expect(stockSpy).not.toHaveBeenCalled();
  });

  it("permanently blocks confirming a cancelled payment intent", async () => {
    const fakeDb = {
      query: {
        paymentIntents: {
          findFirst: vi.fn().mockResolvedValue({
            id: "55555555-5555-4555-8555-555555555555",
            tenantId,
            status: "cancelled",
          }),
        },
      },
    } as any;

    await expect(
      paymentService.confirmIntent(fakeDb, tenantId, cashierId, {
        intentId: "55555555-5555-4555-8555-555555555555",
        payerName: "Patrick",
      }),
    ).rejects.toThrow("Cancelled payment intents can never be confirmed");
  });
});
