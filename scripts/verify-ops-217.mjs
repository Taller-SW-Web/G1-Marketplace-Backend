#!/usr/bin/env node
/**
 * Verificación operativa reproducible — TASK-TRANS-S03-OPS-002 (BE #217):
 * 1) Seguridad token titular (401 sin JWT y con JWT malformado en rutas protegidas).
 * 2) Separación token técnico (catálogo REAL vía client_credentials sin exponer secretos/JWT).
 * 3) CORS según transporte (origen autorizado Vercel vs origen malicioso rechazado).
 * 4) Carga controlada con umbrales bloqueantes (p50/p95/p99, RPS y tasa de error sobre /health y /docs/specs).
 *
 * Solo apunta a hosts propios de G1 y solo ejecuta consultas seguras/read-only (sin mutar órdenes).
 */
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';

const ALLOWED_HOSTS = [
  /^g1-marketplace-backend\.onrender\.com$/i,
  /^g1-marketplace-backend-[a-z0-9-]+\.onrender\.com$/i,
  /^localhost$/i,
  /^127\.0\.0\.1$/,
];

const targetBase = (process.env.OPS_TARGET_URL || 'https://g1-marketplace-backend.onrender.com').trim().replace(/\/$/, '');
const allowedOrigin = (process.env.OPS_ALLOWED_ORIGIN || 'https://g1-marketplace-frontend.vercel.app').trim();
const evilOrigin = 'https://evil-cors-probe.example';

function parseBoundedInt(raw, fallback, min, max, name) {
  const value = raw === undefined || raw === '' ? fallback : Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    console.error(`ERROR: ${name} debe ser un entero entre ${min} y ${max} (recibido: '${raw}').`);
    process.exit(1);
  }
  return value;
}

function parseBoundedFloat(raw, fallback, min, max, name) {
  const value = raw === undefined || raw === '' ? fallback : Number(raw);
  if (!Number.isFinite(value) || value < min || value > max) {
    console.error(`ERROR: ${name} debe ser un número finito entre ${min} y ${max} (recibido: '${raw}').`);
    process.exit(1);
  }
  return value;
}

const loadRequests = parseBoundedInt(process.env.OPS_LOAD_REQUESTS, 20, 1, 200, 'OPS_LOAD_REQUESTS');
const loadConcurrency = parseBoundedInt(process.env.OPS_LOAD_CONCURRENCY, 4, 1, 20, 'OPS_LOAD_CONCURRENCY');
const maxP95Ms = parseBoundedFloat(process.env.OPS_MAX_P95_MS, 2000, 1, 60000, 'OPS_MAX_P95_MS');
const maxErrorRate = parseBoundedFloat(process.env.OPS_MAX_ERROR_RATE, 0.05, 0, 1, 'OPS_MAX_ERROR_RATE');

const parsed = new URL(targetBase);
const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
const validProto = isLocal ? parsed.protocol === 'http:' || parsed.protocol === 'https:' : parsed.protocol === 'https:';
if (!validProto || !ALLOWED_HOSTS.some((rx) => rx.test(parsed.hostname))) {
  console.error(`ERROR: Host '${parsed.hostname}' no autorizado para verify-ops-217.`);
  process.exit(1);
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

async function safeFetch(path, options = {}) {
  const t0 = performance.now();
  const res = await fetch(`${targetBase}${path}`, {
    ...options,
    signal: AbortSignal.timeout(30000),
  });
  const elapsedMs = Number((performance.now() - t0).toFixed(2));
  const bodyText = await res.text();
  return {
    status: res.status,
    elapsedMs,
    requestId: res.headers.get('x-request-id') || res.headers.get('x-correlation-id') || 'n/a',
    acao: res.headers.get('access-control-allow-origin'),
    acac: res.headers.get('access-control-allow-credentials'),
    catalogSource: res.headers.get('x-catalog-source'),
    cacheControl: res.headers.get('cache-control'),
    bodyPreview: bodyText.slice(0, 140),
  };
}

async function run() {
  // Warmup /health
  const warmup = await safeFetch('/health');

  // 1) Seguridad token titular (rutas protegidas)
  const wishlistAnon = await safeFetch('/api/v1/wishlist');
  const ordersAnon = await safeFetch('/api/v1/orders/me');
  const wishlistBadJwt = await safeFetch('/api/v1/wishlist', {
    headers: { Authorization: 'Bearer invalid.jwt.signature' },
  });

  // 2) Token técnico (catálogo REAL vía client_credentials G7 -> APIM G6)
  const catalogReal = await safeFetch('/api/v1/catalog/products?page=0&pageSize=1');

  // 3) CORS preflight (origen autorizado vs origen malicioso)
  const corsAllowed = await safeFetch('/api/v1/wishlist', {
    method: 'OPTIONS',
    headers: {
      Origin: allowedOrigin,
      'Access-Control-Request-Method': 'GET',
      'Access-Control-Request-Headers': 'Authorization, Content-Type, X-Correlation-Id',
    },
  });
  const corsBlocked = await safeFetch('/api/v1/wishlist', {
    method: 'OPTIONS',
    headers: {
      Origin: evilOrigin,
      'Access-Control-Request-Method': 'GET',
    },
  });

  // 4) Carga controlada con umbrales sobre endpoints ligeros propios (/health y /docs/specs)
  const endpoints = ['/health', '/docs/specs'];
  const latencies = [];
  let errors = 0;
  let nextIdx = 0;
  const loadStart = performance.now();

  async function worker() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= loadRequests) break;
      const ep = endpoints[idx % endpoints.length];
      const t0 = performance.now();
      try {
        const res = await fetch(`${targetBase}${ep}`, { signal: AbortSignal.timeout(15000) });
        await res.arrayBuffer();
        latencies.push(performance.now() - t0);
        if (res.status < 200 || res.status >= 300) errors += 1;
      } catch {
        latencies.push(performance.now() - t0);
        errors += 1;
      }
    }
  }

  await Promise.all(Array.from({ length: loadConcurrency }, () => worker()));
  const totalSec = (performance.now() - loadStart) / 1000;
  latencies.sort((a, b) => a - b);

  const sampleCountMatches = latencies.length === loadRequests;
  const loadMetrics = {
    requests: loadRequests,
    completedSamples: latencies.length,
    concurrency: loadConcurrency,
    durationSec: Number(totalSec.toFixed(2)),
    rps: Number((loadRequests / Math.max(0.001, totalSec)).toFixed(2)),
    p50Ms: percentile(latencies, 50),
    p95Ms: percentile(latencies, 95),
    p99Ms: percentile(latencies, 99),
    errors,
    errorRate: Number((errors / Math.max(1, loadRequests)).toFixed(4)),
    thresholds: { maxP95Ms, maxErrorRate },
    passed: sampleCountMatches && percentile(latencies, 95) <= maxP95Ms && errors / Math.max(1, loadRequests) <= maxErrorRate,
  };

  const checks = {
    healthUp: warmup.status === 200,
    wishlistAnon401: wishlistAnon.status === 401,
    ordersAnon401: ordersAnon.status === 401,
    wishlistBadJwt401: wishlistBadJwt.status === 401,
    catalogTechnicalToken200Real: catalogReal.status === 200 && catalogReal.catalogSource === 'REAL',
    corsAllowedOriginReflected:
      corsAllowed.status === 204 &&
      corsAllowed.acao === allowedOrigin &&
      corsAllowed.acac === 'true',
    corsEvilOriginRejected: corsBlocked.status === 204 && corsBlocked.acao === null,
    loadThresholdsPassed: loadMetrics.passed,
  };

  const report = {
    generatedAt: new Date().toISOString(),
    targetBase,
    checks,
    allPassed: Object.values(checks).every(Boolean),
    probes: {
      health: { status: warmup.status, elapsedMs: warmup.elapsedMs, requestId: warmup.requestId },
      wishlistAnon: { status: wishlistAnon.status, requestId: wishlistAnon.requestId, cacheControl: wishlistAnon.cacheControl },
      ordersAnon: { status: ordersAnon.status, requestId: ordersAnon.requestId, cacheControl: ordersAnon.cacheControl },
      wishlistBadJwt: { status: wishlistBadJwt.status, requestId: wishlistBadJwt.requestId },
      catalogReal: { status: catalogReal.status, catalogSource: catalogReal.catalogSource, elapsedMs: catalogReal.elapsedMs, requestId: catalogReal.requestId },
      corsAllowed: { status: corsAllowed.status, acao: corsAllowed.acao, acac: corsAllowed.acac },
      corsBlocked: { status: corsBlocked.status, acao: corsBlocked.acao },
    },
    loadMetrics,
  };

  if (process.env.OPS_WRITE_REPORT === 'true') {
    writeFileSync(resolve(process.cwd(), 'ops-217-report.json'), JSON.stringify(report, null, 2));
  }

  console.log(JSON.stringify(report, null, 2));
  if (!report.allPassed) {
    console.error('FAIL: Al menos una verificación de TASK-TRANS-S03-OPS-002 (BE #217) no cumplió.');
    process.exit(1);
  }
  console.log('OK: Todas las verificaciones de BE #217 pasaron.');
}

run().catch((err) => {
  console.error('ERROR en verify-ops-217:', err);
  process.exit(1);
});
