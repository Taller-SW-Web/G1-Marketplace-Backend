import { BadRequestException, Logger } from '@nestjs/common';
import { diagnosticCorrelation, diagnosticFingerprint, qaDiagnostic } from './qa-diagnostic-log';
import { ApiErrorFilter } from '../http/api-error.filter';

describe('QA diagnostic logging', () => {
  const original = process.env.QA_DIAGNOSTIC_LOGS_ENABLED;
  const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  afterEach(() => { log.mockClear(); });
  afterAll(() => {
    if (original === undefined) delete process.env.QA_DIAGNOSTIC_LOGS_ENABLED;
    else process.env.QA_DIAGNOSTIC_LOGS_ENABLED = original;
    log.mockRestore();
  });

  it('emits nothing unless explicitly enabled', () => {
    delete process.env.QA_DIAGNOSTIC_LOGS_ENABLED;
    qaDiagnostic('provider_call_finished', { provider: 'G6', operation: 'price', outcome: 'http_success' });
    expect(log).not.toHaveBeenCalled();
  });

  it('creates stable opaque references for matching snapshots', () => {
    expect(diagnosticFingerprint({ amount: 10, count: 1 })).toBe(diagnosticFingerprint({ amount: 10, count: 1 }));
    expect(diagnosticFingerprint({ amount: 10, count: 1 })).not.toBe(diagnosticFingerprint({ amount: 11, count: 1 }));
  });

  it('emits only allowlisted metadata when enabled', () => {
    process.env.QA_DIAGNOSTIC_LOGS_ENABLED = 'true';
    qaDiagnostic('provider_call_finished', {
      provider: 'G6', operation: 'price', outcome: 'http_success',
      recipient: 'private@example.com', token: 'secret', body: 'private payload',
    } as never);
    expect(log).toHaveBeenCalledWith(JSON.stringify({ event: 'provider_call_finished', provider: 'G6', operation: 'price', outcome: 'http_success' }));
  });

  it('hashes client-provided request and correlation IDs before logging', () => {
    process.env.QA_DIAGNOSTIC_LOGS_ENABLED = 'true';
    const incomingId = '4b89f2b0-94d5-4b7f-862e-3a7a89d04d20';
    qaDiagnostic('provider_call_finished', { provider: 'G6', correlationId: incomingId, requestId: incomingId, outcome: 'http_success' });

    const logLine = String(log.mock.calls[0][0]);
    expect(logLine).toContain(diagnosticCorrelation(incomingId));
    expect(logLine).not.toContain(incomingId);
  });

  it('captures checkout validation rejections with request correlation and no request data', () => {
    process.env.QA_DIAGNOSTIC_LOGS_ENABLED = 'true';
    const fallback = { catch: jest.fn() } as never;
    const filter = new ApiErrorFilter(fallback);
    const requestId = 'Bearer credential-shaped-value';
    const request = { originalUrl: '/api/v1/checkout/orders?token=private', method: 'POST', requestId };
    const host = {
      switchToHttp: () => ({ getRequest: () => request, getResponse: () => ({ status: jest.fn(), json: jest.fn() }) }),
    } as never;
    filter.catch(new BadRequestException({ error: { code: 'INVALID_CONTACT' } }), host);
    expect(log).toHaveBeenCalledWith(JSON.stringify({ event: 'api_diagnostic_rejection', requestId: diagnosticCorrelation(requestId),
      route: 'checkout_order', method: 'POST', status: 400, code: 'INVALID_CONTACT', outcome: 'rejected' }));
    expect(log.mock.calls.flat().join(' ')).not.toContain('private');
    expect(log.mock.calls.flat().join(' ')).not.toContain(requestId);
  });
});
