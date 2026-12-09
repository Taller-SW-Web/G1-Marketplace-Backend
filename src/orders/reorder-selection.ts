import { BadRequestException } from '@nestjs/common';
import type { ReorderSelection } from './reorder.types';

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function parseReorderSelection(body: unknown): ReorderSelection[] | undefined {
  if (body === undefined || (record(body) && Object.keys(body).length === 0)) return undefined;
  if (!record(body) || Object.keys(body).length !== 1 || !Array.isArray(body.items)) {
    throw new BadRequestException({ error: { code: 'EMPTY_BODY_REQUIRED' } });
  }
  const invalid = () => new BadRequestException({ error: { code: 'INVALID_REORDER_SELECTION' } });
  if (!body.items.length || body.items.length > 50) throw invalid();
  const seen = new Set<string>();
  return body.items.map((item: unknown) => {
    if (!record(item) || Object.keys(item).length !== 3 ||
        typeof item.sku !== 'string' || !/^[A-Za-z0-9._-]{1,100}$/.test(item.sku) || seen.has(item.sku) ||
        typeof item.quantity !== 'number' || !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 99 ||
        !record(item.unitPrice) || Object.keys(item.unitPrice).length !== 2 ||
        typeof item.unitPrice.amount !== 'number' || !Number.isFinite(item.unitPrice.amount) || item.unitPrice.amount <= 0 ||
        typeof item.unitPrice.currency !== 'string' || !/^[A-Z]{3}$/.test(item.unitPrice.currency)) throw invalid();
    seen.add(item.sku);
    return { sku: item.sku, quantity: item.quantity, unitPrice: { amount: item.unitPrice.amount, currency: item.unitPrice.currency } };
  });
}
