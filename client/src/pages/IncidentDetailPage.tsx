import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  INCIDENT_LIFECYCLE_ORDER,
  INCIDENT_SEVERITIES,
  hasRole,
  type IncidentDetailDTO,
  type IncidentSeverity,
  type IncidentStatus,
  type ServiceDTO,
  type UpdateVisibility,
} from '../../../shared/index.ts';
import { api, ApiError } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useWorkspaceSocket } from '../lib/useWorkspaceSocket.ts';
import {
  Badge,
  Card,
  ErrorBanner,
  Field,
  IncidentStatusBadge,
  LoadingState,
  ServiceStatusBadge,
  SeverityBadge,
  SuccessBanner,
} from '../components/ui.tsx';
import {
  INCIDENT_STATUS_LABELS,
  SEVERITY_LABELS,
  VISIBILITY_LABELS,
  formatDateTime,
  relativeTime,
} from '../lib/format.ts';

export function nextStatuses(current: IncidentStatus): IncidentStatus[] {
  const idx = INCIDENT_LIFECYCLE_ORDER.indexOf(current);
  return INCIDENT_LIFECYCLE_ORDER.slice(idx + 1);
}

interface EditForm {
  title: string;
  summary: string;
  severity: IncidentSeverity;
  isPublic: boolean;
  serviceIds: string[];
}

export function IncidentDetailPage() {
  const { incidentId } = useParams<{ incidentId: string }>();
  const { workspace, role } = useAuth();
  const canRespond = hasRole(role, 'responder');

  const [incident, setIncident] = useState<IncidentDetailDTO | null>(null);
  const [services, setServices] = useState<ServiceDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [updateMessage, setUpdateMessage] = useState('');
  const [visibility, setVisibility] = useState<UpdateVisibility>('public');
  const [statusWithUpdate, setStatusWithUpdate] = useState<IncidentStatus | ''>('');
  const [savingUpdate, setSavingUpdate] = useState(false);

  const [moving, setMoving] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editForm, setEditForm] = useState<EditForm | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const load = useCallback(async () => {
    if (!workspace?.id || !incidentId) return;
    setError(null);
    try {
      const data = await api<{ incident: IncidentDetailDTO }>(`/incidents/${incidentId}`);
      setIncident(data.incident);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load the incident');
    } finally {
      setLoading(false);
    }
  }, [workspace?.id, incidentId]);

  useEffect(() => {
    setLoading(true);
    setIncident(null);
    void load();
  }, [load]);

  useEffect(() => {
    if (!workspace?.id) return;
    api<{ services: ServiceDTO[] }>('/services')
      .then((res) => setServices(res.services))
      .catch(() => undefined);
  }, [workspace?.id]);

  useWorkspaceSocket(
    workspace?.id,
    {
      'incident:updated': (payload) => {
        const next = payload as IncidentDetailDTO;
        if (next?.id === incidentId) {
          setIncident((prev) => (prev ? { ...next } : next));
          setMessage(null);
        }
      },
      'incident:update:added': () => void load(),
      'service:updated': () => void load(),
    },
    () => void load(),
  );

  const validNext = useMemo(() => (incident ? nextStatuses(incident.status) : []), [incident]);

  const addUpdate = async (e: FormEvent) => {
    e.preventDefault();
    if (!incidentId) return;
    setActionError(null);
    setMessage(null);
    if (updateMessage.trim().length < 2) {
      setActionError('Write a short message for the timeline.');
      return;
    }
    setSavingUpdate(true);
    try {
      const data = await api<{ incident: IncidentDetailDTO }>(`/incidents/${incidentId}/updates`, {
        method: 'POST',
        body: {
          message: updateMessage.trim(),
          visibility,
          ...(statusWithUpdate ? { status: statusWithUpdate } : {}),
        },
      });
      setIncident(data.incident);
      setUpdateMessage('');
      setStatusWithUpdate('');
      setVisibility('public');
      setMessage('Update added to the timeline.');
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not add the update');
    } finally {
      setSavingUpdate(false);
    }
  };

  const moveStatus = async (next: IncidentStatus) => {
    if (!incidentId) return;
    const label = INCIDENT_STATUS_LABELS[next];
    if (next === 'resolved') {
      const ok = window.confirm(
        'Resolve this incident? It will be marked as resolved for customers on the public status page. This cannot be undone from the lifecycle.',
      );
      if (!ok) return;
    }
    setActionError(null);
    setMessage(null);
    setMoving(true);
    try {
      const data = await api<{ incident: IncidentDetailDTO }>(`/incidents/${incidentId}`, {
        method: 'PATCH',
        body: { status: next },
      });
      setIncident(data.incident);
      setMessage(`Incident moved to "${label}".`);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not change the status');
    } finally {
      setMoving(false);
    }
  };

  const openEdit = () => {
    if (!incident) return;
    setEditForm({
      title: incident.title,
      summary: incident.summary,
      severity: incident.severity,
      isPublic: incident.isPublic,
      serviceIds: incident.services.map((s) => s.id),
    });
    setEditOpen(true);
  };

  const saveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!incidentId || !editForm) return;
    setActionError(null);
    setMessage(null);
    setSavingEdit(true);
    try {
      const data = await api<{ incident: IncidentDetailDTO }>(`/incidents/${incidentId}`, {
        method: 'PATCH',
        body: {
          title: editForm.title,
          summary: editForm.summary,
          severity: editForm.severity,
          isPublic: editForm.isPublic,
          serviceIds: editForm.serviceIds,
        },
      });
      setIncident(data.incident);
      setEditOpen(false);
      setEditForm(null);
      setMessage('Incident details saved.');
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not save the incident');
    } finally {
      setSavingEdit(false);
    }
  };

  if (loading) {
    return (
      <div className="page">
        <LoadingState label="Loading incident…" />
      </div>
    );
  }

  if (error || !incident) {
    return (
      <div className="page">
        <ErrorBanner message={error ?? 'Incident not found'} onRetry={() => void load()} />
        <Link className="btn" to="/app/incidents">
          ← Back to incidents
        </Link>
      </div>
    );
  }

  const statusIdx = INCIDENT_LIFECYCLE_ORDER.indexOf(incident.status);

  return (
    <div className="page">
      <Link className="back-link" to="/app/incidents">
        ← All incidents
      </Link>

      <header className="incident-header">
        <div className="incident-header-main">
          <h1>{incident.title}</h1>
          <p className="incident-lead">{incident.summary}</p>
          <div className="badge-row">
            <SeverityBadge severity={incident.severity} />
            <IncidentStatusBadge status={incident.status} />
            {incident.isPublic ? <Badge tone="accent">Public</Badge> : <Badge tone="neutral">Internal only</Badge>}
            {incident.services.map((s) => (
              <Badge key={s.id} tone="neutral">
                {s.name}
              </Badge>
            ))}
          </div>
          <p className="muted meta-line">
            Opened by {incident.createdBy?.name ?? 'Unknown'} on {formatDateTime(incident.createdAt)} · Last update{' '}
            {formatDateTime(incident.updatedAt)}
            {incident.resolvedAt ? ` · Resolved ${formatDateTime(incident.resolvedAt)}` : ''}
          </p>
        </div>
        {canRespond ? (
          <div className="incident-header-actions">
            <button type="button" className="btn" onClick={openEdit}>
              Edit details
            </button>
          </div>
        ) : null}
      </header>

      {message ? <SuccessBanner message={message} /> : null}
      {actionError ? <ErrorBanner message={actionError} /> : null}

      {editOpen && editForm ? (
        <Card>
          <div className="card-head">
            <h2>Edit incident details</h2>
          </div>
          <form onSubmit={saveEdit} className="stack" noValidate>
            <Field label="Title" htmlFor="edit-title">
              <input
                id="edit-title"
                required
                maxLength={140}
                value={editForm.title}
                onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
              />
            </Field>
            <Field label="Customer-safe summary" htmlFor="edit-summary">
              <textarea
                id="edit-summary"
                required
                rows={3}
                maxLength={2000}
                value={editForm.summary}
                onChange={(e) => setEditForm({ ...editForm, summary: e.target.value })}
              />
            </Field>
            <div className="form-grid">
              <Field label="Severity" htmlFor="edit-severity">
                <select
                  id="edit-severity"
                  value={editForm.severity}
                  onChange={(e) => setEditForm({ ...editForm, severity: e.target.value as IncidentSeverity })}
                >
                  {INCIDENT_SEVERITIES.map((s) => (
                    <option key={s} value={s}>
                      {SEVERITY_LABELS[s]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Visibility" htmlFor="edit-public">
                <label className="checkbox-row">
                  <input
                    id="edit-public"
                    type="checkbox"
                    checked={editForm.isPublic}
                    onChange={(e) => setEditForm({ ...editForm, isPublic: e.target.checked })}
                  />
                  <span>Show on the public status page</span>
                </label>
              </Field>
            </div>
            <fieldset className="fieldset">
              <legend>Affected services</legend>
              <div className="checkbox-grid">
                {services.map((s) => (
                  <label key={s.id} className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={editForm.serviceIds.includes(s.id)}
                      onChange={() =>
                        setEditForm({
                          ...editForm,
                          serviceIds: editForm.serviceIds.includes(s.id)
                            ? editForm.serviceIds.filter((id) => id !== s.id)
                            : [...editForm.serviceIds, s.id],
                        })
                      }
                    />
                    <span>{s.name}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="form-actions">
              <button type="submit" className="btn btn-primary" disabled={savingEdit}>
                {savingEdit ? 'Saving…' : 'Save changes'}
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setEditOpen(false);
                  setEditForm(null);
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        </Card>
      ) : null}

      <div className="detail-grid">
        <div className="detail-main">
          <Card>
            <div className="card-head">
              <h2>Timeline</h2>
              <span className="muted">{incident.updates.length} entries</span>
            </div>
            {incident.updates.length === 0 ? (
              <p className="muted">No updates yet. Add the first update to tell customers what is happening.</p>
            ) : (
              <ol className="timeline">
                {incident.updates.map((u) => (
                  <li key={u.id} className={`timeline-item${u.visibility === 'internal' ? ' timeline-item-internal' : ''}`}>
                    <div className="timeline-head">
                      <span className="timeline-author">{u.author?.name ?? 'System'}</span>
                      <span className="muted" title={formatDateTime(u.createdAt)}>
                        {formatDateTime(u.createdAt)} · {relativeTime(u.createdAt)}
                      </span>
                      <Badge tone={u.visibility === 'internal' ? 'info' : 'accent'}>
                        {VISIBILITY_LABELS[u.visibility]}
                      </Badge>
                    </div>
                    {u.statusChange ? (
                      <div className="status-change">
                        {INCIDENT_STATUS_LABELS[u.statusChange.from]} → {INCIDENT_STATUS_LABELS[u.statusChange.to]}
                      </div>
                    ) : null}
                    <p className="timeline-message">{u.message}</p>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>

        <aside className="detail-side">
          <Card>
            <div className="card-head">
              <h2>Lifecycle</h2>
            </div>
            <ol className="lifecycle">
              {INCIDENT_LIFECYCLE_ORDER.map((s, i) => (
                <li
                  key={s}
                  className={`lifecycle-step${i === statusIdx ? ' lifecycle-step-current' : ''}${i < statusIdx ? ' lifecycle-step-done' : ''}`}
                >
                  <span className="lifecycle-dot" aria-hidden="true" />
                  <span>{INCIDENT_STATUS_LABELS[s]}</span>
                  {i === statusIdx ? <Badge tone="accent">Current</Badge> : null}
                </li>
              ))}
            </ol>
            {canRespond ? (
              validNext.length > 0 ? (
                <div className="stack-tight">
                  <p className="field-hint">Status can only move forward. Add details in an update first when possible.</p>
                  {validNext.map((s) => (
                    <button
                      key={s}
                      type="button"
                      className={`btn btn-block${s === 'resolved' ? ' btn-primary' : ''}`}
                      disabled={moving}
                      onClick={() => void moveStatus(s)}
                    >
                      Move to {INCIDENT_STATUS_LABELS[s]}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="muted">This incident is resolved. Its lifecycle is complete.</p>
              )
            ) : (
              <p className="notice">View-only access. Responders and admins move incidents through the lifecycle.</p>
            )}
          </Card>

          {canRespond ? (
            <Card>
              <div className="card-head">
                <h2>Add timeline update</h2>
              </div>
              <form onSubmit={addUpdate} className="stack" noValidate>
                <Field
                  label="Message"
                  htmlFor="update-message"
                  hint="Public messages appear on the status page. Team-only notes stay internal."
                >
                  <textarea
                    id="update-message"
                    required
                    rows={4}
                    maxLength={2000}
                    value={updateMessage}
                    onChange={(e) => setUpdateMessage(e.target.value)}
                    placeholder="What changed? What are customers seeing?"
                  />
                </Field>
                <Field label="Visibility" htmlFor="update-visibility">
                  <select
                    id="update-visibility"
                    value={visibility}
                    onChange={(e) => setVisibility(e.target.value as UpdateVisibility)}
                  >
                    <option value="public">Public (show on status page)</option>
                    <option value="internal">Team only (private)</option>
                  </select>
                </Field>
                {validNext.length > 0 ? (
                  <Field label="Also change status" htmlFor="update-status">
                    <select
                      id="update-status"
                      value={statusWithUpdate}
                      onChange={(e) => setStatusWithUpdate(e.target.value as IncidentStatus | '')}
                    >
                      <option value="">Keep current status ({INCIDENT_STATUS_LABELS[incident.status]})</option>
                      {validNext.map((s) => (
                        <option key={s} value={s}>
                          Move to {INCIDENT_STATUS_LABELS[s]}
                        </option>
                      ))}
                    </select>
                  </Field>
                ) : null}
                <button type="submit" className="btn btn-primary btn-block" disabled={savingUpdate}>
                  {savingUpdate ? 'Adding update…' : 'Add update'}
                </button>
              </form>
            </Card>
          ) : null}

          <Card>
            <div className="card-head">
              <h2>Affected services</h2>
            </div>
            {incident.services.length === 0 ? (
              <p className="muted">No services are attached to this incident.</p>
            ) : (
              <ul className="list">
                {incident.services.map((s) => (
                  <li key={s.id} className="list-row">
                    <strong>{s.name}</strong>
                    <ServiceStatusBadge status={s.status} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </aside>
      </div>
    </div>
  );
}
