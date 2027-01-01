import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { hasRole, type IncidentDTO, type Paginated, type ServiceDTO } from '../../../shared/index.ts';
import { api, ApiError } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useWorkspaceSocket } from '../lib/useWorkspaceSocket.ts';
import {
  Badge,
  Card,
  EmptyState,
  ErrorBanner,
  IncidentStatusBadge,
  LoadingState,
  PageHeader,
  ServiceStatusBadge,
  SeverityBadge,
} from '../components/ui.tsx';
import { formatShortDateTime, relativeTime } from '../lib/format.ts';

export function OverviewPage() {
  const { workspace, role } = useAuth();
  const [services, setServices] = useState<ServiceDTO[]>([]);
  const [incidents, setIncidents] = useState<IncidentDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!workspace?.id) return;
    setError(null);
    try {
      const [svc, inc] = await Promise.all([
        api<{ services: ServiceDTO[] }>('/services'),
        api<Paginated<IncidentDTO>>('/incidents?pageSize=20'),
      ]);
      setServices(svc.services);
      setIncidents(inc.items);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load the overview');
    } finally {
      setLoading(false);
    }
  }, [workspace?.id]);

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
      'incident:created': () => void load(),
      'incident:updated': () => void load(),
      'incident:update:added': () => void load(),
    },
    () => void load(),
  );

  const activeIncidents = incidents.filter((i) => i.status !== 'resolved');
  const recentChanges = [...incidents]
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
    .slice(0, 5);
  const affectedServices = services.filter((s) => s.status !== 'operational');
  const canRespond = hasRole(role, 'responder');

  return (
    <div className="page">
      <PageHeader
        title="Overview"
        description={`Current state of ${workspace?.name ?? 'your workspace'}.`}
        actions={
          canRespond ? (
            <Link className="btn btn-primary" to="/app/incidents?new=1">
              New incident
            </Link>
          ) : null
        }
      />

      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading ? (
        <LoadingState label="Loading workspace state…" />
      ) : (
        <>
          <div className="stat-row">
            <Card className="stat-card">
              <span className="stat-label">Active incidents</span>
              <strong className="stat-value">{activeIncidents.length}</strong>
              <span className="stat-hint">Investigating, identified or monitoring</span>
            </Card>
            <Card className="stat-card">
              <span className="stat-label">Services not operational</span>
              <strong className="stat-value">{affectedServices.length}</strong>
              <span className="stat-hint">of {services.length} active services</span>
            </Card>
            <Card className="stat-card">
              <span className="stat-label">Public status page</span>
              <strong className="stat-value stat-value-small">
                {workspace?.publicStatusEnabled ? (
                  <Badge tone="ok">Live</Badge>
                ) : (
                  <Badge tone="neutral">Disabled</Badge>
                )}
              </strong>
              {workspace?.publicStatusEnabled ? (
                <a className="stat-hint link" href={`/status/${workspace.slug}`} target="_blank" rel="noreferrer">
                  /status/{workspace.slug} ↗
                </a>
              ) : (
                <span className="stat-hint">Turn it on in Settings</span>
              )}
            </Card>
          </div>

          <div className="two-col">
            <Card>
              <div className="card-head">
                <h2>What is down right now?</h2>
              </div>
              {affectedServices.length === 0 ? (
                <EmptyState
                  title="All services operational"
                  description="No service is degraded or down at the moment."
                />
              ) : (
                <ul className="list">
                  {affectedServices.map((s) => (
                    <li key={s.id} className="list-row">
                      <div>
                        <strong>{s.name}</strong>
                        <span className="muted">{s.isPublic ? 'Public' : 'Internal only'}</span>
                      </div>
                      <ServiceStatusBadge status={s.status} />
                    </li>
                  ))}
                </ul>
              )}
              <Link className="card-link" to="/app/services">
                Manage services →
              </Link>
            </Card>

            <Card>
              <div className="card-head">
                <h2>What is being investigated?</h2>
              </div>
              {activeIncidents.length === 0 ? (
                <EmptyState title="No active incidents" description="There are no open incidents in this workspace." />
              ) : (
                <ul className="list">
                  {activeIncidents.map((inc) => (
                    <li key={inc.id} className="list-row">
                      <div>
                        <Link className="incident-link" to={`/app/incidents/${inc.id}`}>
                          {inc.title}
                        </Link>
                        <span className="muted">
                          {inc.createdBy?.name ?? 'Unknown'} · {relativeTime(inc.createdAt)}
                        </span>
                      </div>
                      <div className="badge-row">
                        <SeverityBadge severity={inc.severity} />
                        <IncidentStatusBadge status={inc.status} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <Link className="card-link" to="/app/incidents">
                View all incidents →
              </Link>
            </Card>
          </div>

          <Card>
            <div className="card-head">
              <h2>What changed recently?</h2>
            </div>
            {recentChanges.length === 0 ? (
              <EmptyState title="No incidents yet" description="New incidents and updates will appear here." />
            ) : (
              <ul className="list">
                {recentChanges.map((inc) => (
                  <li key={inc.id} className="list-row">
                    <div>
                      <Link className="incident-link" to={`/app/incidents/${inc.id}`}>
                        {inc.title}
                      </Link>
                      <span className="muted">
                        Updated {formatShortDateTime(inc.updatedAt)} · {inc.updateCount} timeline{' '}
                        {inc.updateCount === 1 ? 'entry' : 'entries'}
                        {inc.isPublic ? '' : ' · internal only'}
                      </span>
                    </div>
                    <IncidentStatusBadge status={inc.status} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
