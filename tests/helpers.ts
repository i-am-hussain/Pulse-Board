import http from "node:http";
import type { AddressInfo } from "node:net";
import { MongoMemoryServer } from "mongodb-memory-server";
import request, { type Response, type Test } from "supertest";
import { io as ioClient, type Socket } from "socket.io-client";
import type { Server as SocketServer } from "socket.io";
import { createApp } from "../server/src/app.ts";
import { createRealtime } from "../server/src/realtime/io.ts";
import { connectDb, disconnectDb } from "../server/src/db.ts";
import { Membership } from "../server/src/models/index.ts";
import type { Role } from "../shared/index.ts";

export const TEST_PASSWORD = "TestPassword123!";

export interface TestServer {
  baseUrl: string;
  httpServer: http.Server;
  io: SocketServer;
  close: () => Promise<void>;
}

export async function startTestServer(): Promise<TestServer> {
  const mongo = await MongoMemoryServer.create({
    instance: { dbName: "pulseboard_test" },
  });
  await connectDb(mongo.getUri("pulseboard_test"));

  const app = createApp({ rateLimit: false });
  const httpServer = http.createServer(app);
  const io = createRealtime(httpServer);
  app.set("io", io);

  await new Promise<void>((resolve) =>
    httpServer.listen(0, "127.0.0.1", resolve),
  );
  const { port } = httpServer.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    httpServer,
    io,
    close: async () => {
      io.close();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      await disconnectDb();
      await mongo.stop();
    },
  };
}

function getSetCookies(res: Response): string[] {
  const raw = res.headers["set-cookie"];
  if (!raw) return [];
  return Array.isArray(raw) ? raw : [raw];
}

/** A tiny HTTP client that keeps cookies and sends the CSRF header like the browser app. */
export class ApiClient {
  cookies = new Map<string, string>();
  csrf: string | null = null;

  constructor(private readonly baseUrl: string) {}

  absorb(res: Response) {
    for (const line of getSetCookies(res)) {
      const [pair] = line.split(";");
      const idx = pair.indexOf("=");
      const name = pair.slice(0, idx).trim();
      const value = pair.slice(idx + 1);
      if (!name) continue;
      if (value === "") this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    this.csrf = this.cookies.get("pb_csrf") ?? null;
  }

  cookieHeader(): string {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  }

  private send(
    method: "get" | "post" | "patch" | "delete",
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) {
    const agent = request(this.baseUrl);
    let req: Test =
      method === "get"
        ? agent.get(`/api/v1${path}`)
        : method === "post"
          ? agent.post(`/api/v1${path}`)
          : method === "patch"
            ? agent.patch(`/api/v1${path}`)
            : agent.delete(`/api/v1${path}`);

    const h: Record<string, string> = { ...headers };
    const cookie = this.cookieHeader();
    if (cookie) h.Cookie = cookie;
    if (
      method !== "get" &&
      this.csrf &&
      !Object.keys(headers).some((k) => k.toLowerCase() === "x-csrf-token")
    ) {
      h["X-CSRF-Token"] = this.csrf;
    }
    req = req.set(h);
    if (body !== undefined) req = req.send(body as object);
    return req.then((res) => {
      this.absorb(res);
      return res;
    });
  }

  get(path: string, headers?: Record<string, string>) {
    return this.send("get", path, undefined, headers);
  }

  post(path: string, body?: unknown, headers?: Record<string, string>) {
    return this.send("post", path, body, headers);
  }

  patch(path: string, body?: unknown, headers?: Record<string, string>) {
    return this.send("patch", path, body, headers);
  }

  delete(path: string, headers?: Record<string, string>) {
    return this.send("delete", path, undefined, headers);
  }
}

export interface RegisteredUser {
  client: ApiClient;
  user: { id: string; name: string; email: string };
  workspace: {
    id: string;
    name: string;
    slug: string;
    publicStatusEnabled: boolean;
    role: Role;
  };
}

export async function registerUser(
  baseUrl: string,
  email: string,
  workspaceName: string,
  name = "Test User",
): Promise<RegisteredUser> {
  const client = new ApiClient(baseUrl);
  const res = await client.post("/auth/register", {
    name,
    email,
    password: TEST_PASSWORD,
    workspaceName,
  });
  if (res.status !== 201) {
    throw new Error(
      `register failed: ${res.status} ${JSON.stringify(res.body)}`,
    );
  }
  return {
    client,
    user: res.body.data.user,
    workspace: res.body.data.workspace,
  };
}

export async function addMembership(
  userId: string,
  workspaceId: string,
  role: Role,
): Promise<void> {
  await Membership.create({ userId, workspaceId, role });
}

export async function createService(
  client: ApiClient,
  workspaceId: string,
  overrides: Record<string, unknown> = {},
) {
  const res = await client.post(
    "/services",
    {
      name: "API Gateway",
      description: "Public API",
      status: "operational",
      isPublic: true,
      ...overrides,
    },
    { "X-Workspace-Id": workspaceId },
  );
  if (res.status !== 201)
    throw new Error(
      `service create failed: ${res.status} ${JSON.stringify(res.body)}`,
    );
  return res.body.data.service as {
    id: string;
    name: string;
    status: string;
    isPublic: boolean;
  };
}

export async function createIncident(
  client: ApiClient,
  workspaceId: string,
  overrides: Record<string, unknown> = {},
) {
  const res = await client.post(
    "/incidents",
    {
      title: "API is slow",
      summary: "Some requests take longer than usual.",
      severity: "major",
      serviceIds: [],
      isPublic: true,
      ...overrides,
    },
    { "X-Workspace-Id": workspaceId },
  );
  if (res.status !== 201)
    throw new Error(
      `incident create failed: ${res.status} ${JSON.stringify(res.body)}`,
    );
  return res.body.data.incident as {
    id: string;
    title: string;
    status: string;
    updates: Array<{ id: string; visibility: string; message: string }>;
  };
}

/** Connect a Socket.IO client, optionally with a session cookie header. */
export function connectSocket(
  baseUrl: string,
  cookie?: string,
): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = ioClient(baseUrl, {
      transports: ["websocket"],
      reconnection: false,
      forceNew: true,
      extraHeaders: cookie ? { Cookie: cookie } : undefined,
    });
    const timer = setTimeout(() => {
      socket.disconnect();
      reject(new Error("socket connect timeout"));
    }, 5000);
    socket.on("connect", () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.on("connect_error", (err) => {
      clearTimeout(timer);
      socket.disconnect();
      reject(err);
    });
  });
}

export function emitWithAck(
  socket: Socket,
  event: string,
  payload: unknown,
): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`ack timeout for ${event}`)),
      4000,
    );
    socket.emit(event, payload, (ack: { ok: boolean; error?: string }) => {
      clearTimeout(timer);
      resolve(ack);
    });
  });
}

export function waitForEvent<T = unknown>(
  socket: Socket,
  event: string,
  timeoutMs = 4000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`timeout waiting for ${event}`));
    }, timeoutMs);
    const handler = (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    };
    socket.once(event, handler);
  });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
