import { Link } from "react-router-dom";
import { BrandMark } from "../components/ui/Icon";

export function NotFoundPage() {
  return (
    <div className="boot-screen">
      <div className="card boot-card">
        <BrandMark size={40} />
        <p className="eyebrow">404</p>
        <h1>Page not found</h1>
        <p className="muted">The console route you opened does not exist. It may have been moved or the link may be out of date.</p>
        <div className="row gap-sm">
          <Link to="/app" className="btn btn--primary">
            Go to dashboard
          </Link>
          <Link to="/signin" className="btn btn--ghost">
            Sign in
          </Link>
        </div>
      </div>
    </div>
  );
}
