import { Logger } from '@nestjs/common';

const logger = new Logger('QaDiagnostic');
const SAFE_FIELDS = new Set([
  'provider', 'operation', 'mode', 'consumer', 'correlationId', 'outcome', 'httpStatus', 'durationMs',
  'flow', 'state', 'source', 'revalidationSource',
]);

/** Opt-in, allowlisted diagnostic events. Callers must pass metadata only, never payloads. */
export function qaDiagnostic(event: string, fields: Record<string, string | number | boolean | null>): void {
  if (process.env.QA_DIAGNOSTIC_LOGS_ENABLED !== 'true') return;
  const safeFields = Object.fromEntries(Object.entries(fields).filter(([key]) => SAFE_FIELDS.has(key)));
  logger.log(JSON.stringify({ event, ...safeFields }));
}
