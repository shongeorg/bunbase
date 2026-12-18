import { Icon } from "./Icon";

export function StatCard({ label, value, hint, icon, tone = "accent", testId }) {
  return (
    <article className="stat-card" data-testid={testId}>
      <div className={`stat-card__icon stat-card__icon--${tone}`} aria-hidden="true">
        <Icon name={icon ?? "activity"} size={19} />
      </div>
      <div className="stat-card__body">
        <p className="stat-card__label">{label}</p>
        <p className="stat-card__value">{value}</p>
        {hint ? <p className="stat-card__hint">{hint}</p> : null}
      </div>
    </article>
  );
}
