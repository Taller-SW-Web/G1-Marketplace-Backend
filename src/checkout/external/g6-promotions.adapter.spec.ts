import { createG6PromotionsAdapter } from './g6-promotions.adapter';
import { G6_COMMERCE_PIN } from '../../catalog/g6-commerce.adapter';
import type { CheckoutQuote } from '../checkout.types';

const customerRef = '11111111-1111-4111-8111-111111111111';
const quote: CheckoutQuote = {
  quoteId: 'Q-1', expiresAt: '2099-01-01T00:00:00.000Z',
  subtotal: { amount: 79.9, currency: 'PEN' }, discount: { amount: 0, currency: 'PEN' },
  shipping: { amount: 12.5, currency: 'PEN', estimatedDays: 2 }, total: { amount: 92.4, currency: 'PEN' },
  lines: [{ sku: 'ADI-ENT22-AZU-M', quantity: 1 }], addressId: 'ADR-1', cartVersion: 1,
};
const env = {
  NODE_ENV: 'test', PRODUCTOS_BASE_URL: 'https://g6.example', PRODUCTOS_AUTH_MODE: 'service-token',
  PRODUCTOS_SERVICE_TOKEN: 'synthetic-token', PRODUCTOS_TIMEOUT_MS: '1000',
  PRODUCTOS_COMMERCE_CONTRACT_VERSION: G6_COMMERCE_PIN.version,
  PRODUCTOS_COMMERCE_CONTRACT_BLOB: G6_COMMERCE_PIN.gitBlob,
  CATALOG_INTEGRATION_APPROVED: 'true', PRODUCTOS_PROMOTIONS_INTEGRATION_APPROVED: 'true',
  PRODUCTOS_PROMOTIONS_SCOPE_APPROVED: 'true',
};
const result = (promotion_id: string | null, discount_amount: number, result_amount: number) => ({
  promotion_id, original_amount: 79.9, discount_amount, result_amount, currency: 'PEN',
});

describe('G6 promotion evaluation adapter (synthetic only)', () => {
  it('sends customer_ref and coupon, and uses the authoritative G6 amount', async () => {
    let body: Record<string, unknown> = {};
    const fetchImpl = jest.fn(async (_url: URL, options: RequestInit) => {
      body = JSON.parse(String(options.body)) as Record<string, unknown>;
      return Response.json(result('ENTRENA5-PROMO', 3.99, 75.91));
    });
    const evaluated = await createG6PromotionsAdapter(env, fetchImpl).evaluateQuote(quote, 'ENTRENA5', customerRef);
    expect(body).toEqual({ channel_id: 'MARKETPLACE', lines: [{ sku: 'ADI-ENT22-AZU-M', quantity: 1 }],
      coupon_code: 'ENTRENA5', customer_ref: customerRef });
    expect(evaluated).toMatchObject({ subtotal: { amount: 79.9 }, discount: { amount: 3.99 },
      shipping: { amount: 12.5 }, total: { amount: 88.41 },
      selectedBenefit: { type: 'COUPON', id: 'ENTRENA5-PROMO', code: 'ENTRENA5' } });
  });

  it('retries an invalid coupon without code and returns an explicit validation result', async () => {
    const bodies: Record<string, unknown>[] = [];
    const responses = [result(null, 0, 79.9), result(null, 0, 79.9)];
    const fetchImpl = jest.fn(async (_url: URL, options: RequestInit) => {
      bodies.push(JSON.parse(String(options.body)) as Record<string, unknown>);
      return Response.json(responses.shift());
    });
    const evaluated = await createG6PromotionsAdapter(env, fetchImpl).evaluateQuote(quote, 'BADCODE', customerRef);
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toHaveProperty('coupon_code', 'BADCODE');
    expect(bodies[1]).not.toHaveProperty('coupon_code');
    expect(evaluated.total).toEqual({ amount: 92.4, currency: 'PEN' });
    expect(evaluated.selectedBenefit).toBeUndefined();
    expect(evaluated.couponValidation).toEqual({ valid: false, reason: 'COUPON_NOT_APPLICABLE' });
  });

  it('keeps automatic G6 promotions on a base quote without treating their id as a coupon code', async () => {
    const fetchImpl = jest.fn(async () => Response.json(result('AUTO-PROMO-1', 5, 74.9)));
    const evaluated = await createG6PromotionsAdapter(env, fetchImpl).evaluateQuote(quote, undefined, customerRef);
    expect(evaluated).toMatchObject({ discount: { amount: 5 }, total: { amount: 87.4 },
      selectedBenefit: { type: 'PROMOTION', id: 'AUTO-PROMO-1', discount: { amount: 5 } } });
    expect(evaluated.selectedBenefit).not.toHaveProperty('code');
    expect(evaluated.couponValidation).toBeUndefined();
  });

  it('preserves an automatic promotion while reporting that a submitted coupon was rejected', async () => {
    const responses = [result(null, 0, 79.9), result('AUTO-PROMO-1', 5, 74.9)];
    const fetchImpl = jest.fn(async () => Response.json(responses.shift()));
    const evaluated = await createG6PromotionsAdapter(env, fetchImpl).evaluateQuote(quote, 'BADCODE', customerRef);
    expect(evaluated).toMatchObject({ discount: { amount: 5 }, total: { amount: 87.4 },
      selectedBenefit: { type: 'PROMOTION', id: 'AUTO-PROMO-1' },
      couponValidation: { valid: false, reason: 'COUPON_NOT_APPLICABLE' } });
    expect(evaluated.selectedBenefit).not.toHaveProperty('code');
  });

  it('fails closed on inconsistent totals, missing approval or a missing human customer ref', async () => {
    const fetchImpl = jest.fn(async () => Response.json(result('PROMO-1', 4, 75.91)));
    await expect(createG6PromotionsAdapter(env, fetchImpl).evaluateQuote(quote, 'ENTRENA5', customerRef))
      .rejects.toMatchObject({ code: 'BENEFITS_UNAVAILABLE' });
    await expect(createG6PromotionsAdapter({ ...env, PRODUCTOS_PROMOTIONS_SCOPE_APPROVED: undefined }, fetchImpl)
      .evaluateQuote(quote, 'ENTRENA5', customerRef)).rejects.toMatchObject({ code: 'BENEFITS_UNAVAILABLE' });
    await expect(createG6PromotionsAdapter(env, fetchImpl).evaluateQuote(quote, 'ENTRENA5', ''))
      .rejects.toMatchObject({ code: 'BENEFITS_UNAVAILABLE' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
