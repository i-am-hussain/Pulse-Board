import { Link } from 'react-router-dom';

export function NotFoundPage() {
  return (
    <div className="auth-page">
      <div className="auth-card">
        <h1>Page not found</h1>
        <p className="page-description">The page you requested does not exist or was moved.</p>
        <Link className="btn btn-primary" to="/app">
          Go to the dashboard
        </Link>
      </div>
    </div>
  );
}
