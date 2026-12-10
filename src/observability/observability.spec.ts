import { ConfigService } from '@nestjs/config';
import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { evaluateObservabilityAlert } from './alert-evaluator';
import { HttpMetricsRegistry, httpMetricsRegistry } from './http-metrics.registry';
import { MetricsController } from './metrics.controller';

describe('HttpMetricsRegistry, MetricsController & AlertEvaluator (BE #224)', () => {
  it('tracks HTTP status classes, 15m rolling window 5xx rate, percentiles and bounded route cardinality without PII', () => {
    const registry = new HttpMetricsRegistry();
    const t0 = Date.parse('2026-12-01T10:00:00.000Z');

    // Old traffic (20 minutes ago) must not dilute a recent 5xx spike in window15m
    for (let i = 0; i < 100; i++) {
      registry.record('GET', '/health', 200, 12, t0);
    }

    const now = t0 + 20 * 60 * 1000;
    registry.record('GET', '/health', 200, 28, now - 10_000);
    registry.record('GET', '/api/v1/catalog/products', 304, 45, now - 8_000);
    registry.record('GET', '/api/v1/wishlist', 401, 15, now - 5_000);
    registry.record('POST', '/api/v1/orders/:orderId/csat', 503, 5000, now - 2_000);
    registry.record('GET', '/unknown', 0, -5, now - 1_000);

    const snap = registry.snapshot(now);
    expect(snap.service).toBe('g1-marketplace-backend');
    expect(snap.http.totalRequests).toBe(105);
    expect(snap.http.errors5xx).toBe(1);
    expect(snap.http.error5xxRate).toBeCloseTo(1 / 105, 4);
    // Recent 15-minute window only includes the 5 recent requests -> 1/5 = 20% 5xx rate
    expect(snap.http.window15m).toEqual({
      windowMinutes: 15,
      totalRequests: 5,
      errors5xx: 1,
      error5xxRate: 0.2,
    });
    expect(snap.http.statusClasses).toEqual({ '2xx': 101, '3xx': 1, '4xx': 1, '5xx': 1, other: 1 });
    expect(snap.http.routes['POST /api/v1/orders/:orderId/csat'].errors5xx).toBe(1);

    const prom = registry.toPrometheusText(now);
    expect(prom).toContain('g1_http_requests_total{status_class="2xx"} 101');
    expect(prom).toContain('g1_http_error_5xx_rate_15m 0.2');
    expect(prom).toContain('g1_http_route_requests_total{method="GET",route="/health"} 101');
  });

  it('caps latency ring buffer and route cardinality safely', () => {
    const registry = new HttpMetricsRegistry();
    for (let i = 0; i < 550; i++) {
      registry.record('GET', `/route-${i}`, 200, i % 50);
    }
    const snap = registry.snapshot();
    expect(snap.http.totalRequests).toBe(550);
    expect(snap.http.latencyMs.sampleSize).toBe(500);
    expect(Object.keys(snap.http.routes).length).toBe(100);
    registry.reset();
    expect(registry.snapshot().http.totalRequests).toBe(0);
  });

  it('protects /metrics fail-closed with X-Metrics-Token and serves JSON or Prometheus when authorized', () => {
    httpMetricsRegistry.reset();
    httpMetricsRegistry.record('GET', '/health', 200, 10);

    const makeRes = () => {
      const headers: Record<string, string> = {};
      let sentBody: unknown;
      return {
        headers,
        getBody: () => sentBody,
        res: {
          setHeader: (name: string, value: string) => {
            headers[name] = value;
          },
          send: (body: unknown) => {
            sentBody = body;
          },
        },
      };
    };

    // Unconfigured METRICS_API_KEY -> 503 fail-closed
    const unconfigured = new MetricsController(new ConfigService({}));
    expect(() => unconfigured.getMetrics('any-token', undefined, 'application/json', makeRes().res))
      .toThrow(ServiceUnavailableException);

    // Configured METRICS_API_KEY -> rejects missing or invalid token with 401
    const configured = new MetricsController(new ConfigService({ METRICS_API_KEY: 'synthetic-metrics-key-only' }));
    expect(() => configured.getMetrics(undefined, undefined, 'application/json', makeRes().res))
      .toThrow(UnauthorizedException);
    expect(() => configured.getMetrics('wrong-token', undefined, 'application/json', makeRes().res))
      .toThrow(UnauthorizedException);

    // Valid token -> 200 JSON and Prometheus
    const jsonCapture = makeRes();
    configured.getMetrics('synthetic-metrics-key-only', undefined, 'application/json', jsonCapture.res);
    expect(jsonCapture.headers['Content-Type']).toContain('application/json');
    expect((jsonCapture.getBody() as { http: { totalRequests: number } }).http.totalRequests).toBe(1);

    const promCapture = makeRes();
    configured.getMetrics('synthetic-metrics-key-only', 'prometheus', undefined, promCapture.res);
    expect(promCapture.headers['Content-Type']).toContain('text/plain');
    expect(String(promCapture.getBody())).toContain('g1_http_error_5xx_rate_15m 0');
    httpMetricsRegistry.reset();
  });

  it('triggers observability alert when /metrics is unavailable or when 15m 5xx rate breaches threshold', () => {
    const thresholds = { maxLatencyMs: 3000, max5xxRate: 0.05, minWindowRequests: 20 };

    const brokenMetrics = evaluateObservabilityAlert(
      { httpStatus: 200, elapsedMs: 120, dbConnected: true },
      { available: false, httpStatus: 503, reason: 'timeout' },
      thresholds,
    );
    expect(brokenMetrics.alertTriggered).toBe(true);
    expect(brokenMetrics.reasons[0]).toContain('metrics_unavailable');

    const spike5xx = evaluateObservabilityAlert(
      { httpStatus: 200, elapsedMs: 120, dbConnected: true },
      { available: true, httpStatus: 200, window15mTotal: 25, window15mErrors5xx: 3, window15mError5xxRate: 0.12 },
      thresholds,
    );
    expect(spike5xx.alertTriggered).toBe(true);
    expect(spike5xx.reasons[0]).toContain('ventana 15m');

    const healthy = evaluateObservabilityAlert(
      { httpStatus: 200, elapsedMs: 120, dbConnected: true },
      { available: true, httpStatus: 200, window15mTotal: 25, window15mErrors5xx: 0, window15mError5xxRate: 0 },
      thresholds,
    );
    expect(healthy.alertTriggered).toBe(false);
    expect(healthy.reasons).toEqual([]);
  });

  it('tracks outbound calls, failures and latency per external module (G5, G6, G7) in JSON and Prometheus', () => {
    const registry = new HttpMetricsRegistry();
    registry.recordExternalCall('G5', 200, 120);
    registry.recordExternalCall('G5', 503, 400);
    registry.recordExternalCall('G6', 200, 80);
    registry.recordExternalCall('G7', null, 2500);

    const snap = registry.snapshot();
    expect(snap.externalModules).toEqual({
      G5: { totalCalls: 2, errors: 1, avgDurationMs: 260, maxDurationMs: 400, lastStatusCode: 503 },
      G6: { totalCalls: 1, errors: 0, avgDurationMs: 80, maxDurationMs: 80, lastStatusCode: 200 },
      G7: { totalCalls: 1, errors: 1, avgDurationMs: 2500, maxDurationMs: 2500, lastStatusCode: null },
    });

    const prom = registry.toPrometheusText();
    expect(prom).toContain('g1_external_calls_total{module="G5"} 2');
    expect(prom).toContain('g1_external_call_errors_total{module="G5"} 1');
    expect(prom).toContain('g1_external_calls_total{module="G6"} 1');
    expect(prom).toContain('g1_external_call_errors_total{module="G7"} 1');
    expect(prom).toContain('g1_external_call_duration_avg_ms{module="G7"} 2500');

    registry.reset();
    expect(registry.snapshot().externalModules.G5.totalCalls).toBe(0);
  });
});
