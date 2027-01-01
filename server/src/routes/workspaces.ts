import { Router, type Request, type Response } from "express";
import { z } from "zod";
import type { Server } from "socket.io";
import {
  updateWorkspaceSchema,
  type AuditEventDTO,
  type MemberDTO,
  type Paginated,
  type WorkspaceDTO,
} from "../../../shared/index.ts";
import { AuditEvent, Membership, User, Workspace } from "../models/index.ts";
import { recordAudit } from "../models/audit.ts";
import { AppError, asyncHandler } from "../lib/errors.ts";
import { toAuditDTO, toMemberDTO, toWorkspaceDTO } from "../lib/serialize.ts";
import { requireAuth, requireRole, requireWorkspace } from "../lib/session.ts";
import { validate } from "../lib/validate.ts";
import { emitPublicPing } from "../realtime/io.ts";
import { PUBLIC_ROOM, WORKSPACE_ROOM } from "../../../shared/index.ts";

export const workspacesRouter = Router();

const auditQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(50).optional().default(20),
});

workspacesRouter.use(requireAuth, requireWorkspace);

workspacesRouter.get(
  "/current",
  asyncHandler(async (req: Request, res: Response) => {
    const { workspace, membership } = req.workspace!;
    const memberships = await Membership.find({
      userId: membership.userId,
    }).sort({ createdAt: 1 });
    const workspaces = await Workspace.find({
      _id: { $in: memberships.map((m) => m.workspaceId) },
    });
    const byId = new Map(workspaces.map((w) => [w._id.toString(), w]));
    res.json({
      data: {
        workspace: toWorkspaceDTO(workspace, membership.role),
        workspaces: memberships
          .map((m) => {
            const w = byId.get(m.workspaceId.toString());
            return w ? toWorkspaceDTO(w, m.role) : null;
          })
          .filter((w): w is WorkspaceDTO => w !== null),
      },
    });
  }),
);

workspacesRouter.patch(
  "/current",
  requireRole("admin"),
  validate("body", updateWorkspaceSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const { workspace, membership } = req.workspace!;
    const input = req.body as {
      name?: string;
      slug?: string;
      publicStatusEnabled?: boolean;
    };
    const io = req.app.get("io") as Server | undefined;
    const oldSlug = workspace.slug;

    if (input.slug !== undefined && input.slug !== workspace.slug) {
      const taken = await Workspace.exists({
        slug: input.slug,
        _id: { $ne: workspace._id },
      });
      if (taken)
        throw new AppError(
          409,
          "SLUG_IN_USE",
          "That public URL slug is already in use",
        );
      workspace.slug = input.slug;
    }
    if (input.name !== undefined) workspace.name = input.name;
    if (input.publicStatusEnabled !== undefined)
      workspace.publicStatusEnabled = input.publicStatusEnabled;

    await workspace.save();

    const changed = Object.keys(input).filter(
      (k) => input[k as keyof typeof input] !== undefined,
    );
    await recordAudit({
      workspaceId: workspace._id,
      actorId: req.auth!.user._id,
      action: "workspace.updated",
      entityType: "workspace",
      entityId: workspace._id.toString(),
      metadata: {
        fields: changed,
        ...(input.publicStatusEnabled !== undefined
          ? { publicStatusEnabled: workspace.publicStatusEnabled }
          : {}),
      },
    });

    const dto = toWorkspaceDTO(workspace, membership.role);
    // Broadcast without the role: role is per user, and members may have different roles.
    io?.to(WORKSPACE_ROOM(workspace._id.toString())).emit("workspace:updated", {
      id: workspace._id.toString(),
      name: workspace.name,
      slug: workspace.slug,
      publicStatusEnabled: workspace.publicStatusEnabled,
      createdAt: new Date(workspace.createdAt).toISOString(),
    });
    if (workspace.publicStatusEnabled) {
      emitPublicPing(io, workspace.slug);
      if (oldSlug !== workspace.slug) emitPublicPing(io, oldSlug);
    }
    if (oldSlug !== workspace.slug) {
      // Move public subscribers to the new public room would be client-side work; notify old room.
      io?.to(PUBLIC_ROOM(oldSlug)).emit("public:status:disabled", {
        slug: oldSlug,
      });
    }

    res.json({ data: { workspace: dto } });
  }),
);

workspacesRouter.get(
  "/current/members",
  asyncHandler(async (req: Request, res: Response) => {
    const { workspace } = req.workspace!;
    const memberships = await Membership.find({
      workspaceId: workspace._id,
    }).sort({ createdAt: 1 });
    const users = await User.find({
      _id: { $in: memberships.map((m) => m.userId) },
    });
    const byId = new Map(users.map((u) => [u._id.toString(), u]));
    const members: MemberDTO[] = memberships
      .map((m) => {
        const u = byId.get(m.userId.toString());
        return u ? toMemberDTO(m, u) : null;
      })
      .filter((m): m is MemberDTO => m !== null);
    res.json({ data: { members } });
  }),
);

workspacesRouter.get(
  "/current/audit",
  requireRole("admin"),
  validate("query", auditQuerySchema),
  asyncHandler(async (req: Request, res: Response) => {
    const { workspace } = req.workspace!;
    const { page, pageSize } = req.query as unknown as {
      page: number;
      pageSize: number;
    };
    const filter = { workspaceId: workspace._id };
    const [total, events] = await Promise.all([
      AuditEvent.countDocuments(filter),
      AuditEvent.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * pageSize)
        .limit(pageSize),
    ]);
    const actorIds = events
      .map((e) => e.actorId)
      .filter((id): id is NonNullable<typeof id> => Boolean(id));
    const users = await User.find({ _id: { $in: actorIds } });
    const byId = new Map(users.map((u) => [u._id.toString(), u]));

    const items: AuditEventDTO[] = events.map((e) =>
      toAuditDTO(
        e,
        e.actorId ? (byId.get(e.actorId.toString()) ?? null) : null,
      ),
    );
    const payload: Paginated<AuditEventDTO> = {
      items,
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
    res.json({ data: payload });
  }),
);
