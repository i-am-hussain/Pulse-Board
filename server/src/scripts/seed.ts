/**
 * Development-only seed script.
 * Creates the demo workspace, demo accounts, services, and incidents.
 * Usage: npm run seed   (requires MONGODB_URI to point at a running MongoDB)
 */
import { connectDb, disconnectDb } from "../db.ts";
import { env } from "../config/env.ts";
import { DEFAULT_DEMO_PASSWORD, seedDatabase } from "./seedData.ts";

async function main() {
  if (!env.MONGODB_URI) {
    console.error(
      "MONGODB_URI is not set. Set MONGODB_URI in .env (for example mongodb://127.0.0.1:27017/pulseboard) and run the seed again.",
    );
    process.exit(1);
  }
  if (env.isProduction) {
    console.error("Refusing to run the demo seed with NODE_ENV=production.");
    process.exit(1);
  }

  await connectDb(env.MONGODB_URI);
  const result = await seedDatabase({
    demoPassword: env.DEMO_PASSWORD || DEFAULT_DEMO_PASSWORD,
    emailDomain: env.DEMO_EMAIL_DOMAIN,
  });

  console.log("--- Pulseboard demo seed (DEVELOPMENT ONLY) ---");
  if (result.skipped) {
    console.log("Workspace already exists. Nothing changed.");
  } else {
    console.log("Demo data created.");
  }
  console.log(
    `Workspace: ${result.workspaceName}  (public page: /status/${result.workspaceSlug})`,
  );
  console.log("Demo accounts:");
  for (const account of result.accounts) {
    console.log(`  ${account.role.padEnd(10)} ${account.email}`);
  }
  console.log(
    `Demo password: ${result.demoPassword}  (development only — change or delete before any real use)`,
  );
}

main()
  .catch((err) => {
    console.error("Seed failed:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDb();
  });
