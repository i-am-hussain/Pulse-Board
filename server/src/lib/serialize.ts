import type {
  AuditEventDTO,
  IncidentDTO,
  IncidentDetailDTO,
  IncidentUpdateDTO,
  MemberDTO,
  PublicIncidentDetailDTO,
  PublicIncidentSummaryDTO,
  PublicIncidentUpdateDTO,
  PublicServiceDTO,
  Role,
  ServiceDTO,
  UserDTO,
  WorkspaceDTO,
} from "../../../shared/index.ts";
import type {
  AuditEventDoc,
  IncidentDoc,
  IncidentUpdateDoc,
  MembershipDoc,
  ServiceDoc,
  UserDoc,
  WorkspaceDoc,
} from "../models/index.ts";

const iso = (d: Date | null | undefined): string | null =>
  d ? new Date(d).toISOString() : null;

export function toUserDTO(user: UserDoc | null | undefined): UserDTO | null {
  if (!user) return null;
  return { id: user._id.toString(), name: user.name, email: user.email };
}

export function toWorkspaceDTO(ws: WorkspaceDoc, role: Role): WorkspaceDTO {
  return {
    id: ws._id.toString(),
    name: ws.name,
    slug: ws.slug,
    publicStatusEnabled: ws.publicStatusEnabled,
    role,
    createdAt: new Date(ws.createdAt).toISOString(),
  };
}

export function toMemberDTO(
  membership: MembershipDoc,
  user: UserDoc,
): MemberDTO {
  return {
    userId: user._id.toString(),
    name: user.name,
    email: user.email,
    role: membership.role,
    joinedAt: new Date(membership.createdAt).toISOString(),
  };
}

export function toServiceDTO(s: ServiceDoc): ServiceDTO {
  return {
    id: s._id.toString(),
    name: s.name,
    description: s.description ?? "",
    displayOrder: s.displayOrder ?? 0,
    isPublic: s.isPublic,
    status: s.status,
    archivedAt: iso(s.archivedAt),
    createdAt: new Date(s.createdAt).toISOString(),
    updatedAt: new Date(s.updatedAt).toISOString(),
  };
}

// Internal (team) incident serializer
export function toIncidentDTO(
  inc: IncidentDoc,
  services: ServiceDoc[],
  creator: UserDoc | null,
  updateCount: number,
): IncidentDTO {
  const byId = new Map(services.map((s) => [s._id.toString(), s]));
  return {
    id: inc._id.toString(),
    title: inc.title,
    summary: inc.summary,
    severity: inc.severity,
    status: inc.status,
    isPublic: inc.isPublic,
    services: inc.serviceIds.map((sid) => {
      const s = byId.get(sid.toString());
      return {
        id: sid.toString(),
        name: s?.name ?? "Removed service",
        status: s?.status ?? "operational",
      };
    }),
    createdBy: toUserDTO(creator),
    createdAt: new Date(inc.createdAt).toISOString(),
    updatedAt: new Date(inc.updatedAt).toISOString(),
    resolvedAt: iso(inc.resolvedAt),
    updateCount,
  };
}

export function toUpdateDTO(
  u: IncidentUpdateDoc,
  author: UserDoc | null,
): IncidentUpdateDTO {
  return {
    id: u._id.toString(),
    incidentId: u.incidentId.toString(),
    message: u.message,
    visibility: u.visibility,
    statusChange: u.statusChange
      ? { from: u.statusChange.from, to: u.statusChange.to }
      : null,
    author: toUserDTO(author),
    createdAt: new Date(u.createdAt).toISOString(),
  };
}

export function toIncidentDetailDTO(
  inc: IncidentDoc,
  services: ServiceDoc[],
  creator: UserDoc | null,
  updates: Array<{ update: IncidentUpdateDoc; author: UserDoc | null }>,
): IncidentDetailDTO {
  const base = toIncidentDTO(inc, services, creator, updates.length);
  return {
    ...base,
    updates: updates.map(({ update, author }) => toUpdateDTO(update, author)),
  };
}

export function toAuditDTO(
  a: AuditEventDoc,
  actor: UserDoc | null,
): AuditEventDTO {
  return {
    id: a._id.toString(),
    action: a.action,
    entityType: a.entityType,
    entityId: a.entityId,
    actor: toUserDTO(actor),
    metadata: a.metadata ?? {},
    createdAt: new Date(a.createdAt).toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Public (customer-facing) serializers.
// These build new objects field by field so internal data cannot leak.
// ---------------------------------------------------------------------------

export function toPublicServiceDTO(s: ServiceDoc): PublicServiceDTO {
  return {
    id: s._id.toString(),
    name: s.name,
    description: s.description ?? "",
    displayOrder: s.displayOrder ?? 0,
    status: s.status,
  };
}

export function toPublicIncidentSummaryDTO(
  inc: IncidentDoc,
  publicServices: ServiceDoc[],
): PublicIncidentSummaryDTO {
  const byId = new Map(publicServices.map((s) => [s._id.toString(), s]));
  const affectedServices: Array<{ id: string; name: string }> = [];
  for (const sid of inc.serviceIds) {
    const s = byId.get(sid.toString());
    // Never reveal a service that is not public.
    if (s) affectedServices.push({ id: s._id.toString(), name: s.name });
  }
  return {
    id: inc._id.toString(),
    title: inc.title,
    summary: inc.summary,
    severity: inc.severity,
    status: inc.status,
    affectedServices,
    createdAt: new Date(inc.createdAt).toISOString(),
    updatedAt: new Date(inc.updatedAt).toISOString(),
    resolvedAt: iso(inc.resolvedAt),
  };
}

export function toPublicUpdateDTO(
  u: IncidentUpdateDoc,
): PublicIncidentUpdateDTO {
  return {
    id: u._id.toString(),
    message: u.message,
    statusChange: u.statusChange
      ? { from: u.statusChange.from, to: u.statusChange.to }
      : null,
    createdAt: new Date(u.createdAt).toISOString(),
  };
}

export function toPublicIncidentDetailDTO(
  inc: IncidentDoc,
  publicServices: ServiceDoc[],
  publicUpdates: IncidentUpdateDoc[],
): PublicIncidentDetailDTO {
  return {
    ...toPublicIncidentSummaryDTO(inc, publicServices),
    updates: publicUpdates.map(toPublicUpdateDTO),
  };
}
