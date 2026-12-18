import { describe, expect, test } from "bun:test";
import { aggregateAnalytics, computeChartMax } from "../../src/lib/analytics";

function overview(overrides = {}) {
  return {
    requests: 0,
    errors: 0,
    activeConnections: 0,
    activeSubscriptions: 0,
    avgLatencyMs: 0,
    p95LatencyMs: 0,
    recentErrors: [],
    endpoints: [],
    series: [],
    ...overrides,
  };
}

describe("aggregateAnalytics", () => {
  test("returns an empty summary with placeholder series when there are no overviews", () => {
    for (const input of [[], null, undefined, [null, undefined]]) {
      const result = aggregateAnalytics(input);
      expect(result.requests).toBe(0);
      expect(result.errors).toBe(0);
      expect(result.errorRate).toBe(0);
      expect(result.projects).toBe(0);
      expect(result.series).toHaveLength(15);
      expect(result.series.every((point) => point.requests === 0 && point.errors === 0)).toBe(true);
    }
  });

  test("sums counters and computes weighted latency and error rate", () => {
    const result = aggregateAnalytics([
      overview({ requests: 100, errors: 10, avgLatencyMs: 20, p95LatencyMs: 80, activeConnections: 2, activeSubscriptions: 5 }),
      null,
      overview({ requests: 300, errors: 10, avgLatencyMs: 40, p95LatencyMs: 50, activeConnections: 1, activeSubscriptions: 3 }),
    ]);

    expect(result.requests).toBe(400);
    expect(result.errors).toBe(20);
    expect(result.errorRate).toBeCloseTo(0.05);
    expect(result.avgLatencyMs).toBeCloseTo((100 * 20 + 300 * 40) / 400);
    expect(result.p95LatencyMs).toBe(80);
    expect(result.activeConnections).toBe(3);
    expect(result.activeSubscriptions).toBe(8);
    expect(result.projects).toBe(2);
  });

  test("weighted latency falls back to zero when no requests were recorded", () => {
    const result = aggregateAnalytics([overview({ requests: 0, avgLatencyMs: 99 })]);
    expect(result.avgLatencyMs).toBe(0);
    expect(result.errorRate).toBe(0);
  });

  test("merges and sorts series buckets by timestamp", () => {
    const t1 = "2026-01-01T00:00:00.000Z";
    const t2 = "2026-01-01T00:01:00.000Z";
    const result = aggregateAnalytics([
      overview({
        requests: 10,
        series: [
          { timestamp: t2, requests: 6, errors: 1, avgLatencyMs: 50 },
          { timestamp: t1, requests: 4, errors: 0, avgLatencyMs: 10 },
        ],
      }),
      overview({
        requests: 10,
        series: [
          { timestamp: t2, requests: 4, errors: 2, avgLatencyMs: 25 },
          { timestamp: t1, requests: 6, errors: 1, avgLatencyMs: 20 },
        ],
      }),
    ]);

    expect(result.series).toEqual([
      { timestamp: t1, requests: 10, errors: 1, avgLatencyMs: 16 },
      { timestamp: t2, requests: 10, errors: 3, avgLatencyMs: 40 },
    ]);
  });

  test("uses placeholder series when overviews have no buckets", () => {
    const result = aggregateAnalytics([overview({ requests: 5, series: [] })]);
    expect(result.series).toHaveLength(15);
    expect(result.projects).toBe(1);
  });

  test("aggregates endpoints by method and path with weighted latency and sorts by requests", () => {
    const result = aggregateAnalytics([
      overview({
        endpoints: [
          { method: "GET", path: "/posts", requests: 10, errors: 1, avgLatencyMs: 30 },
          { method: "POST", path: "/posts", requests: 2, errors: 0, avgLatencyMs: 80 },
        ],
      }),
      overview({
        endpoints: [
          { method: "GET", path: "/posts", requests: 30, errors: 2, avgLatencyMs: 10 },
          { method: "GET", path: "/health", requests: 5, errors: 0, avgLatencyMs: 2 },
        ],
      }),
    ]);

    expect(result.endpoints.map((item) => `${item.method} ${item.path}`)).toEqual([
      "GET /posts",
      "GET /health",
      "POST /posts",
    ]);
    const posts = result.endpoints[0];
    expect(posts.requests).toBe(40);
    expect(posts.errors).toBe(3);
    expect(posts.avgLatencyMs).toBeCloseTo((30 * 10 + 10 * 30) / 40);
  });

  test("merges recent errors, sorts newest first and keeps at most ten", () => {
    const makeError = (index) => ({ createdAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(), id: `e${index}` });
    const result = aggregateAnalytics([
      overview({ recentErrors: Array.from({ length: 6 }, (_, i) => makeError(i)) }),
      overview({ recentErrors: Array.from({ length: 6 }, (_, i) => makeError(i + 6)) }),
    ]);

    expect(result.recentErrors).toHaveLength(10);
    expect(result.recentErrors[0].id).toBe("e11");
    expect(result.recentErrors[9].id).toBe("e2");
  });

  test("ignores overviews with missing fields defensively", () => {
    const result = aggregateAnalytics([{}]);
    expect(result.requests).toBe(0);
    expect(result.endpoints).toEqual([]);
    expect(result.recentErrors).toEqual([]);
    expect(result.series).toHaveLength(15);
  });
});

describe("computeChartMax", () => {
  test("adds headroom to the tallest bucket and defaults to four when empty", () => {
    expect(computeChartMax([])).toBe(4);
    expect(computeChartMax(null)).toBe(4);
    expect(computeChartMax([{ requests: 0 }, { requests: 0 }])).toBe(4);
    expect(computeChartMax([{ requests: 1 }])).toBe(2);
    expect(computeChartMax([{ requests: 3 }])).toBe(4);
    expect(computeChartMax([{ requests: 5 }, { requests: 10 }])).toBe(12);
    expect(computeChartMax([{ requests: 100 }])).toBe(120);
  });
});
