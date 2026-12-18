import { CopyButton } from "./CopyButton";

export function CodeBlock({ code, language = "json", title, actions, className = "" }) {
  const text = typeof code === "string" ? code : JSON.stringify(code, null, 2);
  return (
    <div className={`code-block ${className}`.trim()}>
      <div className="code-block__bar">
        <span className="code-block__title">
          {title ? <span>{title}</span> : null}
          {language ? <span className="code-block__lang">{language}</span> : null}
        </span>
        <span className="code-block__actions">
          {actions}
          <CopyButton value={text} label="Copy" className="btn btn--ghost btn--xs" />
        </span>
      </div>
      <pre className="code-block__pre" tabIndex={0}>
        <code>{text}</code>
      </pre>
    </div>
  );
}
