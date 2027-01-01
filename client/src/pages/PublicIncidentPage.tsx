import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { PublicIncidentDetailDTO } from "../../../shared/index.ts";
import { api, ApiError } from "../lib/api.ts";
import { usePublicStatusSocket } from "../lib/useWorkspaceSocket.ts";
import {
  Badge,
  ErrorBanner,
  IncidentStatusBadge,
  LoadingState,
  SeverityBadge,
} from "../components/ui.tsx";
import {
  INCIDENT_STATUS_LABELS,
  formatDateTime,
  relativeTime,
} from "../lib/format.ts";

export function PublicIncidentPage() {
  const { slug, incidentId } = useParams<{
    slug: string;
    incidentId: string;
  }>();
  const [incident, setIncident] = useState<PublicIncidentDetailDTO | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);

  const load = useCallback(async () => {
    if (!slug || !incidentId) return;
    setError(null);
    try {
      const data = await api<PublicIncidentDetailDTO>(
        `/public/status/${encodeURIComponent(slug)}/incidents/${encodeURIComponent(incidentId)}`,
      );
      setIncident(data);
      setNotFound(false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setNotFound(true);
      } else {
        setError(
          err instanceof ApiError ? err.message : "Could not load the incident",
        );
      }
    } finally {
      setLoading(false);
    }
  }, [slug, incidentId]);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  usePublicStatusSocket(slug, () => void load());

  if (loading) {
    return (
      <div className="public-page">
        <div className="public-container">
          <LoadingState label="Loading incident…" />
        </div>
      </div>
    );
  }

  if (notFound || error || !incident) {
    return (
      <div className="public-page">
        <div className="public-container">
          {notFound ? (
            <div className="public-card public-notfound">
              <h1>Incident not found</h1>
              <p>This incident does not exist or is not public.</p>
              <Link className="btn" to={`/status/${slug}`}>
                ← Back to status page
              </Link>
            </div>
          ) : (
            <>
              <ErrorBanner
                message={error ?? "Could not load the incident"}
                onRetry={() => void load()}
              />
              <Link className="btn" to={`/status/${slug}`}>
                ← Back to status page
              </Link>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="public-page">
      <header className="public-header">
        <div className="public-container public-header-inner">
          <div>
            <span className="public-eyebrow">Incident report</span>
            <h1>{incident.title}</h1>
          </div>
          <Link className="public-back" to={`/status/${slug}`}>
            ← All incidents
          </Link>
        </div>
      </header>

      <main className="public-container public-main">
        <section className="public-card">
          <div className="badge-row">
            <SeverityBadge severity={incident.severity} />
            <IncidentStatusBadge status={incident.status} />
            {incident.affectedServices.map((s) => (
              <Badge key={s.id} tone="neutral">
                {s.name}
              </Badge>
            ))}
          </div>
          <p className="incident-lead">{incident.summary}</p>
          <p className="muted meta-line">
            Reported {formatDateTime(incident.createdAt)}
            {incident.resolvedAt
              ? ` · Resolved ${formatDateTime(incident.resolvedAt)}`
              : ""}
          </p>
        </section>

        <section className="public-card">
          <h2>Updates</h2>
          {incident.updates.length === 0 ? (
            <p className="muted">No public updates have been posted yet.</p>
          ) : (
            <ol className="timeline public-timeline">
              {incident.updates.map((u) => (
                <li key={u.id} className="timeline-item">
                  <div className="timeline-head">
                    <span className="muted" title={formatDateTime(u.createdAt)}>
                      {formatDateTime(u.createdAt)} ·{" "}
                      {relativeTime(u.createdAt)}
                    </span>
                    {u.statusChange ? (
                      <Badge tone="info">
                        {INCIDENT_STATUS_LABELS[u.statusChange.from]} →{" "}
                        {INCIDENT_STATUS_LABELS[u.statusChange.to]}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="timeline-message">{u.message}</p>
                </li>
              ))}
            </ol>
          )}
        </section>
      </main>

      <footer className="public-footer">
        <div className="public-container">
          <Link to={`/status/${slug}`}>← Back to status page</Link>
        </div>
      </footer>
    </div>
  );
}
