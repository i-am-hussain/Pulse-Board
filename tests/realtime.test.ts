import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addMembership,
  connectSocket,
  createService,
  emitWithAck,
  registerUser,
  sleep,
  startTestServer,
  waitForEvent,
  type RegisteredUser,
  type TestServer,
} from "./helpers.ts";

describe("Real-time updates with Socket.IO", () => {
  let srv: TestServer;
  let owner: RegisteredUser;
  let responder: RegisteredUser;
  let outsider: RegisteredUser;
  let serviceId: string;

  beforeAll(async () => {
    srv = await startTestServer();
    owner = await registerUser(
      srv.baseUrl,
      "rt-owner@example.com",
      "Realtime Workspace",
      "RT Owner",
    );
    responder = await registerUser(
      srv.baseUrl,
      "rt-responder@example.com",
      "Responder Home",
      "RT Responder",
    );
    await addMembership(responder.user.id, owner.workspace.id, "responder");
    outsider = await registerUser(
      srv.baseUrl,
      "rt-outsider@example.com",
      "Outsider Workspace",
      "RT Outsider",
    );
    const svc = await createService(owner.client, owner.workspace.id, {
      name: "Realtime API",
    });
    serviceId = svc.id;
  });

  afterAll(async () => {
    await srv.close();
  });

  it("rejects workspace:join without a session and for non-members", async () => {
    const anon = await connectSocket(srv.baseUrl);
    const anonAck = await emitWithAck(anon, "workspace:join", {
      workspaceId: owner.workspace.id,
    });
    expect(anonAck).toEqual({ ok: false, error: "UNAUTHENTICATED" });
    anon.disconnect();

    const outsiderSocket = await connectSocket(
      srv.baseUrl,
      outsider.client.cookieHeader(),
    );
    const ack = await emitWithAck(outsiderSocket, "workspace:join", {
      workspaceId: owner.workspace.id,
    });
    expect(ack).toEqual({ ok: false, error: "FORBIDDEN" });
    outsiderSocket.disconnect();
  });

  it("delivers persisted incident updates to other authorized team sessions", async () => {
    const teamSocket = await connectSocket(
      srv.baseUrl,
      responder.client.cookieHeader(),
    );
    const ack = await emitWithAck(teamSocket, "workspace:join", {
      workspaceId: owner.workspace.id,
    });
    expect(ack).toEqual({ ok: true });

    const createdPromise = waitForEvent<{
      id: string;
      title: string;
      status: string;
    }>(teamSocket, "incident:created");
    const createRes = await responder.client.post(
      "/incidents",
      {
        title: "Realtime incident",
        summary: "Appears without a refresh.",
        severity: "major",
        serviceIds: [serviceId],
      },
      { "X-Workspace-Id": owner.workspace.id },
    );
    expect(createRes.status).toBe(201);
    const createdEvent = await createdPromise;
    expect(createdEvent.title).toBe("Realtime incident");
    expect(createdEvent.id).toBe(createRes.body.data.incident.id);

    const updatePromise = waitForEvent<{
      incidentId: string;
      update: {
        message: string;
        visibility: string;
        author: { email: string };
      };
    }>(teamSocket, "incident:update:added");
    const statusPromise = waitForEvent<{
      status: string;
      updates: Array<{ message: string }>;
    }>(teamSocket, "incident:updated");
    const updateRes = await owner.client.post(
      `/incidents/${createdEvent.id}/updates`,
      {
        message: "Public progress update.",
        visibility: "public",
        status: "identified",
      },
      { "X-Workspace-Id": owner.workspace.id },
    );
    expect(updateRes.status).toBe(201);

    const updateEvent = await updatePromise;
    expect(updateEvent.incidentId).toBe(createdEvent.id);
    expect(updateEvent.update.message).toBe("Public progress update.");
    expect(updateEvent.update.author.email).toBe("rt-owner@example.com");

    const statusEvent = await statusPromise;
    expect(statusEvent.status).toBe("identified");
    expect(statusEvent.updates.at(-1)?.message).toBe("Public progress update.");

    teamSocket.disconnect();
  });

  it("broadcasts service changes to workspace members only", async () => {
    const teamSocket = await connectSocket(
      srv.baseUrl,
      responder.client.cookieHeader(),
    );
    await emitWithAck(teamSocket, "workspace:join", {
      workspaceId: owner.workspace.id,
    });

    const outsiderSocket = await connectSocket(
      srv.baseUrl,
      outsider.client.cookieHeader(),
    );
    const outsiderEvents: unknown[] = [];
    outsiderSocket.onAny((event, payload) =>
      outsiderEvents.push({ event, payload }),
    );

    const serviceEvent = waitForEvent<{ id: string; status: string }>(
      teamSocket,
      "service:updated",
    );
    const res = await owner.client.patch(
      `/services/${serviceId}`,
      { status: "major_outage" },
      { "X-Workspace-Id": owner.workspace.id },
    );
    expect(res.status).toBe(200);

    const event = await serviceEvent;
    expect(event.id).toBe(serviceId);
    expect(event.status).toBe("major_outage");

    // The outsider's socket was never allowed into the room and gets no workspace events.
    await sleep(400);
    expect(outsiderEvents).toHaveLength(0);

    teamSocket.disconnect();
    outsiderSocket.disconnect();
  });

  it("public subscribers get only a slug ping and never internal data", async () => {
    const publicSocket = await connectSocket(srv.baseUrl);
    const received: Array<{ event: string; payload: unknown }> = [];
    publicSocket.onAny((event, payload) => received.push({ event, payload }));

    const ack = await emitWithAck(publicSocket, "public:join", {
      slug: owner.workspace.slug,
    });
    expect(ack).toEqual({ ok: true });

    // Wrong slug is rejected.
    const badAck = await emitWithAck(publicSocket, "public:join", {
      slug: "not-a-real-slug",
    });
    expect(badAck).toEqual({ ok: false, error: "NOT_FOUND" });

    // Create a public incident and add an internal-only note.
    // Register the listener before the HTTP call so the event cannot be missed.
    const createdPing = waitForEvent(publicSocket, "public:status:changed");
    const createRes = await owner.client.post(
      "/incidents",
      {
        title: "Public incident for sockets",
        summary: "Public summary.",
        severity: "minor",
        isPublic: true,
      },
      { "X-Workspace-Id": owner.workspace.id },
    );
    const incidentId = createRes.body.data.incident.id;
    await createdPing;

    received.length = 0;

    // Internal-only update: no public ping at all, and nothing internal is sent.
    const internalSecret = "SECRET-INTERNAL-SOCKET-NOTE";
    await owner.client.post(
      `/incidents/${incidentId}/updates`,
      { message: internalSecret, visibility: "internal" },
      { "X-Workspace-Id": owner.workspace.id },
    );
    await sleep(500);
    expect(received).toHaveLength(0);

    // Public update: only { slug } is broadcast; clients refetch the public API.
    const ping = waitForEvent<{ slug: string }>(
      publicSocket,
      "public:status:changed",
    );
    await owner.client.post(
      `/incidents/${incidentId}/updates`,
      { message: "Public socket update.", visibility: "public" },
      { "X-Workspace-Id": owner.workspace.id },
    );
    const payload = await ping;
    expect(payload).toEqual({ slug: owner.workspace.slug });
    expect(JSON.stringify(received)).not.toContain(internalSecret);
    expect(JSON.stringify(received)).not.toContain(owner.user.email);
    expect(JSON.stringify(received)).not.toMatch(/password|token|internal/i);

    publicSocket.disconnect();
  });
});
