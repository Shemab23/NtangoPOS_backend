import "dotenv/config";
import { randomBytes, scryptSync } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb, closeDb } from "../db/client.js";
import { tenants } from "../db/schema.js";

const DEMO_TENANT_SLUG = "anme-trading-demo";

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

async function main() {
  const mode = process.argv[2];
  try {
    await wipeDemoData();
  } finally {
    await closeDb();
  }
}

main().catch((err) => {
  console.error("Demo script failed:", err);
  process.exit(1);
});
