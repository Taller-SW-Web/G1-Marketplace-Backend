import { Logger } from '@nestjs/common';
import { qaDiagnostic } from './qa-diagnostic-log';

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

  it('emits only allowlisted metadata when enabled', () => {
    process.env.QA_DIAGNOSTIC_LOGS_ENABLED = 'true';
    qaDiagnostic('provider_call_finished', {
      provider: 'G6', operation: 'price', outcome: 'http_success',
      recipient: 'private@example.com', token: 'secret', body: 'private payload',
    } as never);
    expect(log).toHaveBeenCalledWith(JSON.stringify({ event: 'provider_call_finished', provider: 'G6', operation: 'price', outcome: 'http_success' }));
  });
});
