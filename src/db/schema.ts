import {
  pgTable,
  pgEnum,
  uuid,
  varchar,
  text,
  integer,
  boolean,
  timestamp,
  numeric,
  jsonb,
  serial,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";

// --- Enums ---
export const tenantStatusEnum = pgEnum("tenant_status", [
  "active",
  "suspended",
  "archived",
]);
export const tenantKindEnum = pgEnum("tenant_kind", [
  "grocery",
  "pharmacy",
  "restaurant",
  "boutique",
  "electronics",
  "cosmetics",
  "stationery",
  "hardware",
  "other",
]);
export const userRoleEnum = pgEnum("user_role", [
  "owner",
  "cashier",
  "manager",
]);
export const branchStatusEnum = pgEnum("branch_status", ["active", "closed"]);
export const taxModeEnum = pgEnum("tax_mode", ["inclusive", "exclusive"]);
export const movementTypeEnum = pgEnum("movement_type", [
  "sale",
  "restock",
  "adjustment",
  "refund",
]);

export const paymentMethodEnum = pgEnum("payment_method", ["cash", "ussd"]);

export const intentStatusEnum = pgEnum("intent_status", [
  "pending",
  "confirmed",
  "cancelled",
]);

export const loyaltyDiscountTypeEnum = pgEnum("loyalty_discount_type", [
  "percent",
  "fixed",
]);
export const contactReportCategoryEnum = pgEnum("contact_report_category", [
  "bug",
  "client_incident",
  "setup",
  "other",
]);

// --- 1. Tenancy, Flags & Settings ---
export const tenants = pgTable("tenants", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: varchar("name", { length: 120 }).notNull(),
  slug: varchar("slug", { length: 80 }).notNull().unique(),
  status: tenantStatusEnum("status").default("active").notNull(),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  planName: varchar("plan_name", { length: 50 }).default("pilot").notNull(),
  kind: tenantKindEnum("kind").default("grocery").notNull(),
  // Brand logo hosted on R2 (or any HTTPS URL). Used across the app:
  // login picker, shell/owner header, partner directory and public profile.
  logoUrl: text("logo_url"),

  // Public partner directory (/api/public/partners). Opt-in per shop.
  isPartner: boolean("is_partner").default(false).notNull(),
  acceptsOnlineOrders: boolean("accepts_online_orders")
    .default(false)
    .notNull(),

  // Feature flags (Rule 2: locks extras, never survival)
  maxBranches: integer("max_branches").default(3).notNull(),
  maxUsers: integer("max_users").default(10).notNull(),
  historyDays: integer("history_days").default(90).notNull(),
  receiptBranding: boolean("receipt_branding").default(true).notNull(),
  loyaltyDiscounts: boolean("loyalty_discounts").default(false).notNull(),
  advancedExports: boolean("advanced_exports").default(false).notNull(),

  // Optional Loyalty Rule
  loyaltyMinScore: integer("loyalty_min_score").default(5).notNull(),
  loyaltyMinBasketRwf: integer("loyalty_min_basket_rwf")
    .default(10000)
    .notNull(),
  loyaltyDiscountType: loyaltyDiscountTypeEnum("loyalty_discount_type")
    .default("percent")
    .notNull(),
  loyaltyDiscountValue: integer("loyalty_discount_value").default(5).notNull(),

  // Receipt Settings (Rule 9: no fiscal claims)
  receiptLogoUrl: text("receipt_logo_url"),
  receiptHeader: text("receipt_header"),
  receiptFooter: text("receipt_footer").default(
    "Thank you for shopping with us!",
  ),
  businessPhone: varchar("business_phone", { length: 40 }),
  businessAddress: text("business_address"),
  businessTin: varchar("business_tin", { length: 40 }),
  receiptVisibility: jsonb("receipt_visibility")
    .$type<{
      showTin: boolean;
      showPhone: boolean;
      showAddress: boolean;
      showTaxBreakdown: boolean;
    }>()
    .default({
      showTin: true,
      showPhone: true,
      showAddress: true,
      showTaxBreakdown: true,
    })
    .notNull(),

  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

// --- 2. Branches ---
export const branches = pgTable(
  "branches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 120 }).notNull(),
    location: varchar("location", { length: 200 }),
    status: branchStatusEnum("status").default("active").notNull(),
    syncCursor: serial("sync_cursor").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("branches_tenant_idx").on(t.tenantId)],
);

// --- 3. Users (Owner + Branch-bound Cashiers) ---
export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id").references(() => branches.id, {
      onDelete: "restrict",
    }),
    name: varchar("name", { length: 120 }).notNull(),
    email: varchar("email", { length: 160 }),
    passwordHash: text("password_hash"),
    mustChangePassword: boolean("must_change_password")
      .default(false)
      .notNull(),
    pinHash: text("pin_hash"),
    role: userRoleEnum("role").notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    syncCursor: serial("sync_cursor").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("users_tenant_idx").on(t.tenantId),
    uniqueIndex("users_email_unique_idx").on(t.email),
  ],
);

// --- 4. Tax Groups, Categories & Products ---
export const taxGroups = pgTable(
  "tax_groups",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 80 }).notNull(),
    ratePercent: numeric("rate_percent", { precision: 5, scale: 2 }).notNull(),
    mode: taxModeEnum("mode").default("inclusive").notNull(),
    isDefault: boolean("is_default").default(false).notNull(),
    syncCursor: serial("sync_cursor").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("tax_groups_tenant_idx").on(t.tenantId)],
);

// -------- 4.1 Categories ---------
export const categories = pgTable(
  "categories",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 100 }).notNull(),
    syncCursor: serial("sync_cursor").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("categories_tenant_idx").on(t.tenantId)],
);

// -------- 4.2 Products ---------
export const products = pgTable(
  "products",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id").references(() => categories.id, {
      onDelete: "set null",
    }),
    taxGroupId: uuid("tax_group_id").references(() => taxGroups.id, {
      onDelete: "set null",
    }),
    sku: varchar("sku", { length: 64 }),
    name: varchar("name", { length: 160 }).notNull(),
    unitLabel: varchar("unit_label", { length: 30 }).default("piece").notNull(),
    allowFractional: boolean("allow_fractional").default(false).notNull(),
    priceRwf: integer("price_rwf").notNull(),
    costRwf: integer("cost_rwf"),
    lowStockThreshold: numeric("low_stock_threshold", {
      precision: 12,
      scale: 3,
    })
      .default("5")
      .notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    syncCursor: serial("sync_cursor").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("products_tenant_idx").on(t.tenantId),
    index("products_tenant_cursor_idx").on(t.tenantId, t.syncCursor),
  ],
);

// --- 5. Inventory (Rule 5: Stock moves ONLY via movement rows) ---
export const stockMovements = pgTable(
  "stock_movements",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "restrict" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    type: movementTypeEnum("type").notNull(),
    quantityDelta: numeric("quantity_delta", {
      precision: 12,
      scale: 3,
    }).notNull(),
    reason: text("reason").notNull(),
    referenceSaleId: uuid("reference_sale_id"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    syncCursor: serial("sync_cursor").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("stock_movements_branch_product_idx").on(
      t.tenantId,
      t.branchId,
      t.productId,
    ),
    index("stock_movements_sale_idx").on(t.referenceSaleId),
  ],
);

// --- 6. Customers & Loyalty (Keyed by name only, score never decreases) ---
export const customers = pgTable(
  "customers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 140 }).notNull(),
    normalizedName: varchar("normalized_name", { length: 140 }).notNull(),
    loyaltyScore: integer("loyalty_score").default(0).notNull(),
    syncCursor: serial("sync_cursor").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("customers_tenant_norm_name_idx").on(
      t.tenantId,
      t.normalizedName,
    ),
  ],
);

// --- 7. USSD Channels (Rule 7: Data, not code) ---
export const ussdChannels = pgTable(
  "ussd_channels",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    label: varchar("label", { length: 80 }).notNull(),
    recipientType: varchar("recipient_type", { length: 30 }).notNull(),
    recipientValue: varchar("recipient_value", { length: 60 }).notNull(),
    accountName: varchar("account_name", { length: 120 }).notNull(),
    ussdTemplate: varchar("ussd_template", { length: 160 }).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    syncCursor: serial("sync_cursor").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("ussd_channels_tenant_idx").on(t.tenantId)],
);

// --- 8. Sales & Immutable Line Snapshots (Rules 3, 4, 6) ---
export const sales = pgTable(
  "sales",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "restrict" }),
    cashierId: uuid("cashier_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    customerId: uuid("customer_id").references(() => customers.id, {
      onDelete: "set null",
    }),
    receiptNumber: varchar("receipt_number", { length: 60 }).notNull(),
    subtotalRwf: integer("subtotal_rwf").notNull(),
    discountRwf: integer("discount_rwf").default(0).notNull(),
    taxTotalRwf: integer("tax_total_rwf").notNull(),
    totalRwf: integer("total_rwf").notNull(),
    paymentMethod: paymentMethodEnum("payment_method").notNull(),
    cashReceivedRwf: integer("cash_received_rwf"),
    changeGivenRwf: integer("change_given_rwf"),
    loyaltyAwarded: boolean("loyalty_awarded").default(false).notNull(),
    deviceCreatedAt: timestamp("device_created_at", {
      withTimezone: true,
    }).notNull(),
    syncedAt: timestamp("synced_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    syncCursor: serial("sync_cursor").notNull(),
  },
  (t) => [
    index("sales_tenant_branch_idx").on(t.tenantId, t.branchId),
    index("sales_tenant_date_idx").on(t.tenantId, t.deviceCreatedAt),
  ],
);

// -------- 8.1 Sale Items ---------
export const saleItems = pgTable(
  "sale_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    saleId: uuid("sale_id")
      .notNull()
      .references(() => sales.id, { onDelete: "cascade" }),
    productId: uuid("product_id").references(() => products.id, {
      onDelete: "set null",
    }),

    // Immutable snapshots at time of sale
    productName: varchar("product_name", { length: 160 }).notNull(),
    unitLabel: varchar("unit_label", { length: 30 }).notNull(),
    unitPriceRwf: integer("unit_price_rwf").notNull(),
    quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull(),
    taxName: varchar("tax_name", { length: 80 }).notNull(),
    taxRatePercent: numeric("tax_rate_percent", {
      precision: 5,
      scale: 2,
    }).notNull(),
    taxMode: taxModeEnum("tax_mode").notNull(),
    taxAmountRwf: integer("tax_amount_rwf").notNull(),
    roundedLineTotalRwf: integer("rounded_line_total_rwf").notNull(),
  },
  (t) => [index("sale_items_sale_idx").on(t.saleId)],
);

// --- 9. Payment Intents & Manual Confirmations (Rule 8) ---
export const paymentIntents = pgTable(
  "payment_intents",
  {
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "restrict" }),
    saleId: uuid("sale_id").references(() => sales.id, {
      onDelete: "set null",
    }),
    ussdChannelId: uuid("ussd_channel_id").references(() => ussdChannels.id, {
      onDelete: "set null",
    }),

    // Snapshot of channel & rendered string
    channelLabelSnapshot: varchar("channel_label_snapshot", {
      length: 80,
    }).notNull(),
    recipientAccountNameSnapshot: varchar("recipient_account_name_snapshot", {
      length: 120,
    }).notNull(),
    rawUssdString: varchar("raw_ussd_string", { length: 200 }).notNull(),
    amountRwf: integer("amount_rwf").notNull(),

    status: intentStatusEnum("status").default("pending").notNull(),
    payerName: varchar("payer_name", { length: 140 }),
    confirmedByUserId: uuid("confirmed_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    cancelledReason: text("cancelled_reason"),
    deviceCreatedAt: timestamp("device_created_at", {
      withTimezone: true,
    }).notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    syncCursor: serial("sync_cursor").notNull(),
  },
  (t) => [index("payment_intents_tenant_idx").on(t.tenantId)],
);

// --- 10. Audit Logs ---
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    action: varchar("action", { length: 80 }).notNull(),
    entityType: varchar("entity_type", { length: 60 }).notNull(),
    entityId: uuid("entity_id"),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("audit_logs_tenant_date_idx").on(t.tenantId, t.createdAt)],
);

// --- 11. Contact & Incident Reports ---
// Public intake for setup questions, bugs and incidents involving a visiting
// client. Read manually from the database (no admin web route, Rule 11).
export const contactReports = pgTable(
  "contact_reports",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id").references(() => tenants.id, {
      onDelete: "set null",
    }),
    category: contactReportCategoryEnum("category").default("other").notNull(),
    name: varchar("name", { length: 120 }),
    email: varchar("email", { length: 160 }),
    phone: varchar("phone", { length: 40 }),
    shopName: varchar("shop_name", { length: 120 }),
    pagePath: varchar("page_path", { length: 200 }),
    message: text("message").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("contact_reports_created_idx").on(t.createdAt)],
);
