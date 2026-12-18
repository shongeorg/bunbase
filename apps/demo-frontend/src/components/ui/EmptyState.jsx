import { Icon } from "./Icon";

export function EmptyState({ icon = "layers", title, description, action, compact = false }) {
  return (
    <div className={`empty-state ${compact ? "empty-state--compact" : ""}`.trim()}>
      <span className="empty-state__icon" aria-hidden="true">
        <Icon name={icon} size={compact ? 20 : 24} />
      </span>
      <div className="empty-state__copy">
        <h3>{title}</h3>
        {description ? <p>{description}</p> : null}
      </div>
      {action ? <div className="empty-state__action">{action}</div> : null}
    </div>
  );
}
