import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { g7ApimSubscriptionHeaders, isG7ApiBasePath } from '../../auth/g7-apim';

const AUDIENCE = 'api-despacho';
const SCOPE = 'seguimientos:leer';
const MAX_TOKEN_LENGTH = 16_384;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function claimValues(value: unknown): string[] {
  if (typeof value === 'string') return value.split(/\s+/u).filter(Boolean);
  return Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : [];
}

function isDispatchToken(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z0-9_-]+$/u.test(part))) return false;
  try {
    // G7 issues this token over TLS; this consistency check prevents using a grant
    // for another audience/scope. Signature validation remains with G2.
    const claims: unknown = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return isRecord(claims) && claims.tipo === 'servicio' &&
      claimValues(claims.aud).includes(AUDIENCE) &&
      (claimValues(claims.scope).includes(SCOPE) || claimValues(claims.scopes).includes(SCOPE));
  } catch {
    return false;
  }
}

@Injectable()
export class G7DispatchTokenProvider {
  private cached?: { token: string; expiresAt: number; renewAt: number };
  private pending?: Promise<string>;

  constructor(private readonly config: ConfigService) {}

  async getAccessToken(): Promise<string> {
    if (this.config.get<string>('ORDERS_TRACKING_SOURCE', 'g5-inbox') !== 'g2' ||
        this.config.get<string>('G2_TRACKING_INTEGRATION_APPROVED') !== 'true' ||
        this.config.get<string>('ORDERS_SOURCE') !== 'real' ||
        this.config.get<string>('G5_SALES_INTEGRATION_APPROVED') !== 'true' ||
        this.config.get<string>('AUTH_ENABLED') !== 'true' || this.config.get<boolean>('USE_MOCKS', false)) {
      throw new ServiceUnavailableException({ error: { code: 'TRACKING_UNAVAILABLE' } });
    }
    if (this.cached && Date.now() < this.cached.renewAt) return this.cached.token;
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
    const fail = () => new ServiceUnavailableException({ error: { code: 'TRACKING_UNAVAILABLE' } });
    const clientId = this.config.get<string>('G7_DISPATCH_CLIENT_ID');
    const clientSecret = this.config.get<string>('G7_DISPATCH_CLIENT_SECRET');
    const g7ApiUrl = this.config.get<string>('G7_API_URL');
    const apimKey = this.config.get<string>('G7_APIM_SUBSCRIPTION_KEY');
    const timeoutMs = this.config.get<number>('G7_SERVICE_TOKEN_TIMEOUT_MS', 15_000);
    let tokenUrl: URL;
    try {
      const base = new URL(g7ApiUrl ?? '');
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
        // G7 resolves aud/scope from the dedicated client grant. Never send a user token.
        body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }).toString(),
        redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw fail();
    }
    if (!response.ok) throw fail();

    let value: unknown;
    try { value = await response.json(); } catch { throw fail(); }
    if (!isRecord(value) || typeof value.accessToken !== 'string' || value.accessToken.length === 0 ||
        value.accessToken.length > MAX_TOKEN_LENGTH || !/^[\x21-\x7e]+$/u.test(value.accessToken) ||
        value.tokenType !== 'Bearer' || !Number.isSafeInteger(value.expiresIn) || Number(value.expiresIn) < 1 ||
        Number(value.expiresIn) > 3600 || !Array.isArray(value.scopes) ||
        !value.scopes.every((scope) => typeof scope === 'string') || !value.scopes.includes(SCOPE) ||
        !isDispatchToken(value.accessToken)) throw fail();

    const now = Date.now();
    const expiresAt = now + Number(value.expiresIn) * 1000;
    const renewAt = expiresAt - Math.min(30_000, Math.floor(Number(value.expiresIn) * 100));
    if (renewAt <= now) throw fail();
    this.cached = { token: value.accessToken, expiresAt, renewAt };
    return value.accessToken;
  }
}
