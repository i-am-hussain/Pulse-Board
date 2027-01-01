import http from "node:http";
import { createApp } from "./app.ts";
import { createRealtime } from "./realtime/io.ts";
import { connectDb, disconnectDb, startMemoryDb, stopMemoryDb } from "./db.ts";
import { env } from "./config/env.ts";
import { logger } from "./lib/logger.ts";
import { DEFAULT_DEMO_PASSWORD, seedDatabase } from "./scripts/seedData.ts";

async function main() {
  let uri = env.MONGODB_URI;
  const usingMemoryDb = !uri;

  if (usingMemoryDb) {
    logger.warn(
      "MONGODB_URI is not set. Starting a temporary in-memory MongoDB with demo data. Data is lost on restart. Set MONGODB_URI for persistent storage.",
    );
    uri = await startMemoryDb();
  }

  await connectDb(uri!);

  if (usingMemoryDb) {
    const seeded = await seedDatabase({
      demoPassword: env.DEMO_PASSWORD || DEFAULT_DEMO_PASSWORD,
      emailDomain: env.DEMO_EMAIL_DOMAIN,
    });
    logger.info("Seeded in-memory development data", {
      workspaceSlug: seeded.workspaceSlug,
      accounts: seeded.accounts.map((a) => a.email),
      demoPasswordSet: Boolean(seeded.demoPassword),
    });
  }

  const app = createApp();
  const server = http.createServer(app);
  const io = createRealtime(server);
  app.set("io", io);

  const host = env.isProduction ? "0.0.0.0" : "127.0.0.1";
  server.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EADDRINUSE") {
      logger.error(
        `Port ${env.API_PORT} is already in use. Set API_PORT in .env to a free port and try again.`,
      );
    } else {
      logger.error("HTTP server error", { error: err.message });
    }
    process.exit(1);
  });

  server.listen(env.API_PORT, host, () => {
    logger.info("Pulseboard API is running", {
      host,
      port: env.API_PORT,
      env: env.NODE_ENV,
      allowedOrigins: env.CLIENT_ORIGINS,
      database: usingMemoryDb ? "in-memory (temporary)" : "MONGODB_URI",
    });
  });

  const shutdown = async (signal: string) => {
    logger.info("Shutting down", { signal });
    io.close();
    server.close(async () => {
      await disconnectDb();
      await stopMemoryDb();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  logger.error("Fatal startup error", {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
