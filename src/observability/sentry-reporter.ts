import { randomUUID } from 'node:crypto';

export interface ParsedSentryDsn {
  dsn: string;
  endpoint: string;
  publicKey: string;
  projectId: string;
  host: string;
}

export interface SentryErrorContext {
  service?: string;
  route?: string;
  method?: string;
  status?: number;
  requestId?: string;
  errorCode?: string;
  tags?: Record<string, string>;
}

export interface SentryCaptureResult {
  sent: boolean;
  eventId?: string;
  httpStatus?: number;
}

interface SentryStackFrame {
  filename: string;
  function: string;
  lineno?: number;
  colno?: number;
  in_app: boolean;
}

const PUBLIC_KEY_PATTERN = /^[A-Za-z0-9]{8,64}$/u;
const PROJECT_ID_PATTERN = /^\d{1,20}$/u;
const MAX_TEXT_LENGTH = 512;
const SENTRY_TIMEOUT_MS = 3000;
const SENTRY_CLIENT = 'g1-marketplace-bff/1.0';

/**
 * Parsea y valida un DSN de Sentry (solo HTTPS, sin contraseña ni query).
 * Devuelve `null` si no está configurado o es inválido (fallo seguro sin bloquear el servicio).
 */
export function parseSentryDsn(rawDsn?: string): ParsedSentryDsn | null {
  const trimmed = rawDsn?.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (
    parsed.protocol !== 'https:' ||
    !parsed.hostname ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    !PUBLIC_KEY_PATTERN.test(parsed.username)
  ) {
    return null;
  }
  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length === 0) return null;
  const projectId = segments[segments.length - 1];
  if (!PROJECT_ID_PATTERN.test(projectId)) return null;
  const prefix = segments.length > 1 ? `/${segments.slice(0, -1).join('/')}` : '';
  const endpoint = `${parsed.origin}${prefix}/api/${projectId}/envelope/`;

  return {
    dsn: trimmed,
    endpoint,
    publicKey: parsed.username,
    projectId,
    host: parsed.host,
  };
}

/** Elimina tokens, JWT, correos, cookies y pares clave=valor sensibles antes de enviar a Sentry. */
export function scrubSensitiveText(input: string): string {
  const redacted = input
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/giu, 'Bearer [REDACTED]')
    .replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/gu, '[REDACTED_JWT]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gu, '[REDACTED_EMAIL]')
    .replace(
      /\b(password|passwd|contrasena|secret|token|authorization|cookie|api[_-]?key)\s*[:=]\s*[^\s,;&"']+/giu,
      '$1=[REDACTED]',
    )
    .trim();
  return redacted.length > MAX_TEXT_LENGTH
    ? `${redacted.slice(0, MAX_TEXT_LENGTH - 1)}…`
    : redacted;
}

function normalizeFramePath(rawPath: string): string {
  const cleaned = rawPath.replace(/\\/gu, '/').replace(/^file:\/\//u, '');
  const marker = cleaned.lastIndexOf('/src/');
  if (marker >= 0) return cleaned.slice(marker + 1);
  const distMarker = cleaned.lastIndexOf('/dist/');
  if (distMarker >= 0) return cleaned.slice(distMarker + 1);
  const nmMarker = cleaned.lastIndexOf('/node_modules/');
  if (nmMarker >= 0) return cleaned.slice(nmMarker + 1);
  return cleaned.split('/').slice(-3).join('/');
}

function parseFrameLocation(raw: string): { file: string; lineno: number; colno: number } | null {
  const lastColon = raw.lastIndexOf(':');
  if (lastColon <= 0) return null;
  const secondLastColon = raw.lastIndexOf(':', lastColon - 1);
  if (secondLastColon <= 0) return null;
  const lineno = Number(raw.slice(secondLastColon + 1, lastColon));
  const colno = Number(raw.slice(lastColon + 1));
  if (!Number.isInteger(lineno) || !Number.isInteger(colno) || lineno < 0 || colno < 0) return null;
  return { file: raw.slice(0, secondLastColon), lineno, colno };
}

/** Convierte un stack trace de V8 al formato de frames de Sentry (orden antiguo -> reciente). */
export function parseStackFrames(stack?: string): SentryStackFrame[] {
  if (!stack) return [];
  const frames: SentryStackFrame[] = [];
  for (const line of stack.split('\n').slice(1, 25)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('at ')) continue;
    const body = trimmed.slice(3).trim();
    let fnName = '<anonymous>';
    let rawLoc = body;
    const openParen = body.lastIndexOf(' (');
    if (openParen > 0 && body.endsWith(')')) {
      fnName = body.slice(0, openParen).trim().slice(0, 120) || '<anonymous>';
      rawLoc = body.slice(openParen + 2, -1);
    }
    const loc = parseFrameLocation(rawLoc);
    if (!loc) continue;
    const filename = normalizeFramePath(loc.file);
    frames.push({
      function: fnName,
      filename,
      lineno: loc.lineno,
      colno: loc.colno,
      in_app: !filename.startsWith('node_modules/') && !filename.startsWith('node:'),
    });
  }
  return frames.reverse();
}

function sanitizeRoute(route?: string): string | undefined {
  if (!route) return undefined;
  return scrubSensitiveText(route.split('?')[0]).slice(0, 160);
}

export function buildSentryEnvelope(
  error: unknown,
  context: SentryErrorContext,
  parsedDsn: ParsedSentryDsn,
  env: NodeJS.ProcessEnv = process.env,
): { eventId: string; body: string } {
  const eventId = randomUUID().replace(/-/gu, '');
  const sentAt = new Date().toISOString();
  const isError = error instanceof Error;
  const errorType = isError && error.name ? error.name.slice(0, 80) : 'Error';
  const rawMessage = isError
    ? error.message || errorType
    : typeof error === 'string'
      ? error
      : 'Unhandled backend error';
  const value = scrubSensitiveText(rawMessage) || 'Unhandled backend error';
  const frames = parseStackFrames(isError ? error.stack : undefined);

  const safeTags: Record<string, string> = {
    service: context.service ?? 'g1-marketplace-backend',
  };
  const route = sanitizeRoute(context.route);
  if (route) safeTags.route = route;
  if (context.method) safeTags.method = context.method.toUpperCase().slice(0, 16);
  if (typeof context.status === 'number') safeTags.http_status = String(context.status);
  if (context.requestId) safeTags.request_id = context.requestId.slice(0, 64);
  if (context.errorCode) safeTags.error_code = context.errorCode.slice(0, 64);
  for (const [k, v] of Object.entries(context.tags ?? {})) {
    if (/^[a-z0-9_.-]{1,32}$/iu.test(k) && v) {
      safeTags[k] = scrubSensitiveText(v).slice(0, 128);
    }
  }

  const environment =
    env.SENTRY_ENVIRONMENT?.trim() ||
    env.RENDER_SERVICE_NAME?.trim() ||
    env.NODE_ENV?.trim() ||
    'production';
  const release =
    env.SENTRY_RELEASE?.trim() ||
    env.RENDER_GIT_COMMIT?.trim()?.slice(0, 12) ||
    env.GITHUB_SHA?.trim()?.slice(0, 12);

  const envelopeHeader = {
    event_id: eventId,
    sent_at: sentAt,
    dsn: parsedDsn.dsn,
    sdk: { name: 'g1.marketplace.bff', version: '1.0.0' },
  };
  const itemHeader = { type: 'event', content_type: 'application/json' };
  const eventPayload = {
    event_id: eventId,
    timestamp: Math.floor(Date.now() / 1000),
    level: 'error',
    platform: 'node',
    environment,
    ...(release ? { release } : {}),
    server_name: safeTags.service,
    tags: safeTags,
    exception: {
      values: [
        {
          type: errorType,
          value,
          ...(frames.length > 0 ? { stacktrace: { frames } } : {}),
        },
      ],
    },
  };

  return {
    eventId,
    body: `${JSON.stringify(envelopeHeader)}\n${JSON.stringify(itemHeader)}\n${JSON.stringify(eventPayload)}\n`,
  };
}

/**
 * Envía una excepción a Sentry mediante su API oficial de Envelopes.
 * Nunca lanza excepciones ni bloquea la respuesta al cliente.
 */
export async function captureExceptionToSentry(
  error: unknown,
  context: SentryErrorContext = {},
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<SentryCaptureResult> {
  if (env.SENTRY_ENABLED === 'false') return { sent: false };
  if (env.NODE_ENV === 'test' && env.SENTRY_ENABLED !== 'true') return { sent: false };

  const parsedDsn = parseSentryDsn(env.SENTRY_DSN);
  if (!parsedDsn) return { sent: false };

  const { eventId, body } = buildSentryEnvelope(error, context, parsedDsn, env);
  try {
    const response = await fetchImpl(parsedDsn.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-sentry-envelope',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${parsedDsn.publicKey}, sentry_client=${SENTRY_CLIENT}`,
      },
      body,
      signal: AbortSignal.timeout(SENTRY_TIMEOUT_MS),
    });
    return { sent: response.ok, eventId, httpStatus: response.status };
  } catch {
    return { sent: false, eventId };
  }
}

export interface ProcessErrorEmitter {
  on(event: 'unhandledRejection', listener: (reason: unknown) => void): unknown;
  on(event: 'uncaughtException', listener: (error: Error) => void): unknown;
}

/**
 * Registra captura en Sentry para rechazos no manejados (`unhandledRejection`) y excepciones
 * fatales (`uncaughtException`), esperando el envío con límite de tiempo acotado (`maxWaitMs`)
 * y terminando siempre el proceso con código 1 para no dejar Node en estado inconsistente.
 */
export function registerSentryProcessErrorHandlers(
  proc: ProcessErrorEmitter = process,
  onFatalExit: (code: number) => void = (code) => process.exit(code),
  captureFn: typeof captureExceptionToSentry = captureExceptionToSentry,
  maxWaitMs: number = SENTRY_TIMEOUT_MS + 500,
): void {
  let fatalExitScheduled = false;
  let exitCalled = false;

  const finishWithExit = (): void => {
    if (exitCalled) return;
    exitCalled = true;
    onFatalExit(1);
  };

  const handleFatalError = (route: string, error: unknown): void => {
    if (fatalExitScheduled) return;
    fatalExitScheduled = true;

    const fallbackTimer = setTimeout(() => {
      finishWithExit();
    }, maxWaitMs);
    fallbackTimer.unref?.();

    void Promise.resolve()
      .then(() => captureFn(error, { route }))
      .catch(() => undefined)
      .finally(() => {
        clearTimeout(fallbackTimer);
        finishWithExit();
      });
  };

  proc.on('unhandledRejection', (reason) => {
    handleFatalError('process.unhandledRejection', reason);
  });

  proc.on('uncaughtException', (error) => {
    handleFatalError('process.uncaughtException', error);
  });
}
