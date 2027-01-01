import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ApiClient,
  createIncident,
  createService,
  registerUser,
  startTestServer,
  type RegisteredUser,
  type TestServer,
} from "./helpers.ts";

describe("Public status page privacy and filtering", () => {
  let srv: TestServer;
  let owner: RegisteredUser;
  let headers: Record<string, string>;
  let publicServiceId: string;
  let internalServiceId: string;
  let publicIncidentId: string;
  let internalIncidentId: string;
  let resolvedIncidentId: string;

  const SECRET_INTERNAL_NOTE =
    "INTERNAL-ONLY: root cause is the connection pool on db-3";
  const SECRET_INTERNAL_INCIDENT =
    "Internal incident title that customers must not see";
  const OWNER_EMAIL = "public-owner@example.com";
  const INTERNAL_SERVICE_NAME = "Internal Analytics";

  beforeAll(async () => {
    srv = await startTestServer();
    owner = await registerUser(
      srv.baseUrl,
      OWNER_EMAIL,
      "Public Workspace",
      "Public Owner",
    );
    headers = { "X-Workspace-Id": owner.workspace.id };

    const publicService = await createService(
      owner.client,
      owner.workspace.id,
      {
        name: "API Gateway",
        description: "Public API",
        isPublic: true,
        status: "degraded",
      },
    );
    publicServiceId = publicService.id;

    const internalService = await createService(
      owner.client,
      owner.workspace.id,
      {
        name: INTERNAL_SERVICE_NAME,
        isPublic: false,
      },
    );
    internalServiceId = internalService.id;

    // Public incident with public + internal updates, attached to both a public and an internal service.
    const publicIncident = await createIncident(
      owner.client,
      owner.workspace.id,
      {
        title: "API latency spike",
        summary: "Some API requests are slow.",
        severity: "major",
        serviceIds: [publicServiceId, internalServiceId],
        isPublic: true,
      },
    );
    publicIncidentId = publicIncident.id;
    await owner.client.post(
      `/incidents/${publicIncidentId}/updates`,
      {
        message: "We are investigating slow API requests.",
        visibility: "public",
        status: "identified",
      },
      headers,
    );
    await owner.client.post(
      `/incidents/${publicIncidentId}/updates`,
      { message: SECRET_INTERNAL_NOTE, visibility: "internal" },
      headers,
    );
    await owner.client.post(
      `/incidents/${publicIncidentId}/updates`,
      {
        message: "The fix is deployed and we are monitoring.",
        visibility: "public",
        status: "monitoring",
      },
      headers,
    );

    // Internal-only incident.
    const internalIncident = await createIncident(
      owner.client,
      owner.workspace.id,
      {
        title: SECRET_INTERNAL_INCIDENT,
        summary: "Internal summary.",
        severity: "minor",
        serviceIds: [publicServiceId],
        isPublic: false,
      },
    );
    internalIncidentId = internalIncident.id;
    await owner.client.post(
      `/incidents/${internalIncidentId}/updates`,
      {
        message: "Internal update on internal incident.",
        visibility: "internal",
      },
      headers,
    );

    // A second public incident, resolved, to test pagination and ordering.
    const resolvedIncident = await createIncident(
      owner.client,
      owner.workspace.id,
      {
        title: "Sign-in failures",
        summary: "Some users could not sign in.",
        severity: "minor",
        serviceIds: [publicServiceId],
        isPublic: true,
      },
    );
    resolvedIncidentId = resolvedIncident.id;
    await owner.client.post(
      `/incidents/${resolvedIncidentId}/updates`,
      {
        message: "Resolved. Everything works again.",
        visibility: "public",
        status: "resolved",
      },
      headers,
    );
  });

  afterAll(async () => {
    await srv.close();
  });

  const publicClient = () => new ApiClient(srv.baseUrl);
  const slug = () => owner.workspace.slug;

  it("returns only public services on the public status endpoint", async () => {
    const res = await publicClient().get(`/public/status/${slug()}`);
    expect(res.status).toBe(200);
    expect(res.body.data.workspace.slug).toBe(slug());
    const names = res.body.data.services.map((s: { name: string }) => s.name);
    expect(names).toContain("API Gateway");
    expect(names).not.toContain(INTERNAL_SERVICE_NAME);
    const body = JSON.stringify(res.body);
    expect(body).not.toContain("Internal Analytics");
    expect(body).not.toContain(OWNER_EMAIL);
    expect(body).not.toMatch(/passwordHash|workspaceId|isPublic/);
  });

  it("lists only public incidents and never leaks internal fields", async () => {
    const res = await publicClient().get(`/public/status/${slug()}/incidents`);
    expect(res.status).toBe(200);
    const items = res.body.data.items as Array<Record<string, unknown>>;
    expect(items.length).toBe(2);
    expect(res.body.data.total).toBe(2);

    const body = JSON.stringify(res.body);
    expect(body).not.toContain(SECRET_INTERNAL_INCIDENT);
    expect(body).not.toContain(SECRET_INTERNAL_NOTE);
    expect(body).not.toContain(INTERNAL_SERVICE_NAME);
    expect(body).not.toContain(OWNER_EMAIL);
    expect(body).not.toMatch(
      /createdBy|isPublic|workspaceId|"id":"[a-f0-9]{24}","name":"Public Owner"/,
    );

    for (const item of items) {
      expect(Object.keys(item).sort()).toEqual(
        [
          "affectedServices",
          "createdAt",
          "id",
          "resolvedAt",
          "severity",
          "status",
          "summary",
          "title",
          "updatedAt",
        ].sort(),
      );
      // The internal service must not appear in affected services.
      expect(JSON.stringify(item.affectedServices)).not.toContain(
        INTERNAL_SERVICE_NAME,
      );
    }
  });

  it("returns only public updates in the public incident detail", async () => {
    const res = await publicClient().get(
      `/public/status/${slug()}/incidents/${publicIncidentId}`,
    );
    expect(res.status).toBe(200);
    const incident = res.body.data;
    expect(incident.title).toBe("API latency spike");

    const messages = incident.updates.map(
      (u: { message: string }) => u.message,
    );
    expect(messages).toEqual([
      "We are investigating slow API requests.",
      "The fix is deployed and we are monitoring.",
    ]);
    expect(messages).not.toContain(SECRET_INTERNAL_NOTE);

    const body = JSON.stringify(res.body);
    expect(body).not.toContain(SECRET_INTERNAL_NOTE);
    expect(body).not.toContain(INTERNAL_SERVICE_NAME);
    expect(body).not.toContain(OWNER_EMAIL);

    for (const update of incident.updates) {
      expect(Object.keys(update).sort()).toEqual(
        ["createdAt", "id", "message", "statusChange"].sort(),
      );
      expect(update).not.toHaveProperty("visibility");
      expect(update).not.toHaveProperty("author");
    }
  });

  it("returns 404 for internal incidents and internal services on the public API", async () => {
    const internalIncident = await publicClient().get(
      `/public/status/${slug()}/incidents/${internalIncidentId}`,
    );
    expect(internalIncident.status).toBe(404);

    const internalService = await publicClient().get(
      `/public/status/${slug()}`,
    );
    expect(JSON.stringify(internalService.body)).not.toContain(
      internalServiceId,
    );
  });

  it("supports pagination on public incident history", async () => {
    const page1 = await publicClient().get(
      `/public/status/${slug()}/incidents?page=1&pageSize=1`,
    );
    expect(page1.body.data.items).toHaveLength(1);
    expect(page1.body.data.total).toBe(2);
    expect(page1.body.data.totalPages).toBe(2);

    const page2 = await publicClient().get(
      `/public/status/${slug()}/incidents?page=2&pageSize=1`,
    );
    expect(page2.body.data.items).toHaveLength(1);
    expect(page2.body.data.items[0].id).not.toBe(page1.body.data.items[0].id);
  });

  it("returns 404 for unknown slugs and when the public page is disabled", async () => {
    const unknown = await publicClient().get("/public/status/does-not-exist");
    expect(unknown.status).toBe(404);

    // Disable the public page.
    const disabled = await owner.client.patch(
      "/workspaces/current",
      { publicStatusEnabled: false },
      headers,
    );
    expect(disabled.status).toBe(200);
    expect(disabled.body.data.workspace.publicStatusEnabled).toBe(false);

    expect((await publicClient().get(`/public/status/${slug()}`)).status).toBe(
      404,
    );
    expect(
      (await publicClient().get(`/public/status/${slug()}/incidents`)).status,
    ).toBe(404);
    expect(
      (
        await publicClient().get(
          `/public/status/${slug()}/incidents/${publicIncidentId}`,
        )
      ).status,
    ).toBe(404);

    // The internal API still works while the public page is off.
    expect(
      (await owner.client.get(`/incidents/${publicIncidentId}`, headers))
        .status,
    ).toBe(200);

    // Re-enable for later tests.
    await owner.client.patch(
      "/workspaces/current",
      { publicStatusEnabled: true },
      headers,
    );
    expect((await publicClient().get(`/public/status/${slug()}`)).status).toBe(
      200,
    );
  });
});
