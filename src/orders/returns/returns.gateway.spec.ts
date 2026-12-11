import { ConfigService } from '@nestjs/config';
import { PostventaReturnsGateway } from './returns.gateway';
import { PostventaReturnRequest } from './returns.types';

function makeConfig(overrides: Record<string, string | number | undefined> = {}) {
  const values: Record<string, string | number | undefined> = {
    RETURNS_POSTVENTA_BASE_URL: 'https://postventa.example.test', NODE_ENV: 'production', ...overrides,
  };
  return { get: <T = unknown>(key: string, fallback?: T) => (key in values ? (values[key] as T) : fallback) } as unknown as ConfigService;
}

const payload: PostventaReturnRequest = {
  pedidoId: 'PED-2026-00109', tipo: 'DEVOLUCION_DINERO', motivo: 'PRODUCTO_DANADO',
  items: [{ productoId: 'prd-1', cantidad: 1 }], evidencias: [{ tipo: 'IMAGEN', url: 'https://postventa.example.test/e.png' }],
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const summary = { devolucionId: 'DEV-2026-0001', pedidoId: 'PED-2026-00109', tipo: 'DEVOLUCION_DINERO', estado: 'SOLICITADA',
  motivo: 'PRODUCTO_DANADO', fechaRegistro: '2026-12-10T10:00:00Z' };

describe('PostventaReturnsGateway', () => {
  const originalFetch = global.fetch;
  afterEach(() => { global.fetch = originalFetch; jest.restoreAllMocks(); });

  it('rejects insecure or malformed configuration without calling Postventa', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
    for (const bad of [{ RETURNS_POSTVENTA_BASE_URL: '' }, { RETURNS_POSTVENTA_BASE_URL: 'http://postventa.example.test' },
      { RETURNS_POSTVENTA_BASE_URL: 'https://postventa.example.test/x' }, { RETURNS_TIMEOUT_MS: 10 }]) {
      await expect(new PostventaReturnsGateway(makeConfig(bad)).listMine('tok', 'c1'))
        .rejects.toMatchObject({ status: 503, response: { code: 'RETURNS_UNAVAILABLE' } });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('falls back to the CSAT Postventa origin when no dedicated one is configured', async () => {
    const fetchMock = jest.fn(async () => json({ contenido: [], pagina: 0, totalPaginas: 0, totalElementos: 0 }));
    global.fetch = fetchMock as unknown as typeof fetch;
    const gateway = new PostventaReturnsGateway(makeConfig({ RETURNS_POSTVENTA_BASE_URL: '', CSAT_POSTVENTA_BASE_URL: 'https://csat.example.test' }));
    await expect(gateway.listMine('tok', 'c1')).resolves.toEqual([]);
    expect(String((fetchMock.mock.calls[0] as unknown as [URL])[0])).toBe('https://csat.example.test/api/v2/devoluciones/me?pagina=0&tamano=100');
  });

  it('creates a return forwarding only the buyer token and the correlation id', async () => {
    const fetchMock = jest.fn(async () => json(summary, 201));
    global.fetch = fetchMock as unknown as typeof fetch;
    const created = await new PostventaReturnsGateway(makeConfig()).create(payload, 'buyer-token', 'corr-1');
    expect(created).toEqual({ returnId: 'DEV-2026-0001', orderId: 'PED-2026-00109', type: 'DEVOLUCION_DINERO', state: 'SOLICITADA',
      reason: 'PRODUCTO_DANADO', createdAt: '2026-12-10T10:00:00.000Z' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe('https://postventa.example.test/api/v2/devoluciones');
    expect(init).toMatchObject({ method: 'POST', redirect: 'error' });
    expect(init.headers).toMatchObject({ Authorization: 'Bearer buyer-token', 'X-Correlation-Id': 'corr-1' });
    expect(JSON.parse(String(init.body))).toEqual(payload);
  });

  it.each([
    [400, 'EVIDENCIA_REQUERIDA', 400, 'EVIDENCE_REQUIRED'],
    [400, 'EVIDENCIA_INVALIDA', 400, 'EVIDENCE_INVALID'],
    [400, 'ITEM_INVALIDO', 400, 'INVALID_RETURN_ITEMS'],
    [400, 'PLAZO_VENCIDO', 422, 'RETURN_WINDOW_EXPIRED'],
    [400, 'DATOS_INVALIDOS', 400, 'INVALID_REQUEST'],
    [401, 'NO_AUTENTICADO', 401, 'UNAUTHORIZED'],
    [403, 'ACCESO_DENEGADO', 404, 'ORDER_NOT_AVAILABLE'],
    [404, 'PEDIDO_NO_ENCONTRADO', 404, 'ORDER_NOT_AVAILABLE'],
    [409, 'PEDIDO_NO_ENTREGADO', 422, 'ORDER_NOT_DELIVERED'],
    [409, 'DEVOLUCION_EN_CURSO', 409, 'RETURN_IN_PROGRESS'],
    [500, 'ERROR_INTERNO', 502, 'RESULT_UNCERTAIN'],
    [503, 'VENTAS_NO_DISPONIBLE', 502, 'RESULT_UNCERTAIN'],
  ])('maps Postventa %s %s on create to %s %s', async (status, codigo, expectedStatus, expectedCode) => {
    global.fetch = jest.fn(async () => json({ codigo, mensaje: 'x', timestamp: '2026-12-10T10:00:00Z' }, status)) as unknown as typeof fetch;
    await expect(new PostventaReturnsGateway(makeConfig()).create(payload, 'tok', 'c1'))
      .rejects.toMatchObject({ status: expectedStatus, response: { code: expectedCode } });
  });

  it('treats a lost response on create as uncertain and never retries', async () => {
    const fetchMock = jest.fn(async () => { throw new Error('socket hang up'); });
    global.fetch = fetchMock as unknown as typeof fetch;
    await expect(new PostventaReturnsGateway(makeConfig()).create(payload, 'tok', 'c1'))
      .rejects.toMatchObject({ status: 502, response: { code: 'RESULT_UNCERTAIN' } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reports an unreadable 201 as uncertain because the case may exist', async () => {
    global.fetch = jest.fn(async () => json({ ok: true }, 201)) as unknown as typeof fetch;
    await expect(new PostventaReturnsGateway(makeConfig()).create(payload, 'tok', 'c1'))
      .rejects.toMatchObject({ status: 502, response: { code: 'RESULT_UNCERTAIN' } });
  });

  it('lists my returns across pages and ignores malformed entries', async () => {
    const pages = [
      { contenido: [{ ...summary, estadoReembolso: 'PENDIENTE' }, { devolucionId: 'broken' }], pagina: 0, totalPaginas: 2, totalElementos: 3 },
      { contenido: [{ ...summary, devolucionId: 'DEV-2026-0002', estado: 'APROBADA' }], pagina: 1, totalPaginas: 2, totalElementos: 3 },
    ];
    const fetchMock = jest.fn(async () => json(pages.shift()));
    global.fetch = fetchMock as unknown as typeof fetch;
    const list = await new PostventaReturnsGateway(makeConfig()).listMine('tok', 'c1');
    expect(list.map((item) => [item.returnId, item.state, item.refundState])).toEqual([
      ['DEV-2026-0001', 'SOLICITADA', 'PENDIENTE'], ['DEV-2026-0002', 'APROBADA', undefined]]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('reads a return with resolution, refund and history without exposing internal actor ids', async () => {
    global.fetch = jest.fn(async () => json({ ...summary, estado: 'APROBADA', descripcion: 'No enciende', clienteId: 'u-1',
      items: [{ productoId: 'prd-1', cantidad: 1 }], evidencias: [{ tipo: 'IMAGEN', url: 'x' }],
      resolucion: { decision: 'APROBADA', tipoResolucion: 'REEMBOLSO', fundamento: null, autorizadorId: 'gestor-1',
        fechaResolucion: '2026-12-11T09:00:00Z', requiereDevolucionFisica: true,
        reembolso: { reembolsoId: 'REEM-1', estado: 'EXITOSO', monto: 99.9, moneda: 'PEN' } },
      historial: [{ estado: 'SOLICITADA', actor: 'CLIENTE', idActor: 'u-1', fecha: '2026-12-10T10:00:00Z' },
        { estadoAnterior: 'SOLICITADA', estado: 'APROBADA', actor: 'GESTOR', idActor: 'gestor-1', detalle: 'interno', fecha: '2026-12-11T09:00:00Z' }] })) as unknown as typeof fetch;
    const detail = await new PostventaReturnsGateway(makeConfig()).get('DEV-2026-0001', 'tok', 'c1');
    expect(detail).toMatchObject({ returnId: 'DEV-2026-0001', state: 'APROBADA', description: 'No enciende', evidenceCount: 1,
      items: [{ productId: 'prd-1', quantity: 1 }],
      resolution: { decision: 'APROBADA', resolutionType: 'REEMBOLSO', requiresPhysicalReturn: true,
        refund: { state: 'EXITOSO', amount: 99.9, currency: 'PEN' } } });
    expect(detail.history).toEqual([{ state: 'SOLICITADA', actor: 'CLIENTE', at: '2026-12-10T10:00:00.000Z' },
      { state: 'APROBADA', actor: 'GESTOR', at: '2026-12-11T09:00:00.000Z' }]);
    expect(JSON.stringify(detail)).not.toMatch(/gestor-1|u-1|interno/);
  });

  it('maps a missing return to 404 and Postventa failures on reads to 503', async () => {
    global.fetch = jest.fn(async () => json({ codigo: 'DEVOLUCION_NO_ENCONTRADA' }, 404)) as unknown as typeof fetch;
    await expect(new PostventaReturnsGateway(makeConfig()).get('DEV-2026-0009', 'tok', 'c1'))
      .rejects.toMatchObject({ status: 404, response: { code: 'RETURN_NOT_FOUND' } });
    global.fetch = jest.fn(async () => json({ codigo: 'ERROR_INTERNO' }, 500)) as unknown as typeof fetch;
    await expect(new PostventaReturnsGateway(makeConfig()).listMine('tok', 'c1'))
      .rejects.toMatchObject({ status: 503, response: { code: 'RETURNS_UNAVAILABLE' } });
  });

  it('uploads evidence as multipart and returns the Postventa url', async () => {
    const fetchMock = jest.fn(async () => json({ tipo: 'IMAGEN', url: 'https://postventa.example.test/uploads/e.png',
      nombreArchivoOriginal: 'evidencia.png', tamanioBytes: 12 }, 201));
    global.fetch = fetchMock as unknown as typeof fetch;
    const uploaded = await new PostventaReturnsGateway(makeConfig()).uploadEvidence(
      { buffer: Buffer.from('png-bytes'), mimeType: 'image/png', fileName: 'evidencia.png' }, 'tok', 'c1');
    expect(uploaded).toEqual({ type: 'IMAGEN', url: 'https://postventa.example.test/uploads/e.png', fileName: 'evidencia.png', sizeBytes: 12 });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe('https://postventa.example.test/api/v2/devoluciones/evidencias/upload');
    expect(init.body).toBeInstanceOf(FormData);
    expect((init.headers as Record<string, string>)['Content-Type']).toBeUndefined();
  });

  it('maps an invalid upload to 400 and a storage outage to 503', async () => {
    const file = { buffer: Buffer.from('x'), mimeType: 'image/png', fileName: 'e.png' };
    global.fetch = jest.fn(async () => json({ codigo: 'ARCHIVO_INVALIDO' }, 400)) as unknown as typeof fetch;
    await expect(new PostventaReturnsGateway(makeConfig()).uploadEvidence(file, 'tok', 'c1'))
      .rejects.toMatchObject({ status: 400, response: { code: 'EVIDENCE_FILE_INVALID' } });
    global.fetch = jest.fn(async () => json({ codigo: 'ALMACEN_NO_DISPONIBLE' }, 503)) as unknown as typeof fetch;
    await expect(new PostventaReturnsGateway(makeConfig()).uploadEvidence(file, 'tok', 'c1'))
      .rejects.toMatchObject({ status: 503, response: { code: 'RETURNS_UNAVAILABLE' } });
  });
});
