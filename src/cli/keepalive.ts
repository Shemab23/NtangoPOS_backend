import { getEnv } from "../config/env";
import { closeDb, getPool } from "../db/client";

async function main(): Promise<void> {
  if (!getEnv().DATABASE_URL) {
    console.log("DATABASE_URL is not configured - skipping keep-alive ping.");
    return;
  }

  const result = await getPool().query<{ now: Date }>("select now() as now");
  const now = result.rows[0]?.now;
  console.log(
    `Supabase keep-alive OK at ${now instanceof Date ? now.toISOString() : "now"}`,
  );
}

main()
  .catch((error: unknown) => {
    console.error("Supabase keep-alive failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb();
  });
