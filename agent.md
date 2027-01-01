# Pulseboard — Coding Agent Build Prompt

## Role and goal

Act as a senior full-stack engineer and product-minded designer. Build **Pulseboard**, a polished, self-hostable incident management and public status platform for small software teams.

Pulseboard lets a team register its services, coordinate incident response in real time, and publish a clear status page for customers. The product should demonstrate strong MERN engineering: secure multi-tenant access, a well-designed data model, reliable APIs, real-time updates, useful tests, and a complete local setup.

Deliver a working application in the current repository. Do not stop after producing a plan, scaffold, or mockup. Inspect the existing project first, preserve useful code, and then implement and verify the application. If the repository already contains a project, adapt it thoughtfully instead of overwriting it. Do not edit any `sources/` directory or synced reference material.

## Product principles

- Make the main incident workflow clear and fast.
- Keep customer-facing status information separate from private responder notes.
- Enforce workspace membership and permissions on the server for every protected operation.
- Persist a change before broadcasting it to connected clients.
- Treat Socket.IO as a way to deliver updates quickly; clients must be able to recover by fetching canonical state from the API.
- Avoid fake functionality. If an integration is not configured, explain that clearly in the UI and documentation.
- Prefer a focused, dependable first release over a broad set of unfinished features.

## Core user experience

### Team members

1. A user creates an account and a workspace, or accepts an invitation to an existing workspace.
2. A workspace admin adds services such as API, Web App, or Worker and chooses whether each is visible on the public status page.
3. A responder creates an incident, selects affected services, sets severity, and writes a customer-safe summary.
4. Team members see the incident appear without refreshing. Responders add timestamped updates and move the incident through its lifecycle.
5. The incident timeline records who made each update. Private notes are only visible to the team.
6. A responder resolves the incident with a final summary. The public status page shows only public information.

### Public visitors

1. A visitor opens a workspace's public status page using its public slug.
2. The page displays the current state of public services and recent public incidents.
3. A visitor can open an incident to read its public timeline. No private notes, internal user details, or workspace-only metadata may be returned by public endpoints.

## MVP scope

Implement these features end to end:

### Authentication and workspace access

- Email and password registration, login, logout, and current-user session lookup.
- Passwords hashed with bcrypt or bcryptjs.
- Store authentication in an `HttpOnly` cookie. Use `Secure` in production, an appropriate `SameSite` policy, strict CORS configuration, and CSRF protection for cookie-authenticated state-changing requests.
- Support membership roles: `owner`, `admin`, `responder`, and `viewer`.
- Server-side role checks for all workspace, service, and incident actions. Never trust a role or workspace ID supplied by the browser without verifying the authenticated user's membership.
- One workspace per new account is sufficient for the MVP. Design the data model so a user can later belong to multiple workspaces.
- Provide a safe demo seed workflow. Do not hard-code production credentials or expose secrets in client code.

### Services

- Create, edit, archive, and list services within a workspace.
- Service fields: name, short description, optional display order, public visibility, and current status.
- Status values: `operational`, `degraded`, `partial_outage`, `major_outage`, and `maintenance`.
- Show service status on internal and public pages, applying the public-visibility filter on the server.
- For the MVP, admins/responders may set a service's status when needed. Leave automated external uptime checks for a later phase.

### Incidents and timeline

- Create, edit, and list incidents within a workspace.
- Incident fields: title, customer-safe summary, severity (`minor`, `major`, `critical`), lifecycle status (`investigating`, `identified`, `monitoring`, `resolved`), affected services, creator, created/updated/resolved timestamps, and public visibility.
- Keep incident updates as separate timeline entries with author, timestamp, message, and visibility (`public` or `internal`).
- Allow responders and admins to add timeline updates and move incidents through valid lifecycle transitions. Reject invalid transitions with a clear API error.
- Allow viewers to read incidents but not modify them.
- Keep an audit history for important workspace, service, and incident changes. Do not store passwords, session tokens, or other secrets in audit records.
- Make list views useful with status, severity, service, and date filters; pagination; and clear empty, loading, and error states.

### Real-time updates

- Use Socket.IO for authenticated team updates.
- Scope socket rooms to a workspace. Verify membership before joining a room and verify authorization before accepting any client event that could mutate data.
- Broadcast persisted service changes, incident creation, lifecycle changes, and timeline updates to authorized workspace members.
- Public status pages may subscribe only to a narrowly scoped public-status room or receive updates by polling. Never join unauthenticated clients to a workspace's private room.
- Clients should refetch or reconcile canonical data after reconnecting; do not assume every socket event is delivered.
- Avoid sending internal-only incident fields or updates in any public socket payload.

### Public status page

- Give each workspace a unique public slug and a public status page at a predictable route such as `/status/:slug`.
- Display public services, their statuses, and a paginated history of public incidents.
- An incident is visible publicly only when its public visibility is enabled. An update is visible publicly only when its visibility is `public`.
- Make public API responses use explicit serializers/DTOs so internal properties cannot leak accidentally.
- Provide a workspace setting to enable or disable its public status page.

## Technical direction

Use the MERN stack unless the repository already has a justified compatible setup:

- **Frontend:** React, TypeScript, Vite, React Router, and a consistent accessible component and styling system.
- **Backend:** Node.js, TypeScript, Express, and Socket.IO.
- **Database:** MongoDB with Mongoose.
- **Validation:** Zod (or an equivalent runtime validator) at API boundaries. Share schemas/types between client and server where practical.
- **Testing:** Vitest or Jest, Supertest for HTTP routes, and Socket.IO client tests for real-time behavior. Use a dedicated test database or an isolated in-memory MongoDB setup.
- **Local environment:** Docker Compose for MongoDB and app services where practical. A single documented local command is preferred.

Use Redis and BullMQ only if needed for a later notifications phase. Do not make the MVP depend on a paid service. Keep external email, monitoring, and webhook integrations behind small adapters and environment configuration.

Suggested repository layout (adjust to existing conventions):

```text
client/                 # React + Vite application
server/                 # Express API and Socket.IO server
shared/                 # Shared runtime schemas and types, if useful
docker-compose.yml
README.md
```

Suggested collections:

- `User`
- `Workspace`
- `Membership` (or a clearly justified embedded membership design)
- `Service`
- `Incident`
- `IncidentUpdate`
- `AuditEvent`

Add indexes for common queries, including workspace-scoped service lists, incident status/severity/date filters, public slug lookup, and timeline ordering. Apply workspace scoping in every query, not just in UI filtering.

## API expectations

- Use a versioned or consistently prefixed API, such as `/api/v1`.
- Define a consistent success and error response shape.
- Validate path parameters, query parameters, and request bodies.
- Add pagination limits and sensible maximums.
- Return appropriate HTTP status codes. Do not return stack traces or database internals to clients.
- Add rate limits to login and other abuse-prone public routes.
- Add secure headers and a restrictive CORS allowlist.
- Use centralized error handling and structured server logs. Redact cookies, authorization headers, passwords, and secrets.
- Include an OpenAPI document or equivalent concise API reference.

At minimum, provide routes for:

```text
POST   /api/v1/auth/register
POST   /api/v1/auth/login
POST   /api/v1/auth/logout
GET    /api/v1/auth/me

GET    /api/v1/workspaces/current
PATCH  /api/v1/workspaces/current
GET    /api/v1/workspaces/current/members

GET    /api/v1/services
POST   /api/v1/services
PATCH  /api/v1/services/:serviceId
DELETE /api/v1/services/:serviceId       # archive rather than hard-delete when referenced

GET    /api/v1/incidents
POST   /api/v1/incidents
GET    /api/v1/incidents/:incidentId
PATCH  /api/v1/incidents/:incidentId
POST   /api/v1/incidents/:incidentId/updates

GET    /api/v1/public/status/:slug
GET    /api/v1/public/status/:slug/incidents
GET    /api/v1/public/status/:slug/incidents/:incidentId
```

You may change route names to fit the implementation, but document the final API and preserve the permission and privacy rules above.

## Interface and design requirements

- Build a cohesive, professional interface that feels like a focused operations product rather than a generic admin template.
- Provide responsive layouts for desktop, tablet, and mobile.
- Include a workspace shell with navigation for Overview, Incidents, Services, and Settings.
- The overview should quickly answer: What is currently down? What is being investigated? What changed recently?
- Use clear severity and lifecycle labels, timestamps, affected-service badges, and a readable incident timeline.
- Use semantic HTML, keyboard-accessible controls, visible focus states, form labels, and accessible color contrast.
- Show user-facing confirmation before destructive or consequential actions.
- Include a distinct public status page with no private workspace navigation.
- Do not add decorative charts that do not help incident response. If charts are included, make the underlying metric and time window clear.

## Security and privacy acceptance criteria

- A user cannot read or modify a workspace they do not belong to by changing an ID in a URL or request body.
- A viewer cannot create or update services or incidents.
- Public endpoints never expose internal timeline entries, membership lists, emails, or private workspace fields.
- Authentication cookies are not accessible to JavaScript.
- State-changing cookie-authenticated endpoints have CSRF defenses.
- All request bodies and query inputs are validated server-side.
- Login errors do not reveal whether a particular email is registered.
- Secrets are read from environment variables, excluded from Git, and represented only by placeholders in `.env.example`.
- Demo accounts and seed data are clearly labelled as development-only.

## Delivery phases

### Phase 1 — Foundation

- Inspect the existing repository and write a short implementation plan.
- Set up the client, server, shared validation/types, database connection, environment validation, and local development scripts.
- Implement authentication, workspace membership, and role authorization.
- Add seed data and a documented demo login.

### Phase 2 — Core incident workflow

- Implement services, incidents, timeline updates, lifecycle transitions, audit events, filters, and pagination.
- Build the internal dashboard and incident/service pages with complete loading, empty, and error states.

### Phase 3 — Real-time and public status

- Add authorized Socket.IO rooms and real-time updates.
- Build the public status page and privacy-safe public API serializers.
- Add reconnect recovery and verify that internal data does not reach public clients.

### Phase 4 — Finish and document

- Add automated tests for access control, incident transitions, public data filtering, and real-time events.
- Add CI for install, lint, typecheck, tests, and production build.
- Finish Docker/local setup, `.env.example`, API docs, README, and screenshots or a short demo walkthrough.
- Run the documented checks and fix failures. Report exactly what was run and any remaining limitations.

## Acceptance criteria

The work is complete only when:

1. A new developer can follow the README to run the complete app locally with seed data.
2. A demo user can sign in, view the workspace, create an incident, add updates, change its status, and see those updates on another connected team session without refreshing.
3. A public visitor can view the workspace status page and only the public incident information.
4. Role and workspace access rules are enforced by the API and covered by automated tests.
5. The interface works on mobile and desktop and exposes useful loading, empty, success, and error states.
6. Linting, type checking, tests, and production build pass, or any environment-dependent blocker is clearly documented.
7. The README explains product purpose, architecture, setup, demo accounts, environment variables, API, testing, deployment, and known limitations.

## What to report when finished

Summarize:

- What was implemented and the main user flows.
- The architecture and notable decisions.
- Commands/checks run and whether they passed.
- How to run the app and use the demo account.
- Any remaining limitations or integrations intentionally deferred.

Start by inspecting the repository and its instructions, then build the application through to the acceptance criteria. Do not ask me to choose routine implementation details; make sensible decisions, document them, and continue.
