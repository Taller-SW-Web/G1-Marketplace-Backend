import { CartPricingService } from './cart-pricing.service';
import * as realCommerce from '../catalog/real-commerce';
import * as g6ClientModule from '../catalog/g6-client';
import { ApiError } from '../http/api-error';

jest.mock('../catalog/real-commerce');
jest.mock('../catalog/g6-client');

const mocked = jest.mocked(realCommerce);
const mockedG6Client = jest.mocked(g6ClientModule);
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

function availabilityResponse(
  availability: 'AVAILABLE' | 'STOCK_LOW' | 'OUT_OF_STOCK' | 'UNDETERMINED' = 'AVAILABLE',
) {
  return {
    data: {
      productId: 'prod-1',
      sku: 'ADI-IG7760-42',
      availability,
      checkedAt: new Date().toISOString(),
    },
  };
}

describe('CartPricingService (precio, disponibilidad y elegibilidad del carrito)', () => {
  const saved: Record<string, string | undefined> = {};
  const service = new CartPricingService();
  const getPrice = jest.fn();
  const getAvailability = jest.fn();
  const g6Get = jest.fn();

  beforeEach(() => {
    ENV_KEYS.forEach((key) => { saved[key] = process.env[key]; delete process.env[key]; });
    jest.resetAllMocks();
    mocked.assertOperationApproved.mockReturnValue(undefined);
    mocked.getRealCommerceAdapter.mockReturnValue({ getPrice, getAvailability });
    mockedG6Client.createG6Client.mockReturnValue({ get: g6Get } as never);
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

    describe('disponibilidad comercial real G6 (assertAvailableForCart / checkAvailability / enrichCartSnapshot)', () => {
      it('permite agregar al carrito cuando G6 responde AVAILABLE o STOCK_LOW', async () => {
        getAvailability.mockResolvedValueOnce(availabilityResponse('AVAILABLE'));
        await expect(service.assertAvailableForCart('ADI-IG7760-42', 'prod-1')).resolves.toBeUndefined();

        getAvailability.mockResolvedValueOnce(availabilityResponse('STOCK_LOW'));
        await expect(service.assertAvailableForCart('ADI-IG7760-42', 'prod-1')).resolves.toBeUndefined();
      });

      it('rechaza con 404 SKU_NOT_AVAILABLE cuando G6 responde OUT_OF_STOCK', async () => {
        getAvailability.mockResolvedValue(availabilityResponse('OUT_OF_STOCK'));

        const failure = await service.assertAvailableForCart('ADI-IG7760-42', 'prod-1').catch((e) => e);
        expect(failure).toBeInstanceOf(ApiError);
        expect(failure.getStatus()).toBe(404);
        expect(failure.getResponse()).toMatchObject({ code: 'SKU_NOT_AVAILABLE' });
      });

      it('falla cerrado con 503 COMMERCE_DATA_UNAVAILABLE cuando G6 responde UNDETERMINED (nunca OUT_OF_STOCK)', async () => {
        getAvailability.mockResolvedValue(availabilityResponse('UNDETERMINED'));

        const failure = await service.assertAvailableForCart('ADI-IG7760-42').catch((e) => e);
        expect(failure).toBeInstanceOf(ApiError);
        expect(failure.getStatus()).toBe(503);
        expect(failure.getResponse()).toMatchObject({ code: 'COMMERCE_DATA_UNAVAILABLE' });
      });

      it('falla cerrado sin consultar a G6 si la operación availability no está aprobada', async () => {
        mocked.assertOperationApproved.mockImplementation(() => { throw new Error('UNAVAILABLE'); });

        await expect(service.assertAvailableForCart('ADI-IG7760-42')).rejects.toMatchObject({ status: 503 });
        expect(getAvailability).not.toHaveBeenCalled();
      });

      it('checkAvailability degrada a UNDETERMINED sin lanzar ante fallos de G6', async () => {
        getAvailability.mockRejectedValue(new Error('timeout'));

        await expect(service.checkAvailability('ADI-IG7760-42')).resolves.toBe('UNDETERMINED');
      });

      it('enrichCartSnapshot enriquece disponibilidad F-019 sin alterar cantidades (API-CA-F019-02)', async () => {
        getAvailability
          .mockResolvedValueOnce(availabilityResponse('STOCK_LOW'))
          .mockResolvedValueOnce(availabilityResponse('OUT_OF_STOCK'))
          .mockRejectedValueOnce(new Error('G6 caído'));

        const snapshot = {
          cartId: 'cart-1',
          version: 3,
          items: [
            { sku: 'SKU-OK', quantity: 2, unitPrice: { amount: 100, currency: 'PEN', version: 1 }, availability: 'AVAILABLE' as const, attention: null },
            { sku: 'SKU-AGOTADO', quantity: 1, unitPrice: { amount: 80, currency: 'PEN', version: 1 }, availability: 'AVAILABLE' as const, attention: null },
            { sku: 'SKU-CAIDO', quantity: 4, unitPrice: { amount: 50, currency: 'PEN', version: 1 }, availability: 'AVAILABLE' as const, attention: null },
          ],
          subtotal: { amount: 480, currency: 'PEN' },
        };

        const enriched = await service.enrichCartSnapshot(snapshot);

        expect(enriched.items.map((it) => it.quantity)).toEqual([2, 1, 4]);
        expect(enriched.items[0]).toMatchObject({ sku: 'SKU-OK', availability: 'AVAILABLE', attention: null });
        expect(enriched.items[1]).toMatchObject({ sku: 'SKU-AGOTADO', availability: 'OUT_OF_STOCK', attention: 'SIN_STOCK' });
        expect(enriched.items[2]).toMatchObject({ sku: 'SKU-CAIDO', availability: 'UNAVAILABLE', attention: 'DISPONIBILIDAD_PENDIENTE' });
      });

      it('enrichCartSnapshot no llama a G6 si el carrito está vacío', async () => {
        const empty = { cartId: null, version: 0, items: [], subtotal: null };
        await expect(service.enrichCartSnapshot(empty)).resolves.toEqual(empty);
        expect(getAvailability).not.toHaveBeenCalled();
      });
    });

    describe('validación servidor de relación SKU ↔ productId en G6 (verifySkuBelongsToProduct / verifyProductEligibleForWishlist)', () => {
      const validUuid = '32a4172c-81b2-b643-1d0f-ae66f627f2ef';

      it('resolveSimpleProductSku resuelve sku_base real en G6 para productos simples activos', async () => {
        g6Get.mockResolvedValueOnce({
          product_id: validUuid,
          status: 'ACTIVO',
          tiene_variantes: false,
          sku_base: 'ADI-SIMPLE-01',
          variants: [],
        });

        await expect(service.resolveSimpleProductSku(validUuid)).resolves.toBe('ADI-SIMPLE-01');
        expect(g6Get).toHaveBeenCalledWith(
          `/api/v1/productos/${validUuid}?canal=MARKETPLACE`,
          undefined,
          { allowProductNotFound: true },
        );
      });

      it('resolveSimpleProductSku rechaza con 409 PRODUCT_VARIANT_SELECTION_REQUIRED si el producto tiene variantes', async () => {
        g6Get.mockResolvedValueOnce({
          product_id: validUuid,
          status: 'ACTIVO',
          tiene_variantes: true,
          variants: [{ sku: 'ADI-IG7760-42', status: 'ACTIVA' }],
        });

        const failure = await service.resolveSimpleProductSku(validUuid).catch((e) => e);
        expect(failure).toBeInstanceOf(ApiError);
        expect(failure.getStatus()).toBe(409);
        expect(failure.getResponse()).toMatchObject({ code: 'PRODUCT_VARIANT_SELECTION_REQUIRED' });
      });

      it('resolveSimpleProductSku rechaza 404 si no existe/inactivo/no-UUID y falla cerrado 503 si falta status o sku_base', async () => {
        await expect(service.resolveSimpleProductSku('no-es-uuid')).rejects.toMatchObject({
          status: 404,
          response: { code: 'SKU_NOT_AVAILABLE' },
        });
        expect(g6Get).not.toHaveBeenCalled();

        g6Get.mockResolvedValueOnce(null);
        await expect(service.resolveSimpleProductSku(validUuid)).rejects.toMatchObject({
          status: 404,
          response: { code: 'SKU_NOT_AVAILABLE' },
        });

        g6Get.mockResolvedValueOnce({
          product_id: validUuid,
          status: 'INACTIVO',
          tiene_variantes: false,
          sku_base: 'ADI-SIMPLE-01',
          variants: [],
        });
        await expect(service.resolveSimpleProductSku(validUuid)).rejects.toMatchObject({
          status: 404,
          response: { code: 'SKU_NOT_AVAILABLE' },
        });

        // Falta status de producto -> fail-closed 503
        g6Get.mockResolvedValueOnce({
          product_id: validUuid,
          tiene_variantes: false,
          sku_base: 'ADI-SIMPLE-01',
          variants: [],
        });
        await expect(service.resolveSimpleProductSku(validUuid)).rejects.toMatchObject({
          status: 503,
          response: { code: 'COMMERCE_DATA_UNAVAILABLE' },
        });

        // Producto simple sin sku_base -> fail-closed 503
        g6Get.mockResolvedValueOnce({
          product_id: validUuid,
          status: 'ACTIVO',
          tiene_variantes: false,
          variants: [],
        });
        await expect(service.resolveSimpleProductSku(validUuid)).rejects.toMatchObject({
          status: 503,
          response: { code: 'COMMERCE_DATA_UNAVAILABLE' },
        });

        // Fallo de red G6 -> fail-closed 503
        g6Get.mockRejectedValueOnce(new Error('timeout'));
        await expect(service.resolveSimpleProductSku(validUuid)).rejects.toMatchObject({
          status: 503,
          response: { code: 'COMMERCE_DATA_UNAVAILABLE' },
        });
      });

      it('verifySkuBelongsToProduct permite producto simple (sku_base) y con variantes activas en G6', async () => {
        g6Get.mockResolvedValueOnce({
          product_id: validUuid,
          status: 'ACTIVO',
          tiene_variantes: false,
          sku_base: 'ADI-SIMPLE-01',
          variants: [],
        });
        await expect(service.verifySkuBelongsToProduct('ADI-SIMPLE-01', validUuid)).resolves.toBeUndefined();

        g6Get.mockResolvedValueOnce({
          product_id: validUuid,
          status: 'ACTIVO',
          tiene_variantes: true,
          variants: [{ sku: 'ADI-IG7760-42', status: 'ACTIVA' }],
        });
        await expect(service.verifySkuBelongsToProduct('ADI-IG7760-42', validUuid)).resolves.toBeUndefined();
      });

      it('verifySkuBelongsToProduct rechaza con 409 SKU_NOT_BELONG_TO_PRODUCT un mismatch manipulado o variante inactiva', async () => {
        g6Get.mockResolvedValueOnce({
          product_id: validUuid,
          status: 'ACTIVO',
          tiene_variantes: true,
          variants: [
            { sku: 'ADI-OTRO-40', status: 'ACTIVA' },
            { sku: 'ADI-IG7760-42', status: 'INACTIVA' },
          ],
        });

        const failure = await service.verifySkuBelongsToProduct('ADI-IG7760-42', validUuid).catch((e) => e);
        expect(failure).toBeInstanceOf(ApiError);
        expect(failure.getStatus()).toBe(409);
        expect(failure.getResponse()).toMatchObject({ code: 'SKU_NOT_BELONG_TO_PRODUCT' });

        await expect(service.verifySkuBelongsToProduct('ADI-IG7760-42', 'no-es-uuid')).rejects.toMatchObject({
          status: 409,
          response: { code: 'SKU_NOT_BELONG_TO_PRODUCT' },
        });
      });

      it('verifySkuBelongsToProduct rechaza 404 SKU_NOT_AVAILABLE si el producto no existe o está inactivo y 503 si G6 falla', async () => {
        g6Get.mockResolvedValueOnce(null);
        await expect(service.verifySkuBelongsToProduct('ADI-IG7760-42', validUuid)).rejects.toMatchObject({
          status: 404,
          response: { code: 'SKU_NOT_AVAILABLE' },
        });

        g6Get.mockResolvedValueOnce({
          product_id: validUuid,
          status: 'BORRADOR',
          tiene_variantes: true,
          variants: [{ sku: 'ADI-IG7760-42', status: 'ACTIVA' }],
        });
        await expect(service.verifySkuBelongsToProduct('ADI-IG7760-42', validUuid)).rejects.toMatchObject({
          status: 404,
          response: { code: 'SKU_NOT_AVAILABLE' },
        });

        g6Get.mockRejectedValueOnce(new Error('timeout'));
        await expect(service.verifySkuBelongsToProduct('ADI-IG7760-42', validUuid)).rejects.toMatchObject({
          status: 503,
          response: { code: 'COMMERCE_DATA_UNAVAILABLE' },
        });
      });

      it('permite mover a favoritos un producto ACTIVO en G6 cuando el SKU corresponde al producto', async () => {
        g6Get.mockResolvedValue({
          product_id: validUuid,
          status: 'ACTIVO',
          tiene_variantes: true,
          variants: [{ sku: 'ADI-IG7760-42', status: 'ACTIVA' }],
        });

        await expect(service.verifyProductEligibleForWishlist(validUuid, 'ADI-IG7760-42')).resolves.toBeUndefined();
        expect(g6Get).toHaveBeenCalledWith(
          `/api/v1/productos/${validUuid}?canal=MARKETPLACE`,
          undefined,
          { allowProductNotFound: true },
        );
      });

      it('rechaza con 409 SKU_NOT_BELONG_TO_PRODUCT al mover a favoritos si el SKU no corresponde al productId (regresión mismatch)', async () => {
        g6Get.mockResolvedValue({
          product_id: validUuid,
          status: 'ACTIVO',
          tiene_variantes: true,
          variants: [{ sku: 'SKU-DE-OTRO-PRODUCTO', status: 'ACTIVA' }],
        });

        const failure = await service.verifyProductEligibleForWishlist(validUuid, 'ADI-IG7760-42').catch((e) => e);
        expect(failure).toBeInstanceOf(ApiError);
        expect(failure.getStatus()).toBe(409);
        expect(failure.getResponse()).toMatchObject({ code: 'SKU_NOT_BELONG_TO_PRODUCT' });
      });

      it('rechaza con 404 PRODUCT_NOT_AVAILABLE si el productId no es UUID de catálogo', async () => {
        const failure = await service.verifyProductEligibleForWishlist('ADI-IG7760-42', 'ADI-IG7760-42').catch((e) => e);
        expect(failure).toBeInstanceOf(ApiError);
        expect(failure.getStatus()).toBe(404);
        expect(failure.getResponse()).toMatchObject({ code: 'PRODUCT_NOT_AVAILABLE' });
        expect(g6Get).not.toHaveBeenCalled();
      });

      it('rechaza con 404 PRODUCT_NOT_AVAILABLE si G6 devuelve 404 o producto inactivo', async () => {
        g6Get.mockResolvedValueOnce(null);
        await expect(service.verifyProductEligibleForWishlist(validUuid, 'ADI-IG7760-42')).rejects.toMatchObject({
          status: 404,
          response: { code: 'PRODUCT_NOT_AVAILABLE' },
        });

        g6Get.mockResolvedValueOnce({ product_id: validUuid, status: 'INACTIVO' });
        await expect(service.verifyProductEligibleForWishlist(validUuid, 'ADI-IG7760-42')).rejects.toMatchObject({
          status: 404,
          response: { code: 'PRODUCT_NOT_AVAILABLE' },
        });
      });

      it('rechaza con 503 CATALOG_UNAVAILABLE si G6 no responde', async () => {
        g6Get.mockRejectedValue(new Error('timeout'));

        const failure = await service.verifyProductEligibleForWishlist(validUuid, 'ADI-IG7760-42').catch((e) => e);
        expect(failure).toBeInstanceOf(ApiError);
        expect(failure.getStatus()).toBe(503);
        expect(failure.getResponse()).toMatchObject({ code: 'CATALOG_UNAVAILABLE' });
      });

      it('falla cerrado (503) en verifySkuBelongsToProduct y verifyProductEligibleForWishlist si falta status del producto', async () => {
        g6Get.mockResolvedValueOnce({
          product_id: validUuid,
          tiene_variantes: true,
          variants: [{ sku: 'ADI-IG7760-42', status: 'ACTIVA' }],
        });
        await expect(service.verifySkuBelongsToProduct('ADI-IG7760-42', validUuid)).rejects.toMatchObject({
          status: 503,
          response: { code: 'COMMERCE_DATA_UNAVAILABLE' },
        });

        g6Get.mockResolvedValueOnce({
          product_id: validUuid,
          tiene_variantes: false,
          sku_base: 'ADI-SIMPLE-01',
          variants: [],
        });
        await expect(service.verifyProductEligibleForWishlist(validUuid, 'ADI-SIMPLE-01')).rejects.toMatchObject({
          status: 503,
          response: { code: 'CATALOG_UNAVAILABLE' },
        });

        g6Get.mockResolvedValueOnce({
          product_id: validUuid,
          status: 'DESCONOCIDO',
          tiene_variantes: false,
          sku_base: 'ADI-SIMPLE-01',
          variants: [],
        });
        await expect(service.verifySkuBelongsToProduct('ADI-SIMPLE-01', validUuid)).rejects.toMatchObject({
          status: 503,
          response: { code: 'COMMERCE_DATA_UNAVAILABLE' },
        });
      });

      it('falla cerrado (503) si una variante omite status/estado o trae estado inválido/conflictivo', async () => {
        g6Get.mockResolvedValueOnce({
          product_id: validUuid,
          status: 'ACTIVO',
          tiene_variantes: true,
          variants: [{ sku: 'ADI-IG7760-42' }],
        });
        await expect(service.verifySkuBelongsToProduct('ADI-IG7760-42', validUuid)).rejects.toMatchObject({
          status: 503,
          response: { code: 'COMMERCE_DATA_UNAVAILABLE' },
        });

        g6Get.mockResolvedValueOnce({
          product_id: validUuid,
          status: 'ACTIVO',
          tiene_variantes: true,
          variants: [{ sku: 'ADI-IG7760-42' }],
        });
        await expect(service.verifyProductEligibleForWishlist(validUuid, 'ADI-IG7760-42')).rejects.toMatchObject({
          status: 503,
          response: { code: 'CATALOG_UNAVAILABLE' },
        });

        g6Get.mockResolvedValueOnce({
          product_id: validUuid,
          status: 'ACTIVO',
          tiene_variantes: true,
          variants: [{ sku: 'ADI-IG7760-42' }],
        });
        await expect(service.verifyProductEligibleForWishlist(validUuid)).rejects.toMatchObject({
          status: 503,
          response: { code: 'CATALOG_UNAVAILABLE' },
        });

        g6Get.mockResolvedValueOnce({
          product_id: validUuid,
          status: 'ACTIVO',
          tiene_variantes: true,
          variants: [{ sku: 'ADI-IG7760-42', status: 'ACTIVA', estado: 'INACTIVA' }],
        });
        await expect(service.verifySkuBelongsToProduct('ADI-IG7760-42', validUuid)).rejects.toMatchObject({
          status: 503,
          response: { code: 'COMMERCE_DATA_UNAVAILABLE' },
        });

        g6Get.mockResolvedValueOnce({
          product_id: validUuid,
          status: 'ACTIVO',
          tiene_variantes: true,
          variants: [{ sku: 'ADI-IG7760-42', status: 'DESCONOCIDA' }],
        });
        await expect(service.verifyProductEligibleForWishlist(validUuid, 'ADI-IG7760-42')).rejects.toMatchObject({
          status: 503,
          response: { code: 'CATALOG_UNAVAILABLE' },
        });
      });

      it('falla cerrado (503) cuando faltan campos estructurales obligatorios en la respuesta G6', async () => {
        // Sin product_id
        g6Get.mockResolvedValueOnce({
          status: 'ACTIVO',
          tiene_variantes: false,
          sku_base: 'ADI-SIMPLE-01',
          variants: [],
        });
        await expect(service.verifySkuBelongsToProduct('ADI-SIMPLE-01', validUuid)).rejects.toMatchObject({
          status: 503,
          response: { code: 'COMMERCE_DATA_UNAVAILABLE' },
        });

        // Sin tiene_variantes
        g6Get.mockResolvedValueOnce({
          product_id: validUuid,
          status: 'ACTIVO',
          sku_base: 'ADI-SIMPLE-01',
          variants: [],
        });
        await expect(service.verifyProductEligibleForWishlist(validUuid, 'ADI-SIMPLE-01')).rejects.toMatchObject({
          status: 503,
          response: { code: 'CATALOG_UNAVAILABLE' },
        });

        // Producto simple sin sku_base
        g6Get.mockResolvedValueOnce({
          product_id: validUuid,
          status: 'ACTIVO',
          tiene_variantes: false,
          variants: [],
        });
        await expect(service.verifySkuBelongsToProduct('ADI-SIMPLE-01', validUuid)).rejects.toMatchObject({
          status: 503,
          response: { code: 'COMMERCE_DATA_UNAVAILABLE' },
        });

        // Producto con variantes sin arreglo variants válido
        g6Get.mockResolvedValueOnce({
          product_id: validUuid,
          status: 'ACTIVO',
          tiene_variantes: true,
        });
        await expect(service.verifyProductEligibleForWishlist(validUuid, 'ADI-IG7760-42')).rejects.toMatchObject({
          status: 503,
          response: { code: 'CATALOG_UNAVAILABLE' },
        });
      });
    });
  });

  describe('con el catálogo en modo local (solo desarrollo y pruebas)', () => {
    it('no consulta a G6 en quote, disponibilidad ni elegibilidad', async () => {
      await expect(service.quote('SKU-LOCAL')).resolves.toMatchObject({ currency: 'PEN' });
      await expect(service.assertAvailableForCart('SKU-LOCAL')).resolves.toBeUndefined();
      await expect(service.checkAvailability('SKU-LOCAL')).resolves.toBeUndefined();
      await expect(service.verifySkuBelongsToProduct('SKU-LOCAL', 'PRD-LOCAL')).resolves.toBeUndefined();
      await expect(service.verifyProductEligibleForWishlist('PRD-LOCAL', 'SKU-LOCAL')).resolves.toBeUndefined();
      await expect(service.resolveSimpleProductSku('PRD-LOCAL')).rejects.toMatchObject({
        status: 503,
        response: { code: 'COMMERCE_DATA_UNAVAILABLE' },
      });
      expect(mocked.getRealCommerceAdapter).not.toHaveBeenCalled();
      expect(mockedG6Client.createG6Client).not.toHaveBeenCalled();
    });
  });
});
