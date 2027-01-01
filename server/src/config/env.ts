import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

// Minimal .env loader (no dependency). Existing process.env values win.
function loadDotEnv() {
  // Only the project's own .env. Never read parent folders (another project may own those).
  const candidates = [path.resolve(process.cwd(), ".env")];
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    try {
      const text = fs.readFileSync(file, "utf8");
      for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#")) continue;
        const eq = line.indexOf("=");
        if (eq < 0) continue;
        const key = line.slice(0, eq).trim();
        let value = line.slice(eq + 1).trim();
        if (
          (value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'"))
        ) {
          value = value.slice(1, -1);
        }
        if (key && process.env[key] === undefined) process.env[key] = value;
      }
    } catch {
      // ignore unreadable env file
    }
    break;
  }
}

loadDotEnv();

const boolFromString = z
  .string()
  .optional()
  .transform((v) => v === "1" || v === "true");

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "production", "test"])
    .default("development"),
  // API_PORT (not PORT) so an inherited shell PORT for another tool cannot break startup.
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  MONGODB_URI: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v : undefined)),
  CLIENT_ORIGIN: z.string().default("http://localhost:5173"),
  SESSION_TTL_DAYS: z.coerce.number().min(0.1).max(365).default(7),
  COOKIE_SECURE: boolFromString,
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  DEMO_PASSWORD: z.string().default(""),
  DEMO_EMAIL_DOMAIN: z.string().default("pulseboard.dev"),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error(
    "Invalid environment configuration:",
    parsed.error.flatten().fieldErrors,
  );
  process.exit(1);
}

const raw = parsed.data;
if (raw.NODE_ENV === "production" && !raw.MONGODB_URI) {
  console.error("MONGODB_URI must be set in production");
  process.exit(1);
}

export const env = {
  ...raw,
  CLIENT_ORIGINS: raw.CLIENT_ORIGIN.split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  isProduction: raw.NODE_ENV === "production",
  isTest: raw.NODE_ENV === "test",
  cookieSecure: raw.COOKIE_SECURE || raw.NODE_ENV === "production",
};
