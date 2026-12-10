import { randomUUID } from 'node:crypto';
import { createG6Auth } from '../../catalog/g6-auth';
import { G6_COMMERCE_PIN } from '../../catalog/g6-commerce.adapter';
import type { CatalogEnvironment, CatalogFetch } from '../../catalog/types';
import type { CheckoutQuote } from '../checkout.types';
import { ProviderError } from './provider-error';
import { qaDiagnostic } from '../../observability/qa-diagnostic-log';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

type Evaluation = {
  promotion_id: string | null;
  original_amount: number;
  discount_amount: number;
  result_amount: number;
  currency: string;
  reason?: string | null;
};

function unavailable(): ProviderError {
  return new ProviderError(503, 'BENEFITS_UNAVAILABLE');
}

function parseEvaluation(value: unknown): Evaluation {
  if (!record(value) || !(value.promotion_id === null || (typeof value.promotion_id === 'string' && value.promotion_id.length > 0)) ||
      !Number.isFinite(value.original_amount) || (value.original_amount as number) < 0 ||
      !Number.isFinite(value.discount_amount) || (value.discount_amount as number) < 0 ||
      !Number.isFinite(value.result_amount) || (value.result_amount as number) < 0 ||
      typeof value.currency !== 'string' || !value.currency.trim() ||
      (value.reason !== undefined && value.reason !== null && typeof value.reason !== 'string')) throw unavailable();
  const original = Math.round((value.original_amount as number) * 100);
  const discount = Math.round((value.discount_amount as number) * 100);
  const result = Math.round((value.result_amount as number) * 100);
  if (original - discount !== result) throw unavailable();
  return value as Evaluation;
}

export function createG6PromotionsAdapter(env: CatalogEnvironment, fetchImpl: CatalogFetch = fetch) {
  const timeoutMs = Number(env.PRODUCTOS_TIMEOUT_MS || 5000);
  let base: URL;
  try { base = new URL(env.PRODUCTOS_BASE_URL || ''); } catch { throw unavailable(); }
  const localHttp = env.NODE_ENV !== 'production' && base.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
  if ((base.protocol !== 'https:' && !localHttp) || base.username || base.password || base.search || base.hash ||
      base.pathname !== '/' || !Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 30000 ||
      env.PRODUCTOS_COMMERCE_CONTRACT_VERSION !== G6_COMMERCE_PIN.version ||
      env.PRODUCTOS_COMMERCE_CONTRACT_BLOB !== G6_COMMERCE_PIN.gitBlob) throw unavailable();

  let getAuthorization: (() => Promise<string | undefined>) | undefined;
  async function evaluate(quote: CheckoutQuote, couponCode: string | undefined, customerRef: string): Promise<Evaluation> {
    if (env.CATALOG_INTEGRATION_APPROVED !== 'true' || env.PRODUCTOS_PROMOTIONS_INTEGRATION_APPROVED !== 'true' ||
        env.PRODUCTOS_PROMOTIONS_SCOPE_APPROVED !== 'true' || !UUID.test(customerRef)) throw unavailable();
    let authorization: string | undefined;
    try {
      getAuthorization ??= createG6Auth(env, fetchImpl, timeoutMs, ['promociones:evaluar']).getAuthorization;
      authorization = await getAuthorization();
    } catch { throw unavailable(); }
    if (!authorization) throw unavailable();

    let response: Response;
    const correlationId = randomUUID();
    const startedAt = Date.now();
    qaDiagnostic('provider_call_started', { provider: 'G6', operation: 'promotions_evaluate', mode: 'REAL', correlationId });
    try {
      response = await fetchImpl(new URL('/api/v1/promociones/evaluar', base), {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: authorization,
          'X-Correlation-Id': correlationId },
        body: JSON.stringify({ channel_id: 'MARKETPLACE', lines: quote.lines.map(({ sku, quantity }) => ({ sku, quantity })),
          ...(couponCode ? { coupon_code: couponCode } : {}), customer_ref: customerRef }),
        credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error: unknown) {
      const timedOut = record(error) && (error.name === 'TimeoutError' || error.name === 'AbortError');
      qaDiagnostic('provider_call_finished', { provider: 'G6', operation: 'promotions_evaluate', correlationId,
        outcome: timedOut ? 'timeout' : 'uncertain', durationMs: Date.now() - startedAt });
      throw unavailable();
    }
    qaDiagnostic('provider_call_finished', { provider: 'G6', operation: 'promotions_evaluate', correlationId,
      outcome: response.ok ? 'http_success' : 'http_failure', httpStatus: response.status, durationMs: Date.now() - startedAt });
    if (!response.ok) throw unavailable();
    try {
      const result = parseEvaluation(await response.json());
      qaDiagnostic('provider_result', { provider: 'G6', operation: 'promotions_evaluate', correlationId,
        outcome: 'evaluation_validated', discountAmount: result.discount_amount, totalAmount: result.result_amount,
        currency: result.currency, benefitApplied: result.promotion_id !== null,
        couponApplied: Boolean(couponCode && result.promotion_id !== null) });
      return result;
    } catch { throw unavailable(); }
  }

  return {
    async evaluateQuote(quote: CheckoutQuote, couponCode: string | undefined, customerRef: string): Promise<CheckoutQuote> {
      let result = await evaluate(quote, couponCode, customerRef);
      const couponRejected = Boolean(couponCode && result.promotion_id === null);
      if (couponRejected) {
        result = await evaluate(quote, undefined, customerRef);
      }
      if (result.currency !== quote.shipping.currency || result.currency !== 'PEN' ||
          Math.round(result.original_amount * 100) !== Math.round(quote.subtotal.amount * 100)) throw unavailable();
      if (result.discount_amount > 0 && !result.promotion_id) throw unavailable();
      const hasCouponBenefit = Boolean(couponCode && !couponRejected);
      const selectedBenefit = result.promotion_id && (result.discount_amount > 0 || hasCouponBenefit)
        ? { type: hasCouponBenefit ? 'COUPON' as const : 'PROMOTION' as const,
          id: result.promotion_id,
          ...(hasCouponBenefit ? { code: couponCode } : {}),
          discount: { amount: result.discount_amount, currency: result.currency } }
        : undefined;
      return {
        ...quote,
        subtotal: { amount: result.original_amount, currency: result.currency },
        discount: { amount: result.discount_amount, currency: result.currency },
        total: { amount: Math.round((result.result_amount + quote.shipping.amount) * 100) / 100, currency: result.currency },
        selectedBenefit,
        couponValidation: couponCode
          ? couponRejected
            ? { valid: false, reason: 'COUPON_NOT_APPLICABLE' }
            : { valid: true }
          : undefined,
      };
    },
  };
}
