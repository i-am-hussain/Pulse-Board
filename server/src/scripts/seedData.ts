import bcrypt from "bcryptjs";
import {
  AuditEvent,
  Incident,
  IncidentUpdate,
  Membership,
  Service,
  User,
  Workspace,
} from "../models/index.ts";
import type { Role } from "../../../shared/index.ts";

export const DEMO_WORKSPACE_NAME = "Acme Cloud";
export const DEMO_WORKSPACE_SLUG = "acme-cloud";
export const DEFAULT_DEMO_PASSWORD = "DemoPassw0rd!";
export const DEMO_ACCOUNTS: Array<{ role: Role; firstName: string }> = [
  { role: "owner", firstName: "Maya Chen" },
  { role: "admin", firstName: "Liam Patel" },
  { role: "responder", firstName: "Sofia Ruiz" },
  { role: "viewer", firstName: "Noah Kim" },
];

export interface SeedOptions {
  demoPassword?: string;
  emailDomain?: string;
}

export interface SeedResult {
  skipped: boolean;
  workspaceName: string;
  workspaceSlug: string;
  publicStatusEnabled: boolean;
  accounts: Array<{ email: string; role: Role }>;
  /** Development-only demo password (never a production credential). */
  demoPassword: string;
}

const minutesAgo = (m: number) => new Date(Date.now() - m * 60 * 1000);

export async function seedDatabase(
  options: SeedOptions = {},
): Promise<SeedResult> {
  const demoPassword = options.demoPassword || DEFAULT_DEMO_PASSWORD;
  const emailDomain = options.emailDomain || "pulseboard.dev";

  const accounts = DEMO_ACCOUNTS.map((a) => ({
    role: a.role,
    name: a.firstName,
    email: `${a.role}@${emailDomain}`,
  }));

  const existing = await Workspace.findOne({ slug: DEMO_WORKSPACE_SLUG });
  if (existing) {
    return {
      skipped: true,
      workspaceName: existing.name,
      workspaceSlug: existing.slug,
      publicStatusEnabled: existing.publicStatusEnabled,
      accounts: accounts.map((a) => ({ email: a.email, role: a.role })),
      demoPassword,
    };
  }

  const passwordHash = await bcrypt.hash(demoPassword, 12);
  const usersByRole: Record<string, InstanceType<typeof User>> = {};
  for (const account of accounts) {
    let user = await User.findOne({ email: account.email });
    if (!user) {
      user = await User.create({
        name: account.name,
        email: account.email,
        passwordHash,
      });
    }
    usersByRole[account.role] = user;
  }
  const owner = usersByRole.owner!;
  const admin = usersByRole.admin!;
  const responder = usersByRole.responder!;
  const viewer = usersByRole.viewer!;

  const workspace = await Workspace.create({
    name: DEMO_WORKSPACE_NAME,
    slug: DEMO_WORKSPACE_SLUG,
    publicStatusEnabled: true,
  });

  for (const account of accounts) {
    await Membership.create({
      userId: usersByRole[account.role]!._id,
      workspaceId: workspace._id,
      role: account.role,
    });
  }

  const [api, webApp, worker, billing, analytics] = await Service.create([
    {
      workspaceId: workspace._id,
      name: "API Gateway",
      description: "Public REST API and authentication endpoints",
      displayOrder: 1,
      isPublic: true,
      status: "operational",
    },
    {
      workspaceId: workspace._id,
      name: "Web App",
      description: "Customer dashboard and sign-in",
      displayOrder: 2,
      isPublic: true,
      status: "operational",
    },
    {
      workspaceId: workspace._id,
      name: "Background Worker",
      description: "Asynchronous jobs and scheduled reports",
      displayOrder: 3,
      isPublic: true,
      status: "degraded",
    },
    {
      workspaceId: workspace._id,
      name: "Billing API",
      description: "Invoices, payments and subscription changes",
      displayOrder: 4,
      isPublic: true,
      status: "operational",
    },
    {
      workspaceId: workspace._id,
      name: "Internal Analytics",
      description: "Internal dashboards (not shown on the public page)",
      displayOrder: 5,
      isPublic: false,
      status: "operational",
    },
  ]);

  // Incident 1: active public incident with public + internal timeline entries
  const inc1 = await Incident.create({
    workspaceId: workspace._id,
    title: "Elevated error rates on Background Worker",
    summary:
      "Customers may see delayed background jobs and scheduled reports. Web and API traffic are not affected.",
    severity: "major",
    status: "monitoring",
    isPublic: true,
    serviceIds: [worker._id],
    createdBy: responder._id,
    resolvedAt: null,
    lastUpdateAt: minutesAgo(12),
    createdAt: minutesAgo(55),
  });
  await IncidentUpdate.create([
    {
      workspaceId: workspace._id,
      incidentId: inc1._id,
      authorId: responder._id,
      message:
        "We are investigating reports of delayed background jobs. Web and API traffic are not affected.",
      visibility: "public",
      statusChange: null,
      createdAt: minutesAgo(55),
    },
    {
      workspaceId: workspace._id,
      incidentId: inc1._id,
      authorId: responder._id,
      message:
        "We found a job queue backlog caused by a database connection limit and are adding workers.",
      visibility: "public",
      statusChange: { from: "investigating", to: "identified" },
      createdAt: minutesAgo(38),
    },
    {
      workspaceId: workspace._id,
      incidentId: inc1._id,
      authorId: admin._id,
      message:
        "Queue depth peaked at 42k jobs. Scaling workers from 4 to 10. Check the connection pool settings after recovery.",
      visibility: "internal",
      statusChange: null,
      createdAt: minutesAgo(30),
    },
    {
      workspaceId: workspace._id,
      incidentId: inc1._id,
      authorId: responder._id,
      message:
        "Additional workers are running and the queue is draining. We are monitoring until it is empty.",
      visibility: "public",
      statusChange: { from: "identified", to: "monitoring" },
      createdAt: minutesAgo(12),
    },
  ]);

  // Incident 2: resolved public incident
  const inc2 = await Incident.create({
    workspaceId: workspace._id,
    title: "Intermittent sign-in failures",
    summary: "Some users could not complete sign-in for about 20 minutes.",
    severity: "minor",
    status: "resolved",
    isPublic: true,
    serviceIds: [webApp._id, api._id],
    createdBy: admin._id,
    resolvedAt: minutesAgo(60 * 26),
    lastUpdateAt: minutesAgo(60 * 26),
    createdAt: minutesAgo(60 * 28),
  });
  await IncidentUpdate.create([
    {
      workspaceId: workspace._id,
      incidentId: inc2._id,
      authorId: admin._id,
      message: "We are investigating reports of failed sign-in attempts.",
      visibility: "public",
      statusChange: null,
      createdAt: minutesAgo(60 * 28),
    },
    {
      workspaceId: workspace._id,
      incidentId: inc2._id,
      authorId: admin._id,
      message:
        "The cause was an expired session signing key on one instance. The key is rotated.",
      visibility: "public",
      statusChange: { from: "investigating", to: "identified" },
      createdAt: minutesAgo(60 * 27),
    },
    {
      workspaceId: workspace._id,
      incidentId: inc2._id,
      authorId: admin._id,
      message: "Sign-in is working normally again. We continue to monitor.",
      visibility: "public",
      statusChange: { from: "identified", to: "monitoring" },
      createdAt: minutesAgo(60 * 26.5),
    },
    {
      workspaceId: workspace._id,
      incidentId: inc2._id,
      authorId: admin._id,
      message:
        "Resolved. All instances now use the rotated signing key. Total impact was 20 minutes.",
      visibility: "public",
      statusChange: { from: "monitoring", to: "resolved" },
      createdAt: minutesAgo(60 * 26),
    },
  ]);

  // Incident 3: internal-only incident
  const inc3 = await Incident.create({
    workspaceId: workspace._id,
    title: "Database replica lag",
    summary: "Read replicas are behind the primary by about 90 seconds.",
    severity: "minor",
    status: "investigating",
    isPublic: false,
    serviceIds: [api._id, analytics._id],
    createdBy: owner._id,
    resolvedAt: null,
    lastUpdateAt: minutesAgo(8),
    createdAt: minutesAgo(20),
  });
  await IncidentUpdate.create([
    {
      workspaceId: workspace._id,
      incidentId: inc3._id,
      authorId: owner._id,
      message:
        "Replica lag is high during the nightly analytics load. The public API is not affected yet.",
      visibility: "internal",
      statusChange: null,
      createdAt: minutesAgo(8),
    },
  ]);

  await AuditEvent.create([
    {
      workspaceId: workspace._id,
      actorId: owner._id,
      action: "workspace.created",
      entityType: "workspace",
      entityId: workspace._id.toString(),
      metadata: { name: workspace.name, slug: workspace.slug, seeded: true },
      createdAt: minutesAgo(60 * 30),
    },
    {
      workspaceId: workspace._id,
      actorId: responder._id,
      action: "incident.created",
      entityType: "incident",
      entityId: inc1._id.toString(),
      metadata: { title: inc1.title, severity: inc1.severity, isPublic: true },
      createdAt: minutesAgo(55),
    },
    {
      workspaceId: workspace._id,
      actorId: admin._id,
      action: "service.updated",
      entityType: "service",
      entityId: worker._id.toString(),
      metadata: {
        name: worker.name,
        fields: ["status"],
        status: { from: "operational", to: "degraded" },
      },
      createdAt: minutesAgo(56),
    },
  ]);

  return {
    skipped: false,
    workspaceName: workspace.name,
    workspaceSlug: workspace.slug,
    publicStatusEnabled: workspace.publicStatusEnabled,
    accounts: accounts.map((a) => ({ email: a.email, role: a.role })),
    demoPassword,
  };
}
