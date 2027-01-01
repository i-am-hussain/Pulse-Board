import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { Paginated, PublicIncidentSummaryDTO, PublicStatusDTO } from '../../../shared/index.ts';
import { api, ApiError } from '../lib/api.ts';
import { usePublicStatusSocket } from '../lib/useWorkspaceSocket.ts';
import {
  Badge,
  EmptyState,
  ErrorBanner,
  IncidentStatusBadge,
  LoadingState,
  Pagination,
  ServiceStatusBadge,
  SeverityBadge,
} from '../components/ui.tsx';
import { formatShortDateTime, overallStatus, relativeTime } from '../lib/format.ts';

const PAGE_SIZE = 5;

export function PublicStatusPage() {
  const { slug } = useParams<{ slug: string }>();
  const [status, setStatus] = useState<PublicStatusDTO | null>(null);
  const [incidents, setIncidents] = useState<PublicIncidentSummaryDTO[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);

  const load = useCallback(async () => {
    if (!slug) return;
    setError(null);
    try {
      const [statusData, incidentData] = await Promise.all([
        api<PublicStatusDTO>(`/public/status/${encodeURIComponent(slug)}`),
        api<Paginated<PublicIncidentSummaryDTO>>(
          `/public/status/${encodeURIComponent(slug)}/incidents?page=${page}&pageSize=${PAGE_SIZE}`,
        ),
      ]);
      setStatus(statusData);
      setIncidents(incidentData.items);
      setTotalPages(incidentData.totalPages);
      setTotal(incidentData.total);
      setNotFound(false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setNotFound(true);
      } else {
        setError(err instanceof ApiError ? err.message : 'Could not load the status page');
      }
    } finally {
      setLoading(false);
    }
  }, [slug, page]);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [slug]);

  usePublicStatusSocket(slug, () => void load());

  if (loading) {
    return (
      <div className="public-page">
        <div className="public-container">
          <LoadingState label="Loading status…" />
        </div>
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="public-page">
        <div className="public-container">
          <div className="public-card public-notfound">
            <h1>Status page not found</h1>
            <p>This status page does not exist or is not enabled. Check the address with your provider.</p>
          </div>
        </div>
      </div>
    );
  }

  if (error || !status) {
    return (
      <div className="public-page">
        <div className="public-container">
          <ErrorBanner message={error ?? 'Could not load the status page'} onRetry={() => void load()} />
        </div>
      </div>
    );
  }

  const overall = overallStatus(status.services);

  return (
    <div className="public-page">
      <header className="public-header">
        <div className="public-container public-header-inner">
          <div>
            <span className="public-eyebrow">Service status</span>
            <h1>{status.workspace.name}</h1>
          </div>
          <span className="public-live">
            <span className="dot dot-ok" aria-hidden="true" /> Live updates
          </span>
        </div>
      </header>

      <main className="public-container public-main">
        <div className={`public-banner public-banner-${overall.tone}`} role="status">
          <span className={`dot dot-${overall.tone}`} aria-hidden="true" />
          <strong>{overall.label}</strong>
        </div>

        <section aria-labelledby="services-heading" className="public-card">
          <h2 id="services-heading">Services</h2>
          {status.services.length === 0 ? (
            <p className="muted">No public services are listed yet.</p>
          ) : (
            <ul className="public-service-list">
              {status.services.map((s) => (
                <li key={s.id} className="public-service-row">
                  <div>
                    <strong>{s.name}</strong>
                    {s.description ? <p className="muted">{s.description}</p> : null}
                  </div>
                  <ServiceStatusBadge status={s.status} />
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="incidents-heading" className="public-card">
          <h2 id="incidents-heading">Incident history</h2>
          {incidents.length === 0 ? (
            <EmptyState
              title="No incidents reported"
              description="There are no public incidents for this workspace yet."
            />
          ) : (
            <>
              <ul className="public-incident-list">
                {incidents.map((inc) => (
                  <li key={inc.id} className="public-incident">
                    <div className="public-incident-head">
                      <Link to={`/status/${status.workspace.slug}/incidents/${inc.id}`} className="incident-title">
                        {inc.title}
                      </Link>
                      <div className="badge-row">
                        <SeverityBadge severity={inc.severity} />
                        <IncidentStatusBadge status={inc.status} />
                      </div>
                    </div>
                    <p className="incident-summary">{inc.summary}</p>
                    <div className="badge-row">
                      {inc.affectedServices.map((s) => (
                        <Badge key={s.id} tone="neutral">
                          {s.name}
                        </Badge>
                      ))}
                    </div>
                    <p className="muted meta-line">
                      Reported {formatShortDateTime(inc.createdAt)}
                      {inc.resolvedAt
                        ? ` · Resolved ${formatShortDateTime(inc.resolvedAt)} (${relativeTime(inc.resolvedAt)})`
                        : ` · Updated ${relativeTime(inc.updatedAt)}`}
                    </p>
                  </li>
                ))}
              </ul>
              <Pagination page={page} totalPages={totalPages} total={total} onChange={setPage} />
            </>
          )}
        </section>
      </main>

      <footer className="public-footer">
        <div className="public-container">Status updates are published by {status.workspace.name} with Pulseboard.</div>
      </footer>
    </div>
  );
}
