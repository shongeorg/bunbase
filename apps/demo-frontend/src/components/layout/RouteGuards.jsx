import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../../features/auth/auth.context";
import { BrandMark } from "../ui/Icon";
import { Spinner } from "../ui/Spinner";

export function FullPageLoader({ label = "Checking your session…" }) {
  return (
    <div className="boot-screen" role="status">
      <div className="boot-brand">
        <BrandMark size={44} />
        <span>BunBase Console</span>
      </div>
      <div className="loading-state">
        <Spinner />
        <span>{label}</span>
      </div>
    </div>
  );
}

export function ProtectedRoute({ children }) {
  const { status, isAuthenticated } = useAuth();
  const location = useLocation();

  if (status === "loading") return <FullPageLoader />;
  if (!isAuthenticated) {
    const next = `${location.pathname}${location.search}`;
    return <Navigate to={`/signin?next=${encodeURIComponent(next)}`} replace />;
  }
  return children ?? <Outlet />;
}

export function PublicOnlyRoute({ children }) {
  const { status, isAuthenticated } = useAuth();
  const location = useLocation();

  if (status === "loading") return <FullPageLoader />;
  if (isAuthenticated) {
    const params = new URLSearchParams(location.search);
    const next = params.get("next");
    const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : "/app";
    return <Navigate to={safeNext} replace />;
  }
  return children ?? <Outlet />;
}
