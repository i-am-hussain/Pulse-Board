# Pulseboard

Pulseboard is a self-hostable incident management and public status platform for small software teams.
Your team registers services, runs incidents together in real time, and publishes a clean status page for customers.

- **Team app**: sign in, see what is down, create incidents, post timestamped updates (public or team-only), move incidents through a forward-only lifecycle, and change service status.
- **Public status page**: `/status/:slug` shows public services, their status, and public incidents. Internal notes, member data and workspace details never reach public endpoints.
- **Real time**: Socket.IO rooms scoped to a workspace. Clients refetch canonical state after reconnecting.

## Tech stack

| Layer | Choice |
| --- | --- |
| Frontend | React 18, TypeScript, Vite, React Router, plain CSS design system |
| Backend | Node.js, TypeScript, Express, Socket.IO |
| Database | MongoDB with Mongoose |
| Validation | Zod schemas shared by client and server (`shared/index.ts`) |
| Tests | Vitest, Supertest, Socket.IO client, `mongodb-memory-server` |
| Local infra | Docker Compose (MongoDB + app), plus a no-database dev fallback |

## Repository layout

```text
client/                 React + Vite application
  src/pages/            Login, Register, Overview, Incidents, Incident detail, Services, Settings, Public status pages
  src/components/       App shell and shared UI (badges, states, pagination)
  src/lib/              API client, socket hooks, formatting helpers
  src/context/          Auth/session context
server/                 Express API and Socket.IO server
  src/models/           Mongoose schemas: User, Session, Workspace, Membership, Service, Incident, IncidentUpdate, AuditEvent
  src/routes/           auth, workspaces, services, incidents, public
  src/realtime/         Socket.IO server and emit helpers
  src/lib/              Session/CSRF, serializers, validation, errors, logging
  src/scripts/          Development seed (`seed.ts`, `seedData.ts`)
shared/                 Shared Zod schemas, types, DTOs and socket payload types
tests/                  API, access-control, lifecycle, public-privacy and real-time tests
docs/openapi.yaml       Concise OpenAPI 3 reference
docker-compose.yml      MongoDB + app (production build)
Dockerfile              Multi-stage build
```

## Quick start (local, no database install needed)

Requirements: Node.js 20 or newer (tested on Node 26) and npm.

```bash
npm install
cp .env.example .env      # optional; defaults work for local development
npm run dev
```

Open **http://localhost:5173** and sign in with a demo account.

What happens when `MONGODB_URI` is empty: the API server starts a temporary in-memory MongoDB, seeds the demo workspace, and logs a warning. Data disappears when the server stops. Set `MONGODB_URI` for persistent data (see below).

`npm run dev` starts two processes:

- API + Socket.IO on http://127.0.0.1:4000
- Vite dev server on http://127.0.0.1:5173 (proxies `/api` and `/socket.io` to the API)

### Run with MongoDB (Docker)

```bash
docker compose up -d mongo          # or run your own MongoDB and set MONGODB_URI
# .env: MONGODB_URI=mongodb://127.0.0.1:27017/pulseboard
npm run seed                        # development-only demo data
npm run dev
```

### Run the whole stack in Docker

```bash
docker compose up --build           # builds the client, runs API + client on http://localhost:4000
docker compose exec app node_modules/.bin/tsx server/src/scripts/seed.ts
```

The app serves the built React client, the API and Socket.IO on one origin (port 4000). Set `COOKIE_SECURE=true` when you put HTTPS in front.

## Demo accounts (development only)

`npm run seed` creates the workspace **Acme Cloud** (slug `acme-cloud`) with services, public and internal incidents, and four accounts:

| Role | Email | Can do |
| --- | --- | --- |
| Owner | `owner@pulseboard.dev` | Everything admins can do |
| Admin | `admin@pulseboard.dev` | Manage services and workspace settings, read the audit log, run incidents |
| Responder | `responder@pulseboard.dev` | Create/update incidents, add updates, change service status |
| Viewer | `viewer@pulseboard.dev` | Read-only access |

The password comes from `DEMO_PASSWORD` in `.env` (default `DemoPassw0rd!`). Change it or delete the seed accounts before any real use. The seed script refuses to run when `NODE_ENV=production`.

Public status page: http://localhost:5173/status/acme-cloud

## Environment variables

Copy `.env.example` to `.env`. Secrets are never committed (`.env` is in `.gitignore`).

| Variable | Default | Purpose |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `production` or `test` |
| `API_PORT` | `4000` | API + Socket.IO port (not `PORT`, because some shells pre-set `PORT` for other tools) |
| `MONGODB_URI` | empty | MongoDB connection string. Empty in dev = temporary in-memory database. Required in production |
| `CLIENT_ORIGIN` | `http://localhost:5173` | CORS allowlist (comma-separated). Use the public origin of the client |
| `SESSION_TTL_DAYS` | `7` | Session cookie and server session lifetime |
| `COOKIE_SECURE` | `false` | Set to `true` behind HTTPS in production (cookie gets `Secure`) |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |
| `DEMO_PASSWORD` | `DemoPassw0rd!` | Password for seeded demo accounts (dev only) |
| `DEMO_EMAIL_DOMAIN` | `pulseboard.dev` | Domain for seeded demo emails |
| `VITE_API_URL` | empty | Build-time API origin for the browser. Empty = same origin (Vite proxy in dev, Express in production) |
| `VITE_SOCKET_URL` | empty | Build-time Socket.IO origin. Empty = API URL or same origin |

## Architecture and decisions

- **Sessions in MongoDB, not JWTs.** Login creates a random 256-bit token. Only its SHA-256 hash is stored in the `Session` collection. The token is set in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` in production). Sessions expire via TTL index. This allows instant logout and server-side revocation.
- **CSRF.** Cookie-authenticated state-changing requests must send the session's CSRF token in `X-CSRF-Token` (compare against the `pb_csrf` cookie and the stored session token). Missing or wrong tokens get `403 CSRF_FAILED`.
- **Workspace access.** Every protected route resolves the workspace from a `Membership` record. An optional `X-Workspace-Id` header selects a workspace, but membership is always verified on the server. Object reads and writes filter by `workspaceId`, so changing an ID in a URL cannot cross workspaces.
- **Roles.** `owner` > `admin` > `responder` > `viewer`. Viewers read only. Responders and admins run incidents and change service status. Owners and admins create/archive services, change workspace settings and read the audit log. All checks are server-side.
- **Incident lifecycle.** Forward-only: `investigating → identified → monitoring → resolved`. Any forward move is allowed, including skips. Backward or same-status moves return `400 INVALID_TRANSITION`. Status changes create a public timeline entry with the `statusChange` record. `resolvedAt` is set on resolve.
- **Timeline privacy.** `IncidentUpdate.visibility` is `public` or `internal`. Public API serializers build new objects field by field and read only `visibility: "public"` updates. Public incident details never include authors, emails, internal services, or internal-only incidents.
- **Real time.** Socket.IO authenticates from the session cookie. `workspace:join` checks membership before joining `workspace:<id>`; `public:join` only allows guests into `public:<slug>` when the public page is on. The server writes to MongoDB before broadcasting. Public rooms receive only `{ slug }` pings; clients refetch the public API. The client re-joins and refetches after a reconnect.
- **Audit.** Important changes write an `AuditEvent` (actor, action, entity, metadata). Passwords, tokens, cookies and secrets are never stored there.
- **Services.** Archiving (`DELETE /services/:id`) sets `archivedAt` instead of deleting, so incident history keeps service names. Archived services cannot be attached to new incidents and are hidden from the public page.
- **No fake features.** External uptime checks, email, invites and webhooks are not implemented. The UI says so where relevant (for example, the Settings page explains that invitations are not part of this release).

## API reference

Base path: `/api/v1`. Success shape: `{ "data": ... }`. Error shape: `{ "error": { "code", "message", "details?" } }`.
See `docs/openapi.yaml` for request and response schemas.

```text
POST   /api/v1/auth/register
POST   /api/v1/auth/login
POST   /api/v1/auth/logout
GET    /api/v1/auth/me

GET    /api/v1/workspaces/current
PATCH  /api/v1/workspaces/current
GET    /api/v1/workspaces/current/members
GET    /api/v1/workspaces/current/audit            (admin+)

GET    /api/v1/services                            (?includeArchived=true)
POST   /api/v1/services                            (admin+)
PATCH  /api/v1/services/:serviceId                 (responder+)
DELETE /api/v1/services/:serviceId                 (admin+; archives)

GET    /api/v1/incidents                           (status, severity, serviceId, from, to, q, page, pageSize)
POST   /api/v1/incidents                           (responder+)
GET    /api/v1/incidents/:incidentId
PATCH  /api/v1/incidents/:incidentId               (responder+)
POST   /api/v1/incidents/:incidentId/updates       (responder+)

GET    /api/v1/public/status/:slug
GET    /api/v1/public/status/:slug/incidents       (page, pageSize)
GET    /api/v1/public/status/:slug/incidents/:incidentId
GET    /healthz
```

Query limits: `pageSize` max 50, `page` max 1000. Login/register are rate limited to 30 requests per 15 minutes per IP; public routes to 300 requests per minute per IP (both off in `NODE_ENV=test`).

Socket events (server → client, workspace room): `service:created`, `service:updated`, `service:archived`, `incident:created`, `incident:updated`, `incident:update:added`, `workspace:updated`.
Public room: `public:status:changed` (`{ slug }`), `public:status:disabled` (`{ slug }`).

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | API + Vite dev server (in-memory seeded DB if `MONGODB_URI` is empty) |
| `npm run seed` | Development-only demo data (needs `MONGODB_URI`) |
| `npm run lint` | ESLint over client, server, shared, tests |
| `npm run typecheck` | `tsc --noEmit` for server and client |
| `npm run test` | Vitest suite (in-memory MongoDB per test file) |
| `npm run build` | Production build of the React client into `client/dist` |
| `npm start` | Production API server, also serves `client/dist` |
| `npm run check` | lint + typecheck + tests + build |

## Testing

```bash
npm run test
```

The suite covers:

- **Authentication and session security** (`tests/auth.test.ts`): HttpOnly session cookie, readable CSRF cookie, duplicate email, validation, identical login error for unknown email and wrong password, CSRF rejection, logout invalidation.
- **Workspace isolation and roles** (`tests/access-control.test.ts`): cross-workspace reads/writes by header or ID, viewer read-only, responder limits, admin permissions, audit redaction.
- **Incident workflow** (`tests/incidents.test.ts`): service validation, lifecycle transitions and rejections, timeline authors and visibility, filters, pagination, service archiving, audit records.
- **Public privacy** (`tests/public.test.ts`): public services only, public incidents only, public updates only, exact field sets, disabled page returns 404, 404 for internal incidents.
- **Real time** (`tests/realtime.test.ts`): join authorization, event delivery to team sessions, no workspace events for outsiders, public rooms receive only slug pings and never internal data.

Tests use `mongodb-memory-server`, which downloads a pinned `mongod` binary on first run (about 600 MB, cached in your user cache directory).

## Deployment notes

- Build the client with `npm run build` and run the server with `NODE_ENV=production`, `MONGODB_URI`, `CLIENT_ORIGIN` (your public URL) and `COOKIE_SECURE=true` (behind HTTPS). The Express server serves `client/dist` with a restrictive CSP and SPA fallback.
- Reverse proxies must forward WebSocket upgrades for `/socket.io`. Sessions use one cookie per origin; run the client and API on the same origin (recommended) or configure CORS and `VITE_API_URL`.
- Graceful shutdown drains HTTP, closes Socket.IO, disconnects Mongoose and stops the in-memory database (dev only).
- CI (`.github/workflows/ci.yml`) runs install, lint, typecheck, tests and the production build on Node 22.

## Known limitations (intentionally deferred)

- No invitations flow or member role management UI/API. Memberships can be added directly in MongoDB; switching between multiple workspaces is supported in the UI when memberships exist.
- No password reset, email verification or two-factor authentication.
- No automated external uptime monitors. Service status is set by responders/admins.
- No email notifications or webhooks. Redis/BullMQ are not used.
- No real-time presence (who is viewing an incident) and no live typing indicators.
- The in-memory development database loses data on restart; use `MONGODB_URI` for persistence.
- Times are shown in the browser locale; there is no timezone picker.

## Demo walkthrough

1. Sign in as `owner@pulseboard.dev` in one browser and `responder@pulseboard.dev` in another (or a private window).
2. Open **Incidents → New incident** as the responder, add a customer-safe summary and affected services.
3. The owner's **Incidents** page shows the new incident without a refresh.
4. Open the incident: add a public update and a **Team only** note. Only the public update appears on `/status/acme-cloud`; the team-only note appears only in the internal timeline.
5. Move the incident to **Identified → Monitoring → Resolved** (forward only). Resolving asks for confirmation.
6. As the owner, open **Services** and change a status; the public page updates live.
7. Open **Settings** to rename the workspace, change the public slug, turn the public page on/off, and read the audit history.
