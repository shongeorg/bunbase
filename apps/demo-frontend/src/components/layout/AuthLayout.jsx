import { Outlet } from "react-router-dom";
import { BrandMark, Icon } from "../ui/Icon";

const HIGHLIGHTS = [
  { icon: "database", title: "Database & JSON documents", copy: "Browse collections, validate JSON and test CRUD under real rules." },
  { icon: "radio", title: "Realtime playground", copy: "WebSocket subscriptions with live events and automatic reconnect." },
  { icon: "shield", title: "Security Rules lab", copy: "Write, publish and simulate access rules with deny reasons." },
  { icon: "terminal", title: "API & SDK playgrounds", copy: "Send raw HTTP requests or run an isolated @bunbase/sdk demo." },
];

export function AuthLayout() {
  return (
    <div className="auth-shell">
      <aside className="auth-aside">
        <div className="auth-brand">
          <BrandMark size={38} />
          <div>
            <p className="auth-brand__name">BunBase</p>
            <p className="auth-brand__sub">Developer Console</p>
          </div>
        </div>
        <div className="auth-aside__copy">
          <p className="eyebrow">Backend-as-a-Service lab</p>
          <h1>Build, test and inspect your backend from one console.</h1>
          <p className="muted">
            Every screen talks to the real BunBase REST and WebSocket API through{" "}
            <code>@bunbase/sdk</code>. No mock data, no hidden backend.
          </p>
        </div>
        <ul className="auth-highlights">
          {HIGHLIGHTS.map((item) => (
            <li key={item.title}>
              <span className="auth-highlights__icon" aria-hidden="true">
                <Icon name={item.icon} size={18} />
              </span>
              <div>
                <strong>{item.title}</strong>
                <span>{item.copy}</span>
              </div>
            </li>
          ))}
        </ul>
        <p className="auth-aside__footer">
          <span className="status-dot status-dot--ok" aria-hidden="true" />
          REST · WebSocket · Outbox → Kafka → Redis → WS
        </p>
      </aside>
      <main className="auth-main">
        <div className="auth-mobile-brand">
          <BrandMark size={30} />
          <span>BunBase Console</span>
        </div>
        <div className="auth-panel">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
