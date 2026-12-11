#!/usr/bin/env node
/**
 * O5 — Verificación controlada de envío a Sentry (sin secretos en código ni logs).
 *
 * Uso:
 *   SENTRY_DSN="<dsn-del-proyecto>" SENTRY_ENVIRONMENT="staging" node scripts/verify-sentry-o5.mjs
 *   SENTRY_DSN="<dsn>" SENTRY_SERVICE="g1-marketplace-frontend" node scripts/verify-sentry-o5.mjs --count 6
 */
import { randomUUID } from 'node:crypto';

const dsnRaw = process.env.SENTRY_DSN?.trim();
if (!dsnRaw) {
  console.error('Falta SENTRY_DSN en el entorno. Exporta la variable en tu shell (nunca la guardes en git).');
  process.exit(1);
}

let parsed;
try {
  parsed = new URL(dsnRaw);
} catch {
  console.error('SENTRY_DSN no es una URL válida.');
  process.exit(1);
}

const segments = parsed.pathname.split('/').filter(Boolean);
const projectId = segments[segments.length - 1];
const prefix = segments.length > 1 ? `/${segments.slice(0, -1).join('/')}` : '';
if (parsed.protocol !== 'https:' || !parsed.username || !/^\d+$/u.test(projectId ?? '')) {
  console.error('SENTRY_DSN inválida (debe ser HTTPS con clave pública y projectId numérico).');
  process.exit(1);
}

const countIdx = process.argv.indexOf('--count');
const requestedCount = countIdx >= 0 ? Number(process.argv[countIdx + 1]) : 1;
const count = Number.isInteger(requestedCount) && requestedCount >= 1 && requestedCount <= 10 ? requestedCount : 1;
const service = (process.env.SENTRY_SERVICE || 'g1-marketplace-backend').trim();
const environment = (process.env.SENTRY_ENVIRONMENT || 'staging').trim();
const endpoint = `${parsed.origin}${prefix}/api/${projectId}/envelope/`;

for (let i = 1; i <= count; i += 1) {
  const eventId = randomUUID().replace(/-/gu, '');
  const sentAt = new Date().toISOString();
  const envelopeHeader = {
    event_id: eventId,
    sent_at: sentAt,
    dsn: dsnRaw,
    sdk: { name: 'g1.marketplace.o5.verify', version: '1.0.0' },
  };
  const itemHeader = { type: 'event', content_type: 'application/json' };
  const payload = {
    event_id: eventId,
    timestamp: Math.floor(Date.now() / 1000),
    level: 'error',
    platform: service.includes('frontend') ? 'javascript' : 'node',
    environment,
    server_name: service,
    tags: {
      service,
      verification: 'o5-sentry-smoke',
      attempt: String(i),
    },
    exception: {
      values: [
        {
          type: 'O5SentryVerificationError',
          value: `Evento controlado de verificación O5 (${service}, intento ${i}/${count})`,
          stacktrace: {
            frames: [
              {
                filename: 'scripts/verify-sentry-o5.mjs',
                function: 'verifySentryO5',
                lineno: 1,
                in_app: true,
              },
            ],
          },
        },
      ],
    },
  };

  const body = `${JSON.stringify(envelopeHeader)}\n${JSON.stringify(itemHeader)}\n${JSON.stringify(payload)}\n`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-sentry-envelope',
      'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${parsed.username}, sentry_client=g1-marketplace-o5-verify/1.0`,
    },
    body,
    signal: AbortSignal.timeout(8000),
  });
  console.log(JSON.stringify({ attempt: i, service, environment, projectId, httpStatus: res.status, eventId }));
  if (!res.ok) process.exit(1);
}
