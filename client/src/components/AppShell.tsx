import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext.tsx";
import { ROLE_LABELS } from "../lib/format.ts";
import { Badge } from "./ui.tsx";

const NAV_ITEMS = [
  { to: "/app", label: "Overview", end: true },
  { to: "/app/incidents", label: "Incidents", end: false },
  { to: "/app/services", label: "Services", end: false },
  { to: "/app/settings", label: "Settings", end: false },
];

export function AppShell() {
  const { user, workspace, role, workspaces, logout, selectWorkspace } =
    useAuth();
  const navigate = useNavigate();

  const handleLogout = async () => {
    await logout();
    navigate("/login", { replace: true });
  };

  if (!workspace) {
    return (
      <div className="full-page">
        <div className="card narrow-card">
          <h1>No workspace yet</h1>
          <p>
            Your account does not belong to a workspace. Sign out and create a
            new account with a workspace.
          </p>
          <button type="button" className="btn" onClick={handleLogout}>
            Sign out
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="shell">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            ◉
          </span>
          <span className="brand-name">Pulseboard</span>
        </div>

        <div className="workspace-box">
          <span className="workspace-label">Workspace</span>
          {workspaces.length > 1 ? (
            <select
              aria-label="Switch workspace"
              value={workspace.id}
              onChange={(e) => void selectWorkspace(e.target.value)}
            >
              {workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          ) : (
            <strong className="workspace-name">{workspace.name}</strong>
          )}
          {role ? <Badge tone="accent">{ROLE_LABELS[role]}</Badge> : null}
        </div>

        <nav className="nav" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `nav-link${isActive ? " nav-link-active" : ""}`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-footer">
          {workspace.publicStatusEnabled ? (
            <a
              className="sidebar-link"
              href={`/status/${workspace.slug}`}
              target="_blank"
              rel="noreferrer"
            >
              Public status page ↗
            </a>
          ) : (
            <span className="sidebar-muted">Public status page is off</span>
          )}
          <div className="user-box">
            <span className="user-name">{user?.name}</span>
            <span className="user-email">{user?.email}</span>
          </div>
          <button
            type="button"
            className="btn btn-dark btn-small"
            onClick={() => void handleLogout()}
          >
            Sign out
          </button>
        </div>
      </aside>

      <main id="main-content" className="content" tabIndex={-1}>
        <Outlet key={workspace.id} />
      </main>
    </div>
  );
}
