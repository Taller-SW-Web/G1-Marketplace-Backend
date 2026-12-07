import { OrderSummary } from '../orders.types';

/** Synthetic H3 data only. It contains no real customer information. */
export interface FixtureOrder extends OrderSummary {
  ownerCustomerId: string;
  lines: Array<{ sku: string; description: string; quantity: number }>;
}

export const MOCK_ORDERS: readonly FixtureOrder[] = [
  {
    ownerCustomerId: 'customer-demo-001',
    orderId: 'PED-MOCK-001',
    state: 'PAGADO',
    total: { amount: 355, currency: 'PEN' },
    createdAt: '2026-09-27T18:30:00.000Z',
    lines: [
      { sku: 'MOCK-AERO-42', description: 'Aero 42', quantity: 2 },
      { sku: 'MOCK-CASE-01', description: 'Case 01', quantity: 1 },
    ],
  },
  {
    ownerCustomerId: 'customer-demo-001',
    orderId: 'PED-MOCK-002',
    state: 'CREADO',
    total: { amount: 129.9, currency: 'PEN' },
    createdAt: '2026-09-18T12:15:00.000Z',
    lines: [{ sku: 'MOCK-TEE-02', description: 'Tee 02', quantity: 1 }],
  },
  {
    ownerCustomerId: 'customer-demo-002',
    orderId: 'PED-MOCK-003',
    state: 'ANULADO',
    total: { amount: 74.5, currency: 'PEN' },
    createdAt: '2026-09-12T09:00:00.000Z',
    lines: [{ sku: 'MOCK-AERO-42', description: 'Aero 42', quantity: 1 }],
  },
];

export const MOCK_CUSTOMER_IDS = [
  'customer-demo-001',
  'customer-demo-002',
  'customer-demo-empty',
] as const;
