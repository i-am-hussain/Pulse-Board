import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { HydratedDocument } from "mongoose";
import { env } from "../config/env.ts";
import {
  Membership,
  Session,
  User,
  Workspace,
  type MembershipDoc,
  type SessionDoc,
  type UserDoc,
  type WorkspaceDoc,
} from "../models/index.ts";
import { AppError } from "./errors.ts";
import { hasRole, type Role } from "../../../shared/index.ts";

export const SESSION_COOKIE = "pb_session";
export const CSRF_COOKIE = "pb_csrf";
export const CSRF_HEADER = "x-csrf-token";

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function sessionTtlMs(): number {
  return Math.round(env.SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);
}

const baseCookie = {
  sameSite: "lax" as const,
  secure: env.cookieSecure,
  path: "/",
};

export async function createSession(
  userId: string,
  res: Response,
): Promise<{ csrfToken: string }> {
  const token = crypto.randomBytes(32).toString("hex");
  const csrfToken = crypto.randomBytes(24).toString("hex");
  const expiresAt = new Date(Date.now() + sessionTtlMs());
  await Session.create({
    userId,
    tokenHash: hashToken(token),
    csrfToken,
    expiresAt,
  });

  // HttpOnly session cookie: not readable by JavaScript.
  res.cookie(SESSION_COOKIE, token, {
    ...baseCookie,
    httpOnly: true,
    maxAge: sessionTtlMs(),
  });
  // Readable CSRF cookie + header comparison (synchronizer token from the session).
  res.cookie(CSRF_COOKIE, csrfToken, {
    ...baseCookie,
    httpOnly: false,
    maxAge: sessionTtlMs(),
  });
  return { csrfToken };
}

export function clearSessionCookies(res: Response) {
  res.clearCookie(SESSION_COOKIE, { ...baseCookie, httpOnly: true });
  res.clearCookie(CSRF_COOKIE, { ...baseCookie, httpOnly: false });
}

export async function resolveSessionFromToken(
  token: string | undefined | null,
): Promise<{
  user: HydratedDocument<UserDoc>;
  session: HydratedDocument<SessionDoc>;
} | null> {
  if (!token) return null;
  const session = await Session.findOne({
    tokenHash: hashToken(token),
    expiresAt: { $gt: new Date() },
  });
  if (!session) return null;
  const user = await User.findById(session.userId);
  if (!user) return null;
  return { user, session };
}

/** Reads the session cookie and attaches req.auth (or null). Never throws. */
export async function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction,
) {
  try {
    const token = (req.cookies as Record<string, string> | undefined)?.[
      SESSION_COOKIE
    ];
    const resolved = await resolveSessionFromToken(token);
    req.auth = resolved
      ? { user: resolved.user, session: resolved.session }
      : null;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (!req.auth) {
    next(new AppError(401, "UNAUTHENTICATED", "Sign in to continue"));
    return;
  }
  next();
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF protection for cookie-authenticated state-changing requests.
 * The client must send the session's CSRF token in the x-csrf-token header.
 * Requests without a session (login, register) are not cookie-authenticated,
 * so there is no CSRF risk for them.
 */
export function csrfProtection(
  req: Request,
  _res: Response,
  next: NextFunction,
) {
  if (SAFE_METHODS.has(req.method) || !req.auth) {
    next();
    return;
  }
  const header = req.get(CSRF_HEADER);
  if (!header || !safeEqual(header, req.auth.session.csrfToken)) {
    next(new AppError(403, "CSRF_FAILED", "Missing or invalid CSRF token"));
    return;
  }
  next();
}

/**
 * Resolve the workspace for the request from membership records only.
 * An optional x-workspace-id header selects a workspace, but membership is
 * always verified on the server. Without the header, the oldest membership is used.
 */
export async function requireWorkspace(
  req: Request,
  _res: Response,
  next: NextFunction,
) {
  try {
    if (!req.auth) {
      next(new AppError(401, "UNAUTHENTICATED", "Sign in to continue"));
      return;
    }
    const requestedId = req.get("x-workspace-id");
    let membership: HydratedDocument<MembershipDoc> | null = null;

    if (requestedId) {
      if (!/^[a-f\d]{24}$/i.test(requestedId)) {
        next(
          new AppError(
            403,
            "FORBIDDEN",
            "You do not have access to this workspace",
          ),
        );
        return;
      }
      membership = await Membership.findOne({
        userId: req.auth.user._id,
        workspaceId: requestedId,
      });
      if (!membership) {
        next(
          new AppError(
            403,
            "FORBIDDEN",
            "You do not have access to this workspace",
          ),
        );
        return;
      }
    } else {
      membership = await Membership.findOne({ userId: req.auth.user._id }).sort(
        { createdAt: 1 },
      );
      if (!membership) {
        next(
          new AppError(
            403,
            "NO_WORKSPACE",
            "You do not belong to a workspace yet",
          ),
        );
        return;
      }
    }

    const workspace = await Workspace.findById(membership.workspaceId);
    if (!workspace) {
      next(
        new AppError(
          403,
          "FORBIDDEN",
          "You do not have access to this workspace",
        ),
      );
      return;
    }
    req.workspace = { workspace, membership };
    next();
  } catch (err) {
    next(err);
  }
}

export function requireRole(minimum: Role) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const membership = req.workspace?.membership;
    if (!membership) {
      next(
        new AppError(
          403,
          "FORBIDDEN",
          "You do not have access to this workspace",
        ),
      );
      return;
    }
    if (!hasRole(membership.role, minimum)) {
      next(
        new AppError(
          403,
          "FORBIDDEN",
          `This action needs the ${minimum} role or higher`,
        ),
      );
      return;
    }
    next();
  };
}

export type AuthContext = {
  user: HydratedDocument<UserDoc>;
  session: HydratedDocument<SessionDoc>;
};
export type WorkspaceContext = {
  workspace: HydratedDocument<WorkspaceDoc>;
  membership: HydratedDocument<MembershipDoc>;
};
