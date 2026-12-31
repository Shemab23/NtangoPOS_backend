import "dotenv/config";
import { randomBytes, scryptSync } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb, closeDb } from "../db/client.js";
import {
  tenants,
  branches,
  users,
  taxGroups,
  categories,
  products,
  stockMovements,
  ussdChannels,
  customers,
  sales,
  saleItems,
} from "../db/schema.js";

const DEMO_TENANT_SLUG = "anme-trading-demo";

function hashSecret(plain: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(plain, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function assertExists<T>(value: T | undefined | null, label: string): T {
  if (value === undefined || value === null) {
    throw new Error(
      `Expected "${label}" to exist, but received empty/undefined.`,
    );
  }
  return value;
}

async function wipeDemoData() {
  const db = getDb();
  const existing = await db.query.tenants.findFirst({
    where: eq(tenants.slug, DEMO_TENANT_SLUG),
  });

  if (!existing) {
    console.log(
      `No demo tenant found with slug "${DEMO_TENANT_SLUG}". Nothing to wipe.`,
    );
    return;
  }

  await db.delete(tenants).where(eq(tenants.id, existing.id));
  console.log(
    `Wiped demo tenant "${existing.name}" (${existing.id}) and all related records.`,
  );
}

async function seedDemoData() {
  const db = getDb();

  // Clear any prior demo tenant safely before starting the seed transaction
  await wipeDemoData();

  console.log("Seeding NtangoPOS V1 demo data...");

  await db.transaction(async (tx) => {
    // 1. Tenant
    const [tenantRow] = await tx
      .insert(tenants)
      .values({
        name: "ANME Trading Group (Demo)",
        slug: DEMO_TENANT_SLUG,
        status: "active",
        planName: "pilot",
        // Listed in the public partner directory with online orders open.
        isPartner: true,
        acceptsOnlineOrders: true,
        maxBranches: 3,
        maxUsers: 10,
        historyDays: 365,
        receiptBranding: true,
        loyaltyDiscounts: true,
        advancedExports: true,
        loyaltyMinScore: 5,
        loyaltyMinBasketRwf: 10000,
        loyaltyDiscountType: "percent",
        loyaltyDiscountValue: 5,
        receiptHeader: "ANME TRADING GROUP LTD\nKigali, Rwanda",
        receiptFooter: "Murakoze guhaha natwe!",
        businessPhone: "+250 788 000 111",
        businessAddress: "KN 4 Ave, Kigali",
        businessTin: "100000000",
      })
      .returning();

    const tenant = assertExists(tenantRow, "tenant");

    // 2. Branches
    const insertedBranches = await tx
      .insert(branches)
      .values([
        {
          tenantId: tenant.id,
          name: "Downtown HQ",
          location: "Nyarugenge, Kigali",
          status: "active",
        },
        {
          tenantId: tenant.id,
          name: "Nyabugogo Branch",
          location: "Nyabugogo Market",
          status: "active",
        },
        {
          tenantId: tenant.id,
          name: "Remera Branch",
          location: "Gisimenti, Remera",
          status: "active",
        },
      ])
      .returning();

    const hqBranch = assertExists(insertedBranches[0], "hqBranch");
    const nyabugogoBranch = assertExists(
      insertedBranches[1],
      "nyabugogoBranch",
    );

    // 3. Owner + Branch Cashiers
    const demoOwnerPassword =
      process.env.DEMO_OWNER_PASSWORD ?? "DemoOwner2026!";
    const demoHqPin = process.env.DEMO_HQ_PIN ?? "1234";
    const demoNybPin = process.env.DEMO_NYB_PIN ?? "5678";

    const insertedUsers = await tx
      .insert(users)
      .values([
        {
          tenantId: tenant.id,
          branchId: null,
          name: "Jean Claude (Owner)",
          email: "owner@anme-demo.rw",
          passwordHash: hashSecret(demoOwnerPassword),
          mustChangePassword: true,
          role: "owner",
          isActive: true,
        },
        {
          tenantId: tenant.id,
          branchId: hqBranch.id,
          name: "Aline Uwase",
          pinHash: hashSecret(demoHqPin),
          role: "cashier",
          isActive: true,
        },
        {
          tenantId: tenant.id,
          branchId: nyabugogoBranch.id,
          name: "Eric Mugisha",
          pinHash: hashSecret(demoNybPin),
          role: "cashier",
          isActive: true,
        },
      ])
      .returning();

    const owner = assertExists(insertedUsers[0], "owner");
    const cashier1 = assertExists(insertedUsers[1], "cashier1");

    // 4. Tax Groups
    const insertedTaxGroups = await tx
      .insert(taxGroups)
      .values([
        {
          tenantId: tenant.id,
          name: "VAT 18%",
          ratePercent: "18.00",
          mode: "inclusive",
          isDefault: true,
        },
        {
          tenantId: tenant.id,
          name: "Exempt",
          ratePercent: "0.00",
          mode: "inclusive",
          isDefault: false,
        },
      ])
      .returning();

    const vat18 = assertExists(insertedTaxGroups[0], "vat18");
    const exemptTax = assertExists(insertedTaxGroups[1], "exemptTax");

    // 5. Categories
    const insertedCategories = await tx
      .insert(categories)
      .values([
        { tenantId: tenant.id, name: "Beverages" },
        { tenantId: tenant.id, name: "Grains & Staples" },
        { tenantId: tenant.id, name: "Household" },
      ])
      .returning();

    const beveragesCat = assertExists(insertedCategories[0], "beveragesCat");
    const grainsCat = assertExists(insertedCategories[1], "grainsCat");
    const householdCat = assertExists(insertedCategories[2], "householdCat");

    // 6. Products
    const insertedProducts = await tx
      .insert(products)
      .values([
        {
          tenantId: tenant.id,
          categoryId: beveragesCat.id,
          taxGroupId: vat18.id,
          sku: "BEV-001",
          name: "Inyange Water 500ml",
          unitLabel: "piece",
          allowFractional: false,
          priceRwf: 500,
          costRwf: 350,
          lowStockThreshold: "24",
        },
        {
          tenantId: tenant.id,
          categoryId: grainsCat.id,
          taxGroupId: exemptTax.id,
          sku: "GRN-001",
          name: "Basmati Rice (Bulk)",
          unitLabel: "kg",
          allowFractional: true,
          priceRwf: 1800,
          costRwf: 1450,
          lowStockThreshold: "15",
        },
        {
          tenantId: tenant.id,
          categoryId: householdCat.id,
          taxGroupId: vat18.id,
          sku: "HSH-001",
          name: "Laundry Soap Bar",
          unitLabel: "piece",
          allowFractional: false,
          priceRwf: 1200,
          costRwf: 900,
          lowStockThreshold: "10",
        },
      ])
      .returning();

    // 7. Initial Stock Movements (Guard against empty list before insert)
    const initialMovements = insertedProducts.flatMap((prod) => [
      {
        tenantId: tenant.id,
        branchId: hqBranch.id,
        productId: prod.id,
        type: "restock" as const,
        quantityDelta: "100.000",
        reason: "Initial opening stock",
        createdByUserId: owner.id,
      },
      {
        tenantId: tenant.id,
        branchId: nyabugogoBranch.id,
        productId: prod.id,
        type: "restock" as const,
        quantityDelta: "50.000",
        reason: "Initial opening stock",
        createdByUserId: owner.id,
      },
    ]);

    if (initialMovements.length > 0) {
      await tx.insert(stockMovements).values(initialMovements);
    }

    // 8. USSD Channels
    await tx.insert(ussdChannels).values([
      {
        tenantId: tenant.id,
        label: "MTN MoMo Pay",
        recipientType: "merchant_code",
        recipientValue: "123456",
        accountName: "ANME TRADING GROUP LTD",
        ussdTemplate: "*182*8*1*{code}*{amount}#",
        isActive: true,
      },
      {
        tenantId: tenant.id,
        label: "Airtel Money",
        recipientType: "merchant_code",
        recipientValue: "654321",
        accountName: "ANME TRADING GROUP",
        ussdTemplate: "*182*8*1*{code}*{amount}#",
        isActive: true,
      },
    ]);

    // 9. Sample Customer & Sale (Safe SKU lookup instead of index)
    const [customerRow] = await tx
      .insert(customers)
      .values({
        tenantId: tenant.id,
        name: "Patrick Habimana",
        normalizedName: "patrick habimana",
        loyaltyScore: 1,
      })
      .returning();

    const customer = assertExists(customerRow, "customer");
    const riceProduct = insertedProducts.find((p) => p.sku === "GRN-001");

    if (riceProduct) {
      const saleUuid = "11111111-1111-4111-8111-111111111111";

      await tx.insert(sales).values({
        id: saleUuid,
        tenantId: tenant.id,
        branchId: hqBranch.id,
        cashierId: cashier1.id,
        customerId: customer.id,
        receiptNumber: "HQ-00001",
        subtotalRwf: 1300,
        discountRwf: 0,
        taxTotalRwf: 0,
        totalRwf: 1300,
        paymentMethod: "cash",
        cashReceivedRwf: 2000,
        changeGivenRwf: 700,
        loyaltyAwarded: true,
        deviceCreatedAt: new Date(),
      });

      await tx.insert(saleItems).values({
        tenantId: tenant.id,
        saleId: saleUuid,
        productId: riceProduct.id,
        productName: riceProduct.name,
        unitLabel: riceProduct.unitLabel,
        unitPriceRwf: riceProduct.priceRwf,
        quantity: "0.700",
        taxName: exemptTax.name,
        taxRatePercent: exemptTax.ratePercent,
        taxMode: exemptTax.mode,
        taxAmountRwf: 0,
        roundedLineTotalRwf: 1300,
      });

      await tx.insert(stockMovements).values({
        tenantId: tenant.id,
        branchId: hqBranch.id,
        productId: riceProduct.id,
        type: "sale",
        quantityDelta: "-0.700",
        reason: "POS Sale HQ-00001",
        referenceSaleId: saleUuid,
        createdByUserId: cashier1.id,
      });
    } else {
      console.warn(
        'Skipping sample sale: product "GRN-001" was not found in insertedProducts.',
      );
    }
  });

  console.log("\nDemo seed complete!");
}

async function main() {
  const mode = process.argv[2];
  try {
    await seedDemoData();
  } finally {
    await closeDb();
  }
}

main().catch((err) => {
  console.error("Demo script failed:", err);
  process.exit(1);
});
