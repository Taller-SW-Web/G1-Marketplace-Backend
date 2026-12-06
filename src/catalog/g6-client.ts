import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { Logger } from '@nestjs/common';
import { CatalogError } from './errors';
import { assertPublicCatalogRead } from './public-read-only';
import { createG6Auth } from './g6-auth';
import type { CatalogEnvironment, CatalogFetch } from './types';

import { CONTRACT_VERSION, CONTRACT_SHA } from './provider';
export { CONTRACT_VERSION, CONTRACT_SHA } from './provider';
const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const invalidProvider = (reason: string) => new CatalogError('CATALOG_UNAVAILABLE', 503, reason);

// Rebuild a long-lived client if effective server configuration changes; never serialize these values.
export const G6_CLIENT_CONFIG_KEYS = [
  'NODE_ENV', 'CATALOG_SOURCE', 'BFF_MODE', 'CATALOG_INTEGRATION_APPROVED',
  'PRODUCTOS_RECOMMENDATIONS_INTEGRATION_APPROVED',
  'PRODUCTOS_BASE_URL', 'PRODUCTOS_AUTH_MODE', 'PRODUCTOS_SERVICE_TOKEN',
  'PRODUCTOS_CONTRACT_VERSION', 'PRODUCTOS_CONTRACT_SHA', 'PRODUCTOS_COMMERCE_CONTRACT_VERSION',
  'PRODUCTOS_COMMERCE_CONTRACT_BLOB', 'PRODUCTOS_MEDIA_HOSTS', 'PRODUCTOS_TIMEOUT_MS',
  'G7_TOKEN_URL', 'G7_APIM_SUBSCRIPTION_KEY', 'PRODUCTOS_CLIENT_SECRET',
] as const;

/** F-011 GET client; shares public route policy with the existing catalog transport. */
export function createG6Client(env: CatalogEnvironment, fetchImpl: CatalogFetch = fetch,
  options: {
    requestedScopes?: readonly string[];
    contractVersion?: string;
    contractSha?: string;
    approvalKey?: string;
  } = {}) {
  const timeoutMs = Number(env.PRODUCTOS_TIMEOUT_MS || 5000);
  const authMode = env.PRODUCTOS_AUTH_MODE ?? 'service-token';
  const contractVersion = options.contractVersion
    ? env.PRODUCTOS_COMMERCE_CONTRACT_VERSION
    : env.PRODUCTOS_CONTRACT_VERSION;
  const contractSha = options.contractSha
    ? env.PRODUCTOS_COMMERCE_CONTRACT_BLOB
    : env.PRODUCTOS_CONTRACT_SHA;
  const mediaHosts = new Set((env.PRODUCTOS_MEDIA_HOSTS || '').split(',').map((value) => value.trim()).filter(Boolean));
  let base: URL;
  try { base = new URL(env.PRODUCTOS_BASE_URL || ''); }
  catch { throw invalidProvider('PROVIDER_CONFIG_MISSING'); }
  if (
    (base.protocol !== 'https:' && !(env.NODE_ENV !== 'production' && base.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(base.hostname))) ||
    base.username || base.password || base.search || base.hash || base.pathname !== '/' ||
    (authMode === 'public-read-only' && (env.CATALOG_SOURCE !== 'real' || env.BFF_MODE !== 'real')) ||
    !Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 30000 ||
    contractVersion !== (options.contractVersion ?? CONTRACT_VERSION) ||
    contractSha !== (options.contractSha ?? CONTRACT_SHA) ||
    env.CATALOG_INTEGRATION_APPROVED !== 'true' ||
    (options.approvalKey && env[options.approvalKey] !== 'true')
  ) throw invalidProvider('PROVIDER_NOT_APPROVED');
  const auth = createG6Auth(env, fetchImpl, timeoutMs, options.requestedScopes);

  async function request(path: string, requestId?: string,
    options: { allowProductNotFound?: boolean; notFoundIsError?: boolean; signal?: AbortSignal; timeoutMs?: number } = {}): Promise<unknown> {
    const url = new URL(path, base);
    if (url.origin !== base.origin) throw invalidProvider('PUBLIC_READ_ONLY_ROUTE_NOT_ALLOWED');
    if (authMode === 'public-read-only') {
      try { assertPublicCatalogRead('GET', path, { allowDetailBySlug: true }); }
      catch { throw invalidProvider('PUBLIC_READ_ONLY_ROUTE_NOT_ALLOWED'); }
    }
    // G1 accepts opaque IDs; G6 validates X-Correlation-Id as UUID.
    const providerRequestId = requestId && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)
      ? requestId : randomUUID();
    if (requestId && providerRequestId !== requestId) Logger.log(JSON.stringify({
      event: 'catalog_provider_correlation',
      requestId: /^[A-Za-z0-9._-]{1,64}$/.test(requestId) ? requestId : undefined,
      providerRequestId,
    }), 'CatalogProvider');
    try {
      const headers: Record<string, string> = {
        Accept: 'application/json', 'X-Correlation-Id': providerRequestId,
      };
      // Shared with Home/listing: only authenticated modes add a server credential.
      // Public-read-only additionally enforces the route/query allowlist above.
      const authorization = await auth.getAuthorization();
      if (authorization) headers.Authorization = authorization;
      const startedAt = performance.now();
      const response = await fetchImpl(url, {
        method: 'GET', headers, credentials: 'omit',
        redirect: 'error', cache: 'no-store',
        signal: options.signal ?? AbortSignal.timeout(options.timeoutMs ?? timeoutMs),
      });
      const upstreamOperation = path.startsWith('/api/v1/recomendaciones')
        ? 'recommendations'
        : path.startsWith('/api/v1/productos/por-slug/')
          ? 'product_by_slug'
          : path.startsWith('/api/v1/productos/')
            ? 'product_detail'
            : 'catalog_read';
      Logger.log(JSON.stringify({
        event: 'catalog_provider_response',
        requestId: providerRequestId,
        upstreamOperation,
        status: response.status,
        elapsedMs: Math.round(performance.now() - startedAt),
      }), 'CatalogProvider');
      if (!response.ok) {
        if (options.allowProductNotFound && response.status === 404) {
          const problem: unknown = await response.json();
          if (record(problem) && problem.code === 'PRODUCTO_NO_ENCONTRADO') {
            if (!options.notFoundIsError) return null;
            throw new CatalogError('NOT_FOUND', 404, 'PRODUCTO_NO_ENCONTRADO');
          }
        }
        if (response.status === 422) {
          const problem: unknown = await response.json();
          if (record(problem) && ['CATEGORIA_INVALIDA', 'MARCA_INVALIDA'].includes(String(problem.code)))
            throw new CatalogError('INVALID_FILTER', 400);
        }
        throw invalidProvider(`PROVIDER_HTTP_${response.status}`);
      }
      try { return await response.json(); }
      catch { throw invalidProvider('PROVIDER_INVALID_JSON'); }
    } catch (error: unknown) {
      if (error instanceof CatalogError) throw error;
      const name = record(error) && typeof error.name === 'string' ? error.name : '';
      if (name === 'TimeoutError' || name === 'AbortError')
        throw new CatalogError('CATALOG_TIMEOUT', 503, 'PROVIDER_TIMEOUT');
      throw invalidProvider('PROVIDER_INVALID_RESPONSE');
    }
  }

  return { get: request, mediaHosts, timeoutMs };
}
