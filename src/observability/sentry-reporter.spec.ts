import { EventEmitter } from 'node:events';
import { ArgumentsHost, HttpException, ServiceUnavailableException } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { ApiErrorFilter } from '../http/api-error.filter';
import {
  buildSentryEnvelope,
  captureExceptionToSentry,
  parseSentryDsn,
  parseStackFrames,
  registerSentryProcessErrorHandlers,
  scrubSensitiveText,
} from './sentry-reporter';

const SAMPLE_DSN = 'https://samplepublickeyvalue@o42.ingest.example.test/987654';

describe('O5 — Sentry error reporter (Backend)', () => {
  it('parses valid HTTPS Sentry DSNs (including path prefixes) and rejects invalid or non-HTTPS ones', () => {
    expect(parseSentryDsn(SAMPLE_DSN)).toEqual({
      dsn: SAMPLE_DSN,
      endpoint: 'https://o42.ingest.example.test/api/987654/envelope/',
      publicKey: 'samplepublickeyvalue',
      projectId: '987654',
      host: 'o42.ingest.example.test',
    });

    expect(parseSentryDsn('https://samplepublickeyvalue@sentry.example.test/subpath/12345')).toMatchObject({
      endpoint: 'https://sentry.example.test/subpath/api/12345/envelope/',
      projectId: '12345',
    });

    expect(parseSentryDsn(undefined)).toBeNull();
    expect(parseSentryDsn('')).toBeNull();
    expect(parseSentryDsn('http://samplepublickeyvalue@o42.ingest.example.test/987654')).toBeNull();
    expect(parseSentryDsn(['https://samplepublickeyvalue', 'unusedpass@o42.ingest.example.test/987654'].join(':'))).toBeNull();
    expect(parseSentryDsn('https://samplepublickeyvalue@o42.ingest.example.test/not-numeric')).toBeNull();
  });

  it('scrubs Bearer tokens, JWTs, emails and secret pairs before reporting', () => {
    const sampleJwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NTY3OCJ9', 'sig12345678'].join('.');
    const dirty =
      `Auth failed for buyer@example.com with Bearer tok_sample_123 and ${sampleJwt} and cookie=g1_session=abc`;
    const clean = scrubSensitiveText(dirty);
    expect(clean).not.toContain('buyer@example.com');
    expect(clean).not.toContain('tok_sample_123');
    expect(clean).not.toContain('eyJhbGci');
    expect(clean).not.toContain('g1_session=abc');
    expect(clean).toContain('[REDACTED_EMAIL]');
    expect(clean).toContain('Bearer [REDACTED]');
    expect(clean).toContain('[REDACTED_JWT]');
  });

  it('builds a valid NDJSON Sentry envelope with reversed stack frames and sanitized tags', () => {
    const parsed = parseSentryDsn(SAMPLE_DSN)!;
    const err = new Error('Timeout calling provider for user@example.org');
    const frames = parseStackFrames(err.stack);
    expect(frames.length).toBeGreaterThan(0);

    const { eventId, body } = buildSentryEnvelope(
      err,
      {
        route: '/api/v1/checkout/quotes?token=secret123',
        method: 'post',
        status: 503,
        requestId: 'req-o5-001',
        errorCode: 'QUOTE_UNAVAILABLE',
      },
      parsed,
      { NODE_ENV: 'production', RENDER_GIT_COMMIT: 'abcdef1234567890' },
    );

    expect(eventId).toMatch(/^[a-f0-9]{32}$/u);
    const [envLine, itemLine, payloadLine] = body.trim().split('\n');
    expect(JSON.parse(envLine)).toMatchObject({ event_id: eventId, dsn: SAMPLE_DSN });
    expect(JSON.parse(itemLine)).toEqual({ type: 'event', content_type: 'application/json' });
    const payload = JSON.parse(payloadLine);
    expect(payload).toMatchObject({
      event_id: eventId,
      level: 'error',
      platform: 'node',
      environment: 'production',
      release: 'abcdef123456',
      tags: {
        service: 'g1-marketplace-backend',
        route: '/api/v1/checkout/quotes',
        method: 'POST',
        http_status: '503',
        request_id: 'req-o5-001',
        error_code: 'QUOTE_UNAVAILABLE',
      },
    });
    expect(payload.exception.values[0].value).toContain('[REDACTED_EMAIL]');
    expect(payload.exception.values[0].value).not.toContain('user@example.org');
  });

  it('posts envelope with X-Sentry-Auth when configured and degrades silently on failure', async () => {
    const fetchOk = jest.fn(async () => new Response('{"id":"1"}', { status: 200 }));
    const res = await captureExceptionToSentry(
      new Error('Unexpected failure'),
      { route: '/api/v1/carts/current', method: 'GET', status: 500, requestId: 'req-1' },
      { NODE_ENV: 'production', SENTRY_DSN: SAMPLE_DSN },
      fetchOk as unknown as typeof fetch,
    );
    expect(res.sent).toBe(true);
    expect(res.httpStatus).toBe(200);
    expect(fetchOk).toHaveBeenCalledTimes(1);
    const [url, init] = fetchOk.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://o42.ingest.example.test/api/987654/envelope/');
    expect((init.headers as Record<string, string>)['X-Sentry-Auth']).toContain('sentry_key=samplepublickeyvalue');

    const fetchDown = jest.fn(async () => {
      throw new Error('network down');
    });
    const failed = await captureExceptionToSentry(
      new Error('Unexpected failure'),
      {},
      { NODE_ENV: 'production', SENTRY_DSN: SAMPLE_DSN },
      fetchDown as unknown as typeof fetch,
    );
    expect(failed.sent).toBe(false);

    // No-op when DSN is absent or NODE_ENV=test without explicit opt-in.
    const skipped = await captureExceptionToSentry(
      new Error('Skipped in test'),
      {},
      { NODE_ENV: 'test', SENTRY_DSN: SAMPLE_DSN },
      fetchOk as unknown as typeof fetch,
    );
    expect(skipped.sent).toBe(false);
    expect(fetchOk).toHaveBeenCalledTimes(1);
  });

  it('ApiErrorFilter reports 5xx errors to Sentry and skips expected 4xx errors', async () => {
    const prevDsn = process.env.SENTRY_DSN;
    const prevEnabled = process.env.SENTRY_ENABLED;
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{}', { status: 200 }));
    process.env.SENTRY_DSN = SAMPLE_DSN;
    process.env.SENTRY_ENABLED = 'true';

    try {
      const fallback = { catch: jest.fn() } as unknown as BaseExceptionFilter;
      const filter = new ApiErrorFilter(fallback);
      const makeHost = (url: string) =>
        ({
          switchToHttp: () => ({
            getRequest: () => ({ originalUrl: url, method: 'POST', requestId: 'req-filter-1' }),
            getResponse: () => ({ status: jest.fn().mockReturnThis(), json: jest.fn() }),
          }),
        }) as unknown as ArgumentsHost;

      filter.catch(new HttpException({ code: 'BAD_INPUT' }, 400), makeHost('/api/v1/carts/current/items'));
      await new Promise((r) => setImmediate(r));
      expect(fetchSpy).not.toHaveBeenCalled();

      filter.catch(
        new ServiceUnavailableException({ code: 'COMMERCE_DATA_UNAVAILABLE' }),
        makeHost('/api/v1/carts/current/items'),
      );
      await new Promise((r) => setImmediate(r));
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      fetchSpy.mockRestore();
      if (prevDsn === undefined) delete process.env.SENTRY_DSN;
      else process.env.SENTRY_DSN = prevDsn;
      if (prevEnabled === undefined) delete process.env.SENTRY_ENABLED;
      else process.env.SENTRY_ENABLED = prevEnabled;
    }
  });

  it('registerSentryProcessErrorHandlers waits for Sentry delivery before exit(1) on uncaughtException and unhandledRejection', async () => {
    // 1) uncaughtException espera a que concluya el envío antes de salir con código 1.
    const emitter1 = new EventEmitter();
    const exitSpy1 = jest.fn();
    let resolveUncaught!: () => void;
    const captureSpy1 = jest.fn(
      () =>
        new Promise<{ sent: boolean; eventId: string; httpStatus: number }>((resolve) => {
          resolveUncaught = () => resolve({ sent: true, eventId: 'evt-uncaught', httpStatus: 200 });
        }),
    );

    registerSentryProcessErrorHandlers(
      emitter1,
      exitSpy1,
      captureSpy1 as unknown as typeof captureExceptionToSentry,
      500,
    );

    const fatalErr = new Error('Uncaught crash');
    emitter1.emit('uncaughtException', fatalErr);
    emitter1.emit('uncaughtException', new Error('Duplicate fatal ignored'));
    await new Promise((r) => setImmediate(r));
    expect(captureSpy1).toHaveBeenCalledTimes(1);
    expect(captureSpy1).toHaveBeenCalledWith(fatalErr, { route: 'process.uncaughtException' });
    expect(exitSpy1).not.toHaveBeenCalled();

    resolveUncaught();
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    expect(exitSpy1).toHaveBeenCalledTimes(1);
    expect(exitSpy1).toHaveBeenCalledWith(1);

    // 2) unhandledRejection también espera al envío y termina con código 1.
    const emitter2 = new EventEmitter();
    const exitSpy2 = jest.fn();
    let resolveRejection!: () => void;
    const captureSpy2 = jest.fn(
      () =>
        new Promise<{ sent: boolean; eventId: string; httpStatus: number }>((resolve) => {
          resolveRejection = () => resolve({ sent: true, eventId: 'evt-rej', httpStatus: 200 });
        }),
    );

    registerSentryProcessErrorHandlers(
      emitter2,
      exitSpy2,
      captureSpy2 as unknown as typeof captureExceptionToSentry,
      500,
    );

    const rejectionErr = new Error('Unhandled promise failure');
    emitter2.emit('unhandledRejection', rejectionErr);
    await new Promise((r) => setImmediate(r));
    expect(captureSpy2).toHaveBeenCalledWith(rejectionErr, { route: 'process.unhandledRejection' });
    expect(exitSpy2).not.toHaveBeenCalled();

    resolveRejection();
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    expect(exitSpy2).toHaveBeenCalledTimes(1);
    expect(exitSpy2).toHaveBeenCalledWith(1);

    // 3) Si el envío se cuelga, el límite de tiempo fuerza exit(1) una sola vez sin colgar el proceso.
    const emitter3 = new EventEmitter();
    const exitSpy3 = jest.fn();
    let resolveSlow!: () => void;
    const slowCapture = jest.fn(
      () =>
        new Promise<{ sent: boolean }>((resolve) => {
          resolveSlow = () => resolve({ sent: false });
        }),
    );

    registerSentryProcessErrorHandlers(
      emitter3,
      exitSpy3,
      slowCapture as unknown as typeof captureExceptionToSentry,
      25,
    );

    emitter3.emit('uncaughtException', new Error('Slow Sentry transport'));
    await new Promise((r) => setTimeout(r, 60));
    expect(exitSpy3).toHaveBeenCalledTimes(1);
    expect(exitSpy3).toHaveBeenCalledWith(1);

    resolveSlow();
    await new Promise((r) => setImmediate(r));
    expect(exitSpy3).toHaveBeenCalledTimes(1);
  });
});
