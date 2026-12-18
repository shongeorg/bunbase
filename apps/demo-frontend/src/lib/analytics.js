function emptySeries(length = 15) {
  return Array.from({ length }, (_, index) => ({
    timestamp: new Date(Date.now() - (length - 1 - index) * 60_000).toISOString(),
    requests: 0,
    errors: 0,
    avgLatencyMs: 0,
  }));
}

/**
 * Merges analytics overviews from several projects into one workspace summary.
 * Uses timestamp buckets so charts stay aligned across projects.
 */
export function aggregateAnalytics(overviews) {
  const valid = (overviews ?? []).filter(Boolean);
  const totals = {
    requests: 0,
    errors: 0,
    activeConnections: 0,
    activeSubscriptions: 0,
    avgLatencyMs: 0,
    p95LatencyMs: 0,
    recentErrors: [],
    endpoints: [],
  };
  if (valid.length === 0) {
    return { ...totals, errorRate: 0, series: emptySeries(), projects: 0 };
  }

  const latencyWeight = [];
  const seriesMap = new Map();

  for (const overview of valid) {
    totals.requests += Number(overview.requests ?? 0);
    totals.errors += Number(overview.errors ?? 0);
    totals.activeConnections += Number(overview.activeConnections ?? 0);
    totals.activeSubscriptions += Number(overview.activeSubscriptions ?? 0);
    latencyWeight.push({ value: Number(overview.avgLatencyMs ?? 0), weight: Number(overview.requests ?? 0) });
    totals.p95LatencyMs = Math.max(totals.p95LatencyMs, Number(overview.p95LatencyMs ?? 0));

    for (const point of overview.series ?? []) {
      const key = point.timestamp;
      const existing = seriesMap.get(key) ?? {
        timestamp: key,
        requests: 0,
        errors: 0,
        weightedLatency: 0,
      };
      existing.requests += Number(point.requests ?? 0);
      existing.errors += Number(point.errors ?? 0);
      existing.weightedLatency += Number(point.avgLatencyMs ?? 0) * Number(point.requests ?? 0);
      seriesMap.set(key, existing);
    }

    for (const endpoint of overview.endpoints ?? []) {
      const key = `${endpoint.method} ${endpoint.path}`;
      const existing = totals.endpoints.find((item) => `${item.method} ${item.path}` === key);
      if (existing) {
        const previousWeight = existing.requests;
        const nextRequests = previousWeight + Number(endpoint.requests ?? 0);
        existing.avgLatencyMs =
          nextRequests > 0
            ? (existing.avgLatencyMs * previousWeight +
                Number(endpoint.avgLatencyMs ?? 0) * Number(endpoint.requests ?? 0)) /
              nextRequests
            : 0;
        existing.requests = nextRequests;
        existing.errors += Number(endpoint.errors ?? 0);
      } else {
        totals.endpoints.push({
          method: endpoint.method,
          path: endpoint.path,
          requests: Number(endpoint.requests ?? 0),
          errors: Number(endpoint.errors ?? 0),
          avgLatencyMs: Number(endpoint.avgLatencyMs ?? 0),
        });
      }
    }

    for (const error of overview.recentErrors ?? []) {
      totals.recentErrors.push(error);
    }
  }

  const totalWeight = latencyWeight.reduce((sum, item) => sum + item.weight, 0);
  totals.avgLatencyMs =
    totalWeight > 0
      ? latencyWeight.reduce((sum, item) => sum + item.value * item.weight, 0) / totalWeight
      : 0;
  totals.errorRate = totals.requests > 0 ? totals.errors / totals.requests : 0;
  totals.recentErrors.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  totals.recentErrors = totals.recentErrors.slice(0, 10);
  totals.endpoints.sort((a, b) => b.requests - a.requests);
  totals.endpoints = totals.endpoints.slice(0, 10);

  const series = [...seriesMap.values()]
    .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())
    .map((point) => ({
      timestamp: point.timestamp,
      requests: point.requests,
      errors: point.errors,
      avgLatencyMs: point.requests > 0 ? point.weightedLatency / point.requests : 0,
    }));

  return {
    ...totals,
    series: series.length > 0 ? series : emptySeries(),
    projects: valid.length,
  };
}

export function computeChartMax(series) {
  const max = Math.max(0, ...(series ?? []).map((point) => Number(point.requests ?? 0)));
  return max === 0 ? 4 : Math.ceil(max * 1.2);
}
