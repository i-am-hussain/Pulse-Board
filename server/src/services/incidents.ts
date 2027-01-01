import type {
  IncidentDetailDTO,
  IncidentDTO,
  IncidentUpdateDTO,
} from "../../../shared/index.ts";
import {
  Incident,
  IncidentUpdate,
  Service,
  User,
  type IncidentDoc,
  type IncidentUpdateDoc,
  type ServiceDoc,
  type UserDoc,
} from "../models/index.ts";
import {
  toIncidentDTO,
  toIncidentDetailDTO,
  toUpdateDTO,
} from "../lib/serialize.ts";

export async function loadUsersByIds(
  ids: Array<string | undefined | null>,
): Promise<Map<string, UserDoc>> {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (unique.length === 0) return new Map();
  const users = await User.find({ _id: { $in: unique } });
  return new Map(users.map((u) => [u._id.toString(), u]));
}

export async function loadServicesByIds(
  workspaceId: string,
  ids: string[],
): Promise<Map<string, ServiceDoc>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const services = await Service.find({ workspaceId, _id: { $in: unique } });
  return new Map(services.map((s) => [s._id.toString(), s]));
}

/** Build the full internal DTO (with all timeline entries, including internal notes). */
export async function buildIncidentDetail(
  incident: IncidentDoc,
): Promise<IncidentDetailDTO> {
  const updates = await IncidentUpdate.find({
    incidentId: incident._id,
    workspaceId: incident.workspaceId,
  }).sort({ createdAt: 1, _id: 1 });

  const users = await loadUsersByIds([
    incident.createdBy.toString(),
    ...updates.map((u) => u.authorId.toString()),
  ]);
  const services = await Service.find({
    workspaceId: incident.workspaceId,
    _id: { $in: incident.serviceIds },
  });
  const serviceList = services;

  const creator = users.get(incident.createdBy.toString()) ?? null;
  return toIncidentDetailDTO(
    incident,
    serviceList,
    creator,
    updates.map((update) => ({
      update,
      author: users.get(update.authorId.toString()) ?? null,
    })),
  );
}

/** Build a summary DTO for one incident (loads services, creator and update count). */
export async function buildIncidentSummary(
  incident: IncidentDoc,
): Promise<IncidentDTO> {
  const updates = await IncidentUpdate.find({
    incidentId: incident._id,
    workspaceId: incident.workspaceId,
  });
  const users = await loadUsersByIds([incident.createdBy.toString()]);
  const services = await Service.find({
    workspaceId: incident.workspaceId,
    _id: { $in: incident.serviceIds },
  });
  return toIncidentDTO(
    incident,
    services,
    users.get(incident.createdBy.toString()) ?? null,
    updates.length,
  );
}

/** Build the DTO for a single timeline update. */
export async function buildUpdateDTO(
  update: IncidentUpdateDoc,
): Promise<IncidentUpdateDTO> {
  const users = await loadUsersByIds([update.authorId.toString()]);
  return toUpdateDTO(update, users.get(update.authorId.toString()) ?? null);
}

export function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
