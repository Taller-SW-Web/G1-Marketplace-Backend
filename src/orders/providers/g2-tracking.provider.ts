import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { G7DispatchTokenProvider } from './g7-dispatch-token.provider';

export interface OrderTracking {
  state: string;
  stateLabel: string;
  estimatedDelivery?: string;
  milestones: Array<{ state: string; label: string; at: string }>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validDate(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 64 && Number.isFinite(Date.parse(value));
}

function normalizeEstimate(value: string): string | undefined {
  const date = new Date(value);
  const iso = date.toISOString();
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return iso;
  // Preserve calendar dates to avoid displaying the previous day in Lima.
  return iso.slice(0, 10) === value ? value : undefined;
}

function mapTracking(value: unknown): OrderTracking | null {
  if (!isRecord(value) || typeof value.estado !== 'string' || !value.estado.trim() || value.estado.length > 100 ||
      typeof value.estadoEtiqueta !== 'string' || !value.estadoEtiqueta.trim() || value.estadoEtiqueta.length > 160 ||
      !(value.fechaProgramada === null || value.fechaProgramada === undefined || validDate(value.fechaProgramada)) ||
      !Array.isArray(value.hitos) || value.hitos.length > 100) return null;
  const milestones: OrderTracking['milestones'] = [];
  for (const item of value.hitos) {
    if (!isRecord(item) || typeof item.estado !== 'string' || !item.estado.trim() || item.estado.length > 100 ||
        typeof item.etiqueta !== 'string' || !item.etiqueta.trim() || item.etiqueta.length > 160 || !validDate(item.fecha)) return null;
    milestones.push({ state: item.estado.trim(), label: item.etiqueta.trim(), at: new Date(item.fecha).toISOString() });
  }
  const estimatedDelivery = validDate(value.fechaProgramada) ? normalizeEstimate(value.fechaProgramada) : undefined;
  if (value.fechaProgramada != null && !estimatedDelivery) return null;
  return {
    state: value.estado.trim(),
    stateLabel: value.estadoEtiqueta.trim(),
    ...(estimatedDelivery ? { estimatedDelivery } : {}),
    milestones,
  };
}

@Injectable()
export class G2TrackingProvider {
  private readonly logger = new Logger(G2TrackingProvider.name);

  constructor(private readonly config: ConfigService, private readonly tokenProvider: G7DispatchTokenProvider) {}

  async getTracking(orderId: string): Promise<OrderTracking | null> {
    const fail = () => new ServiceUnavailableException({ error: { code: 'TRACKING_UNAVAILABLE' } });
    if (typeof orderId !== 'string' || orderId.length < 1 || orderId.length > 128 || orderId !== orderId.trim() ||
        /[\u0000-\u001f\u007f]/u.test(orderId)) throw fail();
    const apiUrl = this.config.get<string>('G2_DISPATCH_API_URL');
    const timeoutMs = this.config.get<number>('G2_TRACKING_TIMEOUT_MS', 5000);
    let url: URL;
    try {
      const base = new URL(apiUrl ?? '');
      const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
      if ((base.protocol !== 'https:' && !(this.config.get<string>('NODE_ENV') !== 'production' && loopback && base.protocol === 'http:')) ||
          base.username || base.password || base.search || base.hash || base.pathname.replace(/\/$/u, '') !== '/api/v1' ||
          !Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 30_000) throw new Error();
      url = new URL(`${base.href.replace(/\/$/u, '')}/seguimientos/pedidos/${encodeURIComponent(orderId)}`);
    } catch {
      throw fail();
    }

    const token = await this.tokenProvider.getAccessToken();
    const correlationId = randomUUID();
    const startedAt = Date.now();
    const logCall = (status: number | null, outcome: 'ok' | 'not_found' | 'upstream_error' | 'network_error' | 'invalid_contract') => {
      const fields = JSON.stringify({
        event: 'g2_tracking_request', correlationId, method: 'GET',
        route: '/api/v1/seguimientos/pedidos/:idPedido', status,
        durationMs: Date.now() - startedAt, outcome,
      });
      if (outcome === 'ok' || outcome === 'not_found') this.logger.log(fields);
      else this.logger.warn(fields);
    };
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json', Authorization: `Bearer ${token}`, 'X-Correlation-Id': correlationId },
        redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      logCall(null, 'network_error');
      throw fail();
    }
    if (response.status === 404) {
      logCall(response.status, 'not_found');
      return null;
    }
    if (!response.ok) {
      logCall(response.status, 'upstream_error');
      throw fail();
    }
    let payload: unknown;
    try { payload = await response.json(); } catch {
      logCall(response.status, 'invalid_contract');
      throw fail();
    }
    const tracking = mapTracking(payload);
    if (!tracking) {
      logCall(response.status, 'invalid_contract');
      throw fail();
    }
    logCall(response.status, 'ok');
    return tracking;
  }
}
