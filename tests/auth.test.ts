import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import {
  ApiClient,
  TEST_PASSWORD,
  registerUser,
  startTestServer,
  type TestServer,
} from "./helpers.ts";

describe("Authentication and session security", () => {
  let srv: TestServer;

  beforeAll(async () => {
    srv = await startTestServer();
  });

  afterAll(async () => {
    await srv.close();
  });

  it("registers a user, creates a workspace, and sets an HttpOnly session cookie", async () => {
    const client = new ApiClient(srv.baseUrl);
    const res = await client.post("/auth/register", {
      name: "Maya Chen",
      email: "Maya@Example.com",
      password: TEST_PASSWORD,
      workspaceName: "Acme Cloud",
    });

    expect(res.status).toBe(201);
    expect(res.body.data.user.email).toBe("maya@example.com");
    expect(res.body.data.workspace.name).toBe("Acme Cloud");
    expect(res.body.data.workspace.role).toBe("owner");
    expect(res.body.data.workspace.slug).toBe("acme-cloud");
    expect(res.body.data.user).not.toHaveProperty("passwordHash");

    const setCookie = res.headers["set-cookie"] as unknown as string[];
    const sessionCookie = setCookie.find((c) => c.startsWith("pb_session="));
    expect(sessionCookie).toBeDefined();
    expect(sessionCookie).toContain("HttpOnly");
    expect(sessionCookie).toContain("SameSite=Lax");

    // CSRF cookie is readable by JavaScript, session cookie is not.
    const csrfCookie = setCookie.find((c) => c.startsWith("pb_csrf="));
    expect(csrfCookie).toBeDefined();
    expect(csrfCookie).not.toContain("HttpOnly");
    expect(res.body.data.csrfToken).toBe(client.cookies.get("pb_csrf"));

    const me = await client.get("/auth/me");
    expect(me.status).toBe(200);
    expect(me.body.data.user.email).toBe("maya@example.com");
    expect(me.body.data.workspace.slug).toBe("acme-cloud");
  });

  it("rejects duplicate email registration without exposing secrets", async () => {
    const client = new ApiClient(srv.baseUrl);
    const res = await client.post("/auth/register", {
      name: "Second",
      email: "maya@example.com",
      password: TEST_PASSWORD,
      workspaceName: "Another",
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("EMAIL_IN_USE");
  });

  it("validates request bodies and rejects weak passwords", async () => {
    const client = new ApiClient(srv.baseUrl);
    const res = await client.post("/auth/register", {
      name: "Short",
      email: "not-an-email",
      password: "short",
      workspaceName: "X",
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(Array.isArray(res.body.error.details)).toBe(true);
  });

  it("login does not reveal whether an email is registered", async () => {
    const client = new ApiClient(srv.baseUrl);
    await client.post("/auth/register", {
      name: "Login User",
      email: "login-user@example.com",
      password: TEST_PASSWORD,
      workspaceName: "Login Workspace",
    });

    const wrongPassword = await new ApiClient(srv.baseUrl).post("/auth/login", {
      email: "login-user@example.com",
      password: "WrongPassword123!",
    });
    const unknownEmail = await new ApiClient(srv.baseUrl).post("/auth/login", {
      email: "nobody-here@example.com",
      password: "WrongPassword123!",
    });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body.error.code).toBe("INVALID_CREDENTIALS");
    expect(unknownEmail.body.error.code).toBe("INVALID_CREDENTIALS");
    expect(wrongPassword.body.error.message).toBe(
      unknownEmail.body.error.message,
    );
    expect(wrongPassword.body.error.message).toBe("Invalid email or password");
  });

  it("login, me, and logout work with the session cookie", async () => {
    const setup = await registerUser(
      srv.baseUrl,
      "session-user@example.com",
      "Session Workspace",
    );
    await setup.client.post("/auth/logout");
    expect((await setup.client.get("/auth/me")).status).toBe(401);

    const client = new ApiClient(srv.baseUrl);
    const login = await client.post("/auth/login", {
      email: "session-user@example.com",
      password: TEST_PASSWORD,
    });
    expect(login.status).toBe(200);
    expect(login.body.data.workspace.slug).toBe("session-workspace");
    expect((await client.get("/auth/me")).status).toBe(200);

    const logout = await client.post("/auth/logout");
    expect(logout.status).toBe(200);
    expect((await client.get("/auth/me")).status).toBe(401);
  });

  it("requires a CSRF header for cookie-authenticated state-changing requests", async () => {
    const setup = await registerUser(
      srv.baseUrl,
      "csrf-user@example.com",
      "CSRF Workspace",
    );

    // Without the CSRF header: rejected.
    const noCsrf = await request(srv.baseUrl)
      .post("/api/v1/services")
      .set("Cookie", setup.client.cookieHeader())
      .send({ name: "Blocked Service" });
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.error.code).toBe("CSRF_FAILED");

    // With a wrong token: rejected.
    const badCsrf = await request(srv.baseUrl)
      .post("/api/v1/services")
      .set("Cookie", setup.client.cookieHeader())
      .set("X-CSRF-Token", "wrong-token")
      .send({ name: "Blocked Service" });
    expect(badCsrf.status).toBe(403);

    // With the session's CSRF token: accepted.
    const goodCsrf = await setup.client.post("/services", {
      name: "Allowed Service",
    });
    expect(goodCsrf.status).toBe(201);
  });

  it("rejects unauthenticated access to workspace routes", async () => {
    const client = new ApiClient(srv.baseUrl);
    expect((await client.get("/services")).status).toBe(401);
    expect((await client.get("/incidents")).status).toBe(401);
    expect((await client.get("/workspaces/current")).status).toBe(401);
  });

  it("returns a JSON 404 for unknown API routes", async () => {
    const res = await request(srv.baseUrl).get("/api/v1/does-not-exist");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });
});
