import { z } from "zod";

// ---------- Enums ----------
export const ROLES = ["owner", "admin", "responder", "viewer"] as const;
export type Role = (typeof ROLES)[number];

export const SERVICE_STATUSES = [
  "operational",
  "degraded",
  "partial_outage",
  "major_outage",
  "maintenance",
] as const;
export type ServiceStatus = (typeof SERVICE_STATUSES)[number];

export const INCIDENT_SEVERITIES = ["minor", "major", "critical"] as const;
export type IncidentSeverity = (typeof INCIDENT_SEVERITIES)[number];

export const INCIDENT_STATUSES = [
  "investigating",
  "identified",
  "monitoring",
  "resolved",
] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

export const UPDATE_VISIBILITIES = ["public", "internal"] as const;
export type UpdateVisibility = (typeof UPDATE_VISIBILITIES)[number];

// Ordered lifecycle. Forward-only transitions are valid.
export const INCIDENT_LIFECYCLE_ORDER: readonly IncidentStatus[] =
  INCIDENT_STATUSES;

export function isValidTransition(
  from: IncidentStatus,
  to: IncidentStatus,
): boolean {
  if (from === to) return false;
  const a = INCIDENT_LIFECYCLE_ORDER.indexOf(from);
  const b = INCIDENT_LIFECYCLE_ORDER.indexOf(to);
  if (a < 0 || b < 0) return false;
  return b > a;
}

// ---------- Role helpers (shared by client and server) ----------
const ROLE_RANK: Record<Role, number> = {
  viewer: 1,
  responder: 2,
  admin: 3,
  owner: 4,
};

export function hasRole(
  actual: Role | undefined | null,
  required: Role,
): boolean {
  if (!actual) return false;
  return ROLE_RANK[actual] >= ROLE_RANK[required];
}

// ---------- Validation ----------
const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email("Enter a valid email address")
  .max(254);

const passwordSchema = z
  .string()
  .min(10, "Password must be at least 10 characters")
  .max(200, "Password is too long");

const nameSchema = z.string().trim().min(1, "Name is required").max(80);
const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i, "Invalid id");

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, "Slug must be at least 3 characters")
  .max(50, "Slug is too long")
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    "Use lowercase letters, numbers and single hyphens",
  );

export const registerSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema,
  workspaceName: z
    .string()
    .trim()
    .min(2, "Workspace name is too short")
    .max(80),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Password is required").max(200),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const updateWorkspaceSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Workspace name is too short")
      .max(80)
      .optional(),
    slug: slugSchema.optional(),
    publicStatusEnabled: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, {
    message: "Provide at least one field to update",
  });

export const createServiceSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(80),
  description: z.string().trim().max(280).optional().default(""),
  displayOrder: z.number().int().min(0).max(10000).optional().default(0),
  isPublic: z.boolean().optional().default(true),
  status: z.enum(SERVICE_STATUSES).optional().default("operational"),
});
export type CreateServiceInput = z.infer<typeof createServiceSchema>;

export const updateServiceSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    description: z.string().trim().max(280).optional(),
    displayOrder: z.number().int().min(0).max(10000).optional(),
    isPublic: z.boolean().optional(),
    status: z.enum(SERVICE_STATUSES).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, {
    message: "Provide at least one field to update",
  });

export const createIncidentSchema = z.object({
  title: z.string().trim().min(3, "Title is too short").max(140),
  summary: z.string().trim().min(3, "Summary is too short").max(2000),
  severity: z.enum(INCIDENT_SEVERITIES),
  serviceIds: z.array(objectIdSchema).max(50).optional().default([]),
  isPublic: z.boolean().optional().default(true),
});
export type CreateIncidentInput = z.infer<typeof createIncidentSchema>;

export const updateIncidentSchema = z
  .object({
    title: z.string().trim().min(3).max(140).optional(),
    summary: z.string().trim().min(3).max(2000).optional(),
    severity: z.enum(INCIDENT_SEVERITIES).optional(),
    status: z.enum(INCIDENT_STATUSES).optional(),
    serviceIds: z.array(objectIdSchema).max(50).optional(),
    isPublic: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, {
    message: "Provide at least one field to update",
  });

export const createUpdateSchema = z.object({
  message: z.string().trim().min(2, "Message is too short").max(2000),
  visibility: z.enum(UPDATE_VISIBILITIES).default("public"),
  status: z.enum(INCIDENT_STATUSES).optional(),
});
export type CreateUpdateInput = z.infer<typeof createUpdateSchema>;

export const listIncidentsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(50).optional().default(20),
  status: z.enum(INCIDENT_STATUSES).optional(),
  severity: z.enum(INCIDENT_SEVERITIES).optional(),
  serviceId: objectIdSchema.optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  q: z.string().trim().max(100).optional(),
});

export const listServicesQuerySchema = z.object({
  includeArchived: z.coerce.boolean().optional().default(false),
});

export const publicIncidentsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(50).optional().default(10),
});

// ---------- API DTOs ----------
export interface UserDTO {
  id: string;
  name: string;
  email: string;
}

export interface WorkspaceDTO {
  id: string;
  name: string;
  slug: string;
  publicStatusEnabled: boolean;
  role: Role;
  createdAt: string;
}

export interface MemberDTO {
  userId: string;
  name: string;
  email: string;
  role: Role;
  joinedAt: string;
}

export interface ServiceDTO {
  id: string;
  name: string;
  description: string;
  displayOrder: number;
  isPublic: boolean;
  status: ServiceStatus;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface IncidentServiceRefDTO {
  id: string;
  name: string;
  status: ServiceStatus;
}

export interface IncidentUpdateDTO {
  id: string;
  incidentId: string;
  message: string;
  visibility: UpdateVisibility;
  statusChange: { from: IncidentStatus; to: IncidentStatus } | null;
  author: UserDTO | null;
  createdAt: string;
}

export interface IncidentDTO {
  id: string;
  title: string;
  summary: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  isPublic: boolean;
  services: IncidentServiceRefDTO[];
  createdBy: UserDTO | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  updateCount: number;
}

export interface IncidentDetailDTO extends IncidentDTO {
  updates: IncidentUpdateDTO[];
}

export interface AuditEventDTO {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  actor: UserDTO | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

// Public (customer-facing) DTOs. Internal fields must never appear here.
export interface PublicWorkspaceDTO {
  name: string;
  slug: string;
}

export interface PublicServiceDTO {
  id: string;
  name: string;
  description: string;
  displayOrder: number;
  status: ServiceStatus;
}

export interface PublicIncidentSummaryDTO {
  id: string;
  title: string;
  summary: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  affectedServices: Array<{ id: string; name: string }>;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
}

export interface PublicIncidentUpdateDTO {
  id: string;
  message: string;
  statusChange: { from: IncidentStatus; to: IncidentStatus } | null;
  createdAt: string;
}

export interface PublicIncidentDetailDTO extends PublicIncidentSummaryDTO {
  updates: PublicIncidentUpdateDTO[];
}

export interface PublicStatusDTO {
  workspace: PublicWorkspaceDTO;
  services: PublicServiceDTO[];
  generatedAt: string;
}

export interface ApiSuccess<T> {
  data: T;
}

export interface ApiError {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export interface Paginated<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

// ---------- Socket event names ----------
export interface WorkspaceSocketPayloads {
  "service:created": ServiceDTO;
  "service:updated": ServiceDTO;
  "service:archived": ServiceDTO;
  "incident:created": IncidentDTO;
  "incident:updated": IncidentDetailDTO;
  "incident:update:added": { incidentId: string; update: IncidentUpdateDTO };
}

export const WORKSPACE_ROOM = (workspaceId: string) =>
  `workspace:${workspaceId}`;
export const PUBLIC_ROOM = (slug: string) => `public:${slug}`;
