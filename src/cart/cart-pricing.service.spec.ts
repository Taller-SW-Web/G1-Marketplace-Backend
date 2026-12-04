import { CartPricingService } from './cart-pricing.service';
import * as realCommerce from '../catalog/real-commerce';
import { ApiError } from '../http/api-error';

jest.mock('../catalog/real-commerce');

const mocked = jest.mocked(realCommerce);
const ENV_KEYS = ['CATALOG_SOURCE', 'BFF_MODE', 'PRODUCTOS_AUTH_MODE'] as const;

function priceResponse(price: Partial<{
  regularAmount: number; saleAmount: number | null; currency: string;
  validFrom: string; validUntil: string | null; priceVersion: number;
}> = {}) {
  return {
    data: {
      productId: 'prod-1',
      sku: 'ADI-IG7760-42',
      price: {
        regularAmount: 259, saleAmount: null, currency: 'PEN', discountPercent: null,
        validFrom: '2026-01-01T00:00:00.000Z', validUntil: null, priceVersion: 7, ...price,
      },
    },
    meta: { channel: 'MARKETPLACE' as const, retrievedAt: new Date().toISOString() },
  };
}

describe('CartPricingService (precio vigente del carrito)', () => {
  const saved: Record<string, string | undefined> = {};
  const service = new CartPricingService();
  const getPrice = jest.fn();

  beforeEach(() => {
    ENV_KEYS.forEach((key) => { saved[key] = process.env[key]; delete process.env[key]; });
    jest.resetAllMocks();
    mocked.assertOperationApproved.mockReturnValue(undefined);
    mocked.getRealCommerceAdapter.mockReturnValue({ getPrice, getAvailability: jest.fn() });
  });

  afterEach(() => {
    ENV_KEYS.forEach((key) => {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    });
  });

  describe('con el catálogo REAL', () => {
    beforeEach(() => { process.env.CATALOG_SOURCE = 'real'; });

    it('usa el precio regular de G6 y su versión, el mismo que ve el cliente en la ficha', async () => {
      getPrice.mockResolvedValue(priceResponse({ regularAmount: 259, priceVersion: 7 }));

      await expect(service.quote('ADI-IG7760-42', 'prod-1')).resolves.toEqual({ amount: 259, currency: 'PEN', version: 7 });
      expect(getPrice).toHaveBeenCalledWith({ productId: 'prod-1', sku: 'ADI-IG7760-42' });
    });

    it('usa la oferta cuando está vigente', async () => {
      getPrice.mockResolvedValue(priceResponse({
        regularAmount: 259, saleAmount: 199.9, validFrom: '2020-01-01T00:00:00.000Z', validUntil: null,
      }));

      await expect(service.quote('ADI-IG7760-42')).resolves.toMatchObject({ amount: 199.9 });
    });

    it('ignora una oferta vencida y usa el precio regular', async () => {
      getPrice.mockResolvedValue(priceResponse({
        regularAmount: 259, saleAmount: 199.9,
        validFrom: '2020-01-01T00:00:00.000Z', validUntil: '2020-02-01T00:00:00.000Z',
      }));

      await expect(service.quote('ADI-IG7760-42')).resolves.toMatchObject({ amount: 259 });
    });

    it('sin productId usa el SKU solo para identificar la consulta', async () => {
      getPrice.mockResolvedValue(priceResponse());

      await service.quote('ADI-IG7760-42');

      expect(getPrice).toHaveBeenCalledWith({ productId: 'ADI-IG7760-42', sku: 'ADI-IG7760-42' });
    });

    it('no inventa un precio si G6 no responde: lanza 503 COMMERCE_DATA_UNAVAILABLE', async () => {
      getPrice.mockRejectedValue(new Error('G6 caído'));

      const failure = await service.quote('ADI-IG7760-42').catch((error) => error);

      expect(failure).toBeInstanceOf(ApiError);
      expect(failure.getStatus()).toBe(503);
      expect(failure.getResponse()).toMatchObject({ code: 'COMMERCE_DATA_UNAVAILABLE' });
    });

    it('falla cerrado y no consulta a G6 si la operación de precio no está aprobada', async () => {
      mocked.assertOperationApproved.mockImplementation(() => { throw new Error('UNAVAILABLE'); });

      await expect(service.quote('ADI-IG7760-42')).rejects.toMatchObject({ status: 503 });
      expect(getPrice).not.toHaveBeenCalled();
    });

    it('rechaza un precio fuera de contrato (importe cero o moneda distinta)', async () => {
      getPrice.mockResolvedValue(priceResponse({ regularAmount: 0 }));
      await expect(service.quote('SKU-A')).rejects.toMatchObject({ status: 503 });

      getPrice.mockResolvedValue(priceResponse({ currency: 'USD' }));
      await expect(service.quote('SKU-B')).rejects.toMatchObject({ status: 503 });
    });

    it('tryQuote devuelve undefined en lugar de lanzar cuando no hay precio', async () => {
      getPrice.mockRejectedValue(new Error('G6 caído'));

      await expect(service.tryQuote('ADI-IG7760-42')).resolves.toBeUndefined();
    });

    it('tryQuote devuelve el precio cuando G6 responde', async () => {
      getPrice.mockResolvedValue(priceResponse());

      await expect(service.tryQuote('ADI-IG7760-42')).resolves.toEqual({ amount: 259, currency: 'PEN', version: 7 });
    });
  });

  describe('con el catálogo en modo local (solo desarrollo y pruebas)', () => {
    it('no consulta a G6', async () => {
      await expect(service.quote('SKU-LOCAL')).resolves.toMatchObject({ currency: 'PEN' });
      expect(mocked.getRealCommerceAdapter).not.toHaveBeenCalled();
    });
  });
});
