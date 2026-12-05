import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ProviderError } from './provider-error';
import { g7ApimSubscriptionHeaders, isG7ApiBasePath } from '../../auth/g7-apim';

const REQUIRED_SCOPE = 'cotizaciones:calcular';
const REQUIRED_AUDIENCE = 'api-despacho';
const MAX_TOKEN_LENGTH = 16_384;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function claimValues(value: unknown): string[] {
  if (typeof value === 'string') return value.split(/\s+/u).filter(Boolean);
  return Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : [];
}

function hasRequiredGrant(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z0-9_-]+$/u.test(part))) return false;
  try {
    const claims: unknown = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return isRecord(claims) && claims.tipo === 'servicio' &&
      claimValues(claims.aud).includes(REQUIRED_AUDIENCE) &&
      (claimValues(claims.scope).includes(REQUIRED_SCOPE) || claimValues(claims.scopes).includes(REQUIRED_SCOPE));
  } catch {
    return false;
  }
}

@Injectable()
export class G7ShippingQuoteTokenProvider {
  private cached?: { value: string; expiresAt: number; renewAt: number };
  private pending?: Promise<string>;

  constructor(private readonly config: ConfigService) {}

  async getAccessToken(): Promise<string> {
    if (this.config.get<string>('CHECKOUT_COMMERCE_SOURCE') !== 'g6-checkout' ||
        this.config.get<string>('G2_SHIPPING_QUOTES_INTEGRATION_APPROVED') !== 'true' ||
        this.config.get<boolean>('USE_MOCKS', false)) {
      throw new ProviderError(503, 'G2_SHIPPING_AUTH_UNAVAILABLE');
    }
    if (this.cached && Date.now() < this.cached.renewAt) return this.cached.value;
    if (this.pending) return this.pending;
    const request = this.requestToken();
    this.pending = request;
    try {
      return await request;
    } finally {
      if (this.pending === request) this.pending = undefined;
    }
  }

  private async requestToken(): Promise<string> {
    const fail = () => new ProviderError(503, 'G2_SHIPPING_AUTH_UNAVAILABLE');
    const clientId = this.config.get<string>('G7_SERVICE_CLIENT_ID');
    const clientSecret = this.config.get<string>('G7_SERVICE_CLIENT_SECRET');
    const apiUrl = this.config.get<string>('G7_API_URL');
    const apimKey = this.config.get<string>('G7_APIM_SUBSCRIPTION_KEY');
    const timeoutMs = this.config.get<number>('G7_SERVICE_TOKEN_TIMEOUT_MS', 15_000);
    let tokenUrl: URL;
    try {
      const base = new URL(apiUrl ?? '');
      const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
      if ((base.protocol !== 'https:' && !(this.config.get<string>('NODE_ENV') !== 'production' && loopback && base.protocol === 'http:')) ||
          base.username || base.password || base.search || base.hash || !isG7ApiBasePath(base.pathname) ||
          !Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60_000 ||
          !clientId || !/^[A-Za-z0-9._-]{1,100}$/u.test(clientId) ||
          !clientSecret || clientSecret.length < 32 || clientSecret.length > 1024 || /[\r\n\0]/u.test(clientSecret)) throw new Error();
      tokenUrl = new URL(`${base.href.replace(/\/$/u, '')}/auth/token`);
    } catch {
      throw fail();
    }

    let response: Response;
    try {
      response = await fetch(tokenUrl, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded',
          ...g7ApimSubscriptionHeaders(apimKey) },
        // G7 resolves audience/scopes from the existing client grant. Do not request additional scopes here.
        body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }).toString(),
        redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw fail();
    }
    if (!response.ok) throw fail();

    let payload: unknown;
    try { payload = await response.json(); } catch { throw fail(); }
    if (!isRecord(payload) || typeof payload.accessToken !== 'string' || payload.accessToken.length === 0 ||
        payload.accessToken.length > MAX_TOKEN_LENGTH || !/^[\x21-\x7e]+$/u.test(payload.accessToken) ||
        payload.tokenType !== 'Bearer' || !Number.isSafeInteger(payload.expiresIn) || Number(payload.expiresIn) < 1 ||
        Number(payload.expiresIn) > 3600 || !Array.isArray(payload.scopes) ||
        !payload.scopes.every((scope) => typeof scope === 'string') || !payload.scopes.includes(REQUIRED_SCOPE) ||
        !hasRequiredGrant(payload.accessToken)) throw fail();

    const now = Date.now();
    const expiresAt = now + Number(payload.expiresIn) * 1000;
    const renewAt = expiresAt - Math.min(30_000, Math.floor(Number(payload.expiresIn) * 100));
    if (renewAt <= now) throw fail();
    this.cached = { value: payload.accessToken, expiresAt, renewAt };
    return payload.accessToken;
  }
}
