import { describe, expect, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import { ActivityChart } from "../../src/features/analytics/ActivityChart";

const SERIES = [
  { timestamp: "2026-01-01T10:00:00.000Z", requests: 10, errors: 0, avgLatencyMs: 12 },
  { timestamp: "2026-01-01T10:01:00.000Z", requests: 0, errors: 0, avgLatencyMs: 0 },
  { timestamp: "2026-01-01T10:02:00.000Z", requests: 20, errors: 5, avgLatencyMs: 40 },
];

describe("ActivityChart", () => {
  test("renders a helpful message when there are no buckets", () => {
    render(<ActivityChart series={[]} />);
    expect(screen.getByText("No request buckets yet.")).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  test("exposes an accessible summary of totals and bucket count", () => {
    render(<ActivityChart series={SERIES} />);
    const plot = screen.getByRole("img");
    expect(plot).toHaveAttribute(
      "aria-label",
      "Request activity: 30 requests and 5 errors across 3 buckets",
    );
  });

  test("renders one bucket per point and marks empty buckets", () => {
    const { container } = render(<ActivityChart series={SERIES} />);
    const buckets = container.querySelectorAll(".activity-chart__bucket");
    expect(buckets).toHaveLength(3);
    const bars = container.querySelectorAll(".activity-chart__bar");
    expect(bars[0]).not.toHaveClass("is-empty");
    expect(bars[1]).toHaveClass("is-empty");
    expect(bars[2]).not.toHaveClass("is-empty");
  });

  test("renders an error overlay only for buckets with errors", () => {
    const { container } = render(<ActivityChart series={SERIES} />);
    const overlays = container.querySelectorAll(".activity-chart__errors");
    expect(overlays).toHaveLength(1);
    expect(overlays[0].style.height).toBe("25%");
  });

  test("shows bucket tooltips and the axis summary", () => {
    const { container } = render(<ActivityChart series={SERIES} />);
    const buckets = container.querySelectorAll(".activity-chart__bucket");
    expect(buckets[0].getAttribute("title")).toContain("10 requests");
    expect(buckets[2].getAttribute("title")).toContain("20 requests");
    expect(buckets[2].getAttribute("title")).toContain("5 errors");
    expect(screen.getByText("30 requests · 5 errors")).toBeInTheDocument();
  });

  test("can hide the axis", () => {
    const { container } = render(<ActivityChart series={SERIES} showAxis={false} />);
    expect(container.querySelector(".activity-chart__axis")).toBeNull();
  });
});
