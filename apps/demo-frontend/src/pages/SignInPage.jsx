import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../features/auth/auth.context";
import { describeError } from "../lib/errors";
import { Alert } from "../components/ui/Alert";
import { Icon } from "../components/ui/Icon";

export function SignInPage() {
  const { signIn } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const nextParam = searchParams.get("next");
  const next = nextParam && nextParam.startsWith("/") && !nextParam.startsWith("//") ? nextParam : "/app";
  const signupHref = nextParam ? `/signup?next=${encodeURIComponent(next)}` : "/signup";

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    if (!email.trim() || !password) {
      setError("Enter your email and password.");
      return;
    }
    setSubmitting(true);
    try {
      await signIn({ email: email.trim(), password });
      navigate(next, { replace: true });
    } catch (err) {
      setError(describeError(err, "Sign in failed. Check your credentials and try again."));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-card">
      <div className="auth-card__head">
        <p className="eyebrow">Welcome back</p>
        <h2>Sign in to BunBase</h2>
        <p className="muted">Use your platform account to open workspaces and projects.</p>
      </div>

      {error ? (
        <Alert variant="danger" title="Sign in failed">
          {error}
        </Alert>
      ) : null}

      <form className="form-stack" onSubmit={handleSubmit} noValidate>
        <div className="field">
          <label className="field-label" htmlFor="signin-email">
            Email
          </label>
          <input
            id="signin-email"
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
          <div className="field__label-row">
            <label className="field-label" htmlFor="signin-password">
              Password
            </label>
          </div>
          <div className="input-group">
            <input
              id="signin-password"
              name="password"
              type={showPassword ? "text" : "password"}
              className="input"
              placeholder="Your password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
            <button
              type="button"
              className="icon-btn input-group__addon"
              onClick={() => setShowPassword((current) => !current)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              title={showPassword ? "Hide password" : "Show password"}
            >
              <Icon name="eye" size={16} />
            </button>
          </div>
        </div>
        <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={submitting}>
          {submitting ? "Signing in…" : "Sign in"}
        </button>
      </form>

      <div className="auth-seed">
        <div>
          <strong>Seed admin</strong>
          <p className="muted small">
            <code>admin@bunbase.local</code> / <code>admin!123456</code>
          </p>
        </div>
        <button
          type="button"
          className="btn btn--ghost btn--xs"
          onClick={() => {
            setEmail("admin@bunbase.local");
            setPassword("admin!123456");
          }}
        >
          Fill demo
        </button>
      </div>

      <p className="auth-switch">
        New to BunBase?{" "}
        <Link to={signupHref} className="text-link">
          Create an account
        </Link>
      </p>
    </div>
  );
}
