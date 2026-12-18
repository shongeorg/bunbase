import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../features/auth/auth.context";
import { describeError } from "../lib/errors";
import { Alert } from "../components/ui/Alert";

export function SignUpPage() {
  const { signUp } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const nextParam = searchParams.get("next");
  const next = nextParam && nextParam.startsWith("/") && !nextParam.startsWith("//") ? nextParam : "/app";
  const signinHref = nextParam ? `/signin?next=${encodeURIComponent(next)}` : "/signin";

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError("Enter a valid email address.");
      return;
    }
    if (password.length < 8) {
      setError("Password must be at least 8 characters long.");
      return;
    }
    setSubmitting(true);
    try {
      await signUp({ email: email.trim(), password, name: name.trim() || undefined });
      navigate(next, { replace: true });
    } catch (err) {
      setError(describeError(err, "Sign up failed. Try a different email."));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-card">
      <div className="auth-card__head">
        <p className="eyebrow">Create account</p>
        <h2>Start using BunBase</h2>
        <p className="muted">Sign up, create a workspace, then launch your first project.</p>
      </div>

      {error ? (
        <Alert variant="danger" title="Sign up failed">
          {error}
        </Alert>
      ) : null}

      <form className="form-stack" onSubmit={handleSubmit} noValidate>
        <div className="field">
          <label className="field-label" htmlFor="signup-name">
            Name <span className="field-optional">(optional)</span>
          </label>
          <input
            id="signup-name"
            name="name"
            type="text"
            className="input"
            placeholder="Alex Developer"
            autoComplete="name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="signup-email">
            Email
          </label>
          <input
            id="signup-email"
            name="email"
            type="email"
            className="input"
            placeholder="you@example.com"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
          />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="signup-password">
            Password
          </label>
          <input
            id="signup-password"
            name="password"
            type="password"
            className="input"
            placeholder="At least 8 characters"
            autoComplete="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
            minLength={8}
          />
          <p className="field-hint">8–256 characters. The access token stays in memory; the refresh token is an HttpOnly cookie.</p>
        </div>
        <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={submitting}>
          {submitting ? "Creating account…" : "Create account"}
        </button>
      </form>

      <p className="auth-switch">
        Already have an account?{" "}
        <Link to={signinHref} className="text-link">
          Sign in
        </Link>
      </p>
    </div>
  );
}
