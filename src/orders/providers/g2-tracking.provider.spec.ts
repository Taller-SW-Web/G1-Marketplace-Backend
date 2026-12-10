import { ConfigService } from '@nestjs/config';
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { G2TrackingProvider } from './g2-tracking.provider';

describe('G2TrackingProvider', () => {
  const token = 'g2-service-token-fixture';
  const getAccessToken = jest.fn();
  let fetchSpy: jest.SpyInstance;
  let provider: G2TrackingProvider;
  const config = new ConfigService({ G2_DISPATCH_API_URL: 'https://g2.example.test/api/v1', G2_TRACKING_TIMEOUT_MS: 1200, NODE_ENV: 'test' });

  beforeEach(() => {
    getAccessToken.mockReset().mockResolvedValue(token);
    provider = new G2TrackingProvider(config, { getAccessToken } as never);
    fetchSpy = jest.spyOn(global, 'fetch');
  });

  afterEach(() => jest.restoreAllMocks());

  it('sends a service bearer with UUID correlation and maps only the tracking DTO', async () => {
    const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    fetchSpy.mockResolvedValue(new Response(JSON.stringify({
      estado: 'DESPACHADO', estadoEtiqueta: 'En ruta', fechaProgramada: '2026-12-05T12:00:00Z',
      hitos: [{ estado: 'DESPACHADO', etiqueta: 'Despachado', fecha: '2026-12-03T09:00:00Z', distrito: 'private' }],
      distrito: 'private', coordenadas: { lat: 1, lng: 2 }, nombreConductor: 'private',
    }), { status: 200, headers: { 'Cache-Control': 'no-store' } }));
    const result = await provider.getTracking('PED-2026-00001');
    expect(result).toEqual({
      state: 'DESPACHADO', stateLabel: 'En ruta', estimatedDelivery: '2026-12-05T12:00:00.000Z',
      milestones: [{ state: 'DESPACHADO', label: 'Despachado', at: '2026-12-03T09:00:00.000Z' }],
    });
    const [url, init] = fetchSpy.mock.calls[0] as [URL, RequestInit];
    expect(url.toString()).toBe('https://g2.example.test/api/v1/seguimientos/pedidos/PED-2026-00001');
    expect(init.method).toBe('GET');
    expect(init.cache).toBe('no-store');
    expect(new Headers(init.headers).get('Authorization')).toBe(`Bearer ${token}`);
    const correlationId = new Headers(init.headers).get('X-Correlation-Id');
    expect(correlationId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    const loggedEvent = logSpy.mock.calls.map(([entry]) => JSON.parse(String(entry)) as Record<string, unknown>)
      .find((entry) => entry.event === 'g2_tracking_request');
    expect(loggedEvent).toMatchObject({
      correlationId, method: 'GET', route: '/api/v1/seguimientos/pedidos/:idPedido', status: 200, outcome: 'ok',
    });
    expect(loggedEvent?.durationMs).toEqual(expect.any(Number));
    expect(JSON.stringify(loggedEvent)).not.toContain('PED-2026-00001');
    expect(JSON.stringify(loggedEvent)).not.toContain(token);
    expect(JSON.stringify(result)).not.toMatch(/distrito|coordenadas|Conductor/u);
  });

  it('keeps calendar dates and separate, repeated logistics milestones', async () => {
    fetchSpy.mockResolvedValue(Response.json({
      estado: 'EN_CAMINO', estadoEtiqueta: 'En camino', fechaProgramada: '2026-12-09',
      hitos: [
        { estado: 'EN_CAMINO', etiqueta: 'En camino', fecha: '2026-12-07T16:00:00Z' },
        { estado: 'FALLIDO', etiqueta: 'No entregado, regresando al centro', fecha: '2026-12-07T18:00:00Z' },
        { estado: 'EN_CAMINO', etiqueta: 'En camino', fecha: '2026-12-09T16:00:00Z' },
      ],
    }));
    await expect(provider.getTracking('PED-2026-00001')).resolves.toEqual({
      state: 'EN_CAMINO', stateLabel: 'En camino', estimatedDelivery: '2026-12-09',
      milestones: [
        { state: 'EN_CAMINO', label: 'En camino', at: '2026-12-07T16:00:00.000Z' },
        { state: 'FALLIDO', label: 'No entregado, regresando al centro', at: '2026-12-07T18:00:00.000Z' },
        { state: 'EN_CAMINO', label: 'En camino', at: '2026-12-09T16:00:00.000Z' },
      ],
    });
  });

  it.each([undefined, null, '', 'sin fecha', '2026-02-30'])(
    'keeps the current state and milestones when the optional estimate is %p',
    async (fechaProgramada) => {
      fetchSpy.mockResolvedValue(Response.json({
        estado: 'EN_CAMINO', estadoEtiqueta: 'En camino', fechaProgramada,
        hitos: [{ estado: 'EN_CAMINO', etiqueta: 'En camino', fecha: '2026-12-09T16:00:00Z' }],
      }));

      await expect(provider.getTracking('PED-2026-00001')).resolves.toEqual({
        state: 'EN_CAMINO', stateLabel: 'En camino',
        milestones: [{ state: 'EN_CAMINO', label: 'En camino', at: '2026-12-09T16:00:00.000Z' }],
      });
    },
  );

  it('maps G2 404 without a dispatch to no tracking, for the controller 202 mapping', async () => {
    fetchSpy.mockResolvedValue(new Response('', { status: 404 }));
    await expect(provider.getTracking('PED-2026-00001')).resolves.toBeNull();
  });

  it.each([401, 403, 500])('does not expose G2 status body %s', async (status) => {
    fetchSpy.mockResolvedValue(new Response(JSON.stringify({ token: 'private-response', detail: 'private' }), { status }));
    await expect(provider.getTracking('PED-2026-00001')).rejects.toMatchObject({
      status: 503, response: { error: { code: 'TRACKING_UNAVAILABLE' } },
    });
  });

  it('turns network/timeout errors and invalid contracts into a recoverable generic failure', async () => {
    fetchSpy.mockRejectedValueOnce(new Error('provider secret response'));
    await expect(provider.getTracking('PED-2026-00001')).rejects.toMatchObject({
      status: 503, response: { error: { code: 'TRACKING_UNAVAILABLE' } },
    });
    fetchSpy.mockRejectedValueOnce(new DOMException('provider timeout detail', 'TimeoutError'));
    await expect(provider.getTracking('PED-2026-00001')).rejects.toMatchObject({
      status: 503, response: { error: { code: 'TRACKING_UNAVAILABLE' } },
    });
    fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({ estado: 'DESPACHADO', unexpected: 'private' }), { status: 200 }));
    await expect(provider.getTracking('PED-2026-00001')).rejects.toMatchObject({ response: { error: { code: 'TRACKING_UNAVAILABLE' } } });
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it('rejects an invalid literal ID before token acquisition or network access', async () => {
    await expect(provider.getTracking(' PED-2026-00001')).rejects.toMatchObject({ status: 503 });
    await expect(provider.getTracking('x'.repeat(129))).rejects.toMatchObject({ status: 503 });
    expect(getAccessToken).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
