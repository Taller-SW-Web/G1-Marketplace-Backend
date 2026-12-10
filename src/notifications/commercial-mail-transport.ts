import { isEmail, isISO8601 } from 'class-validator';
import type { CommercialMailTransport } from './commercial-mail-delivery';
import { qaDiagnostic } from '../observability/qa-diagnostic-log';

const DEMO_ADDRESS = /^[a-z0-9][a-z0-9._+-]{0,63}@[a-z0-9.-]+\.invalid$/iu;
const LOCAL_HOSTS = new Set(['127.0.0.1', '[::1]']);
const MESSAGE_ID = /^[a-z0-9_-]{1,128}$/iu;
const BREVO_ENDPOINT = new URL('https://api.brevo.com/v3/smtp/email');
const BREVO_MESSAGE_ID = /^[\x21-\x7e]{1,512}$/u;

export function createConfiguredCommercialMailTransport(
  env: NodeJS.ProcessEnv,
  fetchImpl: typeof fetch = fetch,
): CommercialMailTransport {
  if (env.MAIL_PROVIDER === 'brevo') {
    if (env.BREVO_ENABLED !== 'true') throw new Error('BREVO_DISABLED');
    return createBrevoTransport(env, fetchImpl);
  }
  if (env.MAIL_PROVIDER !== 'mailpit') throw new Error('MAIL_PROVIDER_NOT_CONFIGURED');
  if (env.NODE_ENV === 'production') throw new Error('MAILPIT_LOCAL_ONLY');

  const origin = URL.parse(env.MAILPIT_BASE_URL ?? 'http://127.0.0.1:8025');
  if (!origin || origin.protocol !== 'http:' || !LOCAL_HOSTS.has(origin.hostname) ||
      origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
    throw new Error('MAILPIT_LOCAL_ONLY');
  }
  const from = env.MAIL_FROM ?? 'marketplace@example.invalid';
  if (!DEMO_ADDRESS.test(from)) throw new Error('MAILPIT_TEST_ADDRESS_REQUIRED');
  const timeoutMs = mailTimeout(env);
  const endpoint = new URL('/api/v1/send', origin);

  return {
    async send({ to, subject, html, text }) {
      if (!DEMO_ADDRESS.test(to)) throw new Error('MAILPIT_TEST_ADDRESS_REQUIRED');
      const receipt = await postMail(fetchImpl, endpoint, timeoutMs, 'MAILPIT', {
        From: { Email: from },
        To: [{ Email: to }],
        Subject: subject,
        Text: text,
        HTML: html,
      });
      return { messageId: readMessageId(receipt.body, 'ID', MESSAGE_ID, 'MAILPIT'), httpStatus: receipt.httpStatus };
    },
  };
}

function createBrevoTransport(env: NodeJS.ProcessEnv, fetchImpl: typeof fetch): CommercialMailTransport {
  const apiKey = env.BREVO_API_KEY?.trim();
  if (!apiKey) throw new Error('BREVO_API_KEY_REQUIRED');
  const from = env.BREVO_SENDER_EMAIL?.trim();
  if (!from || !isEmail(from)) throw new Error('BREVO_SENDER_REQUIRED');
  const timeoutMs = mailTimeout(env);

  return {
    async send({ to, subject, html, text, correlationTag }) {
      if (!isEmail(to)) throw new Error('BREVO_RECIPIENT_INVALID');
      const correlationId = correlationTag && /^[a-z0-9_-]{1,128}$/iu.test(correlationTag) ? correlationTag : 'unavailable';
      const flow = correlationId.startsWith('c002-') ? 'C-002' : 'C-001';
      const startedAt = Date.now();
      qaDiagnostic('mail_attempt_started', { provider: 'BREVO', flow, correlationId });
      let receipt: { body: unknown; httpStatus: number };
      try {
        receipt = await postMail(fetchImpl, BREVO_ENDPOINT, timeoutMs, 'BREVO', {
        sender: { email: from },
        to: [{ email: to }],
        subject,
        htmlContent: html,
        textContent: text,
        tags: correlationTag ? [correlationTag] : undefined,
        }, { 'api-key': apiKey });
      } catch (error: unknown) {
        const code = error instanceof Error ? error.message : '';
        const statusMatch = /^BREVO_HTTP_(\d{3})$/u.exec(code);
        const httpStatus = statusMatch ? Number(statusMatch[1]) : undefined;
        qaDiagnostic('mail_attempt_finished', { provider: 'BREVO', flow, correlationId,
          outcome: httpStatus !== undefined && httpStatus >= 400 && httpStatus < 500 ? 'rejected' : 'uncertain',
          ...(httpStatus ? { httpStatus } : {}), durationMs: Date.now() - startedAt });
        throw error;
      }
      let messageId: string;
      try {
        messageId = readMessageId(receipt.body, 'messageId', BREVO_MESSAGE_ID, 'BREVO');
      } catch (error) {
        qaDiagnostic('mail_attempt_finished', { provider: 'BREVO', flow, correlationId,
          outcome: 'uncertain', httpStatus: receipt.httpStatus, reason: 'receipt_invalid', durationMs: Date.now() - startedAt });
        throw error;
      }
      qaDiagnostic('mail_attempt_finished', { provider: 'BREVO', flow, correlationId,
        outcome: 'accepted', httpStatus: receipt.httpStatus, durationMs: Date.now() - startedAt });
      return {
        messageId,
        httpStatus: receipt.httpStatus,
      };
    },
  };
}

export function createBrevoAcceptanceLookup(env: NodeJS.ProcessEnv, fetchImpl: typeof fetch = fetch) {
  if (env.MAIL_PROVIDER !== 'brevo' || env.BREVO_ENABLED !== 'true') throw new Error('BREVO_DISABLED');
  const apiKey = env.BREVO_API_KEY?.trim();
  if (!apiKey) throw new Error('BREVO_API_KEY_REQUIRED');
  const timeoutMs = mailTimeout(env);
  return async (tag: string, attemptedAt: Date): Promise<string | null> => {
    const now = Date.now();
    const attempt = attemptedAt.getTime();
    if (!Number.isFinite(attempt) || attempt > now || now - attempt >= 89 * 86_400_000) return null;
    const endpoint = new URL('/v3/smtp/statistics/events', BREVO_ENDPOINT);
    endpoint.search = new URLSearchParams({
      startDate: attemptedAt.toISOString().slice(0, 10), endDate: new Date(now).toISOString().slice(0, 10),
      event: 'requests', tags: JSON.stringify([tag]), limit: '2',
    }).toString();
    const signal = AbortSignal.timeout(timeoutMs);
    const response = await fetchImpl(endpoint, {
      method: 'GET', redirect: 'error', signal, headers: { 'api-key': apiKey, Accept: 'application/json' },
    });
    if (response.status !== 200) throw new Error('BREVO_ACTIVITY_UNAVAILABLE');
    const body: { events?: unknown } | null = await response.json();
    if (signal.aborted) throw new Error('BREVO_ACTIVITY_UNAVAILABLE');
    if (!Array.isArray(body?.events) || body.events.length !== 1) return null;
    const entry = body.events[0] as { event?: unknown; tag?: unknown; date?: unknown; messageId?: unknown } | null;
    if (entry?.event !== 'requests' || entry.tag !== tag || typeof entry.date !== 'string' ||
        !isISO8601(entry.date, { strict: true, strictSeparator: true }) || !/(?:Z|[+-]\d{2}:\d{2})$/u.test(entry.date) ||
        typeof entry.messageId !== 'string' || !BREVO_MESSAGE_ID.test(entry.messageId)) return null;
    const observed = Date.parse(entry.date);
    // The activity API may report the time without milliseconds.
    return observed >= Math.floor(attempt / 1000) * 1000 && observed <= now ? entry.messageId : null;
  };
}

function mailTimeout(env: NodeJS.ProcessEnv): number {
  const timeoutMs = Number(env.MAIL_TIMEOUT_MS ?? '3000');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 30000) {
    throw new Error('MAIL_TIMEOUT_INVALID');
  }
  return timeoutMs;
}

type Provider = 'MAILPIT' | 'BREVO';

async function postMail(
  fetchImpl: typeof fetch,
  endpoint: URL,
  timeoutMs: number,
  provider: Provider,
  payload: object,
  headers: Record<string, string> = {},
): Promise<{ body: unknown; httpStatus: number }> {
  const signal = AbortSignal.timeout(timeoutMs);
  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error(signal.aborted ? `${provider}_TIMEOUT` : `${provider}_UNAVAILABLE`);
  }
  if (!response.ok) throw new Error(`${provider}_HTTP_${response.status}`);
  const receipt: unknown = await response.json().catch(() => null);
  if (signal.aborted) throw new Error(`${provider}_TIMEOUT`);
  return { body: receipt, httpStatus: response.status };
}

function readMessageId(receipt: unknown, field: 'ID' | 'messageId', pattern: RegExp, provider: Provider) {
  const id = typeof receipt === 'object' && receipt !== null
    ? (receipt as Record<string, unknown>)[field]
    : undefined;
  if (typeof id !== 'string' || !pattern.test(id)) {
    throw new Error(`${provider}_INVALID_RESPONSE`);
  }
  return id;
}
