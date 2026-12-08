import assert from 'node:assert/strict';
import test from 'node:test';
import { verifySandboxes } from './verify-g2-g6-sandboxes.mjs';

const TOKEN_URL = 'https://g7-auth-service.onrender.com/api/v1/auth/token';
const G2_URL = 'https://taller-api-gateway.onrender.com/api/v1/cotizaciones';
const G6_URL = 'https://api-gateway.calmgrass-aec0b33c.chilecentral.azurecontainerapps.io/api/v1/promociones?canal=MARKETPLACE&vigentes=true';

function buildJwt(claims) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${header}.${payload}.fake-signature`;
}

function baseEnv(overrides = {}) {
  return {
    GITHUB_SHA: '0123456789abcdef0123456789abcdef01234567',
    G7_TOKEN_URL: TOKEN_URL,
    G7_CLIENT_ID: 'modulo-marketplace',
    G7_CLIENT_SECRET: 'simulated-secret-do-not-leak',
    ...overrides,
  };
}

test('returns G7_CONFIGURATION_MISSING_OR_INVALID when G7 env is missing or invalid', async () => {
  let called = false;
  const report = await verifySandboxes({
    env: { G7_CLIENT_ID: 'wrong-client' },
    fetchImpl: async () => {
      called = true;
      throw new Error('should not fetch');
    },
    mask: () => {},
  });

  assert.equal(called, false);
  assert.equal(report.token.error, 'G7_CONFIGURATION_MISSING_OR_INVALID');
  assert.equal(report.cases.length, 0);
});

test('returns G7_TOKEN_HTTP_ERROR when G7 token endpoint responds non-200', async () => {
  const report = await verifySandboxes({
    env: baseEnv(),
    fetchImpl: async () => new Response('unauthorized', { status: 401 }),
    mask: () => {},
  });

  assert.equal(report.token.httpStatus, 401);
  assert.equal(report.token.error, 'G7_TOKEN_HTTP_ERROR');
  assert.equal(report.cases.length, 0);
});

test('marks cases as BLOCKED when JWT lacks required audience or scope', async () => {
  const token = buildJwt({
    tipo: 'servicio',
    aud: ['api-despacho'],
    scope: 'cotizaciones:calcular',
    exp: Math.floor(Date.now() / 1000) + 3600,
  });

  const fetchedUrls = [];
  const report = await verifySandboxes({
    env: baseEnv(),
    fetchImpl: async (url) => {
      fetchedUrls.push(url);
      if (url === TOKEN_URL) {
        return new Response(
          JSON.stringify({
            tokenType: 'Bearer',
            accessToken: token,
            scopes: ['cotizaciones:calcular'],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          coberturaDisponible: true,
          tipoCotizacion: 'EXACTA',
          moneda: 'PEN',
          costoEnvio: 8,
          plazoEstimadoDiasHabiles: 2,
          cotizadoEn: '2026-12-08T17:37:19.000Z',
        }),
        { status: 200, headers: { 'x-correlation-id': 'ignored' } },
      );
    },
    mask: () => {},
  });

  const g2 = report.cases.find((c) => c.module === 'G2');
  const g6 = report.cases.find((c) => c.module === 'G6');
  assert.equal(g2.status, 'PASS');
  assert.equal(g6.status, 'BLOCKED');
  assert.equal(g6.scopeGranted, false);
  assert.equal(g6.audienceGranted, false);
  assert.deepEqual(fetchedUrls, [TOKEN_URL, G2_URL]);
});

test('executes G2 and G6 PASS, masks token, echoes correlation, and omits secrets', async () => {
  const token = buildJwt({
    tipo: 'servicio',
    aud: ['api-despacho', 'api-productos'],
    scope: 'cotizaciones:calcular promociones:leer',
    exp: Math.floor(Date.now() / 1000) + 3600,
  });
  const masked = [];

  const report = await verifySandboxes({
    env: baseEnv(),
    fetchImpl: async (url, init) => {
      if (url === TOKEN_URL) {
        return new Response(
          JSON.stringify({
            tokenType: 'Bearer',
            accessToken: token,
            scopes: ['cotizaciones:calcular', 'promociones:leer'],
          }),
          { status: 200 },
        );
      }

      const corr = init.headers['X-Correlation-Id'];
      assert.equal(init.headers.Authorization, `Bearer ${token}`);
      assert.ok(corr);

      if (url === G2_URL) {
        const body = JSON.parse(init.body);
        assert.equal(body.destino.distrito, 'Breña');
        assert.deepEqual(body.lineas, [{ sku: 'ADI-ENT22-AZU-M', cantidad: 1 }]);
        return new Response(
          JSON.stringify({
            coberturaDisponible: true,
            tipoCotizacion: 'EXACTA',
            moneda: 'PEN',
            costoEnvio: 8.5,
            plazoEstimadoDiasHabiles: 2,
            cotizadoEn: '2026-12-08T17:37:19.000Z',
            extraPiiField: 'should-not-appear',
          }),
          { status: 200, headers: { 'x-correlation-id': corr } },
        );
      }

      if (url === G6_URL) {
        return new Response(
          JSON.stringify({
            items: [
              {
                promotion_id: 'promo-1',
                name: 'Promo',
                status: 'ACTIVE',
                valid_from: '2026-12-01T00:00:00Z',
                valid_until: '2026-12-31T23:59:59Z',
                channels: ['MARKETPLACE'],
              },
            ],
          }),
          { status: 200, headers: { 'x-correlation-id': corr } },
        );
      }

      throw new Error(`Unexpected URL: ${url}`);
    },
    mask: (value) => masked.push(value),
  });

  assert.deepEqual(masked, [token]);
  assert.equal(report.token.httpStatus, 200);
  const g2 = report.cases.find((c) => c.module === 'G2');
  const g6 = report.cases.find((c) => c.module === 'G6');

  assert.equal(g2.status, 'PASS');
  assert.equal(g2.source, 'REAL');
  assert.equal(g2.correlationEchoed, true);
  assert.deepEqual(g2.response, {
    coberturaDisponible: true,
    tipoCotizacion: 'EXACTA',
    moneda: 'PEN',
    costoEnvio: 8.5,
    plazoEstimadoDiasHabiles: 2,
    cotizadoEnUtc: '2026-12-08T17:37:19.000Z',
  });

  assert.equal(g6.status, 'PASS');
  assert.equal(g6.source, 'REAL');
  assert.equal(g6.correlationEchoed, true);
  assert.deepEqual(g6.response, { itemCount: 1 });

  const serialized = JSON.stringify(report);
  assert.doesNotMatch(serialized, new RegExp(token.replaceAll('.', '\\.')));
  assert.doesNotMatch(serialized, /simulated-secret-do-not-leak/);
  assert.doesNotMatch(serialized, /should-not-appear/);
});

test('records TRANSPORT_ERROR for G2 timeout while G6 still completes as PASS', async () => {
  const token = buildJwt({
    tipo: 'servicio',
    aud: ['api-despacho', 'api-productos'],
    scope: 'cotizaciones:calcular promociones:leer',
    exp: Math.floor(Date.now() / 1000) + 3600,
  });

  const report = await verifySandboxes({
    env: baseEnv(),
    fetchImpl: async (url, init) => {
      if (url === TOKEN_URL) {
        return new Response(
          JSON.stringify({
            tokenType: 'Bearer',
            accessToken: token,
            scopes: ['cotizaciones:calcular', 'promociones:leer'],
          }),
          { status: 200 },
        );
      }
      if (url === G2_URL) {
        const err = new Error('The operation was aborted due to timeout');
        err.name = 'TimeoutError';
        throw err;
      }
      return new Response(
        JSON.stringify({
          items: [
            {
              promotion_id: 'promo-1',
              name: 'Promo',
              status: 'ACTIVE',
              valid_from: '2026-12-01T00:00:00Z',
              valid_until: '2026-12-31T23:59:59Z',
              channels: ['MARKETPLACE'],
            },
          ],
        }),
        { status: 200, headers: { 'x-correlation-id': init.headers['X-Correlation-Id'] } },
      );
    },
    mask: () => {},
  });

  const g2 = report.cases.find((c) => c.module === 'G2');
  const g6 = report.cases.find((c) => c.module === 'G6');
  assert.equal(g2.status, 'FAIL');
  assert.equal(g2.error, 'TRANSPORT_ERROR');
  assert.equal(g2.httpStatus, undefined);
  assert.equal(g6.status, 'PASS');
  assert.equal(g6.httpStatus, 200);
});

test('marks HTTP 200 with invalid G2 payload as FAIL without crashing', async () => {
  const token = buildJwt({
    tipo: 'servicio',
    aud: ['api-despacho', 'api-productos'],
    scope: 'cotizaciones:calcular promociones:leer',
    exp: Math.floor(Date.now() / 1000) + 3600,
  });

  const report = await verifySandboxes({
    env: baseEnv(),
    fetchImpl: async (url) => {
      if (url === TOKEN_URL) {
        return new Response(
          JSON.stringify({
            tokenType: 'Bearer',
            accessToken: token,
            scopes: ['cotizaciones:calcular', 'promociones:leer'],
          }),
          { status: 200 },
        );
      }
      if (url === G2_URL) {
        return new Response(JSON.stringify({ coberturaDisponible: false }), { status: 200 });
      }
      return new Response(JSON.stringify({ items: [] }), { status: 200 });
    },
    mask: () => {},
  });

  const g2 = report.cases.find((c) => c.module === 'G2');
  const g6 = report.cases.find((c) => c.module === 'G6');
  assert.equal(g2.httpStatus, 200);
  assert.equal(g2.response, null);
  assert.equal(g2.status, 'FAIL');
  assert.equal(g6.status, 'PASS');
  assert.deepEqual(g6.response, { itemCount: 0 });
});
