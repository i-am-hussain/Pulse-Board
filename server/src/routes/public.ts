import { Router, type Request, type Response } from "express";
import { z } from "zod";
import {
  publicIncidentsQuerySchema,
  type Paginated,
  type PublicIncidentDetailDTO,
  type PublicIncidentSummaryDTO,
  type PublicStatusDTO,
} from "../../../shared/index.ts";
import {
  Incident,
  IncidentUpdate,
  Service,
  Workspace,
  type WorkspaceDoc,
} from "../models/index.ts";
import { AppError, asyncHandler } from "../lib/errors.ts";
import {
  toPublicIncidentDetailDTO,
  toPublicIncidentSummaryDTO,
  toPublicServiceDTO,
} from "../lib/serialize.ts";
import { validate } from "../lib/validate.ts";

export const publicRouter = Router();

const slugParams = z.object({
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Invalid status page slug")
    .max(60),
});

const incidentParams = z.object({
  slug: slugParams.shape.slug,
  incidentId: z.string().regex(/^[a-f\d]{24}$/i, "Invalid incident id"),
});

async function findPublicWorkspace(slug: string): Promise<WorkspaceDoc> {
  const workspace = await Workspace.findOne({
    slug,
    publicStatusEnabled: true,
  });
  if (!workspace) throw new AppError(404, "NOT_FOUND", "Status page not found");
  return workspace;
}

async function publicServicesFor(workspaceId: unknown) {
  return Service.find({ workspaceId, archivedAt: null, isPublic: true }).sort({
    displayOrder: 1,
    name: 1,
  });
}

publicRouter.get(
  "/status/:slug",
  validate("params", slugParams),
  asyncHandler(async (req: Request, res: Response) => {
    const { slug } = req.params as unknown as { slug: string };
    const workspace = await findPublicWorkspace(slug);
    const services = await publicServicesFor(workspace._id);
    const payload: PublicStatusDTO = {
      workspace: { name: workspace.name, slug: workspace.slug },
      services: services.map(toPublicServiceDTO),
      generatedAt: new Date().toISOString(),
    };
    res.json({ data: payload });
  }),
);

publicRouter.get(
  "/status/:slug/incidents",
  validate("params", slugParams),
  validate("query", publicIncidentsQuerySchema),
  asyncHandler(async (req: Request, res: Response) => {
    const { slug } = req.params as unknown as { slug: string };
    const { page, pageSize } = req.query as unknown as {
      page: number;
      pageSize: number;
    };
    const workspace = await findPublicWorkspace(slug);

    const filter = { workspaceId: workspace._id, isPublic: true };
    const [total, incidents, services] = await Promise.all([
      Incident.countDocuments(filter),
      Incident.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * pageSize)
        .limit(pageSize),
      publicServicesFor(workspace._id),
    ]);

    const items: PublicIncidentSummaryDTO[] = incidents.map((inc) =>
      toPublicIncidentSummaryDTO(inc, services),
    );
    const payload: Paginated<PublicIncidentSummaryDTO> = {
      items,
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
    res.json({ data: payload });
  }),
);

publicRouter.get(
  "/status/:slug/incidents/:incidentId",
  validate("params", incidentParams),
  asyncHandler(async (req: Request, res: Response) => {
    const { slug, incidentId } = req.params as unknown as {
      slug: string;
      incidentId: string;
    };
    const workspace = await findPublicWorkspace(slug);

    const incident = await Incident.findOne({
      _id: incidentId,
      workspaceId: workspace._id,
      isPublic: true,
    });
    if (!incident) throw new AppError(404, "NOT_FOUND", "Incident not found");

    const [services, updates] = await Promise.all([
      publicServicesFor(workspace._id),
      IncidentUpdate.find({
        incidentId: incident._id,
        workspaceId: workspace._id,
        visibility: "public",
      }).sort({ createdAt: 1, _id: 1 }),
    ]);

    const payload: PublicIncidentDetailDTO = toPublicIncidentDetailDTO(
      incident,
      services,
      updates,
    );
    res.json({ data: payload });
  }),
);
