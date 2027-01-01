import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addMembership,
  createIncident,
  createService,
  registerUser,
  startTestServer,
  type ApiClient,
  type RegisteredUser,
  type TestServer,
} from "./helpers.ts";
import { AuditEvent } from "../server/src/models/index.ts";

describe("Incident workflow, lifecycle transitions, filters and audit trail", () => {
  let srv: TestServer;
  let owner: RegisteredUser;
  let responder: RegisteredUser;
  let workspaceId: string;
  let apiServiceId: string;

  const asResponder = (): Record<string, string> => ({
    "X-Workspace-Id": workspaceId,
  });
  const responderClient = (): ApiClient => responder.client;

  beforeAll(async () => {
    srv = await startTestServer();
    owner = await registerUser(
      srv.baseUrl,
      "owner@example.com",
      "Incident Workspace",
      "Owner One",
    );
    workspaceId = owner.workspace.id;

    responder = await registerUser(
      srv.baseUrl,
      "responder@example.com",
      "Responder Home",
      "Resp Onder",
    );
    await addMembership(responder.user.id, workspaceId, "responder");

    const svc = await createService(owner.client, workspaceId, {
      name: "API Gateway",
    });
    apiServiceId = svc.id;
  });

  afterAll(async () => {
    await srv.close();
  });

  it("creates an incident with services and rejects services outside the workspace", async () => {
    const other = await registerUser(
      srv.baseUrl,
      "other@example.com",
      "Other Workspace",
      "Other",
    );
    const otherService = await createService(other.client, other.workspace.id, {
      name: "Other Service",
    });

    const bad = await responderClient().post(
      "/incidents",
      {
        title: "Bad service incident",
        summary: "This should fail.",
        severity: "major",
        serviceIds: [otherService.id],
      },
      asResponder(),
    );
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe("INVALID_SERVICES");

    const good = await responderClient().post(
      "/incidents",
      {
        title: "API latency spike",
        summary: "Requests are slower than usual.",
        severity: "major",
        serviceIds: [apiServiceId],
        isPublic: true,
      },
      asResponder(),
    );
    expect(good.status).toBe(201);
    const incident = good.body.data.incident;
    expect(incident.status).toBe("investigating");
    expect(incident.services).toHaveLength(1);
    expect(incident.services[0].name).toBe("API Gateway");
    expect(incident.createdBy.email).toBe("responder@example.com");
  });

  it("moves incidents forward through the lifecycle and rejects invalid transitions", async () => {
    const created = await createIncident(owner.client, workspaceId, {
      title: "Lifecycle test incident",
    });
    const id = created.id;

    // investigating -> identified via an update with a status change
    const identified = await owner.client.post(
      `/incidents/${id}/updates`,
      {
        message: "Found the cause: a bad deploy.",
        visibility: "public",
        status: "identified",
      },
      { "X-Workspace-Id": workspaceId },
    );
    expect(identified.status).toBe(201);
    expect(identified.body.data.incident.status).toBe("identified");
    expect(identified.body.data.update.statusChange).toEqual({
      from: "investigating",
      to: "identified",
    });

    // Backward transition is rejected.
    const backward = await owner.client.patch(
      `/incidents/${id}`,
      { status: "investigating" },
      { "X-Workspace-Id": workspaceId },
    );
    expect(backward.status).toBe(400);
    expect(backward.body.error.code).toBe("INVALID_TRANSITION");

    // Same status is rejected.
    const same = await owner.client.post(
      `/incidents/${id}/updates`,
      {
        message: "Still identified.",
        visibility: "public",
        status: "identified",
      },
      { "X-Workspace-Id": workspaceId },
    );
    expect(same.status).toBe(400);
    expect(same.body.error.code).toBe("INVALID_TRANSITION");

    // identified -> monitoring via PATCH, with an automatic public timeline entry.
    const monitoring = await owner.client.patch(
      `/incidents/${id}`,
      { status: "monitoring" },
      { "X-Workspace-Id": workspaceId },
    );
    expect(monitoring.status).toBe(200);
    expect(monitoring.body.data.incident.status).toBe("monitoring");
    const lastUpdate = monitoring.body.data.incident.updates.at(-1);
    expect(lastUpdate.statusChange).toEqual({
      from: "identified",
      to: "monitoring",
    });

    // monitoring -> resolved sets resolvedAt.
    const resolved = await owner.client.patch(
      `/incidents/${id}`,
      { status: "resolved" },
      { "X-Workspace-Id": workspaceId },
    );
    expect(resolved.status).toBe(200);
    expect(resolved.body.data.incident.status).toBe("resolved");
    expect(resolved.body.data.incident.resolvedAt).toBeTruthy();

    // resolved is final.
    const reopen = await owner.client.patch(
      `/incidents/${id}`,
      { status: "monitoring" },
      { "X-Workspace-Id": workspaceId },
    );
    expect(reopen.status).toBe(400);
    expect(reopen.body.error.code).toBe("INVALID_TRANSITION");
  });

  it("records timeline entries with authors and keeps internal notes separate from public updates", async () => {
    const created = await createIncident(owner.client, workspaceId, {
      title: "Timeline incident",
    });
    const id = created.id;

    const publicUpdate = await responderClient().post(
      `/incidents/${id}/updates`,
      { message: "Public update from responder.", visibility: "public" },
      asResponder(),
    );
    expect(publicUpdate.status).toBe(201);
    expect(publicUpdate.body.data.update.author.email).toBe(
      "responder@example.com",
    );
    expect(publicUpdate.body.data.update.visibility).toBe("public");

    const internalUpdate = await owner.client.post(
      `/incidents/${id}/updates`,
      {
        message: "Internal note: check the connection pool.",
        visibility: "internal",
      },
      { "X-Workspace-Id": workspaceId },
    );
    expect(internalUpdate.status).toBe(201);
    expect(internalUpdate.body.data.update.visibility).toBe("internal");

    const detail = await owner.client.get(`/incidents/${id}`, {
      "X-Workspace-Id": workspaceId,
    });
    expect(detail.status).toBe(200);
    const updates = detail.body.data.incident.updates;
    expect(updates).toHaveLength(2);
    expect(updates[0].visibility).toBe("public");
    expect(updates[1].visibility).toBe("internal");
    expect(updates[1].author.name).toBe("Owner One");
  });

  it("validates incident and update inputs", async () => {
    const headers = { "X-Workspace-Id": workspaceId };
    const badIncident = await owner.client.post(
      "/incidents",
      { title: "x", summary: "", severity: "huge" },
      headers,
    );
    expect(badIncident.status).toBe(400);
    expect(badIncident.body.error.code).toBe("VALIDATION_ERROR");

    const created = await createIncident(owner.client, workspaceId, {
      title: "Validation incident",
    });
    const badUpdate = await owner.client.post(
      `/incidents/${created.id}/updates`,
      { message: "a", visibility: "everywhere" },
      headers,
    );
    expect(badUpdate.status).toBe(400);

    const badId = await owner.client.get("/incidents/not-an-id", headers);
    expect(badId.status).toBe(400);
  });

  it("filters incidents by status, severity, service, search and date, with pagination", async () => {
    const headers = { "X-Workspace-Id": workspaceId };
    const dbService = await createService(owner.client, workspaceId, {
      name: "Billing API",
    });

    await createIncident(owner.client, workspaceId, {
      title: "Filter minor incident",
      severity: "minor",
      serviceIds: [dbService.id],
    });
    await createIncident(owner.client, workspaceId, {
      title: "Filter critical incident",
      severity: "critical",
      isPublic: false,
    });

    const bySeverity = await owner.client.get(
      "/incidents?severity=critical",
      headers,
    );
    expect(bySeverity.body.data.items.length).toBeGreaterThanOrEqual(1);
    expect(
      bySeverity.body.data.items.every(
        (i: { severity: string }) => i.severity === "critical",
      ),
    ).toBe(true);

    const byService = await owner.client.get(
      `/incidents?serviceId=${dbService.id}`,
      headers,
    );
    expect(byService.body.data.items).toHaveLength(1);
    expect(byService.body.data.items[0].title).toBe("Filter minor incident");

    const bySearch = await owner.client.get(
      "/incidents?q=Filter%20minor",
      headers,
    );
    expect(bySearch.body.data.items).toHaveLength(1);

    const byStatus = await owner.client.get(
      "/incidents?status=resolved",
      headers,
    );
    expect(byStatus.body.data.items.length).toBeGreaterThanOrEqual(1);
    expect(
      byStatus.body.data.items.every(
        (i: { status: string }) => i.status === "resolved",
      ),
    ).toBe(true);

    const future = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const futureRange = await owner.client.get(
      `/incidents?from=${encodeURIComponent(future)}`,
      headers,
    );
    expect(futureRange.body.data.items).toHaveLength(0);

    const page1 = await owner.client.get(
      "/incidents?page=1&pageSize=2",
      headers,
    );
    const page2 = await owner.client.get(
      "/incidents?page=2&pageSize=2",
      headers,
    );
    expect(page1.body.data.items).toHaveLength(2);
    expect(page1.body.data.pageSize).toBe(2);
    expect(page2.body.data.page).toBe(2);
    expect(page1.body.data.items[0].id).not.toBe(page2.body.data.items[0].id);

    const tooLarge = await owner.client.get("/incidents?pageSize=500", headers);
    expect(tooLarge.status).toBe(400);
  });

  it("archives services instead of hard-deleting them, keeping incident references intact", async () => {
    const headers = { "X-Workspace-Id": workspaceId };
    const svc = await createService(owner.client, workspaceId, {
      name: "Worker",
      isPublic: true,
    });
    const incident = await createIncident(owner.client, workspaceId, {
      title: "Worker incident",
      serviceIds: [svc.id],
    });

    const archived = await owner.client.delete(`/services/${svc.id}`, headers);
    expect(archived.status).toBe(200);
    expect(archived.body.data.service.archivedAt).toBeTruthy();

    const list = await owner.client.get("/services", headers);
    expect(
      list.body.data.services.some((s: { id: string }) => s.id === svc.id),
    ).toBe(false);

    const listWithArchived = await owner.client.get(
      "/services?includeArchived=true",
      headers,
    );
    expect(
      listWithArchived.body.data.services.some(
        (s: { id: string }) => s.id === svc.id,
      ),
    ).toBe(true);

    const detail = await owner.client.get(`/incidents/${incident.id}`, headers);
    expect(detail.body.data.incident.services[0].name).toBe("Worker");

    // Archived services cannot be attached to new incidents.
    const reuse = await owner.client.post(
      "/incidents",
      {
        title: "Reuse archived",
        summary: "Should fail.",
        severity: "minor",
        serviceIds: [svc.id],
      },
      headers,
    );
    expect(reuse.status).toBe(400);
    expect(reuse.body.error.code).toBe("INVALID_SERVICES");
  });

  it("records audit events without secrets and lets admins read them", async () => {
    const events = await AuditEvent.find({
      action: {
        $in: ["incident.created", "incident.updated", "incident.update_added"],
      },
    });
    expect(events.length).toBeGreaterThan(0);
    for (const event of events) {
      const text = JSON.stringify({
        metadata: event.metadata,
        action: event.action,
        entityId: event.entityId,
      });
      expect(text).not.toMatch(/password|pb_session|pb_csrf|token/i);
    }

    const audit = await owner.client.get(
      "/workspaces/current/audit?page=1&pageSize=5",
      {
        "X-Workspace-Id": workspaceId,
      },
    );
    expect(audit.status).toBe(200);
    expect(audit.body.data.items).toHaveLength(5);
    expect(audit.body.data.totalPages).toBeGreaterThanOrEqual(1);
  });
});
