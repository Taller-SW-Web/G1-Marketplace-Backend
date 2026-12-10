import { of } from 'rxjs';
import { G5OrdersProvider } from './g5-orders.provider';

describe('G5OrdersProvider reorder detail read', () => {
  it('maps authorized order lines and valid purchase prices without contact data', async () => {
    const get = jest.fn().mockReturnValue(of({ status: 200, data: {
      pedidoId: 'PED-2026-00981', estado: 'PAGADO', fechaCreacion: '2026-11-01T10:00:00Z',
      pago: { total: 99, moneda: 'PEN' },
      items: [
        { sku: 'SKU-A', descripcion: null, cantidad: 2, precioUnitario: 20, productoId: '12345678-1234-1234-1234-123456789abc' },
        { sku: 'SKU-B', cantidad: 1, precioUnitario: 999 },
        { sku: 'SKU-C', cantidad: 1 },
        { sku: 'SKU-D', cantidad: 1, precioUnitario: -1, productoId: 'not-a-product-id' },
      ],
      contacto: { email: 'never-return-this@example.test' },
    } }));
    const http = { get };
    const config = { get: jest.fn((name: string) => ({
      VENTAS_BASE_URL: 'https://ventas.example.test',
      NODE_ENV: 'test',
      G5_SALES_INTEGRATION_APPROVED: 'true',
      AUTH_ENABLED: 'true',
      USE_MOCKS: false,
      HTTP_TIMEOUT_MS: 3000,
    } as Record<string, unknown>)[name]) };
    const provider = new G5OrdersProvider(http as never, config as never);
    const result = await provider.getForReorder('PED-2026-00981', 'synthetic-token');
    expect(result.lines).toEqual([
      { sku: 'SKU-A', quantity: 2, productId: '12345678-1234-1234-1234-123456789abc', purchaseUnitPrice: { amount: 20, currency: 'PEN' } },
      { sku: 'SKU-B', quantity: 1, purchaseUnitPrice: { amount: 999, currency: 'PEN' } },
      { sku: 'SKU-C', quantity: 1 },
      { sku: 'SKU-D', quantity: 1 },
    ]);
    expect(result).not.toHaveProperty('contacto');
    expect(JSON.stringify(result)).not.toContain('never-return-this');
    expect(get).toHaveBeenCalledWith('https://ventas.example.test/api/v1/pedidos/PED-2026-00981', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer synthetic-token' }),
      maxRedirects: 0,
      proxy: false,
    }));
  });

  it('rejects an empty historical item list as unavailable upstream data', async () => {
    const get = jest.fn().mockReturnValue(of({ status: 200, data: {
      pedidoId: 'PED-2026-00981', estado: 'PAGADO', fechaCreacion: '2026-11-01T10:00:00Z',
      pago: { total: 99, moneda: 'PEN' }, items: [],
    } }));
    const config = { get: jest.fn((name: string) => ({
      VENTAS_BASE_URL: 'https://ventas.example.test',
      NODE_ENV: 'test',
      G5_SALES_INTEGRATION_APPROVED: 'true',
      AUTH_ENABLED: 'true',
      USE_MOCKS: false,
      HTTP_TIMEOUT_MS: 3000,
    } as Record<string, unknown>)[name]) };
    const provider = new G5OrdersProvider({ get } as never, config as never);

    await expect(provider.getForReorder('PED-2026-00981', 'synthetic-token')).rejects.toMatchObject({ status: 503 });
  });
});
