import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addMembership,
  createIncident,
  createService,
  registerUser,
  startTestServer,
  type RegisteredUser,
  type TestServer,
} from "./helpers.ts";

describe("Workspace isolation and role-based access control", () => {
  let srv: TestServer;
  let alice: RegisteredUser;
  let bob: RegisteredUser;
  let aliceServiceId: string;
  let aliceIncidentId: string;

  beforeAll(async () => {
    srv = await startTestServer();
    alice = await registerUser(
      srv.baseUrl,
      "alice@example.com",
      "Alice Workspace",
      "Alice",
    );
    bob = await registerUser(
      srv.baseUrl,
      "bob@example.com",
      "Bob Workspace",
      "Bob",
    );

    const service = await createService(alice.client, alice.workspace.id, {
      name: "Alice API",
    });
    aliceServiceId = service.id;
    const incident = await createIncident(alice.client, alice.workspace.id, {
      title: "Alice incident",
      serviceIds: [service.id],
    });
    aliceIncidentId = incident.id;
  });

  afterAll(async () => {
    await srv.close();
  });

  it("keeps service and incident lists scoped to the caller workspace", async () => {
    const bobServices = await bob.client.get("/services");
    expect(bobServices.status).toBe(200);
    expect(bobServices.body.data.services).toHaveLength(0);

    const bobIncidents = await bob.client.get("/incidents");
    expect(bobIncidents.status).toBe(200);
    expect(bobIncidents.body.data.items).toHaveLength(0);

    const aliceIncidents = await alice.client.get("/incidents");
    expect(aliceIncidents.body.data.items).toHaveLength(1);
    expect(aliceIncidents.body.data.items[0].title).toBe("Alice incident");
  });

  it("blocks reading another workspace by changing the workspace header", async () => {
    const res = await bob.client.get("/incidents", {
      "X-Workspace-Id": alice.workspace.id,
    });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");

    const svc = await bob.client.get("/services", {
      "X-Workspace-Id": alice.workspace.id,
    });
    expect(svc.status).toBe(403);
  });

  it("blocks modifying another workspace service or incident by ID", async () => {
    const patchService = await bob.client.patch(
      `/services/${aliceServiceId}`,
      { status: "major_outage" },
      { "X-Workspace-Id": alice.workspace.id },
    );
    expect(patchService.status).toBe(403);

    const patchIncident = await bob.client.patch(
      `/incidents/${aliceIncidentId}`,
      { status: "resolved" },
      { "X-Workspace-Id": alice.workspace.id },
    );
    expect(patchIncident.status).toBe(403);

    const addUpdate = await bob.client.post(
      `/incidents/${aliceIncidentId}/updates`,
      { message: "Injected update", visibility: "public" },
      { "X-Workspace-Id": alice.workspace.id },
    );
    expect(addUpdate.status).toBe(403);

    // Using his own workspace, the foreign incident is simply not found.
    const getIncident = await bob.client.get(`/incidents/${aliceIncidentId}`);
    expect(getIncident.status).toBe(404);

    // The incident is unchanged.
    const check = await alice.client.get(`/incidents/${aliceIncidentId}`);
    expect(check.body.data.incident.status).toBe("investigating");
    expect(check.body.data.incident.updates).toHaveLength(0);
  });

  it("enforces viewer read-only access", async () => {
    const viewer = await registerUser(
      srv.baseUrl,
      "viewer@example.com",
      "Viewer Home",
      "Vera Viewer",
    );
    await addMembership(viewer.user.id, alice.workspace.id, "viewer");
    const headers = { "X-Workspace-Id": alice.workspace.id };

    // Viewers can read.
    expect((await viewer.client.get("/services", headers)).status).toBe(200);
    expect((await viewer.client.get("/incidents", headers)).status).toBe(200);
    expect(
      (await viewer.client.get(`/incidents/${aliceIncidentId}`, headers))
        .status,
    ).toBe(200);
    expect(
      (await viewer.client.get("/workspaces/current/members", headers)).status,
    ).toBe(200);

    // Viewers cannot modify anything.
    expect(
      (await viewer.client.post("/services", { name: "Nope" }, headers)).status,
    ).toBe(403);
    expect(
      (
        await viewer.client.patch(
          `/services/${aliceServiceId}`,
          { status: "degraded" },
          headers,
        )
      ).status,
    ).toBe(403);
    expect(
      (await viewer.client.delete(`/services/${aliceServiceId}`, headers))
        .status,
    ).toBe(403);
    expect(
      (
        await viewer.client.post(
          "/incidents",
          { title: "Nope", summary: "Nope nope", severity: "minor" },
          headers,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await viewer.client.patch(
          `/incidents/${aliceIncidentId}`,
          { status: "identified" },
          headers,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await viewer.client.post(
          `/incidents/${aliceIncidentId}/updates`,
          { message: "Nope", visibility: "public" },
          headers,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await viewer.client.patch(
          "/workspaces/current",
          { name: "Hacked" },
          headers,
        )
      ).status,
    ).toBe(403);
  });

  it("allows responders to run incidents and service status, but not admin actions", async () => {
    const responder = await registerUser(
      srv.baseUrl,
      "responder@example.com",
      "Responder Home",
      "Rita Responder",
    );
    await addMembership(responder.user.id, alice.workspace.id, "responder");
    const headers = { "X-Workspace-Id": alice.workspace.id };

    // Responder can change service status and create/update incidents.
    const serviceStatus = await responder.client.patch(
      `/services/${aliceServiceId}`,
      { status: "degraded" },
      headers,
    );
    expect(serviceStatus.status).toBe(200);
    expect(serviceStatus.body.data.service.status).toBe("degraded");

    const incident = await responder.client.post(
      "/incidents",
      {
        title: "Responder incident",
        summary: "Created by a responder.",
        severity: "minor",
      },
      headers,
    );
    expect(incident.status).toBe(201);

    const update = await responder.client.post(
      `/incidents/${incident.body.data.incident.id}/updates`,
      {
        message: "We are investigating.",
        visibility: "public",
        status: "identified",
      },
      headers,
    );
    expect(update.status).toBe(201);
    expect(update.body.data.incident.status).toBe("identified");

    // Responder cannot create/archive services or change workspace settings.
    expect(
      (
        await responder.client.post(
          "/services",
          { name: "Forbidden service" },
          headers,
        )
      ).status,
    ).toBe(403);
    expect(
      (await responder.client.delete(`/services/${aliceServiceId}`, headers))
        .status,
    ).toBe(403);
    expect(
      (
        await responder.client.patch(
          "/workspaces/current",
          { name: "Renamed" },
          headers,
        )
      ).status,
    ).toBe(403);
    // Responder cannot read the admin audit log.
    expect(
      (await responder.client.get("/workspaces/current/audit", headers)).status,
    ).toBe(403);
  });

  it("allows admins to create services, change workspace settings, and read the audit log", async () => {
    const admin = await registerUser(
      srv.baseUrl,
      "admin@example.com",
      "Admin Home",
      "Ada Admin",
    );
    await addMembership(admin.user.id, alice.workspace.id, "admin");
    const headers = { "X-Workspace-Id": alice.workspace.id };

    const service = await admin.client.post(
      "/services",
      { name: "Admin Service" },
      headers,
    );
    expect(service.status).toBe(201);

    const settings = await admin.client.patch(
      "/workspaces/current",
      { name: "Alice Workspace Renamed" },
      headers,
    );
    expect(settings.status).toBe(200);
    expect(settings.body.data.workspace.name).toBe("Alice Workspace Renamed");

    const audit = await admin.client.get("/workspaces/current/audit", headers);
    expect(audit.status).toBe(200);
    expect(audit.body.data.items.length).toBeGreaterThan(0);
    for (const item of audit.body.data.items) {
      expect(JSON.stringify(item)).not.toMatch(
        /passwordHash|pb_session|pb_csrf/i,
      );
    }
  });
});
