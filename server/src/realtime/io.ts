import type { Server as HttpServer } from "node:http";
import { Server, type Socket } from "socket.io";
import { env } from "../config/env.ts";
import { Membership, Workspace } from "../models/index.ts";
import { logger } from "../lib/logger.ts";
import {
  PUBLIC_ROOM,
  WORKSPACE_ROOM,
  type WorkspaceSocketPayloads,
} from "../../../shared/index.ts";
import { parseCookieHeader } from "../lib/cookies.ts";
import { SESSION_COOKIE, resolveSessionFromToken } from "../lib/session.ts";

interface SocketData {
  userId: string | null;
  userName: string | null;
}

type AckFn = (response: { ok: boolean; error?: string }) => void;

function isAck(value: unknown): value is AckFn {
  return typeof value === "function";
}

export function createRealtime(httpServer: HttpServer): Server {
  const io = new Server(httpServer, {
    cors: { origin: env.CLIENT_ORIGINS, credentials: true },
    serveClient: false,
  });

  // Authenticate the handshake from the HttpOnly session cookie.
  io.use(async (socket, next) => {
    try {
      const cookies = parseCookieHeader(socket.handshake.headers.cookie);
      const resolved = await resolveSessionFromToken(cookies[SESSION_COOKIE]);
      const data = socket.data as SocketData;
      data.userId = resolved ? resolved.user._id.toString() : null;
      data.userName = resolved ? resolved.user.name : null;
      next();
    } catch (err) {
      next(
        err instanceof Error ? err : new Error("Socket authentication failed"),
      );
    }
  });

  io.on("connection", (socket: Socket) => {
    // ---- Private workspace room (members only) ----
    socket.on("workspace:join", async (payload: unknown, ack?: unknown) => {
      const respond = isAck(ack) ? ack : () => undefined;
      try {
        const data = socket.data as SocketData;
        const workspaceId =
          payload &&
          typeof payload === "object" &&
          typeof (payload as { workspaceId?: unknown }).workspaceId === "string"
            ? (payload as { workspaceId: string }).workspaceId
            : null;

        if (!workspaceId || !/^[a-f\d]{24}$/i.test(workspaceId)) {
          respond({ ok: false, error: "INVALID_WORKSPACE" });
          return;
        }
        if (!data.userId) {
          respond({ ok: false, error: "UNAUTHENTICATED" });
          return;
        }
        const membership = await Membership.findOne({
          userId: data.userId,
          workspaceId,
        });
        if (!membership) {
          respond({ ok: false, error: "FORBIDDEN" });
          return;
        }
        // Leave any other workspace room; one active workspace per socket for clarity.
        for (const room of socket.rooms) {
          if (room !== socket.id && room.startsWith("workspace:"))
            socket.leave(room);
        }
        await socket.join(WORKSPACE_ROOM(workspaceId));
        respond({ ok: true });
      } catch (err) {
        logger.error("workspace:join failed", {
          error: err instanceof Error ? err.message : String(err),
        });
        respond({ ok: false, error: "SERVER_ERROR" });
      }
    });

    // ---- Public status room (unauthenticated visitors allowed) ----
    socket.on("public:join", async (payload: unknown, ack?: unknown) => {
      const respond = isAck(ack) ? ack : () => undefined;
      try {
        const slug =
          payload &&
          typeof payload === "object" &&
          typeof (payload as { slug?: unknown }).slug === "string"
            ? (payload as { slug: string }).slug.trim().toLowerCase()
            : null;
        if (!slug) {
          respond({ ok: false, error: "INVALID_SLUG" });
          return;
        }
        const workspace = await Workspace.findOne({
          slug,
          publicStatusEnabled: true,
        });
        if (!workspace) {
          respond({ ok: false, error: "NOT_FOUND" });
          return;
        }
        for (const room of socket.rooms) {
          if (room !== socket.id && room.startsWith("public:"))
            socket.leave(room);
        }
        await socket.join(PUBLIC_ROOM(slug));
        respond({ ok: true });
      } catch (err) {
        logger.error("public:join failed", {
          error: err instanceof Error ? err.message : String(err),
        });
        respond({ ok: false, error: "SERVER_ERROR" });
      }
    });

    socket.on("disconnect", (reason) => {
      logger.debug("Socket disconnected", { reason });
    });
  });

  return io;
}

/** Send an event to authenticated members of a workspace room. */
export function emitWorkspace<K extends keyof WorkspaceSocketPayloads>(
  io: Server | null | undefined,
  workspaceId: string,
  event: K,
  payload: WorkspaceSocketPayloads[K],
) {
  io?.to(WORKSPACE_ROOM(workspaceId)).emit(event, payload);
}

/**
 * Tell public subscribers that something changed. The payload only contains the
 * workspace slug; clients refetch the canonical public API. No internal data is sent.
 */
export function emitPublicPing(io: Server | null | undefined, slug: string) {
  io?.to(PUBLIC_ROOM(slug)).emit("public:status:changed", { slug });
}
