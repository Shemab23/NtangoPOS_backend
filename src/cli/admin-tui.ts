import "dotenv/config";
import { randomInt } from "node:crypto";
import { select, input, number, confirm } from "@inquirer/prompts";
import { count, eq } from "drizzle-orm";
import { ZodError } from "zod";
import { getDb, closeDb } from "../db/client.js";
import { tenants, branches, users, taxGroups, sales } from "../db/schema.js";
import { hashSecret } from "../lib/crypto.js";
import {
  cliProvisionTenantOwnerSchema,
  ownerPasswordSchema,
  TENANT_KINDS,
  logoUrlSchema,
} from "../config/schemas/index.js";
import {
  formatTenantWipeCounts,
  wipeTenantDataBySlug,
} from "../services/tenant-wipe.service.js";

function generateSuggestedPassword(length = 12): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const digits = "23456789";
  const symbols = "!@#$%&*";
  const all = upper + lower + digits + symbols;

  const chars = [
    upper[randomInt(upper.length)]!,
    lower[randomInt(lower.length)]!,
    digits[randomInt(digits.length)]!,
    symbols[randomInt(symbols.length)]!,
  ];

  while (chars.length < length) {
    chars.push(all[randomInt(all.length)]!);
  }

  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }

  return chars.join("");
}

function validatePasswordInline(val: string): true | string {
  const res = ownerPasswordSchema.safeParse(val);
  if (res.success) return true;
  return res.error.issues[0]?.message ?? "Invalid password format";
}

async function provisionNewPilotTenant() {
  console.log("\n--- Provision New Pilot Tenant & Owner ---");

  const tenantName = await input({
    message: "Business / Tenant Name:",
    validate: (v) => (v.trim().length >= 2 ? true : "At least 2 characters"),
  });

  const defaultSlug = tenantName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

  const tenantSlug = await input({
    message: "Tenant Slug (URL-safe):",
    default: defaultSlug,
    validate: (v) =>
      /^[a-z0-9-]+$/.test(v.trim())
        ? true
        : "Only lowercase letters, numbers, and hyphens",
  });

  const kind = await select({
    message: "Shop kind (defined list):",
    default: "grocery" as const,
    choices: TENANT_KINDS.map((value) => ({ name: value, value })),
  });

  const logoUrl = await input({
    message:
      "Brand logo URL from R2 (public https:// URL, leave blank to add later in the owner profile):",
    default: "",
    validate: (v) => {
      const trimmed = v.trim();
      if (trimmed.length === 0) return true;
      const parsed = logoUrlSchema.safeParse(trimmed);
      return parsed.success
        ? true
        : (parsed.error.issues[0]?.message ?? "Enter a full https:// URL");
    },
  });

  const initialBranchName = await input({
    message: "Initial Branch Name:",
    default: "Main Branch",
    validate: (v) => (v.trim().length >= 2 ? true : "At least 2 characters"),
  });

  const ownerName = await input({
    message: "Owner Full Name:",
    validate: (v) => (v.trim().length >= 2 ? true : "Required"),
  });

  const ownerEmail = await input({
    message: "Owner Login Email:",
    validate: (v) =>
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())
        ? true
        : "Enter a valid email address",
  });

  const suggestedPass = generateSuggestedPassword(12);
  const temporaryPassword = await input({
    message: "Temporary Owner Password (press Enter to use suggested):",
    default: suggestedPass,
    validate: validatePasswordInline,
  });

  const validated = cliProvisionTenantOwnerSchema.parse({
    tenantName,
    tenantSlug,
    ownerName,
    ownerEmail,
    temporaryPassword,
    initialBranchName,
    kind,
    logoUrl: logoUrl.trim().length > 0 ? logoUrl.trim() : null,
  });

  const db = getDb();

  const created = await db.transaction(async (tx) => {
    const [tenant] = await tx
      .insert(tenants)
      .values({
        name: validated.tenantName,
        slug: validated.tenantSlug,
        status: "active",
        planName: "pilot",
        kind: validated.kind,
        logoUrl: validated.logoUrl ?? null,
      })
      .returning();

    const [branch] = await tx
      .insert(branches)
      .values({
        tenantId: tenant!.id,
        name: validated.initialBranchName,
        status: "active",
      })
      .returning();

    const [owner] = await tx
      .insert(users)
      .values({
        tenantId: tenant!.id,
        branchId: null,
        name: validated.ownerName,
        email: validated.ownerEmail,
        passwordHash: hashSecret(validated.temporaryPassword),
        mustChangePassword: true,
        role: "owner",
        isActive: true,
      })
      .returning();

    await tx.insert(taxGroups).values([
      {
        tenantId: tenant!.id,
        name: "VAT 18%",
        ratePercent: "18.00",
        mode: "inclusive",
        isDefault: true,
      },
      {
        tenantId: tenant!.id,
        name: "Exempt",
        ratePercent: "0.00",
        mode: "inclusive",
        isDefault: false,
      },
    ]);

    return { tenant: tenant!, branch: branch!, owner: owner! };
  });

  console.log("\n==========================================");
  console.log("PILOT TENANT PROVISIONED SUCCESSFULLY");
  console.log("==========================================");
  console.log(`Tenant ID   : ${created.tenant.id}`);
  console.log(`Tenant Name : ${created.tenant.name} (${created.tenant.slug})`);
  console.log(`Shop Kind   : ${created.tenant.kind}`);
  console.log(`Logo URL    : ${created.tenant.logoUrl ?? "(none yet)"}`);
  console.log(`Branch      : ${created.branch.name} (${created.branch.id})`);
  console.log(`Owner Email : ${created.owner.email}`);
  console.log(`Temp Pass   : ${validated.temporaryPassword}`);
  console.log(
    "Note        : Owner will be forced to change password on first login.",
  );
  console.log("==========================================\n");
}

async function pickTenant() {
  const db = getDb();
  const allTenants = await db.select().from(tenants).orderBy(tenants.createdAt);

  if (allTenants.length === 0) {
    console.log("\nNo tenants found in database.\n");
    return null;
  }

  const chosenId = await select({
    message: "Select a tenant:",
    choices: allTenants.map((t) => ({
      name: `${t.name} [${t.slug}] — ${t.status.toUpperCase()} (${t.planName})`,
      value: t.id,
    })),
  });

  return allTenants.find((t) => t.id === chosenId) ?? null;
}

async function inspectTenantDetails() {
  const tenant = await pickTenant();
  if (!tenant) return;

  const db = getDb();
  const [tenantBranches, tenantUsers, salesCountRows] = await Promise.all([
    db.select().from(branches).where(eq(branches.tenantId, tenant.id)),
    db.select().from(users).where(eq(users.tenantId, tenant.id)),
    db
      .select({ value: count() })
      .from(sales)
      .where(eq(sales.tenantId, tenant.id)),
  ]);

  console.log("\n==========================================");
  console.log(`TENANT: ${tenant.name} (${tenant.slug})`);
  console.log("==========================================");
  console.log(`ID               : ${tenant.id}`);
  console.log(`Status / Plan    : ${tenant.status} / ${tenant.planName}`);
  console.log(`Shop Kind        : ${tenant.kind}`);
  console.log(`Logo URL         : ${tenant.logoUrl ?? "(none)"}`);
  if (tenant.archivedAt) {
    console.log(`Archived At      : ${tenant.archivedAt.toISOString()}`);
  }
  console.log(
    `Limits           : maxBranches=${tenant.maxBranches}, maxUsers=${tenant.maxUsers}, historyDays=${tenant.historyDays}`,
  );
  console.log(
    `Feature Flags    : branding=${tenant.receiptBranding}, loyalty=${tenant.loyaltyDiscounts}, advExports=${tenant.advancedExports}`,
  );
  console.log(`Total Sales Sync : ${salesCountRows[0]?.value ?? 0}`);
  console.log("\n--- Branches ---");
  for (const b of tenantBranches) {
    console.log(`  • ${b.name} (${b.status}) — ID: ${b.id}`);
  }
  console.log("\n--- Users ---");
  for (const u of tenantUsers) {
    console.log(
      `  • [${u.role.toUpperCase()}] ${u.name} | active=${u.isActive} | email=${u.email ?? "PIN-only"} | mustChangePw=${u.mustChangePassword}`,
    );
  }
  console.log("==========================================\n");
}

async function editTenantFlagsAndStatus() {
  const tenant = await pickTenant();
  if (!tenant) return;

  const status = await select({
    message: "Tenant Status:",
    default: tenant.status,
    choices: [
      { name: "active", value: "active" as const },
      { name: "suspended", value: "suspended" as const },
      { name: "archived", value: "archived" as const },
    ],
  });

  const planName = await input({
    message: "Plan Name:",
    default: tenant.planName,
  });

  const kind = await select({
    message: "Shop kind (defined list):",
    default: tenant.kind,
    choices: TENANT_KINDS.map((value) => ({ name: value, value })),
  });

  const logoUrl = await input({
    message: "Brand logo URL from R2 (public https:// URL, blank to clear):",
    default: tenant.logoUrl ?? "",
    validate: (v) => {
      const trimmed = v.trim();
      if (trimmed.length === 0) return true;
      const parsed = logoUrlSchema.safeParse(trimmed);
      return parsed.success
        ? true
        : (parsed.error.issues[0]?.message ?? "Enter a full https:// URL");
    },
  });

  const maxBranches =
    (await number({
      message: "Max Branches:",
      default: tenant.maxBranches,
      min: 1,
    })) ?? tenant.maxBranches;

  const maxUsers =
    (await number({
      message: "Max Users:",
      default: tenant.maxUsers,
      min: 1,
    })) ?? tenant.maxUsers;

  const historyDays =
    (await number({
      message: "History Days:",
      default: tenant.historyDays,
      min: 1,
    })) ?? tenant.historyDays;

  const receiptBranding = await confirm({
    message: "Enable Receipt Branding?",
    default: tenant.receiptBranding,
  });

  const loyaltyDiscounts = await confirm({
    message: "Enable Loyalty Discounts?",
    default: tenant.loyaltyDiscounts,
  });

  const advancedExports = await confirm({
    message: "Enable Advanced Exports?",
    default: tenant.advancedExports,
  });

  const db = getDb();
  await db
    .update(tenants)
    .set({
      status,
      archivedAt:
        status === "archived" ? (tenant.archivedAt ?? new Date()) : null,
      planName: planName.trim(),
      kind,
      logoUrl: logoUrl.trim().length > 0 ? logoUrl.trim() : null,
      maxBranches,
      maxUsers,
      historyDays,
      receiptBranding,
      loyaltyDiscounts,
      advancedExports,
      updatedAt: new Date(),
    })
    .where(eq(tenants.id, tenant.id));

  console.log(`\nUpdated flags and status for "${tenant.name}".\n`);
}

async function resetOwnerPasswordFlow() {
  const tenant = await pickTenant();
  if (!tenant) return;

  const db = getDb();
  const owners = await db
    .select()
    .from(users)
    .where(eq(users.tenantId, tenant.id));
  const ownerList = owners.filter((u) => u.role === "owner");

  if (ownerList.length === 0) {
    console.log("\nNo owner user found for this tenant.\n");
    return;
  }

  const ownerId = await select({
    message: "Select owner to reset password:",
    choices: ownerList.map((o) => ({
      name: `${o.name} (${o.email})`,
      value: o.id,
    })),
  });

  const suggestedPass = generateSuggestedPassword(12);
  const newTempPassword = await input({
    message: "New Temporary Password (press Enter to use suggested):",
    default: suggestedPass,
    validate: validatePasswordInline,
  });

  await db
    .update(users)
    .set({
      passwordHash: hashSecret(newTempPassword),
      mustChangePassword: true,
      updatedAt: new Date(),
    })
    .where(eq(users.id, ownerId));

  console.log("\n==========================================");
  console.log(`New Temp Password : ${newTempPassword}`);
  console.log("Owner will be forced to change password on next login.");
  console.log("==========================================\n");
}

async function softDeleteOrRestoreTenant() {
  const tenant = await pickTenant();
  if (!tenant) return;

  const db = getDb();

  if (tenant.status === "archived") {
    const restore = await confirm({
      message: `"${tenant.name}" is currently ARCHIVED. Restore it to active status?`,
      default: false,
    });
    if (!restore) return;

    await db
      .update(tenants)
      .set({
        status: "active",
        archivedAt: null,
        updatedAt: new Date(),
      })
      .where(eq(tenants.id, tenant.id));

    console.log(`\nRestored tenant "${tenant.name}" to active status.\n`);
    return;
  }

  console.log(
    `\nYou are about to SOFT-DELETE (archive) "${tenant.name}" (${tenant.slug}).`,
  );
  console.log(
    "All historical sales, stock movements, and branches remain intact in the database.",
  );
  console.log("Owner and cashier logins will be blocked until restored.\n");

  const typedSlug = await input({
    message: `Type the tenant slug "${tenant.slug}" to confirm soft-deletion:`,
  });

  if (typedSlug.trim() !== tenant.slug) {
    console.log("\nSlug mismatch — soft-delete cancelled.\n");
    return;
  }

  await db
    .update(tenants)
    .set({
      status: "archived",
      archivedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(tenants.id, tenant.id));

  console.log(`\nSoft-deleted (archived) tenant "${tenant.name}".\n`);
}

async function hardDeleteTenant() {
  const db = getDb();
  const allTenants = await db.select().from(tenants).orderBy(tenants.createdAt);

  if (allTenants.length === 0) {
    console.log("\nNo tenants found in database. Nothing to hard-delete.\n");
    return;
  }

  console.log("\n--- Hard-delete tenant (permanent wipe) ---");
  console.log("\nAll tenants in this database:");
  for (const t of allTenants) {
    console.log(
      `  • ${t.name} [${t.slug}] — ${t.status.toUpperCase()} (${t.planName}) — ${t.id}`,
    );
  }

  // Find the target by exact slug, exact name, or a partial slug/name match.
  // Nothing is deleted unless a real tenant row matches and is confirmed.
  let target: (typeof allTenants)[number] | null = null;
  while (!target) {
    const query = (
      await input({
        message:
          "Enter the tenant SLUG or NAME to hard-delete (leave blank to cancel):",
      })
    ).trim();
    if (!query) {
      console.log("\nHard delete cancelled. Nothing was deleted.\n");
      return;
    }
    const needle = query.toLowerCase();
    const exact = allTenants.filter(
      (t) =>
        t.slug.toLowerCase() === needle || t.name.toLowerCase() === needle,
    );
    const matches =
      exact.length > 0
        ? exact
        : allTenants.filter(
            (t) =>
              t.slug.toLowerCase().includes(needle) ||
              t.name.toLowerCase().includes(needle),
          );

    if (matches.length === 0) {
      console.log(
        `\nNo tenant matches "${query}". Nothing was deleted — check the slug or name and try again.\n`,
      );
      continue;
    }
    if (matches.length === 1) {
      target = matches[0]!;
      break;
    }

    const chosenId = await select({
      message: `"${query}" matched ${matches.length} tenants — choose the one to hard-delete:`,
      choices: [
        ...matches.map((t) => ({
          name: `${t.name} [${t.slug}] — ${t.status.toUpperCase()} (${t.planName})`,
          value: t.id,
        })),
        { name: "Cancel — delete nothing", value: "" },
      ],
    });
    if (!chosenId) {
      console.log("\nHard delete cancelled. Nothing was deleted.\n");
      return;
    }
    target = matches.find((t) => t.id === chosenId) ?? null;
  }

  // Re-read the chosen tenant from the database so stats always match the row
  // that will actually be deleted.
  const tenant = await db.query.tenants.findFirst({
    where: eq(tenants.id, target.id),
  });
  if (!tenant) {
    console.log("\nThat tenant no longer exists. Nothing was deleted.\n");
    return;
  }

  const [branchRows, userRows, saleRows] = await Promise.all([
    db.select({ value: count() }).from(branches).where(eq(branches.tenantId, tenant.id)),
    db.select({ value: count() }).from(users).where(eq(users.tenantId, tenant.id)),
    db.select({ value: count() }).from(sales).where(eq(sales.tenantId, tenant.id)),
  ]);

  console.log("\n==========================================");
  console.log("HARD DELETE (PERMANENT WIPE)");
  console.log("==========================================");
  console.log(`Tenant : ${tenant.name} (${tenant.slug})`);
  console.log(`ID     : ${tenant.id}`);
  console.log(
    `Rows   : ~${branchRows[0]?.value ?? 0} branches, ~${userRows[0]?.value ?? 0} users, ~${saleRows[0]?.value ?? 0} sales + catalogue, stock, payments, audit logs`,
  );
  console.log(
    "This permanently removes the tenant and EVERY row it owns. It cannot be undone.",
  );
  console.log(
    "Contact reports are kept (only unlinked from the tenant). Other tenants are untouched.",
  );
  console.log("==========================================\n");

  const typedSlug = await input({
    message: `Type the exact tenant slug "${tenant.slug}" to permanently delete it:`,
  });
  if (typedSlug.trim() !== tenant.slug) {
    console.log("\nSlug mismatch — hard delete cancelled. Nothing was deleted.\n");
    return;
  }

  const sure = await confirm({
    message: `Last chance: permanently wipe "${tenant.name}" [${tenant.slug}] and all of its data?`,
    default: false,
  });
  if (!sure) {
    console.log("\nHard delete cancelled. Nothing was deleted.\n");
    return;
  }

  const result = await db.transaction((tx) =>
    wipeTenantDataBySlug(tx, tenant.slug),
  );
  if (!result) {
    console.log(`\nNo tenant found with slug "${tenant.slug}". Nothing was deleted.\n`);
    return;
  }
  console.log(
    `\nPermanently deleted tenant "${result.tenant.name}" (${result.tenant.id}) and all related records: ${formatTenantWipeCounts(result.counts)}.\n`,
  );
}

async function main() {
  console.log("\nNtangoPOS Manual Admin TUI (Rule 11 CLI)");

  try {
    let running = true;
    while (running) {
      let action: string;
      try {
        action = await select({
          message: "What would you like to do?",
          choices: [
            {
              name: "1. Provision new pilot tenant + owner",
              value: "provision",
            },
            {
              name: "2. Inspect tenant, users, branches & sales stats",
              value: "inspect",
            },
            { name: "3. Edit tenant plan, flags & status", value: "flags" },
            { name: "4. Reset owner temporary password", value: "reset_pw" },
            {
              name: "5. Soft-delete (archive) or restore tenant",
              value: "archive",
            },
            {
              name: "6. Hard-delete tenant (permanently wipe all its data)",
              value: "hard_delete",
            },
            { name: "Exit", value: "exit" },
          ],
        });
      } catch (promptErr) {
        if (
          promptErr instanceof Error &&
          promptErr.name === "ExitPromptError"
        ) {
          break;
        }
        throw promptErr;
      }

      try {
        if (action === "provision") await provisionNewPilotTenant();
        else if (action === "inspect") await inspectTenantDetails();
        else if (action === "flags") await editTenantFlagsAndStatus();
        else if (action === "reset_pw") await resetOwnerPasswordFlow();
        else if (action === "archive") await softDeleteOrRestoreTenant();
        else if (action === "hard_delete") await hardDeleteTenant();
        else running = false;
      } catch (actionErr) {
        if (actionErr instanceof ZodError) {
          console.warn(
            `\n[Warning] Validation failed: ${actionErr.issues[0]?.message ?? "Invalid input"}\n`,
          );
        } else if (
          actionErr instanceof Error &&
          actionErr.name === "ExitPromptError"
        ) {
          console.log("\n[Cancelled] Returned to main menu.\n");
        } else {
          console.warn(
            `\n[Warning] Action failed: ${actionErr instanceof Error ? actionErr.message : String(actionErr)}\n`,
          );
        }
      }
    }
  } finally {
    await closeDb();
  }
}

main().catch((err) => {
  console.error("Admin TUI fatal error:", err);
  process.exit(1);
});
