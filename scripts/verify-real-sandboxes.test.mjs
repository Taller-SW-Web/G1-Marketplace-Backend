import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { formatMarkdownReport, runRealSandboxSuite } from './verify-real-sandboxes.mjs';

test('records unconfigured modules individually as NO_DISPONIBLE', async () => {
  const report = await runRealSandboxSuite({ env: {} });
  assert.equal(report.piiIncluded, false);
  assert.equal(report.modules.length, 4);
  for (const mod of report.modules) {
    assert.equal(mod.source, 'NO_DISPONIBLE');
    assert.equal(mod.checks.length, 0);
  }
});

test('CLI fails visibly when no sandbox is configured and still emits the report', () => {
  const runner = fileURLToPath(new URL('./verify-real-sandboxes.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [runner], { env: {}, encoding: 'utf8', timeout: 5_000 });

  assert.ifError(result.error);
  assert.equal(result.status, 1);
  for (const module of ['G6', 'G7', 'G5', 'G2']) {
    assert.match(result.stdout, new RegExp(`\\| ${module} \\| .+ \\| \`NO_DISPONIBLE\` \\|`));
  }
  assert.match(result.stderr, /Ningún caso obtuvo una respuesta HTTP/);
});

test('executes REAL checks, propagates X-Correlation-Id, and omits secrets/PII', async () => {
  const secretToken = 'super-secret-jwt-value-12345';
  const apiKey = 'super-secret-api-key-67890';

  const mockFetch = async (url, init) => {
    const correlationId = init.headers['X-Correlation-Id'];
    assert.ok(correlationId.startsWith('h5-298-'));

    if (url.pathname.includes('/api/v1/productos') && url.searchParams.get('pagina') === '-1') {
      assert.equal(init.headers.Authorization, `Bearer ${secretToken}`);
      return new Response(JSON.stringify({ code: 'INVALID' }), {
        status: 400,
        headers: { 'x-correlation-id': correlationId },
      });
    }
    if (url.pathname.includes('/api/v1/productos')) {
      return new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: { 'x-correlation-id': correlationId },
      });
    }
    if (url.pathname === '/api/v1/auth/.well-known/jwks.json') {
      return new Response(JSON.stringify({ keys: [] }), {
        status: 200,
        headers: { 'x-request-id': correlationId },
      });
    }
    return new Response(JSON.stringify({ error: 'unauthorized' }), {
      status: 401,
      headers: { 'x-correlation-id': correlationId },
    });
  };

  const report = await runRealSandboxSuite({
    env: {
      G6_SANDBOX_URL: 'https://g6.example.invalid',
      G6_SANDBOX_TOKEN: secretToken,
      G6_SANDBOX_API_KEY: apiKey,
      G7_SANDBOX_URL: 'https://g7.example.invalid',
    },
    fetchImpl: mockFetch,
    correlationId: 'h5-298-test-corr',
  });

  const g6 = report.modules.find((m) => m.module === 'G6');
  const g7 = report.modules.find((m) => m.module === 'G7');
  const g5 = report.modules.find((m) => m.module === 'G5');

  assert.equal(g6.source, 'REAL');
  assert.equal(g6.status, 'PASS');
  assert.equal(g6.checks[0].correlationEchoed, true);

  assert.equal(g7.source, 'REAL');
  assert.equal(g7.status, 'PASS');

  assert.equal(g5.source, 'NO_DISPONIBLE');

  const md = formatMarkdownReport(report);
  const serialized = JSON.stringify(report) + md;
  assert.doesNotMatch(serialized, new RegExp(secretToken));
  assert.doesNotMatch(serialized, new RegExp(apiKey));
});

test('handles transport timeout cleanly as NO_DISPONIBLE', async () => {
  const timeoutFetch = async () => {
    const err = new Error('The operation timed out');
    err.name = 'TimeoutError';
    throw err;
  };

  const report = await runRealSandboxSuite({
    env: { G5_SANDBOX_URL: 'https://g5.example.invalid' },
    fetchImpl: timeoutFetch,
  });

  const g5 = report.modules.find((m) => m.module === 'G5');
  assert.equal(g5.source, 'NO_DISPONIBLE');
  assert.equal(g5.status, 'NO_DISPONIBLE');
  assert.equal(g5.checks[0].status, 'TIMEOUT');
});

test('protected checks use the documented paths without bearer and reject unexpected statuses', async () => {
  const env = {
    G7_SANDBOX_URL: 'https://g7.example.invalid', G7_SANDBOX_TOKEN: 'fixture-token',
    G5_SANDBOX_URL: 'https://g5.example.invalid', G5_SANDBOX_TOKEN: 'fixture-token',
    G2_SANDBOX_URL: 'https://g2.example.invalid', G2_SANDBOX_TOKEN: 'fixture-token',
  };
  const requests = [];
  const fetchImpl = async (url, { headers }) => {
    requests.push([url.hostname, url.pathname, headers.Authorization]);
    if (url.hostname === 'g2.example.invalid' && url.pathname === '/actuator/health') {
      return new Response(null, { status: 200 });
    }
    if (url.pathname === '/health' || url.pathname.endsWith('/jwks.json')) return new Response(null, { status: 200 });
    if (url.pathname === '/api/v1/auth/me') return new Response(null, { status: 403 });
    if (url.pathname === '/api/v1/pedidos/PED-2099-00000') return new Response(null, { status: 401 });
    return new Response(null, { status: 404 });
  };

  const report = await runRealSandboxSuite({ env, fetchImpl });
  assert.deepEqual(requests, [
    ['g7.example.invalid', '/api/v1/auth/.well-known/jwks.json', 'Bearer fixture-token'],
    ['g7.example.invalid', '/api/v1/auth/me', undefined],
    ['g5.example.invalid', '/health', 'Bearer fixture-token'],
    ['g5.example.invalid', '/api/v1/pedidos/PED-2099-00000', undefined],
    ['g2.example.invalid', '/actuator/health', 'Bearer fixture-token'],
    ['g2.example.invalid', '/api/v1/seguimientos/pedidos/PED-2099-00000', undefined],
  ]);
  assert.equal(report.modules.find((mod) => mod.module === 'G2').checks[0].status, 'PASS');
  for (const [module, status, httpStatus] of [['G7', 'FAIL', 403], ['G5', 'PASS', 401], ['G2', 'FAIL', 404]]) {
    const result = report.modules.find((mod) => mod.module === module);
    assert.equal(result.status, status);
    assert.equal(result.checks[1].httpStatus, httpStatus);
  }
});

test('marks module as FAIL when one check returns unexpected HTTP and another times out (local HTTP double)', async () => {
  const { createServer } = await import('node:http');
  const server = createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'internal' }));
      return;
    }
    // Leave /api/v1/pedidos/... hanging to trigger AbortSignal.timeout
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const report = await runRealSandboxSuite({
      env: { G5_SANDBOX_URL: `http://127.0.0.1:${port}` },
      timeoutMs: 120,
    });
    const g5 = report.modules.find((m) => m.module === 'G5');
    assert.equal(g5.status, 'FAIL');
    assert.equal(g5.checks[0].status, 'FAIL');
    assert.equal(g5.checks[0].httpStatus, 500);
    assert.equal(g5.checks[1].status, 'TIMEOUT');
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});
