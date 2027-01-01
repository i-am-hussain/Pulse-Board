import { useEffect, useState, type FormEvent } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { ApiError, api } from "../lib/api.ts";
import { useAuth } from "../context/AuthContext.tsx";
import { ErrorBanner, Field, LoadingState } from "../components/ui.tsx";

interface DemoInfo {
  enabled: boolean;
  emailDomain: string;
  roles: string[];
  note: string;
}

export function LoginPage() {
  const { user, loading, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [demo, setDemo] = useState<DemoInfo | null>(null);

  const from = (location.state as { from?: string } | null)?.from ?? "/app";

  useEffect(() => {
    let cancelled = false;
    api<DemoInfo>("/auth/demo-info")
      .then((info) => {
        if (!cancelled) setDemo(info);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) {
    return (
      <div className="auth-page">
        <LoadingState />
      </div>
    );
  }
  if (user) return <Navigate to={from} replace />;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login({ email, password });
      navigate(from, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Sign in failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-brand">
          <span className="brand-mark" aria-hidden="true">
            ◉
          </span>
          <span>Pulseboard</span>
        </div>
        <h1>Sign in</h1>
        <p className="page-description">
          Coordinate incidents and publish a clear status page for your
          customers.
        </p>

        {error ? <ErrorBanner message={error} /> : null}

        <form onSubmit={onSubmit} className="stack" noValidate>
          <Field label="Email" htmlFor="login-email">
            <input
              id="login-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          <Field label="Password" htmlFor="login-password">
            <input
              id="login-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <button
            type="submit"
            className="btn btn-primary btn-block"
            disabled={submitting}
          >
            {submitting ? "Signing in…" : "Sign in"}
          </button>
        </form>

        <p className="auth-switch">
          New to Pulseboard? <Link to="/register">Create an account</Link>
        </p>

        {demo?.enabled ? (
          <div className="demo-box">
            <strong>Demo accounts (development only)</strong>
            <p>
              After you run <code>npm run seed</code>, sign in with{" "}
              {demo.roles.map((r) => `${r}@${demo.emailDomain}`).join(", ")}.
              The password is in your <code>.env</code> as{" "}
              <code>DEMO_PASSWORD</code> (default <code>DemoPassw0rd!</code>).
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
