import { Icon } from "./Icon";

const ICON_BY_VARIANT = {
  info: "alert",
  success: "check",
  warning: "alert",
  danger: "alert",
};

export function Alert({ variant = "info", title, children, onDismiss, className = "", ...rest }) {
  return (
    <div className={`alert alert--${variant} ${className}`.trim()} role={variant === "danger" ? "alert" : "status"} {...rest}>
      <span className="alert__icon" aria-hidden="true">
        <Icon name={ICON_BY_VARIANT[variant] ?? "alert"} size={17} />
      </span>
      <div className="alert__body">
        {title ? <strong className="alert__title">{title}</strong> : null}
        {children ? <div className="alert__content">{children}</div> : null}
      </div>
      {onDismiss ? (
        <button type="button" className="icon-btn alert__close" onClick={onDismiss} aria-label="Dismiss message">
          <Icon name="x" size={15} />
        </button>
      ) : null}
    </div>
  );
}
