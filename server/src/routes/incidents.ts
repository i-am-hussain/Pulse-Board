import { Router, type Request, type Response } from "express";
import type { HydratedDocument } from "mongoose";
import type { Server } from "socket.io";
import { z } from "zod";
import {
  createIncidentSchema,
  createUpdateSchema,
  isValidTransition,
  listIncidentsQuerySchema,
  updateIncidentSchema,
  type IncidentDTO,
  type Paginated,
} from "../../../shared/index.ts";
import {
  Incident,
  IncidentUpdate,
  Service,
  type IncidentDoc,
} from "../models/index.ts";
import { recordAudit } from "../models/audit.ts";
import { AppError, asyncHandler } from "../lib/errors.ts";
import { toIncidentDTO } from "../lib/serialize.ts";
import { requireAuth, requireRole, requireWorkspace } from "../lib/session.ts";
import { validate } from "../lib/validate.ts";
import { emitPublicPing, emitWorkspace } from "../realtime/io.ts";
import {
  buildIncidentDetail,
  buildUpdateDTO,
  escapeRegExp,
  loadUsersByIds,
} from "../services/incidents.ts";

export const incidentsRouter = Router();

const incidentIdParams = z.object({
  incidentId: z.string().regex(/^[a-f\d]{24}$/i, "Invalid incident id"),
});

incidentsRouter.use(requireAuth, requireWorkspace);

function parseServiceIds(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.map((v) => String(v)) : [];
}

async function assertServicesInWorkspace(
  workspaceId: string,
  serviceIds: string[],
): Promise<void> {
  if (serviceIds.length === 0) return;
  const unique = [...new Set(serviceIds)];
  const found = await Service.find({
    workspaceId,
    _id: { $in: unique },
    archivedAt: null,
  }).select("_id");
  if (found.length !== unique.length) {
    throw new AppError(
      400,
      "INVALID_SERVICES",
      "One or more services were not found in this workspace",
    );
  }
}

async function findIncidentInWorkspace(
  workspaceId: string,
  incidentId: string,
): Promise<HydratedDocument<IncidentDoc>> {
  const incident = await Incident.findOne({ _id: incidentId, workspaceId });
  if (!incident) throw new AppError(404, "NOT_FOUND", "Incident not found");
  return incident;
}

// ---------------- List ----------------
incidentsRouter.get(
  "/",
  validate("query", listIncidentsQuerySchema),
  asyncHandler(async (req: Request, res: Response) => {
    const { workspace } = req.workspace!;
    const q = req.query as unknown as z.infer<typeof listIncidentsQuerySchema>;

    const filter: Record<string, unknown> = { workspaceId: workspace._id };
    if (q.status) filter.status = q.status;
    if (q.severity) filter.severity = q.severity;
    if (q.serviceId) filter.serviceIds = q.serviceId;
    if (q.from || q.to) {
      const range: Record<string, Date> = {};
      if (q.from) range.$gte = new Date(q.from);
      if (q.to) range.$lte = new Date(q.to);
      filter.createdAt = range;
    }
    if (q.q) filter.title = { $regex: escapeRegExp(q.q), $options: "i" };

    const skip = (q.page - 1) * q.pageSize;
    const [total, incidents] = await Promise.all([
      Incident.countDocuments(filter),
      Incident.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(q.pageSize),
    ]);

    const ids = incidents.map((i) => i._id);
    const [services, creators, counts] = await Promise.all([
      Service.find({
        workspaceId: workspace._id,
        _id: { $in: incidents.flatMap((i) => i.serviceIds) },
      }),
      loadUsersByIds(incidents.map((i) => i.createdBy.toString())),
      IncidentUpdate.aggregate([
        { $match: { incidentId: { $in: ids }, workspaceId: workspace._id } },
        { $group: { _id: "$incidentId", count: { $sum: 1 } } },
      ]) as Promise<Array<{ _id: unknown; count: number }>>,
    ]);
    const countById = new Map(counts.map((c) => [String(c._id), c.count]));
    const serviceList = services;

    const items: IncidentDTO[] = incidents.map((inc) =>
      toIncidentDTO(
        inc,
        serviceList,
        creators.get(inc.createdBy.toString()) ?? null,
        countById.get(inc._id.toString()) ?? 0,
      ),
    );

    const payload: Paginated<IncidentDTO> = {
      items,
      page: q.page,
      pageSize: q.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / q.pageSize)),
    };
    res.json({ data: payload });
  }),
);

// ---------------- Create ----------------
incidentsRouter.post(
  "/",
  requireRole("responder"),
  validate("body", createIncidentSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const { workspace } = req.workspace!;
    const io = req.app.get("io") as Server | undefined;
    const input = req.body as z.infer<typeof createIncidentSchema>;
    const serviceIds = parseServiceIds(input.serviceIds);

    await assertServicesInWorkspace(workspace._id.toString(), serviceIds);

    const now = new Date();
    const incident = await Incident.create({
      workspaceId: workspace._id,
      title: input.title,
      summary: input.summary,
      severity: input.severity,
      status: "investigating",
      isPublic: input.isPublic,
      serviceIds,
      createdBy: req.auth!.user._id,
      resolvedAt: null,
      lastUpdateAt: now,
    });

    await recordAudit({
      workspaceId: workspace._id,
      actorId: req.auth!.user._id,
      action: "incident.created",
      entityType: "incident",
      entityId: incident._id.toString(),
      metadata: {
        title: incident.title,
        severity: incident.severity,
        isPublic: incident.isPublic,
      },
    });

    const detail = await buildIncidentDetail(incident);
    emitWorkspace(io, workspace._id.toString(), "incident:created", detail);
    if (incident.isPublic && workspace.publicStatusEnabled)
      emitPublicPing(io, workspace.slug);

    res.status(201).json({ data: { incident: detail } });
  }),
);

// ---------------- Get one ----------------
incidentsRouter.get(
  "/:incidentId",
  validate("params", incidentIdParams),
  asyncHandler(async (req: Request, res: Response) => {
    const { workspace } = req.workspace!;
    const { incidentId } = req.params as unknown as { incidentId: string };
    const incident = await findIncidentInWorkspace(
      workspace._id.toString(),
      incidentId,
    );
    const detail = await buildIncidentDetail(incident);
    res.json({ data: { incident: detail } });
  }),
);

// ---------------- Update (fields + lifecycle) ----------------
incidentsRouter.patch(
  "/:incidentId",
  requireRole("responder"),
  validate("params", incidentIdParams),
  validate("body", updateIncidentSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const { workspace } = req.workspace!;
    const io = req.app.get("io") as Server | undefined;
    const { incidentId } = req.params as unknown as { incidentId: string };
    const input = req.body as z.infer<typeof updateIncidentSchema>;

    const incident = await findIncidentInWorkspace(
      workspace._id.toString(),
      incidentId,
    );

    let statusChange: {
      from: IncidentDoc["status"];
      to: IncidentDoc["status"];
    } | null = null;
    if (input.status !== undefined && input.status !== incident.status) {
      if (!isValidTransition(incident.status, input.status)) {
        throw new AppError(
          400,
          "INVALID_TRANSITION",
          `Cannot move an incident from "${incident.status}" to "${input.status}". Status can only move forward: investigating → identified → monitoring → resolved.`,
        );
      }
      statusChange = { from: incident.status, to: input.status };
    }

    if (input.serviceIds !== undefined) {
      const serviceIds = parseServiceIds(input.serviceIds);
      await assertServicesInWorkspace(workspace._id.toString(), serviceIds);
      // Mongoose casts the string ids to ObjectId on save.
      incident.serviceIds = serviceIds as unknown as IncidentDoc["serviceIds"];
    }

    const changedFields: string[] = [];
    if (input.title !== undefined && input.title !== incident.title) {
      incident.title = input.title;
      changedFields.push("title");
    }
    if (input.summary !== undefined && input.summary !== incident.summary) {
      incident.summary = input.summary;
      changedFields.push("summary");
    }
    if (input.severity !== undefined && input.severity !== incident.severity) {
      incident.severity = input.severity;
      changedFields.push("severity");
    }
    if (input.isPublic !== undefined && input.isPublic !== incident.isPublic) {
      incident.isPublic = input.isPublic;
      changedFields.push("isPublic");
    }
    if (input.serviceIds !== undefined) changedFields.push("serviceIds");
    if (statusChange) {
      incident.status = statusChange.to;
      incident.resolvedAt = statusChange.to === "resolved" ? new Date() : null;
      incident.lastUpdateAt = new Date();
      changedFields.push("status");
    }

    if (changedFields.length === 0) {
      const detail = await buildIncidentDetail(incident);
      res.json({ data: { incident: detail } });
      return;
    }

    await incident.save();

    if (statusChange) {
      await IncidentUpdate.create({
        workspaceId: workspace._id,
        incidentId: incident._id,
        authorId: req.auth!.user._id,
        message: `Status changed from ${statusChange.from} to ${statusChange.to}`,
        visibility: "public",
        statusChange,
      });
    }

    await recordAudit({
      workspaceId: workspace._id,
      actorId: req.auth!.user._id,
      action: "incident.updated",
      entityType: "incident",
      entityId: incident._id.toString(),
      metadata: {
        fields: changedFields,
        ...(statusChange ? { statusChange } : {}),
      },
    });

    const detail = await buildIncidentDetail(incident);
    emitWorkspace(io, workspace._id.toString(), "incident:updated", detail);
    if (incident.isPublic && workspace.publicStatusEnabled)
      emitPublicPing(io, workspace.slug);

    res.json({ data: { incident: detail } });
  }),
);

// ---------------- Timeline update ----------------
incidentsRouter.post(
  "/:incidentId/updates",
  requireRole("responder"),
  validate("params", incidentIdParams),
  validate("body", createUpdateSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const { workspace } = req.workspace!;
    const io = req.app.get("io") as Server | undefined;
    const { incidentId } = req.params as unknown as { incidentId: string };
    const input = req.body as z.infer<typeof createUpdateSchema>;

    const incident = await findIncidentInWorkspace(
      workspace._id.toString(),
      incidentId,
    );

    let statusChange: {
      from: IncidentDoc["status"];
      to: IncidentDoc["status"];
    } | null = null;
    if (input.status !== undefined) {
      if (input.status === incident.status) {
        throw new AppError(
          400,
          "INVALID_TRANSITION",
          `Incident is already in status "${input.status}"`,
        );
      }
      if (!isValidTransition(incident.status, input.status)) {
        throw new AppError(
          400,
          "INVALID_TRANSITION",
          `Cannot move an incident from "${incident.status}" to "${input.status}". Status can only move forward: investigating → identified → monitoring → resolved.`,
        );
      }
      statusChange = { from: incident.status, to: input.status };
    }

    const update = await IncidentUpdate.create({
      workspaceId: workspace._id,
      incidentId: incident._id,
      authorId: req.auth!.user._id,
      message: input.message,
      visibility: input.visibility,
      statusChange,
    });

    if (statusChange) {
      incident.status = statusChange.to;
      incident.resolvedAt = statusChange.to === "resolved" ? new Date() : null;
    }
    incident.lastUpdateAt = new Date();
    await incident.save();

    await recordAudit({
      workspaceId: workspace._id,
      actorId: req.auth!.user._id,
      action: "incident.update_added",
      entityType: "incident",
      entityId: incident._id.toString(),
      metadata: {
        updateId: update._id.toString(),
        visibility: update.visibility,
        statusChange,
      },
    });

    const updateDto = await buildUpdateDTO(update);
    const detail = await buildIncidentDetail(incident);

    emitWorkspace(io, workspace._id.toString(), "incident:update:added", {
      incidentId: incident._id.toString(),
      update: updateDto,
    });
    emitWorkspace(io, workspace._id.toString(), "incident:updated", detail);
    if (
      incident.isPublic &&
      workspace.publicStatusEnabled &&
      (update.visibility === "public" || statusChange)
    ) {
      emitPublicPing(io, workspace.slug);
    }

    res.status(201).json({ data: { update: updateDto, incident: detail } });
  }),
);
