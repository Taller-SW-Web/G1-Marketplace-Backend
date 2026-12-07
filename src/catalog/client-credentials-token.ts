import { CatalogError } from './errors';
import type { CatalogFetch } from './types';
import { g7ApimSubscriptionHeaders } from '../auth/g7-apim';

export const SERVICE_CLIENT_ID = 'modulo-marketplace';
export const SERVICE_SCOPE = 'catalogo:leer';
const CATALOG_AUDIENCE = 'api-productos';

const RENEWAL_MARGIN_MS = 60_000;
const REFRESH_RETRY_DELAY_MS = 5_000;
const MAX_TOKEN_LENGTH = 16_384;

interface CachedToken {
  accessToken: string;
  expiresAt: number;
  renewAt: number;
}

interface TokenResponse {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  scopes: string[];
}

export interface ClientCredentialsTokenOptions {
  tokenUrl: URL;
  clientSecret: string;
  apimSubscriptionKey: string;
  timeoutMs: number;
  fetchImpl: CatalogFetch;
  /** Explicit operation scopes. Including catalogo:leer also requires api-productos audience validation. */
  requestedScopes?: readonly string[];
  now?: () => number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function unavailable(diagnostic: string): CatalogError {
  return new CatalogError('CATALOG_UNAVAILABLE', 503, diagnostic);
}

function hasRequiredGrant(token: string, requiredScopes: readonly string[], allowScopesClaim: boolean): boolean {
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some(part => !/^[A-Za-z0-9_-]+$/u.test(part))) return false;
  try {
    // Consistency check on the HTTPS issuer response. G6 validates the JWT signature.
    const claims: unknown = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    if (!isRecord(claims)) return false;
    if (claims.sub !== SERVICE_CLIENT_ID || claims.tipo !== 'servicio') return false;
    const { aud } = claims;
    const audienceMatches = aud === CATALOG_AUDIENCE ||
      (Array.isArray(aud) && aud.every(value => typeof value === 'string') && aud.includes(CATALOG_AUDIENCE));
    if (!audienceMatches) return false;

    const grantedScopes = new Set<string>();
    // G6 commerce validates the standard textual `scope` claim. Catalog's
    // issuer-derived grant keeps compatibility with its existing `scopes` form.
    if (!allowScopesClaim && typeof claims.scope !== 'string') return false;
    const scopeClaims = allowScopesClaim ? [claims.scope, claims.scopes] : [claims.scope];
    for (const value of scopeClaims) {
      if (typeof value === 'string') {
        value.split(/\s+/u).filter(Boolean).forEach(scope => grantedScopes.add(scope));
      } else if (allowScopesClaim && Array.isArray(value) && value.every(scope => typeof scope === 'string')) {
        value.forEach(scope => grantedScopes.add(scope));
      }
    }
    return requiredScopes.every(scope => grantedScopes.has(scope));
  } catch {
    return false;
  }
}

function parseTokenResponse(value: unknown, requiredScopes: readonly string[], catalogGrant: boolean): TokenResponse {
  if (!isRecord(value)) throw unavailable('G7_TOKEN_INVALID_RESPONSE');

  const { accessToken, tokenType, expiresIn, scopes } = value;
  if (
    typeof accessToken !== 'string' || accessToken.length === 0 || accessToken.length > MAX_TOKEN_LENGTH ||
    !/^[\x21-\x7e]+$/.test(accessToken) || tokenType !== 'Bearer' ||
    typeof expiresIn !== 'number' || !Number.isSafeInteger(expiresIn) || expiresIn <= 0 ||
    !Array.isArray(scopes) || !scopes.every((scope) => typeof scope === 'string') ||
    !requiredScopes.every((scope) => scopes.includes(scope)) ||
    !hasRequiredGrant(accessToken, requiredScopes, catalogGrant)
  ) throw unavailable('G7_TOKEN_INVALID_RESPONSE');

  return { accessToken, tokenType, expiresIn, scopes };
}

/**
 * Process-local client_credentials token cache. Refreshes are single-flight;
 * a still-valid cached token may be used briefly if an early renewal fails.
 */
export function createClientCredentialsTokenProvider(options: ClientCredentialsTokenOptions) {
  const now = options.now ?? Date.now;
  const requiredScopes = [...(options.requestedScopes ?? [SERVICE_SCOPE])];
  const issuerProvidesImplicitGrant = options.requestedScopes === undefined;
  const validatesCatalogGrant = requiredScopes.includes(SERVICE_SCOPE);
  if (!requiredScopes.length || new Set(requiredScopes).size !== requiredScopes.length ||
      requiredScopes.some((scope) => !/^[a-z][a-z0-9:_-]{0,99}$/.test(scope))) {
    throw unavailable('G7_SCOPE_CONFIGURATION_INVALID');
  }
  let cached: CachedToken | undefined;
  let refreshInFlight: Promise<string> | undefined;
  let retryRefreshAt = 0;

  async function requestToken(): Promise<CachedToken> {
    let response: Response;
    try {
      const body = new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: SERVICE_CLIENT_ID,
        client_secret: options.clientSecret,
      });
      // Implicit catalog callers use the client's registered grant; explicit operation callers request each scope.
      if (!issuerProvidesImplicitGrant) body.set('scope', requiredScopes.join(' '));
      response = await options.fetchImpl(options.tokenUrl, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          ...g7ApimSubscriptionHeaders(options.apimSubscriptionKey),
        },
        body: body.toString(),
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.timeout(options.timeoutMs),
      });
    } catch {
      // Never propagate transport errors: custom fetch errors may contain the secret or URL.
      throw unavailable('G7_TOKEN_UNAVAILABLE');
    }

    if (!response.ok) throw unavailable('G7_TOKEN_REJECTED');

    let tokenResponse: TokenResponse;
    try {
      tokenResponse = parseTokenResponse(await response.json(), requiredScopes, validatesCatalogGrant);
    } catch (error) {
      if (error instanceof CatalogError) throw error;
      throw unavailable('G7_TOKEN_INVALID_RESPONSE');
    }

    const issuedAt = now();
    const lifetimeMs = tokenResponse.expiresIn * 1000;
    const renewalMargin = Math.min(RENEWAL_MARGIN_MS, Math.floor(lifetimeMs * 0.1));
    return {
      accessToken: tokenResponse.accessToken,
      expiresAt: issuedAt + lifetimeMs,
      renewAt: issuedAt + lifetimeMs - renewalMargin,
    };
  }

  async function getAccessToken(): Promise<string> {
    const currentTime = now();
    if (cached && currentTime < cached.renewAt) return cached.accessToken;
    if (refreshInFlight) return refreshInFlight;

    // Bound retries after issuer failures. A cached token is usable only until
    // its actual expiration; without one, fail closed during the same backoff.
    if (currentTime < retryRefreshAt) {
      if (cached && currentTime < cached.expiresAt) return cached.accessToken;
      throw unavailable('G7_TOKEN_UNAVAILABLE');
    }

    let refresh: Promise<string>;
    refresh = requestToken()
      .then((next) => {
        cached = next;
        retryRefreshAt = 0;
        return next.accessToken;
      })
      .catch((error: unknown) => {
        retryRefreshAt = now() + REFRESH_RETRY_DELAY_MS;
        if (cached && now() < cached.expiresAt) return cached.accessToken;
        cached = undefined;
        if (error instanceof CatalogError) throw error;
        throw unavailable('G7_TOKEN_UNAVAILABLE');
      })
      .finally(() => {
        if (refreshInFlight === refresh) refreshInFlight = undefined;
      });

    refreshInFlight = refresh;
    return refresh;
  }

  return { getAccessToken };
}
