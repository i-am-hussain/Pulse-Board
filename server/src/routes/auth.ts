import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { Router, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import {
  loginSchema,
  registerSchema,
  type Role,
} from "../../../shared/index.ts";
import { Membership, User, Workspace } from "../models/index.ts";
import { recordAudit } from "../models/audit.ts";
import { AppError, asyncHandler } from "../lib/errors.ts";
import { toUserDTO, toWorkspaceDTO } from "../lib/serialize.ts";
import {
  SESSION_COOKIE,
  clearSessionCookies,
  createSession,
  hashToken,
  requireAuth,
} from "../lib/session.ts";
import { validate } from "../lib/validate.ts";
import { env } from "../config/env.ts";

const BCRYPT_ROUNDS = 12;

// Dummy hash so failed logins for unknown emails take similar time.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password-0000", BCRYPT_ROUNDS);

export const authRouter = Router();

function makeSlugBase(name: string): string {
  const base = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return base.length >= 3 ? base : `team-${base}`.replace(/-+$/g, "") || "team";
}

async function createUniqueWorkspace(name: string) {
  const base = makeSlugBase(name);
  for (let attempt = 0; attempt < 8; attempt++) {
    const slug =
      attempt === 0 ? base : `${base}-${crypto.randomBytes(2).toString("hex")}`;
    const exists = await Workspace.exists({ slug });
    if (exists) continue;
    try {
      return await Workspace.create({ name, slug, publicStatusEnabled: true });
    } catch (err) {
      if ((err as { code?: number }).code === 11000) continue;
      throw err;
    }
  }
  throw new AppError(500, "INTERNAL_ERROR", "Could not create a workspace");
}

async function currentWorkspaceFor(userId: string) {
  const membership = await Membership.findOne({ userId }).sort({
    createdAt: 1,
  });
  if (!membership) return null;
  const workspace = await Workspace.findById(membership.workspaceId);
  if (!workspace) return null;
  return { workspace, membership };
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  handler: (_req, res) => {
    res.status(429).json({
      error: {
        code: "RATE_LIMITED",
        message: "Too many attempts. Try again in a few minutes.",
      },
    });
  },
});

authRouter.post(
  "/register",
  loginLimiter,
  validate("body", registerSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const { name, email, password, workspaceName } = req.body as {
      name: string;
      email: string;
      password: string;
      workspaceName: string;
    };

    const existing = await User.findOne({ email });
    if (existing) {
      throw new AppError(
        409,
        "EMAIL_IN_USE",
        "An account with this email already exists",
      );
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const user = await User.create({ name, email, passwordHash });
    const workspace = await createUniqueWorkspace(workspaceName);
    const membership = await Membership.create({
      userId: user._id,
      workspaceId: workspace._id,
      role: "owner" satisfies Role,
    });

    const { csrfToken } = await createSession(user._id.toString(), res);

    await recordAudit({
      workspaceId: workspace._id,
      actorId: user._id,
      action: "workspace.created",
      entityType: "workspace",
      entityId: workspace._id.toString(),
      metadata: { name: workspace.name, slug: workspace.slug },
    });

    res.status(201).json({
      data: {
        user: toUserDTO(user),
        workspace: toWorkspaceDTO(workspace, membership.role),
        csrfToken,
      },
    });
  }),
);

authRouter.post(
  "/login",
  loginLimiter,
  validate("body", loginSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const { email, password } = req.body as { email: string; password: string };

    const user = await User.findOne({ email }).select("+passwordHash");
    // Always run a bcrypt compare so the timing does not reveal whether the email exists.
    const ok = user
      ? await bcrypt.compare(password, user.passwordHash)
      : await bcrypt.compare(password, DUMMY_HASH);
    if (!user || !ok) {
      throw new AppError(
        401,
        "INVALID_CREDENTIALS",
        "Invalid email or password",
      );
    }

    const { csrfToken } = await createSession(user._id.toString(), res);
    const current = await currentWorkspaceFor(user._id.toString());

    res.json({
      data: {
        user: toUserDTO(user),
        workspace: current
          ? toWorkspaceDTO(current.workspace, current.membership.role)
          : null,
        csrfToken,
      },
    });
  }),
);

authRouter.post(
  "/logout",
  asyncHandler(async (req: Request, res: Response) => {
    const token = (req.cookies as Record<string, string> | undefined)?.[
      SESSION_COOKIE
    ];
    if (token) {
      await (
        await import("../models/index.ts")
      ).Session.deleteOne({ tokenHash: hashToken(token) });
    }
    clearSessionCookies(res);
    res.json({ data: { ok: true } });
  }),
);

authRouter.get(
  "/me",
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const auth = req.auth!;
    const current = await currentWorkspaceFor(auth.user._id.toString());
    res.json({
      data: {
        user: toUserDTO(auth.user),
        workspace: current
          ? toWorkspaceDTO(current.workspace, current.membership.role)
          : null,
        csrfToken: auth.session.csrfToken,
      },
    });
  }),
);

// Expose demo hint only in non-production environments. Never contains real secrets.
authRouter.get("/demo-info", (_req: Request, res: Response) => {
  if (env.isProduction) {
    res
      .status(404)
      .json({ error: { code: "NOT_FOUND", message: "Route not found" } });
    return;
  }
  res.json({
    data: {
      enabled: true,
      emailDomain: env.DEMO_EMAIL_DOMAIN,
      roles: ["owner", "admin", "responder", "viewer"],
      note: "Demo accounts exist only after running the seed script.",
    },
  });
});
