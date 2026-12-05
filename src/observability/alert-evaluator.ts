export interface HealthProbeSnapshot {
  httpStatus: number;
  elapsedMs: number;
  dbConnected: boolean;
}

export interface MetricsProbeSnapshot {
  available: boolean;
  httpStatus: number;
  reason?: string;
  window15mTotal?: number;
  window15mErrors5xx?: number;
  window15mError5xxRate?: number;
}

export interface AlertEvaluationThresholds {
  maxLatencyMs: number;
  max5xxRate: number;
  minWindowRequests: number;
}

export interface AlertEvaluationResult {
  alertTriggered: boolean;
  reasons: string[];
}

export function evaluateObservabilityAlert(
  health: HealthProbeSnapshot,
  metrics: MetricsProbeSnapshot,
  thresholds: AlertEvaluationThresholds,
): AlertEvaluationResult {
  const reasons: string[] = [];

  if (health.httpStatus !== 200) {
    reasons.push(`HTTP /health=${health.httpStatus} (esperado 200)`);
  }
  if (!health.dbConnected) {
    reasons.push('database.connected=false en /health');
  }
  if (health.elapsedMs > thresholds.maxLatencyMs) {
    reasons.push(`latencia /health=${health.elapsedMs}ms > umbral ${thresholds.maxLatencyMs}ms`);
  }
  if (!metrics.available) {
    reasons.push(`metrics_unavailable: /metrics no disponible (HTTP ${metrics.httpStatus}${metrics.reason ? `, ${metrics.reason}` : ''})`);
  } else if (
    (metrics.window15mTotal ?? 0) >= thresholds.minWindowRequests &&
    (metrics.window15mError5xxRate ?? 0) > thresholds.max5xxRate
  ) {
    reasons.push(
      `tasa 5xx (ventana 15m)=${((metrics.window15mError5xxRate ?? 0) * 100).toFixed(2)}% > umbral ${(thresholds.max5xxRate * 100).toFixed(2)}%`,
    );
  }

  return {
    alertTriggered: reasons.length > 0,
    reasons,
  };
}
