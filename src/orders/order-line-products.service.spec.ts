import { createG6Client } from '../catalog/g6-client';
import { OrderLineProductsService } from './order-line-products.service';

jest.mock('../catalog/g6-client', () => ({
  ...jest.requireActual('../catalog/g6-client'),
  createG6Client: jest.fn(),
}));

describe('OrderLineProductsService', () => {
  const customerId = '11111111-1111-4111-8111-111111111111';
  const orderId = 'PED-2026-00126';
  const productId = '32a4172c-81b2-b643-1d0f-ae66f627f2ef';
  const sku = 'ADI-ENT22-AZU-M';
  const line = { sku, quantity: 1 };
  const catalogProduct = {
    product_id: productId, slug: 'ent22-inka-athletics', name: 'adidas Entrada 22',
    marca: { marca_id: 'adi', name: 'adidas' }, marca_id: 'adi',
    images: ['https://images.example/entrada.jpg'],
  };
  const findFirst = jest.fn();
  const get = jest.fn();
  let service: OrderLineProductsService;

  beforeEach(() => {
    findFirst.mockReset().mockResolvedValue({ preparedLines: [{ sku, productId }] });
    get.mockReset();
    jest.mocked(createG6Client).mockReset().mockReturnValue({ get, mediaHosts: new Set(['images.example']) } as never);
    service = new OrderLineProductsService({ checkoutOperation: { findFirst } } as never);
  });

  it('uses the exact variant image even when variants omit identifying attributes', async () => {
    get.mockResolvedValue({ ...catalogProduct, tiene_variantes: true, variants: [
      { variant_id: 'blue-l', sku: 'ADI-ENT22-AZU-L', images: ['https://images.example/other.jpg'] },
      { variant_id: 'blue-m', sku, images: ['https://images.example/entrada-blue.jpg'] },
    ] });

    const salesProductId = 'c445b7dc-0088-487b-98fd-c3ed8c7fac30';
    expect(await service.enrich(customerId, orderId, [{ ...line, productId: salesProductId }])).toEqual([{
      ...line,
      product: {
        productId, slug: 'ent22-inka-athletics', name: 'adidas Entrada 22',
        image: { url: 'https://images.example/entrada-blue.jpg', alt: 'adidas Entrada 22' },
      },
    }]);
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { customerId, externalOrderId: orderId, state: 'SUCCEEDED' },
      select: { preparedLines: true },
    }));
    expect(get).toHaveBeenCalledWith(`/api/v1/productos/${productId}?canal=MARKETPLACE`, undefined, expect.anything());
  });

  it.each([
    ['has no checkout record', () => findFirst.mockResolvedValueOnce(null)],
    ['cannot read the checkout record', () => findFirst.mockRejectedValueOnce(new Error('Checkout unavailable'))],
  ] as const)('uses the G5 product ID when the BFF %s', async (_case, mockCheckout) => {
    mockCheckout();
    get.mockResolvedValue({ ...catalogProduct, tiene_variantes: true, variants: [
      { variant_id: 'blue-m', sku, images: ['https://images.example/entrada-blue.jpg'] },
    ] });

    const otherLine = { sku: 'ADI-ENT22-AZU-L', quantity: 2 };
    const result = await service.enrich(customerId, orderId, [
      { ...line, productId },
      { ...otherLine, productId },
    ]);

    expect(result).toEqual([{
      ...line,
      product: {
        productId, slug: 'ent22-inka-athletics', name: 'adidas Entrada 22',
        image: { url: 'https://images.example/entrada-blue.jpg', alt: 'adidas Entrada 22' },
      },
    }, otherLine]);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('uses a verified G5 product ID once per page and ignores mismatched or invalid identifiers', async () => {
    const other = { sku: 'OTHER-SKU', quantity: 2 };
    get.mockResolvedValue({ ...catalogProduct, tiene_variantes: false, sku_base: sku, variants: [] });
    const result = await service.enrichByProductId([
      { line, productId },
      { line: { ...line, quantity: 2 }, productId },
      { line: other, productId },
      { line, productId: 'invalid-id' },
    ]);
    expect(result[0].product?.image?.url).toBe('https://images.example/entrada.jpg');
    expect(result[1].product?.name).toBe('adidas Entrada 22');
    expect(result[2]).toEqual(other);
    expect(result[3]).toEqual(line);
    expect(findFirst).not.toHaveBeenCalled();
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('uses the parent image when the selected variant has no allowed image', async () => {
    get.mockResolvedValue({ ...catalogProduct, tiene_variantes: true, variants: [
      { variant_id: 'blue-m', sku, images: ['https://images.example.evil/entrada-blue.jpg'] },
    ] });
    const [resolved] = await service.enrich(customerId, orderId, [line]);
    expect(resolved.product?.image?.url).toBe('https://images.example/entrada.jpg');
  });

  it('shares one G6 client across concurrent and later order reads', async () => {
    get.mockResolvedValue({ ...catalogProduct, tiene_variantes: false, sku_base: sku, variants: [] });
    await Promise.all([
      service.enrich(customerId, orderId, [line]),
      service.enrich(customerId, 'PED-2026-00113', [line]),
    ]);
    await service.enrich(customerId, 'PED-2026-00112', [line]);

    expect(createG6Client).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledTimes(3);
  });

  it('uses the main image for a simple product and ignores a different SKU', async () => {
    const other = { sku: 'OTHER-SKU', quantity: 2 };
    findFirst.mockResolvedValue({ preparedLines: [{ sku, productId }, { sku: other.sku, productId }] });
    get.mockResolvedValue({ ...catalogProduct, tiene_variantes: false, sku_base: sku, variants: [] });

    const [resolved, unresolved] = await service.enrich(customerId, orderId, [line, other]);
    expect(resolved.product?.image?.url).toBe('https://images.example/entrada.jpg');
    expect(unresolved).toEqual(other);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('keeps the historical line when the checkout has no product ID or G6 is unavailable', async () => {
    findFirst.mockResolvedValueOnce({ preparedLines: [line] });
    expect(await service.enrich(customerId, orderId, [line])).toEqual([line]);
    expect(createG6Client).not.toHaveBeenCalled();

    get.mockRejectedValue(new Error('Catalog unavailable'));
    expect(await service.enrich(customerId, orderId, [line])).toEqual([line]);
  });
});
