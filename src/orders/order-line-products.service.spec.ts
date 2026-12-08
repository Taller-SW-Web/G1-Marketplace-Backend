import { createG6Client } from '../catalog/g6-client';
import { OrderLineProductsService } from './order-line-products.service';

jest.mock('../catalog/g6-client', () => ({ createG6Client: jest.fn() }));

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
  const service = new OrderLineProductsService({ checkoutOperation: { findFirst } } as never);

  beforeEach(() => {
    findFirst.mockReset().mockResolvedValue({ preparedLines: [{ sku, productId }] });
    get.mockReset();
    jest.mocked(createG6Client).mockReset().mockReturnValue({ get, mediaHosts: new Set(['images.example']) } as never);
  });

  it('uses the verified checkout SKU and prefers the variant image to the product image', async () => {
    get.mockResolvedValue({ ...catalogProduct, tiene_variantes: true, variants: [{
      variant_id: 'blue-m', sku, identifying_attributes: [{
        caracteristica_id: 'color', nombre: 'Color', valor_id: 'blue', valor: 'Azul',
      }],
      images: ['https://images.example/entrada-blue.jpg'],
    }] });

    expect(await service.enrich(customerId, orderId, [line])).toEqual([{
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
