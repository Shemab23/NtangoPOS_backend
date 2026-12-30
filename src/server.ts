import { app } from "./app";
import { getEnv } from "./config/env";
import { closeDb } from "./db/client";

const env = getEnv();

const server = app.listen(env.PORT, () => {
  console.log(
    `NtangoPOS API listening on http://localhost:${env.PORT} (${env.NODE_ENV})`,
  );
});

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;

  console.log(`\nReceived ${signal}, shutting down gracefully...`);

  server.close(async () => {
    try {
      await closeDb();
      console.log("Closed HTTP server and database pools. Exiting.");
      process.exit(0);
    } catch (error) {
      console.error("Error during shutdown:", error);
      process.exit(1);
    }
  });

  setTimeout(() => {
    console.error("Forced exit after shutdown timeout");
    process.exit(1);
  }, 10_000).unref();
}

process.once("SIGTERM", () => {
  void shutdown("SIGTERM");
});

process.once("SIGINT", () => {
  void shutdown("SIGINT");
});
