export interface RouteMetricSnapshot {
  count: number;
  errors5xx: number;
  avgDurationMs: number;
  maxDurationMs: number;
}

export interface WindowMetricsSnapshot {
  windowMinutes: number;
  totalRequests: number;
  errors5xx: number;
  error5xxRate: number;
}

export interface HttpMetricsSnapshot {
  service: string;
  collectedAt: string;
  uptimeSeconds: number;
  memoryRssBytes: number;
  http: {
    totalRequests: number;
    errors5xx: number;
    error5xxRate: number;
    window15m: WindowMetricsSnapshot;
    statusClasses: {
      '2xx': number;
      '3xx': number;
      '4xx': number;
      '5xx': number;
      other: number;
    };
    latencyMs: {
      sampleSize: number;
      p50: number;
      p95: number;
      p99: number;
    };
    routes: Record<string, RouteMetricSnapshot>;
  };
}

interface RouteAccumulator {
  count: number;
  errors5xx: number;
  totalDurationMs: number;
  maxDurationMs: number;
}

interface WindowEvent {
  atMs: number;
  is5xx: boolean;
}

const MAX_TRACKED_ROUTES = 100;
const MAX_LATENCY_SAMPLES = 500;
const ROLLING_WINDOW_MINUTES = 15;
const ROLLING_WINDOW_MS = ROLLING_WINDOW_MINUTES * 60 * 1000;
const MAX_WINDOW_EVENTS = 10_000;

function computePercentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function escapePromLabel(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

/**
 * In-memory HTTP metrics registry for operational observability (BE #224).
 * Tracks both lifetime counters and a 15-minute rolling window for 5xx alerting
 * (zero PII, zero query strings, zero tokens).
 */
export class HttpMetricsRegistry {
  private totalRequests = 0;
  private errors5xx = 0;
  private statusClasses = { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0, other: 0 };
  private readonly routes = new Map<string, RouteAccumulator>();
  private readonly latencySamples: number[] = [];
  private readonly windowEvents: WindowEvent[] = [];
  private sampleWriteIndex = 0;

  private pruneWindow(nowMs: number): void {
    const cutoff = nowMs - ROLLING_WINDOW_MS;
    let drop = 0;
    while (drop < this.windowEvents.length && this.windowEvents[drop].atMs < cutoff) {
      drop += 1;
    }
    if (drop > 0) this.windowEvents.splice(0, drop);
  }

  record(method: string, route: string, statusCode: number, durationMs: number, nowMs = Date.now()): void {
    const safeDuration = Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : 0;
    const is5xx = statusCode >= 500 && statusCode < 600;
    this.totalRequests += 1;

    if (statusCode >= 200 && statusCode < 300) this.statusClasses['2xx'] += 1;
    else if (statusCode >= 300 && statusCode < 400) this.statusClasses['3xx'] += 1;
    else if (statusCode >= 400 && statusCode < 500) this.statusClasses['4xx'] += 1;
    else if (is5xx) {
      this.statusClasses['5xx'] += 1;
      this.errors5xx += 1;
    } else {
      this.statusClasses.other += 1;
    }

    this.pruneWindow(nowMs);
    this.windowEvents.push({ atMs: nowMs, is5xx });
    if (this.windowEvents.length > MAX_WINDOW_EVENTS) {
      this.windowEvents.splice(0, this.windowEvents.length - MAX_WINDOW_EVENTS);
    }

    if (this.latencySamples.length < MAX_LATENCY_SAMPLES) {
      this.latencySamples.push(safeDuration);
    } else {
      this.latencySamples[this.sampleWriteIndex] = safeDuration;
      this.sampleWriteIndex = (this.sampleWriteIndex + 1) % MAX_LATENCY_SAMPLES;
    }

    const key = `${method} ${route}`;
    const existing = this.routes.get(key);
    if (existing) {
      existing.count += 1;
      if (is5xx) existing.errors5xx += 1;
      existing.totalDurationMs += safeDuration;
      if (safeDuration > existing.maxDurationMs) existing.maxDurationMs = safeDuration;
    } else if (this.routes.size < MAX_TRACKED_ROUTES) {
      this.routes.set(key, {
        count: 1,
        errors5xx: is5xx ? 1 : 0,
        totalDurationMs: safeDuration,
        maxDurationMs: safeDuration,
      });
    }
  }

  reset(): void {
    this.totalRequests = 0;
    this.errors5xx = 0;
    this.statusClasses = { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0, other: 0 };
    this.routes.clear();
    this.latencySamples.length = 0;
    this.windowEvents.length = 0;
    this.sampleWriteIndex = 0;
  }

  snapshot(nowMs = Date.now()): HttpMetricsSnapshot {
    this.pruneWindow(nowMs);
    let window5xx = 0;
    for (const ev of this.windowEvents) {
      if (ev.is5xx) window5xx += 1;
    }
    const windowTotal = this.windowEvents.length;

    const sorted = [...this.latencySamples].sort((a, b) => a - b);
    const routesObj: Record<string, RouteMetricSnapshot> = {};
    for (const [key, acc] of this.routes.entries()) {
      routesObj[key] = {
        count: acc.count,
        errors5xx: acc.errors5xx,
        avgDurationMs: Number((acc.totalDurationMs / Math.max(1, acc.count)).toFixed(2)),
        maxDurationMs: Number(acc.maxDurationMs.toFixed(2)),
      };
    }

    return {
      service: 'g1-marketplace-backend',
      collectedAt: new Date(nowMs).toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      memoryRssBytes: process.memoryUsage().rss,
      http: {
        totalRequests: this.totalRequests,
        errors5xx: this.errors5xx,
        error5xxRate: Number((this.errors5xx / Math.max(1, this.totalRequests)).toFixed(4)),
        window15m: {
          windowMinutes: ROLLING_WINDOW_MINUTES,
          totalRequests: windowTotal,
          errors5xx: window5xx,
          error5xxRate: Number((window5xx / Math.max(1, windowTotal)).toFixed(4)),
        },
        statusClasses: { ...this.statusClasses },
        latencyMs: {
          sampleSize: sorted.length,
          p50: computePercentile(sorted, 50),
          p95: computePercentile(sorted, 95),
          p99: computePercentile(sorted, 99),
        },
        routes: routesObj,
      },
    };
  }

  toPrometheusText(nowMs = Date.now()): string {
    const snap = this.snapshot(nowMs);
    const lines: string[] = [
      '# HELP g1_process_uptime_seconds Backend process uptime in seconds',
      '# TYPE g1_process_uptime_seconds gauge',
      `g1_process_uptime_seconds ${snap.uptimeSeconds}`,
      '# HELP g1_process_resident_memory_bytes Resident set size in bytes',
      '# TYPE g1_process_resident_memory_bytes gauge',
      `g1_process_resident_memory_bytes ${snap.memoryRssBytes}`,
      '# HELP g1_http_requests_total Total HTTP requests handled by status class',
      '# TYPE g1_http_requests_total counter',
      `g1_http_requests_total{status_class="2xx"} ${snap.http.statusClasses['2xx']}`,
      `g1_http_requests_total{status_class="3xx"} ${snap.http.statusClasses['3xx']}`,
      `g1_http_requests_total{status_class="4xx"} ${snap.http.statusClasses['4xx']}`,
      `g1_http_requests_total{status_class="5xx"} ${snap.http.statusClasses['5xx']}`,
      '# HELP g1_http_error_5xx_rate_15m Rolling 15-minute 5xx error rate',
      '# TYPE g1_http_error_5xx_rate_15m gauge',
      `g1_http_error_5xx_rate_15m ${snap.http.window15m.error5xxRate}`,
      '# HELP g1_http_request_duration_ms HTTP request latency percentiles in milliseconds',
      '# TYPE g1_http_request_duration_ms gauge',
      `g1_http_request_duration_ms{quantile="0.5"} ${snap.http.latencyMs.p50}`,
      `g1_http_request_duration_ms{quantile="0.95"} ${snap.http.latencyMs.p95}`,
      `g1_http_request_duration_ms{quantile="0.99"} ${snap.http.latencyMs.p99}`,
      '# HELP g1_http_route_requests_total Total HTTP requests per normalized route',
      '# TYPE g1_http_route_requests_total counter',
    ];

    for (const [key, acc] of Object.entries(snap.http.routes)) {
      const spaceIdx = key.indexOf(' ');
      const method = spaceIdx > 0 ? key.slice(0, spaceIdx) : 'OTHER';
      const route = spaceIdx > 0 ? key.slice(spaceIdx + 1) : key;
      lines.push(
        `g1_http_route_requests_total{method="${escapePromLabel(method)}",route="${escapePromLabel(route)}"} ${acc.count}`,
      );
    }

    return `${lines.join('\n')}\n`;
  }
}

export const httpMetricsRegistry = new HttpMetricsRegistry();
