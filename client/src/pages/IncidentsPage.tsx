import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  INCIDENT_SEVERITIES,
  INCIDENT_STATUSES,
  hasRole,
  type IncidentDetailDTO,
  type IncidentDTO,
  type IncidentSeverity,
  type IncidentStatus,
  type Paginated,
  type ServiceDTO,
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
  IncidentStatusBadge,
  LoadingState,
  PageHeader,
  Pagination,
  SeverityBadge,
} from '../components/ui.tsx';
import {
  INCIDENT_STATUS_LABELS,
  SEVERITY_LABELS,
  formatShortDateTime,
  relativeTime,
} from '../lib/format.ts';

const PAGE_SIZE = 10;

interface NewIncidentForm {
  title: string;
  summary: string;
  severity: IncidentSeverity;
  serviceIds: string[];
  isPublic: boolean;
}

const EMPTY_FORM: NewIncidentForm = {
  title: '',
  summary: '',
  severity: 'major',
  serviceIds: [],
  isPublic: true,
};

export function IncidentsPage() {
  const { workspace, role } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const canRespond = hasRole(role, 'responder');

  const [services, setServices] = useState<ServiceDTO[]>([]);
  const [incidents, setIncidents] = useState<IncidentDTO[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<IncidentStatus | ''>('');
  const [severity, setSeverity] = useState<IncidentSeverity | ''>('');
  const [serviceId, setServiceId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');

  // Create panel
  const showForm = searchParams.get('new') === '1';
  const [form, setForm] = useState<NewIncidentForm>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const setShowForm = (open: boolean) => {
    if (open) setSearchParams({ new: '1' });
    else setSearchParams({});
  };

  useEffect(() => {
    if (!workspace?.id) return;
    api<{ services: ServiceDTO[] }>('/services')
      .then((res) => setServices(res.services))
      .catch(() => undefined);
  }, [workspace?.id]);

  const query = useMemo(() => {
    const p = new URLSearchParams();
    p.set('page', String(page));
    p.set('pageSize', String(PAGE_SIZE));
    if (status) p.set('status', status);
    if (severity) p.set('severity', severity);
    if (serviceId) p.set('serviceId', serviceId);
    if (from) p.set('from', new Date(`${from}T00:00:00`).toISOString());
    if (to) p.set('to', new Date(`${to}T23:59:59.999`).toISOString());
    if (search) p.set('q', search);
    return p.toString();
  }, [page, status, severity, serviceId, from, to, search]);

  const load = useCallback(async () => {
    if (!workspace?.id) return;
    setError(null);
    try {
      const data = await api<Paginated<IncidentDTO>>(`/incidents?${query}`);
      setIncidents(data.items);
      setTotal(data.total);
      setTotalPages(data.totalPages);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load incidents');
    } finally {
      setLoading(false);
    }
  }, [workspace?.id, query]);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  useWorkspaceSocket(
    workspace?.id,
    {
      'incident:created': () => void load(),
      'incident:updated': () => void load(),
      'service:created': () => void load(),
    },
    () => void load(),
  );

  const resetFilters = () => {
    setStatus('');
    setSeverity('');
    setServiceId('');
    setFrom('');
    setTo('');
    setSearch('');
    setSearchInput('');
    setPage(1);
  };

  const activeFilterCount = [status, severity, serviceId, from, to, search].filter(Boolean).length;

  const onCreate = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      const data = await api<{ incident: IncidentDetailDTO }>('/incidents', {
        method: 'POST',
        body: {
          title: form.title,
          summary: form.summary,
          severity: form.severity,
          serviceIds: form.serviceIds,
          isPublic: form.isPublic,
        },
      });
      setForm(EMPTY_FORM);
      setShowForm(false);
      setPage(1);
      await load();
      navigate(`/app/incidents/${data.incident.id}`);
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Could not create the incident');
    } finally {
      setSaving(false);
    }
  };

  const toggleService = (id: string) => {
    setForm((prev) => ({
      ...prev,
      serviceIds: prev.serviceIds.includes(id)
        ? prev.serviceIds.filter((s) => s !== id)
        : [...prev.serviceIds, id],
    }));
  };

  return (
    <div className="page">
      <PageHeader
        title="Incidents"
        description="Track active and past incidents for your services."
        actions={
          canRespond ? (
            <button type="button" className="btn btn-primary" onClick={() => setShowForm(!showForm)}>
              {showForm ? 'Close form' : 'New incident'}
            </button>
          ) : null
        }
      />

      {!canRespond ? (
        <p className="notice">You have view-only access. Ask an admin for the responder role to manage incidents.</p>
      ) : null}

      {showForm && canRespond ? (
        <Card>
          <div className="card-head">
            <h2>Create an incident</h2>
          </div>
          {formError ? <ErrorBanner message={formError} /> : null}
          <form onSubmit={onCreate} className="stack" noValidate>
            <Field label="Title" htmlFor="inc-title" hint="Short and specific. Customers can see this title.">
              <input
                id="inc-title"
                required
                maxLength={140}
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="Elevated error rates on API Gateway"
              />
            </Field>
            <Field label="Customer-safe summary" htmlFor="inc-summary" hint="What customers need to know. No internal details.">
              <textarea
                id="inc-summary"
                required
                rows={3}
                maxLength={2000}
                value={form.summary}
                onChange={(e) => setForm({ ...form, summary: e.target.value })}
                placeholder="Some API requests are failing. We are investigating."
              />
            </Field>
            <div className="form-grid">
              <Field label="Severity" htmlFor="inc-severity">
                <select
                  id="inc-severity"
                  value={form.severity}
                  onChange={(e) => setForm({ ...form, severity: e.target.value as IncidentSeverity })}
                >
                  {INCIDENT_SEVERITIES.map((s) => (
                    <option key={s} value={s}>
                      {SEVERITY_LABELS[s]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Visibility" htmlFor="inc-public">
                <label className="checkbox-row">
                  <input
                    id="inc-public"
                    type="checkbox"
                    checked={form.isPublic}
                    onChange={(e) => setForm({ ...form, isPublic: e.target.checked })}
                  />
                  <span>Show on the public status page</span>
                </label>
              </Field>
            </div>
            <fieldset className="fieldset">
              <legend>Affected services</legend>
              {services.length === 0 ? (
                <p className="field-hint">No services yet. Add services first for better incident context.</p>
              ) : (
                <div className="checkbox-grid">
                  {services.map((s) => (
                    <label key={s.id} className="checkbox-row">
                      <input
                        type="checkbox"
                        checked={form.serviceIds.includes(s.id)}
                        onChange={() => toggleService(s.id)}
                      />
                      <span>{s.name}</span>
                    </label>
                  ))}
                </div>
              )}
            </fieldset>
            <div className="form-actions">
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? 'Creating…' : 'Create incident'}
              </button>
              <button type="button" className="btn" onClick={() => setShowForm(false)}>
                Cancel
              </button>
            </div>
          </form>
        </Card>
      ) : null}

      <Card>
        <div className="filters" role="search" aria-label="Filter incidents">
          <div className="filter-field">
            <label htmlFor="filter-q">Search title</label>
            <div className="inline-input">
              <input
                id="filter-q"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    setPage(1);
                    setSearch(searchInput.trim());
                  }
                }}
                placeholder="Search…"
              />
              <button
                type="button"
                className="btn btn-small"
                onClick={() => {
                  setPage(1);
                  setSearch(searchInput.trim());
                }}
              >
                Search
              </button>
            </div>
          </div>
          <div className="filter-field">
            <label htmlFor="filter-status">Status</label>
            <select
              id="filter-status"
              value={status}
              onChange={(e) => {
                setPage(1);
                setStatus(e.target.value as IncidentStatus | '');
              }}
            >
              <option value="">All statuses</option>
              {INCIDENT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {INCIDENT_STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </div>
          <div className="filter-field">
            <label htmlFor="filter-severity">Severity</label>
            <select
              id="filter-severity"
              value={severity}
              onChange={(e) => {
                setPage(1);
                setSeverity(e.target.value as IncidentSeverity | '');
              }}
            >
              <option value="">All severities</option>
              {INCIDENT_SEVERITIES.map((s) => (
                <option key={s} value={s}>
                  {SEVERITY_LABELS[s]}
                </option>
              ))}
            </select>
          </div>
          <div className="filter-field">
            <label htmlFor="filter-service">Service</label>
            <select
              id="filter-service"
              value={serviceId}
              onChange={(e) => {
                setPage(1);
                setServiceId(e.target.value);
              }}
            >
              <option value="">All services</option>
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="filter-field">
            <label htmlFor="filter-from">From</label>
            <input
              id="filter-from"
              type="date"
              value={from}
              onChange={(e) => {
                setPage(1);
                setFrom(e.target.value);
              }}
            />
          </div>
          <div className="filter-field">
            <label htmlFor="filter-to">To</label>
            <input
              id="filter-to"
              type="date"
              value={to}
              onChange={(e) => {
                setPage(1);
                setTo(e.target.value);
              }}
            />
          </div>
          {activeFilterCount > 0 ? (
            <button type="button" className="btn btn-small filter-reset" onClick={resetFilters}>
              Clear filters ({activeFilterCount})
            </button>
          ) : null}
        </div>
      </Card>

      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}

      {loading ? (
        <LoadingState label="Loading incidents…" />
      ) : incidents.length === 0 ? (
        <Card>
          <EmptyState
            title={activeFilterCount > 0 ? 'No incidents match these filters' : 'No incidents yet'}
            description={
              activeFilterCount > 0
                ? 'Try a wider date range or clear the filters.'
                : canRespond
                  ? 'Create the first incident to start tracking it on the status page.'
                  : 'Incidents created by your team will appear here.'
            }
            action={
              activeFilterCount > 0 ? (
                <button type="button" className="btn" onClick={resetFilters}>
                  Clear filters
                </button>
              ) : canRespond ? (
                <button type="button" className="btn btn-primary" onClick={() => setShowForm(true)}>
                  New incident
                </button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <>
          <ul className="incident-list">
            {incidents.map((inc) => (
              <li key={inc.id}>
                <Card className="incident-card">
                  <div className="incident-card-main">
                    <Link className="incident-title" to={`/app/incidents/${inc.id}`}>
                      {inc.title}
                    </Link>
                    <p className="incident-summary">{inc.summary}</p>
                    <div className="badge-row">
                      {inc.services.length === 0 ? (
                        <Badge tone="neutral">No service attached</Badge>
                      ) : (
                        inc.services.map((s) => (
                          <Badge key={s.id} tone="neutral">
                            {s.name}
                          </Badge>
                        ))
                      )}
                      {!inc.isPublic ? <Badge tone="info">Internal only</Badge> : null}
                    </div>
                    <span className="muted">
                      {inc.createdBy?.name ?? 'Unknown'} · opened {formatShortDateTime(inc.createdAt)} ·{' '}
                      {inc.updateCount} timeline {inc.updateCount === 1 ? 'entry' : 'entries'}
                      {inc.resolvedAt ? ` · resolved ${relativeTime(inc.resolvedAt)}` : ''}
                    </span>
                  </div>
                  <div className="incident-card-side">
                    <SeverityBadge severity={inc.severity} />
                    <IncidentStatusBadge status={inc.status} />
                  </div>
                </Card>
              </li>
            ))}
          </ul>
          <Pagination page={page} totalPages={totalPages} total={total} onChange={setPage} />
        </>
      )}
    </div>
  );
}
