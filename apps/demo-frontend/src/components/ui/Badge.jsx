export function Badge({ children, tone = "neutral", dot = false, className = "", title, ...rest }) {
  return (
    <span className={`badge badge--${tone} ${className}`.trim()} title={title} {...rest}>
      {dot ? <span className="badge__dot" aria-hidden="true" /> : null}
      {children}
    </span>
  );
}
