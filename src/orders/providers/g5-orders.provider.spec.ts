import { HttpService as NestHttpService } from '@nestjs/axios';
import { ForbiddenException, HttpException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { of, throwError } from 'rxjs';
import { G5OrdersProvider } from './g5-orders.provider';

describe('G5OrdersProvider', () => {
  const values: Record<string, unknown> = {
    VENTAS_BASE_URL: 'https://ventas.example.test',
    G5_SALES_INTEGRATION_APPROVED: 'true',
    AUTH_ENABLED: 'true',
    USE_MOCKS: false,
    NODE_ENV: 'production',
    HTTP_TIMEOUT_MS: 1500,
  };
  let http: { get: jest.Mock };
  let provider: G5OrdersProvider;

  beforeEach(() => {
    http = { get: jest.fn() };
    const config = { get: (name: string, fallback?: unknown) => values[name] ?? fallback };
    provider = new G5OrdersProvider(http as unknown as NestHttpService, config as ConfigService);
  });

  it('keeps the purchased unit price from G5, including zero, and omits invalid prices', async () => {
    http.get.mockReturnValue(of({ status: 200, data: {
      pedidoId: 'PED-2026-00126', estado: 'PAGADO', fechaCreacion: '2026-12-07T15:00:00Z',
      pago: { total: 87.9, moneda: 'PEN' },
      items: [
        { sku: 'POLO-AZUL', cantidad: 1, precioUnitario: 79.9 },
        { sku: 'BONO', cantidad: 1, precioUnitario: 0 },
        { sku: 'ANTERIOR', cantidad: 1 },
        { sku: 'INVALIDO', cantidad: 1, precioUnitario: -1 },
      ],
    } }));
    const order = await provider.getForReorder('PED-2026-00126', 'user-token-A');
    expect(order.lines).toEqual([
      { sku: 'POLO-AZUL', quantity: 1, purchaseUnitPrice: { amount: 79.9, currency: 'PEN' } },
      { sku: 'BONO', quantity: 1, purchaseUnitPrice: { amount: 0, currency: 'PEN' } },
      { sku: 'ANTERIOR', quantity: 1 },
      { sku: 'INVALIDO', quantity: 1 },
    ]);
    expect(order.total).toEqual({ amount: 87.9, currency: 'PEN' });
  });

  it('forwards the authenticated user token, translates page 0 to G5 page 1, and maps the response', async () => {
    http.get.mockReturnValue(of({ status: 200, data: {
      items: [{ pedidoId: 'PED-2026-00001', estado: 'CREADO', total: 49.9, moneda: 'PEN', fechaCreacion: '2026-11-24T15:00:00Z' }],
      total: 21, page: 1, pageSize: 10,
    } }));
    const result = await provider.listForCustomer('customer-a', { page: 0, pageSize: 10 }, 'user-token-A');
    expect(http.get).toHaveBeenCalledWith('https://ventas.example.test/api/v1/pedidos/me', expect.objectContaining({
      params: { page: 1, pageSize: 10 },
      headers: expect.objectContaining({ Authorization: 'Bearer user-token-A' }),
      timeout: 1500,
      maxRedirects: 0,
    }));
    expect(result).toEqual({
      data: [{ orderId: 'PED-2026-00001', state: 'CREADO', total: { amount: 49.9, currency: 'PEN' }, createdAt: '2026-11-24T15:00:00Z' }],
      page: { number: 0, size: 10, totalElements: 21, totalPages: 3 },
    });
  });

  it('requests one result per page and projects 10 plus 4 authorized orders with historical lines', async () => {
    const items = Array.from({ length: 14 }, (_, index) => ({
      pedidoId: 'PED-A-' + (index + 1), estado: 'PAGADO', total: 89.9, moneda: 'PEN',
      fechaCreacion: '2026-12-08T03:56:39Z', nombreCliente: 'private buyer',
      items: [{ productoId: '32a4172c-81b2-b643-1d0f-ae66f627f2ef', sku: 'ADI-ENT22-AZU-M',
        descripcion: null, cantidad: 1, precioUnitario: 79.9, internal: 'private value' }],
    }));
    const product = { productId: items[0].items[0].productoId, name: 'adidas Entrada 22', slug: 'entrada-22' };
    const enrichByProductId = jest.fn(async (entries: Array<{ line: Record<string, unknown> }>) =>
      entries.map(({ line }) => ({ ...line, product })),
    );
    const config = { get: (name: string, fallback?: unknown) => values[name] ?? fallback };
    provider = new G5OrdersProvider(http as unknown as NestHttpService, config as ConfigService, { enrichByProductId } as never);
    http.get.mockReturnValueOnce(of({ status: 200, data: { items: items.slice(0, 10), total: 14, page: 1, pageSize: 10 } }))
      .mockReturnValueOnce(of({ status: 200, data: { items: items.slice(10), total: 14, page: 2, pageSize: 10 } }));
    const query = { includeLines: true, pageSize: 10, state: 'PAGADO' as const, from: '2026-12-01', to: '2026-12-08' };

    const first = await provider.listForCustomer('buyer-a', { ...query, page: 0 }, 'token-buyer-a');
    const second = await provider.listForCustomer('buyer-a', { ...query, page: 1 }, 'token-buyer-a');
    expect(first.data).toHaveLength(10);
    expect(second.data.map(({ orderId }) => orderId)).toEqual(['PED-A-11', 'PED-A-12', 'PED-A-13', 'PED-A-14']);
    expect(second.page).toEqual({ number: 1, size: 10, totalElements: 14, totalPages: 2 });
    expect(first.data[0].lines).toEqual([{ sku: 'ADI-ENT22-AZU-M', quantity: 1, purchaseUnitPrice: { amount: 79.9, currency: 'PEN' }, product }]);
    expect(JSON.stringify(first)).not.toContain('private');
    expect(enrichByProductId).toHaveBeenNthCalledWith(1, expect.arrayContaining([expect.objectContaining({ productId: product.productId })]));
    expect(enrichByProductId).toHaveBeenCalledTimes(2);
    expect(http.get).toHaveBeenCalledTimes(2);
    for (const page of [1, 2]) {
      expect(http.get).toHaveBeenNthCalledWith(page, 'https://ventas.example.test/api/v1/pedidos/me', expect.objectContaining({
        params: { page, pageSize: 10, incluirItems: true, estado: 'PAGADO', desde: '2026-12-01', hasta: '2026-12-08' },
        headers: expect.objectContaining({ Authorization: 'Bearer token-buyer-a' }),
      }));
    }
  });

  it('distinguishes missing lines from an empty order and omits lines for legacy consumers', async () => {
    const order = { pedidoId: 'PED-MOCK-A', estado: 'PAGADO', total: 12, moneda: 'PEN', fechaCreacion: '2026-12-08T03:56:39Z' };
    http.get.mockReturnValue(of({ status: 200, data: {
      items: [order, { ...order, pedidoId: 'PED-MOCK-B', items: [] }, { ...order, pedidoId: 'PED-MOCK-C', items: [{ sku: 'BAD' }] }],
      total: 3, page: 1, pageSize: 10,
    } }));
    const expanded = await provider.listForCustomer('buyer-a', { page: 0, pageSize: 10, includeLines: true }, 'token-buyer-a');
    expect(expanded.data.map(({ lines }) => lines)).toEqual([undefined, [], undefined]);
    const legacy = await provider.listForCustomer('buyer-a', { page: 0, pageSize: 10 }, 'token-buyer-a');
    expect(legacy.data.every(order => !('lines' in order))).toBe(true);
    expect(http.get.mock.calls[1][1].params).toEqual({ page: 1, pageSize: 10 });
  });

  it('passes status and inclusive Peru date filters to G5', async () => {
    http.get.mockReturnValue(of({ status: 200, data: { items: [], total: 0, page: 2, pageSize: 5 } }));
    await provider.listForCustomer('customer-a', {
      page: 1, pageSize: 5, state: 'PAGADO', from: '2026-11-01', to: '2026-11-26',
    }, 'user-token-A');
    expect(http.get).toHaveBeenCalledWith('https://ventas.example.test/api/v1/pedidos/me', expect.objectContaining({
      params: { page: 2, pageSize: 5, estado: 'PAGADO', desde: '2026-11-01', hasta: '2026-11-26' },
    }));
  });

  it('does not reuse one customer history response for another caller token', async () => {
    http.get
      .mockReturnValueOnce(of({ status: 200, data: {
        items: [{ pedidoId: 'PED-SYN-A', estado: 'PAGADO', total: 1, moneda: 'PEN', fechaCreacion: '2026-11-30T12:00:00Z' }],
        total: 1, page: 1, pageSize: 10,
      } }))
      .mockReturnValueOnce(of({ status: 200, data: {
        items: [{ pedidoId: 'PED-SYN-B', estado: 'PAGADO', total: 2, moneda: 'PEN', fechaCreacion: '2026-11-30T12:00:00Z' }],
        total: 1, page: 1, pageSize: 10,
      } }));

    const historyA = await provider.listForCustomer('ignored-customer-A', { page: 0, pageSize: 10 }, 'synthetic-token-A');
    const historyB = await provider.listForCustomer('ignored-customer-B', { page: 0, pageSize: 10 }, 'synthetic-token-B');

    expect(historyA.data.map((order) => order.orderId)).toEqual(['PED-SYN-A']);
    expect(historyB.data.map((order) => order.orderId)).toEqual(['PED-SYN-B']);
    expect(http.get).toHaveBeenCalledTimes(2);
    expect(http.get).toHaveBeenNthCalledWith(1, 'https://ventas.example.test/api/v1/pedidos/me', expect.objectContaining({
      params: { page: 1, pageSize: 10 },
      headers: expect.objectContaining({ Authorization: 'Bearer synthetic-token-A' }),
    }));
    expect(http.get).toHaveBeenNthCalledWith(2, 'https://ventas.example.test/api/v1/pedidos/me', expect.objectContaining({
      params: { page: 1, pageSize: 10 },
      headers: expect.objectContaining({ Authorization: 'Bearer synthetic-token-B' }),
    }));
    expect(JSON.stringify(http.get.mock.calls)).not.toContain('ignored-customer');
  });

  it('maps a known filter error without exposing the provider response', async () => {
    const error = { response: { status: 400, data: { codigo: 'RANGO_FECHAS_INVALIDO', internal: 'private' } } };
    http.get.mockReturnValue(throwError(() => error));
    await expect(provider.listForCustomer('customer-a', { page: 0, pageSize: 10 }, 'user-token-A'))
      .rejects.toMatchObject({ status: 400, response: { code: 'RANGO_FECHAS_INVALIDO' } });
  });

  it('does not expose another user credential or provider error details on denial', async () => {
    const failure = Object.assign(new Error('provider denied'), { response: { status: 403, data: { token: 'secret' } } });
    http.get.mockReturnValue(throwError(() => failure));
    try {
      await provider.listForCustomer('customer-b', { page: 1, pageSize: 10 }, 'user-token-B');
      throw new Error('Expected G5 authorization failure');
    } catch (error) {
      expect(error).toBeInstanceOf(ForbiddenException);
      expect((error as ForbiddenException).getResponse()).toEqual({ error: { code: 'ORDERS_ACCESS_DENIED' } });
      expect(JSON.stringify((error as ForbiddenException).getResponse())).not.toContain('secret');
    }
  });

  it('uses the authenticated customer token for detail and preserves G5 owner-isolation 403', async () => {
    const failure = Object.assign(new Error('provider denied'), { response: { status: 403, data: { token: 'secret' } } });
    http.get.mockReturnValue(throwError(() => failure));
    await expect(provider.getForCustomer('PED-2026-00001', 'user-token-B', 'customer-b'))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(http.get).toHaveBeenCalledWith('https://ventas.example.test/api/v1/pedidos/PED-2026-00001', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer user-token-B' }),
      maxRedirects: 0,
    }));
  });

  it('maps the order detail without exposing the provider PII snapshot', async () => {
    http.get.mockReturnValue(of({ status: 200, data: {
      pedidoId: 'PED-2026-00001', estado: 'PAGADO', fechaCreacion: '2026-11-24T15:00:00Z',
      contacto: {
        nombreCompleto: 'Synthetic Buyer',
        numeroDocumento: 'DOC-FIXTURE-001',
        correo: 'buyer-complete@example.test',
      },
      pago: { total: 129.9, moneda: 'PEN', tarjeta: { numero: 'CARD-FIXTURE-001' } },
    } }));
    const result = await provider.getForCustomer('PED-2026-00001', 'user-token-A', 'customer-a');
    expect(result).toEqual({
      orderId: 'PED-2026-00001', state: 'PAGADO', total: { amount: 129.9, currency: 'PEN' },
      createdAt: '2026-11-24T15:00:00Z',
    });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('DOC-FIXTURE-001');
    expect(serialized).not.toContain('buyer-complete@example.test');
    expect(serialized).not.toContain('CARD-FIXTURE-001');
  });

  it('masks only the buyer contact for the tracking projection', async () => {
    http.get.mockReturnValue(of({ status: 200, data: {
      pedidoId: 'PED-2026-00001', estado: 'DESPACHADO', fechaCreacion: '2026-11-24T15:00:00Z',
      pago: { total: 91.9, moneda: 'PEN' },
      contacto: { email: 'cliente@correo.com', telefono: '+51 912 345 888', numeroDocumento: 'DOC-1' },
    } }));
    const lookup = (tracking?: boolean) => provider.getForCustomer('PED-2026-00001', 'user-token-A', 'customer-a', tracking);
    await expect(lookup()).resolves.not.toHaveProperty('maskedContact');

    const tracking = await lookup(true);
    expect(tracking.maskedContact).toEqual({ email: 'c***@correo.com', phone: '*** *** 888' });
    expect(JSON.stringify(tracking)).not.toMatch(/cliente@correo.com|912 345 888|DOC-1/);
  });

  it('projects only the buyer-facing delivery and dated order history', async () => {
    http.get.mockReturnValue(of({ status: 200, data: {
      pedidoId: 'PED-2026-00001', estado: 'DESPACHADO', fechaCreacion: '2026-11-24T15:00:00Z',
      envio: { direccion: 'Avenida de prueba 123', distrito: 'Chorrillos', provincia: 'Lima', departamento: 'Lima', referencia: 'private reference' },
      historialEstados: [
        { estado: 'DESPACHADO', fecha: '2026-11-25T11:00:00Z', actor: 'private actor' },
        { estado: 'PAGADO', fecha: '2026-11-24T15:15:00Z', motivo: 'private reason' },
        { estado: 'ENTREGADO', fecha: 'not a date' },
      ],
      pago: { total: 91.9, moneda: 'PEN', subtotal: 89.9, descuentoCupon: 10, costoEnvio: 12 },
    } }));
    const order = await provider.getForCustomer('PED-2026-00001', 'user-token-A', 'customer-a');
    expect(JSON.parse(JSON.stringify(order))).toMatchObject({
      payment: { subtotal: 89.9, discount: 10, shipping: 12 },
      history: [
        { state: 'PAGADO', at: '2026-11-24T15:15:00.000Z' },
        { state: 'DESPACHADO', at: '2026-11-25T11:00:00.000Z' },
      ],
    });
    expect(order.delivery).toEqual({
      address: 'Avenida de prueba 123', district: 'Chorrillos', province: 'Lima', department: 'Lima',
    });
    expect(JSON.stringify(order)).not.toContain('private');
  });

  it('waits for Retry-After before retrying a rate-limited customer read', async () => {
    const limited = Object.assign(new Error('rate limited'), { response: {
      status: 429, headers: { 'retry-after': '0' }, data: {},
    } });
    http.get.mockReturnValueOnce(throwError(() => limited)).mockReturnValueOnce(of({ status: 200, data: {
      items: [], total: 0, page: 1, pageSize: 10,
    } }));
    await expect(provider.listForCustomer('customer-a', { page: 0, pageSize: 10 }, 'user-token-A'))
      .resolves.toMatchObject({ data: [], page: { totalElements: 0 } });
    expect(http.get).toHaveBeenCalledTimes(2);
  });

  it('returns retry guidance when Retry-After exceeds the one-minute polling budget', async () => {
    const limited = Object.assign(new Error('rate limited'), { response: {
      status: 429, headers: { 'retry-after': '120' }, data: {},
    } });
    http.get.mockReturnValue(throwError(() => limited));
    await expect(provider.getForCustomer('PED-2026-00001', 'user-token-A', 'customer-a'))
      .rejects.toMatchObject({ constructor: HttpException, status: 429 });
    expect(http.get).toHaveBeenCalledTimes(1);
  });

  it('logs G5 200 separately from local response-validation failures for list and detail', async () => {
    const original = process.env.QA_DIAGNOSTIC_LOGS_ENABLED;
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    process.env.QA_DIAGNOSTIC_LOGS_ENABLED = 'true';
    try {
      http.get.mockReturnValueOnce(of({ status: 200, data: { items: [], total: -1, page: 1, pageSize: 10 } }));
      await expect(provider.listForCustomer('customer-a', { page: 0, pageSize: 10 }, 'user-token-A'))
        .rejects.toMatchObject({ status: 503 });

      http.get.mockReturnValueOnce(of({ status: 200, data: { pedidoId: 'PED-2026-00001' } }));
      await expect(provider.getForCustomer('PED-2026-00001', 'user-token-A', 'customer-a'))
        .rejects.toMatchObject({ status: 503 });

      const events = log.mock.calls.map(([message]) => JSON.parse(String(message)));
      expect(events).toEqual(expect.arrayContaining([
        expect.objectContaining({ operation: 'orders_list', outcome: 'invalid_response', httpStatus: 200 }),
        expect.objectContaining({ operation: 'order_detail', outcome: 'invalid_response', httpStatus: 200 }),
      ]));
    } finally {
      log.mockRestore();
      if (original === undefined) delete process.env.QA_DIAGNOSTIC_LOGS_ENABLED;
      else process.env.QA_DIAGNOSTIC_LOGS_ENABLED = original;
    }
  });

  it('fails closed without explicit integration approval or the user token', async () => {
    const noToken = provider.listForCustomer('customer-a', { page: 0, pageSize: 10 });
    await expect(noToken).rejects.toMatchObject({ status: 503 });
    expect(http.get).not.toHaveBeenCalled();
  });
});
