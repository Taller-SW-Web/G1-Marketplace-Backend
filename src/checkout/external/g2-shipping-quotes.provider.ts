import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { DeliveryAddress, G2ShippingQuoteSnapshot, QuoteLine } from '../checkout.types';
import { ProviderError } from './provider-error';
import { G7ShippingQuoteTokenProvider } from './g7-shipping-quote-token.provider';
import { qaDiagnostic } from '../../observability/qa-diagnostic-log';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

@Injectable()
export class G2ShippingQuotesProvider {
  constructor(
    private readonly config: ConfigService,
    private readonly tokenProvider: G7ShippingQuoteTokenProvider,
  ) {}

  async quote(input: { address: Pick<DeliveryAddress, 'street' | 'district'>; lines: QuoteLine[] }): Promise<G2ShippingQuoteSnapshot> {
    if (this.config.get<string>('CHECKOUT_COMMERCE_SOURCE') !== 'g6-checkout' ||
        this.config.get<string>('G2_SHIPPING_QUOTES_INTEGRATION_APPROVED') !== 'true' ||
        this.config.get<boolean>('USE_MOCKS', false)) {
      throw new ProviderError(503, 'G2_SHIPPING_INTEGRATION_DISABLED');
    }
    const timeoutMs = this.config.get<number>('G2_SHIPPING_QUOTES_TIMEOUT_MS', 5000);
    const lines = input.lines.map(({ sku, quantity }) => ({ sku, quantity }));
    let url: URL;
    try {
      const base = new URL(this.config.get<string>('G2_DISPATCH_API_URL') ?? '');
      const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
      if ((base.protocol !== 'https:' && !(this.config.get<string>('NODE_ENV') !== 'production' && loopback && base.protocol === 'http:')) ||
          base.username || base.password || base.search || base.hash || base.pathname.replace(/\/$/u, '') !== '/api/v1' ||
          !Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 30_000 ||
          !input.address.street.trim() || !input.address.district.trim() || lines.length === 0 ||
          !lines.every((line) => line.sku.trim() && Number.isInteger(line.quantity) && line.quantity > 0)) throw new Error();
      url = new URL(`${base.href.replace(/\/$/u, '')}/cotizaciones`);
    } catch {
      throw new ProviderError(503, 'G2_SHIPPING_PROVIDER_UNAVAILABLE');
    }

    const token = await this.tokenProvider.getAccessToken();
    let response: Response;
    const correlationId = randomUUID();
    const startedAt = Date.now();
    qaDiagnostic('provider_call_started', { provider: 'G2', operation: 'shipping_quote', mode: 'REAL', correlationId });
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'X-Correlation-Id': correlationId,
        },
        body: JSON.stringify({
          destino: { distrito: input.address.district },
          lineas: lines.map(({ sku, quantity }) => ({ sku, cantidad: quantity })),
        }),
        redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error: unknown) {
      const timedOut = typeof error === 'object' && error !== null &&
        'name' in error && (error.name === 'TimeoutError' || error.name === 'AbortError');
      qaDiagnostic('provider_call_finished', { provider: 'G2', operation: 'shipping_quote', correlationId,
        outcome: timedOut ? 'timeout' : 'uncertain', durationMs: Date.now() - startedAt });
      throw new ProviderError(503, 'G2_SHIPPING_PROVIDER_UNAVAILABLE');
    }
    qaDiagnostic('provider_call_finished', { provider: 'G2', operation: 'shipping_quote', correlationId, outcome: response.status === 200 ? 'http_success' : 'http_failure', httpStatus: response.status, durationMs: Date.now() - startedAt });
    if (response.status !== 200) throw new ProviderError(503, 'G2_SHIPPING_PROVIDER_UNAVAILABLE');

    let payload: unknown;
    try { payload = await response.json(); } catch {
      throw new ProviderError(503, 'G2_SHIPPING_INVALID_RESPONSE');
    }
    if (!isRecord(payload)) throw new ProviderError(503, 'G2_SHIPPING_INVALID_RESPONSE');
    if (payload.coberturaDisponible === false) {
      qaDiagnostic('provider_result', { provider: 'G2', operation: 'shipping_quote', correlationId, outcome: 'no_coverage' });
      throw new ProviderError(409, 'NO_SHIPPING_COVERAGE');
    }
    if (payload.coberturaDisponible !== true || payload.tipoCotizacion !== 'EXACTA') {
      throw new ProviderError(409, 'SHIPPING_QUOTE_NOT_EXACT');
    }
    const amountCents = typeof payload.costoEnvio === 'number' && Number.isFinite(payload.costoEnvio)
      ? Math.round(payload.costoEnvio * 100) : NaN;
    if (typeof payload.costoEnvio !== 'number' || !Number.isFinite(payload.costoEnvio) || payload.costoEnvio < 0 ||
        Math.abs(payload.costoEnvio * 100 - amountCents) > 1e-6 ||
        payload.moneda !== 'PEN' || !Number.isInteger(payload.plazoEstimadoDiasHabiles) ||
        Number(payload.plazoEstimadoDiasHabiles) < 0 || typeof payload.cotizadoEn !== 'string' ||
        !Number.isFinite(Date.parse(payload.cotizadoEn)) ||
        (payload.nombreZona !== undefined && typeof payload.nombreZona !== 'string') ||
        (payload.fechaEstimadaEntrega !== undefined &&
          (typeof payload.fechaEstimadaEntrega !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(payload.fechaEstimadaEntrega) ||
            !Number.isFinite(Date.parse(`${payload.fechaEstimadaEntrega}T00:00:00Z`))))) {
      throw new ProviderError(503, 'G2_SHIPPING_INVALID_RESPONSE');
    }
    const result = {
      destination: { street: input.address.street, district: input.address.district },
      lines,
      amount: amountCents / 100,
      currency: 'PEN' as const,
      estimatedDays: Number(payload.plazoEstimadoDiasHabiles),
      quotedAt: new Date(payload.cotizadoEn).toISOString(),
      ...(typeof payload.nombreZona === 'string' ? { zoneName: payload.nombreZona } : {}),
      ...(typeof payload.fechaEstimadaEntrega === 'string' ? { estimatedDeliveryDate: payload.fechaEstimadaEntrega } : {}),
    };
    qaDiagnostic('provider_result', { provider: 'G2', operation: 'shipping_quote', correlationId, outcome: 'quote_validated',
      shippingAmount: result.amount, currency: result.currency, quotedAt: result.quotedAt, estimatedDays: result.estimatedDays,
      quoteType: 'EXACTA', coverageAvailable: true });
    return result;
  }
}
