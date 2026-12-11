import { ConfigService } from '@nestjs/config';
import { MAX_EVIDENCE_BYTES, ReturnsService } from './returns.service';
import { parseCreateReturn } from './returns.controller';
import { CreateReturnInput, ReturnsGateway } from './returns.types';
import { OrdersService } from './../orders.service';

const config = (values: Record<string, string> = { RETURNS_ENABLED: 'true', RETURNS_INTEGRATION_APPROVED: 'true' }) =>
  ({ get: (key: string) => values[key] }) as unknown as ConfigService;

const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('data')]);
const created = { returnId: 'DEV-2026-0001', orderId: 'PED-2026-00109', type: 'CAMBIO', state: 'SOLICITADA', reason: 'OTRO', createdAt: '2026-12-10T10:00:00.000Z' };

function build(overrides: { orders?: Partial<OrdersService>; gateway?: Partial<ReturnsGateway>; cfg?: ConfigService } = {}) {
  const orders = {
    getOrderDetail: jest.fn(async () => ({ orderId: 'PED-2026-00109', state: 'ENTREGADO', history: [{ state: 'ENTREGADO', at: new Date().toISOString() }] })),
    getOrderForReorder: jest.fn(async () => ({ orderId: 'PED-2026-00109', lines: [
      { sku: 'SKU-A', quantity: 2, productId: 'prd-a' }, { sku: 'SKU-B', quantity: 1 }] })),
    ...overrides.orders,
  } as unknown as OrdersService;
  const gateway = {
    create: jest.fn(async () => created), listMine: jest.fn(async () => []), get: jest.fn(),
    uploadEvidence: jest.fn(async () => ({ type: 'IMAGEN', url: 'https://g5.test/e.png' })), ...overrides.gateway,
  } as unknown as ReturnsGateway;
  return { service: new ReturnsService(overrides.cfg ?? config(), orders, gateway), orders, gateway };
}

const input = (patch: Partial<CreateReturnInput> = {}): CreateReturnInput => ({
  type: 'CAMBIO', reason: 'OTRO', items: [{ sku: 'SKU-A', quantity: 1 }], evidence: [], ...patch });

describe('ReturnsService', () => {
  it('is gated off until the integration is approved and never reaches G5', async () => {
    const { service, orders, gateway } = build({ cfg: config({ RETURNS_ENABLED: 'true' }) });
    await expect(service.overview('u1', 'PED-2026-00109', 'tok')).rejects.toMatchObject({ status: 503, response: { code: 'RETURNS_UNAVAILABLE' } });
    await expect(service.create('u1', 'PED-2026-00109', 'tok', input())).rejects.toMatchObject({ status: 503 });
    expect(orders.getOrderDetail).not.toHaveBeenCalled();
    expect(gateway.listMine).not.toHaveBeenCalled();
  });

  describe('eligibility', () => {
    const { service } = build();
    const now = new Date('2026-12-10T12:00:00Z');
    it('requires a delivered order', () => {
      expect(service.eligibility('DESPACHADO', [], now)).toEqual({ eligible: false, reason: 'ORDER_NOT_DELIVERED' });
      expect(service.eligibility('ANULADO', [], now)).toEqual({ eligible: false, reason: 'ORDER_NOT_DELIVERED' });
    });
    it('allows 7 days from the delivery and shows the deadline', () => {
      expect(service.eligibility('ENTREGADO', [{ state: 'ENTREGADO', at: '2026-12-05T12:00:00Z' }], now))
        .toEqual({ eligible: true, deadline: '2026-12-12T12:00:00.000Z' });
    });
    it('closes the window after 7 days', () => {
      expect(service.eligibility('ENTREGADO', [{ state: 'ENTREGADO', at: '2026-12-01T12:00:00Z' }], now))
        .toEqual({ eligible: false, reason: 'RETURN_WINDOW_EXPIRED', deadline: '2026-12-08T12:00:00.000Z' });
    });
    it('leaves the decision to Postventa when the delivery date is unknown', () => {
      expect(service.eligibility('ENTREGADO', undefined, now)).toEqual({ eligible: true });
    });
  });

  it('shows only the returns of the requested order', async () => {
    const { service } = build({ gateway: { listMine: jest.fn(async () => [created, { ...created, returnId: 'DEV-2026-0002', orderId: 'PED-2026-00200' }]) } as never });
    const result = await service.overview('u1', 'PED-2026-00109', 'tok');
    expect(result.eligibility.eligible).toBe(true);
    expect(result.returns.map((item) => item.returnId)).toEqual(['DEV-2026-0001']);
  });

  it('resolves the product id from the order line and sends units, never trusting the client', async () => {
    const { service, gateway } = build();
    await service.create('u1', 'PED-2026-00109', 'tok', input({ description: 'Talla', items: [{ sku: 'SKU-A', quantity: 2 }] }), 'req-1');
    expect(gateway.create).toHaveBeenCalledWith({ pedidoId: 'PED-2026-00109', tipo: 'CAMBIO', motivo: 'OTRO', descripcion: 'Talla',
      items: [{ productoId: 'prd-a', cantidad: 2 }] }, 'tok', 'req-1');
  });

  it('rejects unknown SKUs, excess units and lines Ventas did not identify', async () => {
    const { service, gateway } = build();
    await expect(service.create('u1', 'PED-2026-00109', 'tok', input({ items: [{ sku: 'SKU-X', quantity: 1 }] })))
      .rejects.toMatchObject({ status: 400, response: { code: 'INVALID_RETURN_ITEMS' } });
    await expect(service.create('u1', 'PED-2026-00109', 'tok', input({ items: [{ sku: 'SKU-A', quantity: 3 }] })))
      .rejects.toMatchObject({ status: 400, response: { code: 'INVALID_RETURN_ITEMS' } });
    await expect(service.create('u1', 'PED-2026-00109', 'tok', input({ items: [{ sku: 'SKU-B', quantity: 1 }] })))
      .rejects.toMatchObject({ status: 422, response: { code: 'RETURN_PRODUCT_UNRESOLVED' } });
    expect(gateway.create).not.toHaveBeenCalled();
  });

  it('requires evidence for defective, damaged and wrong products before calling anyone', async () => {
    const { service, orders, gateway } = build();
    for (const reason of ['PRODUCTO_DEFECTUOSO', 'PRODUCTO_DANADO', 'PRODUCTO_INCORRECTO'] as const) {
      await expect(service.create('u1', 'PED-2026-00109', 'tok', input({ reason })))
        .rejects.toMatchObject({ status: 400, response: { code: 'EVIDENCE_REQUIRED' } });
    }
    expect(orders.getOrderForReorder).not.toHaveBeenCalled();
    await service.create('u1', 'PED-2026-00109', 'tok', input({ reason: 'PRODUCTO_DANADO', evidence: [{ type: 'IMAGEN', url: 'https://g5.test/e.png' }] }));
    expect(gateway.create).toHaveBeenCalledWith(expect.objectContaining({ evidencias: [{ tipo: 'IMAGEN', url: 'https://g5.test/e.png' }] }), 'tok', expect.any(String));
  });

  it('does not leak another buyer order: a Sales denial stops the request', async () => {
    const { service, gateway } = build({ orders: { getOrderForReorder: jest.fn(async () => { throw Object.assign(new Error('forbidden'), { status: 403 }); }) } as never });
    await expect(service.create('u2', 'PED-2026-00109', 'tok', input())).rejects.toThrow('forbidden');
    expect(gateway.create).not.toHaveBeenCalled();
  });

  it('only reads a return that belongs to the order in the URL', async () => {
    const detail = { ...created, items: [], evidenceCount: 0, history: [] };
    const { service } = build({ gateway: { get: jest.fn(async () => detail) } as never });
    await expect(service.detail('PED-2026-00109', 'DEV-2026-0001', 'tok')).resolves.toBe(detail);
    await expect(service.detail('PED-2026-00300', 'DEV-2026-0001', 'tok')).rejects.toMatchObject({ status: 404, response: { code: 'RETURN_NOT_FOUND' } });
  });

  describe('evidence upload', () => {
    const file = (patch: Partial<{ buffer: Buffer; mimetype: string; originalname: string; size: number }> = {}) =>
      ({ buffer: png, mimetype: 'image/png', originalname: 'ana-perez-dni.png', size: png.length, ...patch });
    it('forwards a valid file with a neutral name (no personal data in the file name)', async () => {
      const { service, gateway } = build();
      await service.uploadEvidence(file(), 'tok', 'req-1');
      expect(gateway.uploadEvidence).toHaveBeenCalledWith({ buffer: png, mimeType: 'image/png', fileName: 'evidencia.png' }, 'tok', 'req-1');
    });
    it.each([
      ['missing file', undefined],
      ['unsupported type', file({ mimetype: 'text/html', buffer: Buffer.from('<script>') })],
      ['declared PNG with other content', file({ buffer: Buffer.from('<html>not a png</html>') })],
      ['too large', file({ size: MAX_EVIDENCE_BYTES + 1 })],
    ])('rejects %s', async (_name, value) => {
      const { service, gateway } = build();
      await expect(service.uploadEvidence(value, 'tok')).rejects.toMatchObject({ status: 400, response: { code: 'EVIDENCE_FILE_INVALID' } });
      expect(gateway.uploadEvidence).not.toHaveBeenCalled();
    });
  });
});

describe('parseCreateReturn', () => {
  const valid = { type: 'DEVOLUCION_DINERO', reason: 'PRODUCTO_DANADO', description: ' Llegó roto ', items: [{ sku: 'SKU-A', quantity: 1 }],
    evidence: [{ type: 'IMAGEN', url: 'https://g5.test/e.png' }] };
  it('accepts a valid body and trims the description', () => {
    expect(parseCreateReturn(valid)).toEqual({ ...valid, description: 'Llegó roto' });
    expect(parseCreateReturn({ type: 'CAMBIO', reason: 'OTRO', items: [{ sku: 'S', quantity: 1 }] }).evidence).toEqual([]);
  });
  it.each([
    ['not an object', null], ['array body', []], ['unknown field', { ...valid, clienteId: 'x' }],
    ['unknown type', { ...valid, type: 'REEMBOLSO' }], ['unknown reason', { ...valid, reason: 'NO_ME_GUSTO' }],
    ['no items', { ...valid, items: [] }], ['zero quantity', { ...valid, items: [{ sku: 'A', quantity: 0 }] }],
    ['fractional quantity', { ...valid, items: [{ sku: 'A', quantity: 1.5 }] }],
    ['too many units', { ...valid, items: [{ sku: 'A', quantity: 100 }] }],
    ['duplicate sku', { ...valid, items: [{ sku: 'A', quantity: 1 }, { sku: 'A', quantity: 1 }] }],
    ['productId smuggled in item', { ...valid, items: [{ sku: 'A', quantity: 1, productId: 'p' }] }],
    ['bad sku characters', { ...valid, items: [{ sku: 'A B/../', quantity: 1 }] }],
    ['description too long', { ...valid, description: 'x'.repeat(2001) }],
    ['evidence not a url', { ...valid, evidence: [{ type: 'IMAGEN', url: 'no es url' }] }],
    ['evidence bad type', { ...valid, evidence: [{ type: 'VIDEO', url: 'https://g5.test/e.mp4' }] }],
    ['too many evidences', { ...valid, evidence: Array.from({ length: 6 }, () => ({ type: 'IMAGEN', url: 'https://g5.test/e.png' })) }],
  ])('rejects %s', (_name, body) => {
    expect(() => parseCreateReturn(body)).toThrow();
  });
});
