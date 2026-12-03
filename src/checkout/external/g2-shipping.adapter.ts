import { randomUUID } from 'node:crypto';
import type { CatalogFetch } from '../../catalog/types';
import type { DeliveryAddress, QuoteLine } from '../checkout.types';
import { ProviderError } from './provider-error';

const SCOPE = 'cotizaciones:calcular';
const AUDIENCE = 'api-despacho';
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function unavailable(): ProviderError {
  return new ProviderError(503, 'SHIPPING_UNAVAILABLE');
}

function hasGrant(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  try {
    const claims: unknown = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    if (!record(claims)) return false;
    const aud = typeof claims.aud === 'string' ? [claims.aud] : claims.aud;
    const scopes = typeof claims.scope === 'string' ? claims.scope.split(/\s+/u) : claims.scopes;
    return Array.isArray(aud) && aud.includes(AUDIENCE) && Array.isArray(scopes) && scopes.includes(SCOPE);
  } catch { return false; }
}

export function createG2ShippingAdapter(env: Record<string, string | undefined>, fetchImpl: CatalogFetch = fetch) {
  const timeoutMs = Number(env.DESPACHO_TIMEOUT_MS || 5000);
  let base: URL;
  let tokenUrl: URL;
  try {
    base = new URL(env.DESPACHO_BASE_URL || '');
    tokenUrl = new URL(env.G7_TOKEN_URL || '');
  } catch { throw unavailable(); }
  if (base.protocol !== 'https:' || !base.hostname || base.username || base.password || base.pathname !== '/' || base.search || base.hash ||
      tokenUrl.protocol !== 'https:' || !tokenUrl.hostname || tokenUrl.pathname !== '/api/v1/auth/token' || tokenUrl.username ||
      tokenUrl.password || tokenUrl.search || tokenUrl.hash || !Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 30000 ||
      !env.G7_SERVICE_CLIENT_ID || !/^[A-Za-z0-9._-]{1,100}$/u.test(env.G7_SERVICE_CLIENT_ID) ||
      !env.G7_SERVICE_CLIENT_SECRET || env.G7_SERVICE_CLIENT_SECRET.length < 32 ||
      env.G7_SERVICE_CLIENT_SECRET.length > 1024 || /[\r\n\0]/u.test(env.G7_SERVICE_CLIENT_SECRET)) throw unavailable();

  let cachedToken: { value: string; expiresAt: number } | undefined;
  async function serviceToken(): Promise<string> {
    if (cachedToken && Date.now() < cachedToken.expiresAt - 30_000) return cachedToken.value;
    let response: Response;
    try {
      response = await fetchImpl(tokenUrl, {
        method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'client_credentials', client_id: env.G7_SERVICE_CLIENT_ID!,
          client_secret: env.G7_SERVICE_CLIENT_SECRET!, scope: SCOPE }).toString(),
        redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs),
      });
    } catch { throw unavailable(); }
    if (!response.ok) throw unavailable();
    let value: unknown;
    try { value = await response.json(); } catch { throw unavailable(); }
    if (!record(value) || typeof value.accessToken !== 'string' || value.accessToken.length > 8192 ||
        !/^[\x21-\x7e]+$/u.test(value.accessToken) || value.tokenType !== 'Bearer' ||
        !Number.isSafeInteger(value.expiresIn) || Number(value.expiresIn) < 1 || Number(value.expiresIn) > 3600 ||
        !Array.isArray(value.scopes) || !value.scopes.includes(SCOPE) || !hasGrant(value.accessToken)) throw unavailable();
    cachedToken = { value: value.accessToken, expiresAt: Date.now() + Number(value.expiresIn) * 1000 };
    return cachedToken.value;
  }

  return {
    async quote(address: DeliveryAddress, lines: QuoteLine): Promise<{
      amount: number; currency: 'PEN'; estimatedDays: number;
    }> {
      if (env.DESPACHO_INTEGRATION_APPROVED !== 'true') throw unavailable();
      let response: Response;
      try {
        response = await fetchImpl(new URL('/api/v1/cotizaciones', base), {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${await serviceToken()}`,
            'X-Correlation-Id': randomUUID() },
          body: JSON.stringify({ destino: { direccion: address.street, distrito: address.district },
            lineas: [{ sku: lines.sku, cantidad: lines.quantity }] }),
          credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs),
        });
      } catch { throw unavailable(); }
      if (!response.ok) {
        if (response.status === 409) throw new ProviderError(409, 'NO_SHIPPING_COVERAGE');
        throw unavailable();
      }
      let value: unknown;
      try { value = await response.json(); } catch { throw unavailable(); }
      if (!record(value) || value.coberturaDisponible !== true || !Number.isFinite(value.costoEnvio) ||
          (value.costoEnvio as number) < 0 || !Number.isSafeInteger(Math.round((value.costoEnvio as number) * 100)) ||
          Math.round((value.costoEnvio as number) * 100) !== (value.costoEnvio as number) * 100 || value.moneda !== 'PEN' ||
          !Number.isInteger(value.plazoEstimadoDiasHabiles) || (value.plazoEstimadoDiasHabiles as number) < 0) {
        if (record(value) && value.coberturaDisponible === false) throw new ProviderError(409, 'NO_SHIPPING_COVERAGE');
        throw unavailable();
      }
      return { amount: value.costoEnvio as number, currency: 'PEN', estimatedDays: value.plazoEstimadoDiasHabiles as number };
    },
  };
}
