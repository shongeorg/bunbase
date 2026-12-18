import { computeChartMax } from "../../lib/analytics";
import { formatDuration, formatNumber, formatTime } from "../../lib/format";

/**
 * Dependency-free activity chart: one column per analytics bucket. The main bar
 * shows total requests; a red footer shows the error share for that bucket.
 */
export function ActivityChart({ series = [], showAxis = true, height = 180 }) {
  const max = computeChartMax(series);
  const totalRequests = series.reduce((sum, point) => sum + Number(point.requests ?? 0), 0);
  const totalErrors = series.reduce((sum, point) => sum + Number(point.errors ?? 0), 0);
  const first = series[0];
  const last = series[series.length - 1];

  if (series.length === 0) {
    return <p className="muted small">No request buckets yet.</p>;
  }

  return (
    <div className="activity-chart">
      <div
        className="activity-chart__plot"
        style={{ height }}
        role="img"
        aria-label={`Request activity: ${formatNumber(totalRequests)} requests and ${formatNumber(totalErrors)} errors across ${series.length} buckets`}
      >
        {series.map((point) => {
          const requests = Number(point.requests ?? 0);
          const errors = Number(point.errors ?? 0);
          const requestHeight = requests === 0 ? 0 : Math.max(3, (requests / max) * 100);
          const errorShare = requests > 0 ? Math.min(100, (errors / requests) * 100) : 0;
          return (
            <div
              key={point.timestamp}
              className="activity-chart__bucket"
              title={`${formatTime(point.timestamp)} · ${formatNumber(requests)} requests · ${formatNumber(errors)} errors · avg ${formatDuration(point.avgLatencyMs)}`}
            >
              <div
                className={`activity-chart__bar ${requests === 0 ? "is-empty" : ""}`.trim()}
                style={{ height: `${requestHeight}%` }}
              >
                {errors > 0 ? (
                  <span className="activity-chart__errors" style={{ height: `${errorShare}%` }} />
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
      {showAxis && first && last ? (
        <div className="activity-chart__axis">
          <span>{formatTime(first.timestamp).slice(0, 5)}</span>
          <span className="muted">
            {formatNumber(totalRequests)} requests · {formatNumber(totalErrors)} errors
          </span>
          <span>{formatTime(last.timestamp).slice(0, 5)}</span>
        </div>
      ) : null}
    </div>
  );
}
