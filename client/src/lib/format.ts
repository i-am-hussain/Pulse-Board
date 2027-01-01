import type {
  IncidentSeverity,
  IncidentStatus,
  Role,
  ServiceStatus,
  UpdateVisibility,
} from "../../../shared/index.ts";

export const SERVICE_STATUS_LABELS: Record<ServiceStatus, string> = {
  operational: "Operational",
  degraded: "Degraded performance",
  partial_outage: "Partial outage",
  major_outage: "Major outage",
  maintenance: "Maintenance",
};

export const INCIDENT_STATUS_LABELS: Record<IncidentStatus, string> = {
  investigating: "Investigating",
  identified: "Identified",
  monitoring: "Monitoring",
  resolved: "Resolved",
};

export const SEVERITY_LABELS: Record<IncidentSeverity, string> = {
  minor: "Minor",
  major: "Major",
  critical: "Critical",
};

export const ROLE_LABELS: Record<Role, string> = {
  owner: "Owner",
  admin: "Admin",
  responder: "Responder",
  viewer: "Viewer",
};

export const VISIBILITY_LABELS: Record<UpdateVisibility, string> = {
  public: "Public",
  internal: "Team only",
};

export const SERVICE_STATUS_TONE: Record<
  ServiceStatus,
  "ok" | "warn" | "danger" | "info"
> = {
  operational: "ok",
  degraded: "warn",
  partial_outage: "danger",
  major_outage: "danger",
  maintenance: "info",
};

export const INCIDENT_STATUS_TONE: Record<
  IncidentStatus,
  "ok" | "warn" | "danger" | "info" | "neutral"
> = {
  investigating: "danger",
  identified: "warn",
  monitoring: "info",
  resolved: "ok",
};

export const SEVERITY_TONE: Record<
  IncidentSeverity,
  "neutral" | "warn" | "danger"
> = {
  minor: "neutral",
  major: "warn",
  critical: "danger",
};

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatShortDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function relativeTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const diffSec = Math.round((then - Date.now()) / 1000);
  const abs = Math.abs(diffSec);
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  if (abs < 60) return rtf.format(diffSec, "second");
  if (abs < 3600) return rtf.format(Math.round(diffSec / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), "hour");
  return rtf.format(Math.round(diffSec / 86400), "day");
}

export function titleCase(input: string): string {
  return input.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Overall public status derived from public services. */
export function overallStatus(services: Array<{ status: ServiceStatus }>): {
  label: string;
  tone: "ok" | "warn" | "danger" | "info";
} {
  if (services.length === 0)
    return { label: "No services listed yet", tone: "info" };
  const statuses = services.map((s) => s.status);
  if (statuses.includes("major_outage")) {
    const down = statuses.filter(
      (s) => s.status === "major_outage" || s.status === "partial_outage",
    ).length;
    return {
      label: `Major outage on ${down} of ${services.length} services`,
      tone: "danger",
    };
  }
  const affected = statuses.filter(
    (s) => s !== "operational" && s !== "maintenance",
  ).length;
  if (affected > 0) {
    return {
      label: `Degraded performance on ${affected} of ${services.length} services`,
      tone: "warn",
    };
  }
  if (statuses.includes("maintenance")) {
    return { label: "Scheduled maintenance in progress", tone: "info" };
  }
  return { label: "All systems operational", tone: "ok" };
}
