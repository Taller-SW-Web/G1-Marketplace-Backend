import { Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';

const logger = new Logger('QaDiagnostic');
const SAFE_FIELDS = new Set([
  'provider', 'operation', 'mode', 'consumer', 'correlationId', 'outcome', 'httpStatus', 'durationMs',
  'flow', 'state', 'source', 'shippingSource', 'revalidationSource', 'requestId', 'status', 'code',
  'orderState', 'recoveryRequired', 'reason', 'attemptCount', 'retryCount', 'delayMs', 'pricingSource',
  'inventorySource', 'eventType', 'queue', 'retryNumber',
  'benefitApplied', 'snapshotHash', 'subtotalAmount', 'discountAmount', 'shippingAmount', 'totalAmount',
  'currency', 'lineCount', 'quotedAt', 'estimatedDays', 'available', 'itemCount', 'retryAfterSeconds',
  'quoteExpiresAt', 'priceAmount', 'priceVersion', 'quantityRevalidation',
  'route', 'method',
  'previousState',
  'priceOrigin', 'validFrom', 'validUntil', 'couponApplied', 'couponValid', 'availabilityState', 'availableLineCount',
  'unavailableLineCount', 'quoteType', 'coverageAvailable', 'discountAmount',
  'createdAt', 'totalElements', 'pageNumber', 'pageSize',
]);

/** Stable, non-reversible diagnostic reference for an internal opaque ID. */
export function diagnosticCorrelation(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 24);
}

export function diagnosticFingerprint(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value) ?? 'undefined').digest('hex').slice(0, 24);
}

/** Opt-in, allowlisted diagnostic events. Callers must pass metadata only, never payloads. */
export function qaDiagnostic(event: string, fields: Record<string, string | number | boolean | null>): void {
  if (process.env.QA_DIAGNOSTIC_LOGS_ENABLED !== 'true' || !/^[a-z][a-z0-9_]{1,63}$/u.test(event)) return;
  const safeFields = Object.fromEntries(Object.entries(fields).filter(([key]) => SAFE_FIELDS.has(key)));
  if (typeof safeFields.correlationId === 'string') safeFields.correlationId = diagnosticCorrelation(safeFields.correlationId);
  if (typeof safeFields.requestId === 'string') safeFields.requestId = diagnosticCorrelation(safeFields.requestId);
  logger.log(JSON.stringify({ event, ...safeFields }));
}
