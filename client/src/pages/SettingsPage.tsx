import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { hasRole, type AuditEventDTO, type MemberDTO, type Paginated, type WorkspaceDTO } from '../../../shared/index.ts';
import { api, ApiError } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useWorkspaceSocket } from '../lib/useWorkspaceSocket.ts';
import {
  Badge,
  Card,
  EmptyState,
  ErrorBanner,
  Field,
  LoadingState,
  PageHeader,
  Pagination,
  SuccessBanner,
} from '../components/ui.tsx';
import { ROLE_LABELS, formatDateTime } from '../lib/format.ts';

const AUDIT_PAGE_SIZE = 10;

export function SettingsPage() {
  const { workspace, role, applyWorkspace } = useAuth();
  const canAdmin = hasRole(role, 'admin');

  const [name, setName] = useState(workspace?.name ?? '');
  const [slug, setSlug] = useState(workspace?.slug ?? '');
  const [publicEnabled, setPublicEnabled] = useState(workspace?.publicStatusEnabled ?? true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [members, setMembers] = useState<MemberDTO[]>([]);
  const [membersLoading, setMembersLoading] = useState(true);
  const [membersError, setMembersError] = useState<string | null>(null);

  const [audit, setAudit] = useState<AuditEventDTO[]>([]);
  const [auditPage, setAuditPage] = useState(1);
  const [auditTotalPages, setAuditTotalPages] = useState(1);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);

  useEffect(() => {
    if (!workspace) return;
    setName(workspace.name);
    setSlug(workspace.slug);
    setPublicEnabled(workspace.publicStatusEnabled);
  }, [workspace]);

  const loadMembers = useCallback(async () => {
    if (!workspace?.id) return;
    setMembersError(null);
    try {
      const data = await api<{ members: MemberDTO[] }>('/workspaces/current/members');
      setMembers(data.members);
    } catch (err) {
      setMembersError(err instanceof ApiError ? err.message : 'Could not load members');
    } finally {
      setMembersLoading(false);
    }
  }, [workspace?.id]);

  useEffect(() => {
    setMembersLoading(true);
    void loadMembers();
  }, [loadMembers]);

  const loadAudit = useCallback(async () => {
    if (!workspace?.id || !canAdmin) return;
    setAuditError(null);
    setAuditLoading(true);
    try {
      const data = await api<Paginated<AuditEventDTO>>(
        `/workspaces/current/audit?page=${auditPage}&pageSize=${AUDIT_PAGE_SIZE}`,
      );
      setAudit(data.items);
      setAuditTotalPages(data.totalPages);
      setAuditTotal(data.total);
    } catch (err) {
      setAuditError(err instanceof ApiError ? err.message : 'Could not load the audit log');
    } finally {
      setAuditLoading(false);
    }
  }, [workspace?.id, canAdmin, auditPage]);

  useEffect(() => {
    void loadAudit();
  }, [loadAudit]);

  useWorkspaceSocket(workspace?.id, {
    'workspace:updated': (payload) => {
      const next = payload as Omit<WorkspaceDTO, 'role'>;
      if (!workspace || !next?.id) return;
      applyWorkspace({ ...next, role: workspace.role });
    },
  });

  const onSave = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setMessage(null);
    setSaving(true);
    try {
      const data = await api<{ workspace: WorkspaceDTO }>('/workspaces/current', {
        method: 'PATCH',
        body: { name: name.trim(), slug: slug.trim().toLowerCase(), publicStatusEnabled: publicEnabled },
      });
      applyWorkspace(data.workspace);
      setMessage('Workspace settings saved.');
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Could not save the workspace settings');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="page">
      <PageHeader title="Settings" description="Workspace details, public status page, team access and history." />

      {message ? <SuccessBanner message={message} /> : null}

      <Card>
        <div className="card-head">
          <h2>Workspace</h2>
        </div>
        {!canAdmin ? (
          <>
            <p className="notice">Only owners and admins can change workspace settings.</p>
            <ul className="list">
              <li className="list-row">
                <span className="muted">Name</span>
                <strong>{workspace?.name}</strong>
              </li>
              <li className="list-row">
                <span className="muted">Public status page</span>
                <strong>{workspace?.publicStatusEnabled ? 'Enabled' : 'Disabled'}</strong>
              </li>
            </ul>
          </>
        ) : (
          <form onSubmit={onSave} className="stack" noValidate>
            {formError ? <ErrorBanner message={formError} /> : null}
            <div className="form-grid">
              <Field label="Workspace name" htmlFor="ws-name">
                <input id="ws-name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
              <Field
                label="Public slug"
                htmlFor="ws-slug"
                hint={`Status page URL: /status/${slug || 'your-slug'}`}
              >
                <input
                  id="ws-slug"
                  required
                  maxLength={50}
                  pattern="[a-z0-9]+(-[a-z0-9]+)*"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value.toLowerCase())}
                />
              </Field>
            </div>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={publicEnabled}
                onChange={(e) => setPublicEnabled(e.target.checked)}
              />
              <span>Public status page is enabled</span>
            </label>
            <p className="field-hint">
              When the page is off, visitors get "not found" on the public URL and public API. Internal data is not
              affected.
            </p>
            <div className="form-actions">
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? 'Saving…' : 'Save settings'}
              </button>
              {workspace?.publicStatusEnabled ? (
                <a className="btn" href={`/status/${workspace.slug}`} target="_blank" rel="noreferrer">
                  Open public status page ↗
                </a>
              ) : null}
            </div>
          </form>
        )}
      </Card>

      <Card>
        <div className="card-head">
          <h2>Team members</h2>
          <span className="muted">{members.length} members</span>
        </div>
        <p className="field-hint">
          Roles: <strong>Owner</strong> and <strong>Admin</strong> manage services and settings.{' '}
          <strong>Responder</strong> runs incidents and service status. <strong>Viewer</strong> reads only.
        </p>
        {membersError ? <ErrorBanner message={membersError} onRetry={() => void loadMembers()} /> : null}
        {membersLoading ? (
          <LoadingState label="Loading members…" />
        ) : members.length === 0 ? (
          <EmptyState title="No members found" />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Email</th>
                  <th scope="col">Role</th>
                  <th scope="col">Joined</th>
                </tr>
              </thead>
              <tbody>
                {members.map((m) => (
                  <tr key={m.userId}>
                    <td>{m.name}</td>
                    <td>{m.email}</td>
                    <td>
                      <Badge tone={m.role === 'owner' ? 'accent' : 'neutral'}>{ROLE_LABELS[m.role]}</Badge>
                    </td>
                    <td>{formatDateTime(m.joinedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="field-hint">
          Invitations are not part of this first release. New members can join a workspace by being added by an admin
          on the server (future phase).
        </p>
      </Card>

      {canAdmin ? (
        <Card>
          <div className="card-head">
            <h2>Audit history</h2>
            <span className="muted">{auditTotal} events</span>
          </div>
          <p className="field-hint">
            Important workspace, service and incident changes. Passwords, session tokens and other secrets are never
            stored here.
          </p>
          {auditError ? <ErrorBanner message={auditError} onRetry={() => void loadAudit()} /> : null}
          {auditLoading ? (
            <LoadingState label="Loading audit history…" />
          ) : audit.length === 0 ? (
            <EmptyState title="No audit events yet" description="Changes made in this workspace will appear here." />
          ) : (
            <>
              <ul className="audit-list">
                {audit.map((a) => (
                  <li key={a.id} className="audit-row">
                    <div className="audit-main">
                      <code className="audit-action">{a.action}</code>
                      <span className="audit-meta">
                        {a.actor?.name ?? 'System'}
                        {a.actor?.email ? ` (${a.actor.email})` : ''} · {formatDateTime(a.createdAt)}
                      </span>
                      {Object.keys(a.metadata).length > 0 ? (
                        <code className="audit-data">{JSON.stringify(a.metadata)}</code>
                      ) : null}
                    </div>
                    <span className="muted">#{a.entityId.slice(-6)}</span>
                  </li>
                ))}
              </ul>
              <Pagination page={auditPage} totalPages={auditTotalPages} total={auditTotal} onChange={setAuditPage} />
            </>
          )}
        </Card>
      ) : null}
    </div>
  );
}
