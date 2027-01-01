import fs from "node:fs";
import path from "node:path";
import express, {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import helmet from "helmet";
import cors from "cors";
import cookieParser from "cookie-parser";
import { rateLimit } from "express-rate-limit";
import { env } from "./config/env.ts";
import { logger } from "./lib/logger.ts";
import { errorHandler, notFoundHandler } from "./lib/errors.ts";
import { authenticate, csrfProtection } from "./lib/session.ts";
import { authRouter } from "./routes/auth.ts";
import { workspacesRouter } from "./routes/workspaces.ts";
import { servicesRouter } from "./routes/services.ts";
import { incidentsRouter } from "./routes/incidents.ts";
import { publicRouter } from "./routes/public.ts";

export interface CreateAppOptions {
  /** Disable rate limiting in tests. */
  rateLimit?: boolean;
}

export function createApp(options: CreateAppOptions = {}) {
  const app = express();
  const useRateLimit = options.rateLimit ?? !env.isTest;

  app.disable("x-powered-by");

  // Secure headers. CSP is applied when the server also serves the built client.
  app.use(
    helmet({
      contentSecurityPolicy: env.isProduction
        ? {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'"],
              styleSrc: ["'self'", "'unsafe-inline'"],
              imgSrc: ["'self'", "data:"],
              connectSrc: ["'self'", "ws:", "wss:"],
              objectSrc: ["'none'"],
              frameAncestors: ["'none'"],
            },
          }
        : false,
      crossOriginEmbedderPolicy: false,
    }),
  );

  // Strict CORS allowlist with credentials for the cookie.
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || env.CLIENT_ORIGINS.includes(origin)) {
          callback(null, true);
        } else {
          callback(null, false);
        }
      },
      credentials: true,
      methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "X-CSRF-Token", "X-Workspace-Id"],
    }),
  );

  app.use(cookieParser());
  app.use(express.json({ limit: "100kb" }));

  // Structured request logging (no cookies or headers are logged).
  if (!env.isTest) {
    app.use((req: Request, res: Response, next: NextFunction) => {
      const started = Date.now();
      res.on("finish", () => {
        logger.info("request", {
          method: req.method,
          path: req.path,
          status: res.statusCode,
          durationMs: Date.now() - started,
        });
      });
      next();
    });
  }

  app.get("/healthz", (_req, res) => {
    res.json({ data: { status: "ok" } });
  });

  // Public, read-only API. Rate limited to slow down scraping and abuse.
  const publicApi = Router();
  if (useRateLimit) {
    publicApi.use(
      rateLimit({
        windowMs: 60 * 1000,
        limit: 300,
        standardHeaders: "draft-7",
        legacyHeaders: false,
        handler: (_req, res) => {
          res.status(429).json({
            error: {
              code: "RATE_LIMITED",
              message: "Too many requests. Try again shortly.",
            },
          });
        },
      }),
    );
  }
  publicApi.use(publicRouter);

  // Authenticated API
  const privateApi = Router();
  privateApi.use(authenticate);
  privateApi.use(csrfProtection);
  privateApi.use("/auth", authRouter);
  privateApi.use("/workspaces", workspacesRouter);
  privateApi.use("/services", servicesRouter);
  privateApi.use("/incidents", incidentsRouter);

  app.use("/api/v1/public", publicApi);
  app.use("/api/v1", privateApi);

  // Serve the built client in production (single deployable service).
  const clientDist = path.resolve(process.cwd(), "client", "dist");
  const indexHtml = path.join(clientDist, "index.html");
  if (fs.existsSync(indexHtml)) {
    app.use(express.static(clientDist, { index: false, maxAge: "1h" }));
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api/") || req.path === "/healthz") {
        next();
        return;
      }
      res.sendFile(indexHtml);
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
