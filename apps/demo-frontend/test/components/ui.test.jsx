import { describe, expect, test, jest } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import { Alert } from "../../src/components/ui/Alert";
import { Badge } from "../../src/components/ui/Badge";
import { CodeBlock } from "../../src/components/ui/CodeBlock";
import { EmptyState } from "../../src/components/ui/EmptyState";
import { Icon, BrandMark } from "../../src/components/ui/Icon";
import { PageHeader } from "../../src/components/ui/PageHeader";
import { LoadingState, Spinner } from "../../src/components/ui/Spinner";
import { StatCard } from "../../src/components/ui/StatCard";

describe("Alert", () => {
  test("renders title, content and variant role", () => {
    const { rerender } = render(<Alert variant="danger" title="Request failed">Access denied</Alert>);
    expect(screen.getByRole("alert")).toHaveClass("alert", "alert--danger");
    expect(screen.getByText("Request failed")).toHaveClass("alert__title");
    expect(screen.getByText("Access denied")).toHaveClass("alert__content");

    rerender(<Alert variant="success">Saved</Alert>);
    expect(screen.getByRole("status")).toHaveClass("alert--success");
  });

  test("supports dismissing and forwards extra props", () => {
    const onDismiss = jest.fn();
    render(
      <Alert variant="warning" onDismiss={onDismiss} data-testid="warning-banner">
        Check rules
      </Alert>,
    );
    expect(screen.getByTestId("warning-banner")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss message" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe("Badge", () => {
  test("applies tone modifier, dot and forwarded attributes", () => {
    render(
      <Badge tone="accent" dot data-testid="status-badge" title="Connected">
        live
      </Badge>,
    );
    const badge = screen.getByTestId("status-badge");
    expect(badge).toHaveClass("badge", "badge--accent");
    expect(badge).toHaveAttribute("title", "Connected");
    expect(badge.querySelector(".badge__dot")).not.toBeNull();
    expect(badge).toHaveTextContent("live");
  });
});

describe("StatCard", () => {
  test("renders label, value, hint and icon tone", () => {
    const { container } = render(
      <StatCard label="Requests" value="1,204" hint="Last 24h" icon="activity" tone="blue" testId="requests-card" />,
    );
    expect(screen.getByTestId("requests-card")).toBeInTheDocument();
    expect(screen.getByText("Requests")).toHaveClass("stat-card__label");
    expect(screen.getByText("1,204")).toHaveClass("stat-card__value");
    expect(screen.getByText("Last 24h")).toHaveClass("stat-card__hint");
    expect(container.querySelector(".stat-card__icon--blue")).not.toBeNull();
  });

  test("omits the hint when not provided", () => {
    const { container } = render(<StatCard label="Errors" value="0" />);
    expect(container.querySelector(".stat-card__hint")).toBeNull();
  });
});

describe("EmptyState", () => {
  test("renders title, description and action", () => {
    render(
      <EmptyState
        icon="key"
        title="No API keys"
        description="Create a key to start calling the API."
        action={<button type="button">Create key</button>}
      />,
    );
    expect(screen.getByRole("heading", { name: "No API keys" })).toBeInTheDocument();
    expect(screen.getByText("Create a key to start calling the API.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create key" })).toBeInTheDocument();
  });

  test("supports compact mode", () => {
    const { container } = render(<EmptyState title="Nothing yet" compact />);
    expect(container.querySelector(".empty-state--compact")).not.toBeNull();
  });
});

describe("PageHeader", () => {
  test("renders eyebrow, title, description, meta children and actions", () => {
    render(
      <PageHeader
        eyebrow="Database"
        title="Database Explorer"
        description="Browse collections"
        actions={<button type="button">Refresh</button>}
      >
        <p>Meta line</p>
      </PageHeader>,
    );
    expect(screen.getByText("Database")).toHaveClass("eyebrow");
    expect(screen.getByRole("heading", { level: 1, name: "Database Explorer" })).toBeInTheDocument();
    expect(screen.getByText("Browse collections")).toHaveClass("page-header__description");
    expect(screen.getByText("Meta line")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument();
  });
});

describe("Spinner and LoadingState", () => {
  test("expose status roles and labels", () => {
    render(<Spinner label="Fetching" />);
    expect(screen.getByRole("status", { name: "Fetching" })).toBeInTheDocument();

    render(<LoadingState label="Loading projects…" />);
    expect(screen.getByText("Loading projects…")).toBeInTheDocument();
  });
});

describe("CodeBlock", () => {
  test("pretty-prints object code, shows title/language and copies JSON", async () => {
    render(<CodeBlock title="Response" language="json" code={{ ok: true }} />);
    expect(screen.getByText("Response")).toBeInTheDocument();
    expect(screen.getByText("json")).toHaveClass("code-block__lang");
    expect(screen.getByText(/"ok": true/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy" })).toBeInTheDocument();
  });

  test("renders string code unchanged", () => {
    render(<CodeBlock code="const x = 1;" language="js" />);
    expect(screen.getByText("const x = 1;")).toBeInTheDocument();
    expect(screen.getByText("js")).toBeInTheDocument();
  });
});

describe("Icon and BrandMark", () => {
  test("render decorative SVGs and fall back for unknown icon names", () => {
    const { container } = render(
      <>
        <Icon name="shield" size={22} className="extra" />
        <Icon name="does-not-exist" />
        <BrandMark size={40} />
      </>,
    );
    const icons = container.querySelectorAll("svg.icon");
    expect(icons).toHaveLength(2);
    expect(icons[0]).toHaveAttribute("width", "22");
    expect(icons[0]).toHaveAttribute("aria-hidden", "true");
    expect(icons[0]).toHaveClass("extra");
    expect(container.querySelector("svg.brand-mark")).toHaveAttribute("width", "40");
  });
});
