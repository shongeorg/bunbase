import { Link } from "react-router-dom";
import { Icon } from "../ui/Icon";

export function ErrorState({
  code = "Request failed",
  title = "Something went wrong",
  message,
  onRetry,
  retryLabel = "Try again",
  homeTo = "/app",
  homeLabel = "Back to dashboard",
  children,
}) {
  return (
    <section className="error-state card" role="alert">
      <span className="error-state__icon" aria-hidden="true">
        <Icon name={code === "403" || code === "404" ? "lock" : "alert"} size={26} />
      </span>
      <span className="eyebrow">{code}</span>
      <h1>{title}</h1>
      {message ? <p>{message}</p> : null}
      {children}
      <div className="error-state__actions">
        {onRetry ? (
          <button type="button" className="btn btn--primary" onClick={onRetry}>
            <Icon name="refresh" size={15} />
            {retryLabel}
          </button>
        ) : null}
        {homeTo ? (
          <Link to={homeTo} className="btn btn--ghost">
            {homeLabel}
          </Link>
        ) : null}
      </div>
    </section>
  );
}
