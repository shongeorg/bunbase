export function Spinner({ size = 18, label = "Loading" }) {
  return (
    <span className="spinner" style={{ width: size, height: size }} role="status" aria-label={label}>
      <span className="sr-only">{label}</span>
    </span>
  );
}

export function LoadingState({ label = "Loading…", compact = false }) {
  return (
    <div className={`loading-state ${compact ? "loading-state--compact" : ""}`.trim()} role="status">
      <Spinner />
      <span>{label}</span>
    </div>
  );
}
