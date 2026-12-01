import { HttpMetricsRegistry, httpMetricsRegistry } from './http-metrics.registry';
import { MetricsController } from './metrics.controller';

describe('HttpMetricsRegistry & MetricsController (BE #224)', () => {
  it('tracks HTTP status classes, 5xx rate, percentiles and bounded route cardinality without PII', () => {
    const registry = new HttpMetricsRegistry();
    registry.record('GET', '/health', 200, 12);
    registry.record('GET', '/health', 200, 28);
    registry.record('GET', '/api/v1/catalog/products', 304, 45);
    registry.record('GET', '/api/v1/wishlist', 401, 15);
    registry.record('POST', '/api/v1/orders/:orderId/csat', 503, 5000);
    registry.record('GET', '/unknown', 0, -5);

    const snap = registry.snapshot();
    expect(snap.service).toBe('g1-marketplace-backend');
    expect(snap.http.totalRequests).toBe(6);
    expect(snap.http.errors5xx).toBe(1);
    expect(snap.http.error5xxRate).toBeCloseTo(1 / 6, 4);
    expect(snap.http.statusClasses).toEqual({ '2xx': 2, '3xx': 1, '4xx': 1, '5xx': 1, other: 1 });
    expect(snap.http.latencyMs.sampleSize).toBe(6);
    expect(snap.http.latencyMs.p50).toBe(15);
    expect(snap.http.latencyMs.p95).toBe(5000);
    expect(snap.http.routes['GET /health']).toEqual({
      count: 2,
      errors5xx: 0,
      avgDurationMs: 20,
      maxDurationMs: 28,
    });
    expect(snap.http.routes['POST /api/v1/orders/:orderId/csat'].errors5xx).toBe(1);

    const prom = registry.toPrometheusText();
    expect(prom).toContain('g1_http_requests_total{status_class="2xx"} 2');
    expect(prom).toContain('g1_http_requests_total{status_class="5xx"} 1');
    expect(prom).toContain('g1_http_route_requests_total{method="GET",route="/health"} 2');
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

  it('serves JSON by default and Prometheus text when requested', () => {
    httpMetricsRegistry.reset();
    httpMetricsRegistry.record('GET', '/health', 200, 10);

    const controller = new MetricsController();
    const headers: Record<string, string> = {};
    let sentBody: unknown;
    const res = {
      setHeader: (name: string, value: string) => {
        headers[name] = value;
      },
      send: (body: unknown) => {
        sentBody = body;
      },
    };

    controller.getMetrics(undefined, 'application/json', res);
    expect(headers['Content-Type']).toContain('application/json');
    expect((sentBody as { http: { totalRequests: number } }).http.totalRequests).toBe(1);

    controller.getMetrics('prometheus', undefined, res);
    expect(headers['Content-Type']).toContain('text/plain');
    expect(String(sentBody)).toContain('g1_http_requests_total{status_class="2xx"} 1');

    controller.getMetrics(undefined, 'text/plain; version=0.0.4', res);
    expect(headers['Content-Type']).toContain('text/plain');
    httpMetricsRegistry.reset();
  });
});
