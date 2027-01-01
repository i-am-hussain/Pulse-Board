import { Router, type Request, type Response } from "express";
import type { HydratedDocument } from "mongoose";
import type { Server } from "socket.io";
import { z } from "zod";
import {
  createServiceSchema,
  listServicesQuerySchema,
  updateServiceSchema,
  type ServiceDTO,
} from "../../../shared/index.ts";
import { Incident, Service, type ServiceDoc } from "../models/index.ts";
import { recordAudit } from "../models/audit.ts";
import { AppError, asyncHandler } from "../lib/errors.ts";
import { toServiceDTO } from "../lib/serialize.ts";
import { requireAuth, requireRole, requireWorkspace } from "../lib/session.ts";
import { validate } from "../lib/validate.ts";
import { emitPublicPing, emitWorkspace } from "../realtime/io.ts";

export const servicesRouter = Router();

const serviceIdParams = z.object({
  serviceId: z.string().regex(/^[a-f\d]{24}$/i, "Invalid service id"),
});

servicesRouter.use(requireAuth, requireWorkspace);

servicesRouter.get(
  "/",
  validate("query", listServicesQuerySchema),
  asyncHandler(async (req: Request, res: Response) => {
    const { workspace } = req.workspace!;
    const { includeArchived } = req.query as unknown as {
      includeArchived: boolean;
    };
    const filter: Record<string, unknown> = { workspaceId: workspace._id };
    if (!includeArchived) filter.archivedAt = null;
    const services = await Service.find(filter).sort({
      displayOrder: 1,
      name: 1,
    });
    res.json({ data: { services: services.map(toServiceDTO) } });
  }),
);

servicesRouter.post(
  "/",
  requireRole("admin"),
  validate("body", createServiceSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const { workspace } = req.workspace!;
    const io = req.app.get("io") as Server | undefined;
    const input = req.body as z.infer<typeof createServiceSchema>;

    const service = await Service.create({
      workspaceId: workspace._id,
      name: input.name,
      description: input.description,
      displayOrder: input.displayOrder,
      isPublic: input.isPublic,
      status: input.status,
    });

    await recordAudit({
      workspaceId: workspace._id,
      actorId: req.auth!.user._id,
      action: "service.created",
      entityType: "service",
      entityId: service._id.toString(),
      metadata: {
        name: service.name,
        status: service.status,
        isPublic: service.isPublic,
      },
    });

    const dto = toServiceDTO(service);
    emitWorkspace(io, workspace._id.toString(), "service:created", dto);
    if (workspace.publicStatusEnabled && service.isPublic)
      emitPublicPing(io, workspace.slug);
    res.status(201).json({ data: { service: dto } });
  }),
);

servicesRouter.patch(
  "/:serviceId",
  requireRole("responder"),
  validate("params", serviceIdParams),
  validate("body", updateServiceSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const { workspace } = req.workspace!;
    const io = req.app.get("io") as Server | undefined;
    const { serviceId } = req.params as unknown as { serviceId: string };
    const input = req.body as z.infer<typeof updateServiceSchema>;

    const service: HydratedDocument<ServiceDoc> | null = await Service.findOne({
      _id: serviceId,
      workspaceId: workspace._id,
    });
    if (!service) throw new AppError(404, "NOT_FOUND", "Service not found");

    const changes: Record<string, { from: unknown; to: unknown }> = {};
    if (input.name !== undefined && input.name !== service.name) {
      changes.name = { from: service.name, to: input.name };
      service.name = input.name;
    }
    if (
      input.description !== undefined &&
      input.description !== service.description
    ) {
      changes.description = {
        from: service.description,
        to: input.description,
      };
      service.description = input.description;
    }
    if (
      input.displayOrder !== undefined &&
      input.displayOrder !== service.displayOrder
    ) {
      changes.displayOrder = {
        from: service.displayOrder,
        to: input.displayOrder,
      };
      service.displayOrder = input.displayOrder;
    }
    if (input.isPublic !== undefined && input.isPublic !== service.isPublic) {
      changes.isPublic = { from: service.isPublic, to: input.isPublic };
      service.isPublic = input.isPublic;
    }
    if (input.status !== undefined && input.status !== service.status) {
      changes.status = { from: service.status, to: input.status };
      service.status = input.status;
    }

    if (Object.keys(changes).length === 0) {
      res.json({ data: { service: toServiceDTO(service) } });
      return;
    }

    await service.save();

    await recordAudit({
      workspaceId: workspace._id,
      actorId: req.auth!.user._id,
      action: "service.updated",
      entityType: "service",
      entityId: service._id.toString(),
      metadata: {
        name: service.name,
        fields: Object.keys(changes),
        ...changes,
      },
    });

    const dto = toServiceDTO(service);
    emitWorkspace(io, workspace._id.toString(), "service:updated", dto);
    if (
      workspace.publicStatusEnabled &&
      (service.isPublic || changes.isPublic)
    ) {
      emitPublicPing(io, workspace.slug);
    }
    res.json({ data: { service: dto } });
  }),
);

servicesRouter.delete(
  "/:serviceId",
  requireRole("admin"),
  validate("params", serviceIdParams),
  asyncHandler(async (req: Request, res: Response) => {
    const { workspace } = req.workspace!;
    const io = req.app.get("io") as Server | undefined;
    const { serviceId } = req.params as unknown as { serviceId: string };

    const service: HydratedDocument<ServiceDoc> | null = await Service.findOne({
      _id: serviceId,
      workspaceId: workspace._id,
    });
    if (!service) throw new AppError(404, "NOT_FOUND", "Service not found");

    if (!service.archivedAt) {
      service.archivedAt = new Date();
      await service.save();

      const referenced = await Incident.exists({
        workspaceId: workspace._id,
        serviceIds: service._id,
      });

      await recordAudit({
        workspaceId: workspace._id,
        actorId: req.auth!.user._id,
        action: "service.archived",
        entityType: "service",
        entityId: service._id.toString(),
        metadata: {
          name: service.name,
          referencedByIncidents: Boolean(referenced),
        },
      });

      const dto = toServiceDTO(service);
      emitWorkspace(io, workspace._id.toString(), "service:archived", dto);
      if (workspace.publicStatusEnabled && service.isPublic)
        emitPublicPing(io, workspace.slug);
    }

    const dto: ServiceDTO = toServiceDTO(service);
    res.json({ data: { service: dto } });
  }),
);
