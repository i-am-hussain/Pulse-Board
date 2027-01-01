import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  SERVICE_STATUSES,
  hasRole,
  type ServiceDTO,
  type ServiceStatus,
} from '../../../shared/index.ts';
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
  ServiceStatusBadge,
  SuccessBanner,
} from '../components/ui.tsx';
import { SERVICE_STATUS_LABELS } from '../lib/format.ts';

interface ServiceForm {
  name: string;
  description: string;
  displayOrder: string;
  isPublic: boolean;
  status: ServiceStatus;
}

const EMPTY_FORM: ServiceForm = {
  name: '',
  description: '',
  displayOrder: '0',
  isPublic: true,
  status: 'operational',
};

export function ServicesPage() {
  const { workspace, role } = useAuth();
  const canRespond = hasRole(role, 'responder');
  const canAdmin = hasRole(role, 'admin');

  const [services, setServices] = useState<ServiceDTO[]>([]);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<ServiceForm>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!workspace?.id) return;
    setError(null);
    try {
      const data = await api<{ services: ServiceDTO[] }>(
        `/services?includeArchived=${includeArchived ? 'true' : 'false'}`,
      );
      setServices(data.services);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load services');
    } finally {
      setLoading(false);
    }
  }, [workspace?.id, includeArchived]);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  useWorkspaceSocket(
    workspace?.id,
    {
      'service:created': () => void load(),
      'service:updated': () => void load(),
      'service:archived': () => void load(),
    },
    () => void load(),
  );

  const onCreate = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      await api('/services', {
        method: 'POST',
        body: {
          name: form.name,
          description: form.description,
          displayOrder: Number(form.displayOrder) || 0,
          isPublic: form.isPublic,
          status: form.status,
        },
      });
      setForm(EMPTY_FORM);
      setShowForm(false);
      setMessage('Service created.');
      await load();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Could not create the service');
    } finally {
      setSaving(false);
    }
  };

  const updateStatus = async (service: ServiceDTO, status: ServiceStatus) => {
    setError(null);
    setMessage(null);
    const previous = services;
    setServices((prev) => prev.map((s) => (s.id === service.id ? { ...s, status } : s)));
    try {
      await api(`/services/${service.id}`, { method: 'PATCH', body: { status } });
      setMessage(`${service.name} is now "${SERVICE_STATUS_LABELS[status]}".`);
    } catch (err) {
      setServices(previous);
      setError(err instanceof ApiError ? err.message : 'Could not update the service status');
    }
  };

  const togglePublic = async (service: ServiceDTO) => {
    setError(null);
    try {
      await api(`/services/${service.id}`, { method: 'PATCH', body: { isPublic: !service.isPublic } });
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update the service');
    }
  };

  const archive = async (service: ServiceDTO) => {
    const ok = window.confirm(
      `Archive "${service.name}"? It will be removed from active service lists and from the public status page. Incident history keeps its name.`,
    );
    if (!ok) return;
    setError(null);
    try {
      await api(`/services/${service.id}`, { method: 'DELETE' });
      setMessage(`${service.name} archived.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not archive the service');
    }
  };

  return (
    <div className="page">
      <PageHeader
        title="Services"
        description="Services your team supports. Public services appear on the status page."
        actions={
          canAdmin ? (
            <button type="button" className="btn btn-primary" onClick={() => setShowForm(!showForm)}>
              {showForm ? 'Close form' : 'Add service'}
            </button>
          ) : null
        }
      />

      {message ? <SuccessBanner message={message} /> : null}
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}

      {!canAdmin ? (
        <p className="notice">
          {canRespond
            ? 'You can change service statuses. Only admins and owners can add or archive services.'
            : 'You have view-only access to services.'}
        </p>
      ) : null}

      {showForm && canAdmin ? (
        <Card>
          <div className="card-head">
            <h2>Add a service</h2>
          </div>
          {formError ? <ErrorBanner message={formError} /> : null}
          <form onSubmit={onCreate} className="stack" noValidate>
            <div className="form-grid">
              <Field label="Name" htmlFor="svc-name">
                <input
                  id="svc-name"
                  required
                  maxLength={80}
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="API Gateway"
                />
              </Field>
              <Field label="Display order" htmlFor="svc-order" hint="Lower numbers appear first.">
                <input
                  id="svc-order"
                  type="number"
                  min={0}
                  max={10000}
                  value={form.displayOrder}
                  onChange={(e) => setForm({ ...form, displayOrder: e.target.value })}
                />
              </Field>
            </div>
            <Field label="Short description" htmlFor="svc-description">
              <input
                id="svc-description"
                maxLength={280}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="Public REST API and authentication endpoints"
              />
            </Field>
            <div className="form-grid">
              <Field label="Current status" htmlFor="svc-status">
                <select
                  id="svc-status"
                  value={form.status}
                  onChange={(e) => setForm({ ...form, status: e.target.value as ServiceStatus })}
                >
                  {SERVICE_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {SERVICE_STATUS_LABELS[s]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Visibility" htmlFor="svc-public">
                <label className="checkbox-row">
                  <input
                    id="svc-public"
                    type="checkbox"
                    checked={form.isPublic}
                    onChange={(e) => setForm({ ...form, isPublic: e.target.checked })}
                  />
                  <span>Show on the public status page</span>
                </label>
              </Field>
            </div>
            <div className="form-actions">
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? 'Adding…' : 'Add service'}
              </button>
              <button type="button" className="btn" onClick={() => setShowForm(false)}>
                Cancel
              </button>
            </div>
          </form>
        </Card>
      ) : null}

      <Card>
        <div className="card-head card-head-row">
          <h2>Service list</h2>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(e) => setIncludeArchived(e.target.checked)}
            />
            <span>Show archived</span>
          </label>
        </div>

        {loading ? (
          <LoadingState label="Loading services…" />
        ) : services.length === 0 ? (
          <EmptyState
            title="No services yet"
            description={
              canAdmin
                ? 'Add the services your team supports so incidents and the status page can reference them.'
                : 'An admin can add services to this workspace.'
            }
            action={
              canAdmin ? (
                <button type="button" className="btn btn-primary" onClick={() => setShowForm(true)}>
                  Add service
                </button>
              ) : undefined
            }
          />
        ) : (
          <ul className="service-list">
            {services.map((s) => (
              <li key={s.id} className={`service-row${s.archivedAt ? ' service-row-archived' : ''}`}>
                <div className="service-info">
                  <div className="service-title-row">
                    <strong>{s.name}</strong>
                    {s.archivedAt ? <Badge tone="neutral">Archived</Badge> : null}
                    {s.isPublic ? <Badge tone="accent">Public</Badge> : <Badge tone="neutral">Internal</Badge>}
                  </div>
                  {s.description ? <p className="service-desc">{s.description}</p> : null}
                  <div className="service-status-row">
                    <ServiceStatusBadge status={s.status} />
                    {canRespond && !s.archivedAt ? (
                      <div className="inline-control">
                        <label htmlFor={`status-${s.id}`} className="sr-only">
                          Change status of {s.name}
                        </label>
                        <select
                          id={`status-${s.id}`}
                          value={s.status}
                          onChange={(e) => void updateStatus(s, e.target.value as ServiceStatus)}
                        >
                          {SERVICE_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {SERVICE_STATUS_LABELS[st]}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : null}
                  </div>
                </div>
                {canAdmin && !s.archivedAt ? (
                  <div className="service-actions">
                    <button type="button" className="btn btn-small" onClick={() => void togglePublic(s)}>
                      {s.isPublic ? 'Make internal' : 'Make public'}
                    </button>
                    <button type="button" className="btn btn-small btn-danger" onClick={() => void archive(s)}>
                      Archive
                    </button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
