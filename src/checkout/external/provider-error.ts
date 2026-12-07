export class ProviderError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly retryAfterSeconds?: number,
    readonly diagnostic?: { kind: 'configuration' | 'timeout' | 'transport' | 'http_response' | 'invalid_response'; httpStatus?: number },
  ) {
    super(code);
    this.name = 'ProviderError';
  }
}
