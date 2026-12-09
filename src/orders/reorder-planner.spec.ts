import { planReorder } from './reorder-planner';

describe('planReorder', () => {
  it('adds only currently available quantities and reports partial adjustments', () => {
    const plan = planReorder(
      [
        { sku: 'A', description: 'A', quantity: 3 },
        { sku: 'A', description: 'A', quantity: 2 },
        { sku: 'B', description: 'B', quantity: 1 },
      ],
      [{ sku: 'A', quantity: 97 }],
      new Map([
        ['A', { status: 'AVAILABLE', maxAdditionalQuantity: 5 }],
        ['B', { status: 'OUT_OF_STOCK' }],
      ]),
    );
    expect(plan).toEqual({
      toAdd: [{ sku: 'A', quantity: 2 }],
      adjustments: [{ sku: 'A', reason: 'STOCK_LIMIT' }, { sku: 'B', reason: 'OUT_OF_STOCK' }],
    });
  });

  it('never derives a price from historical purchase lines', () => {
    const plan = planReorder(
      [{ sku: 'A', description: 'A', quantity: 1 }],
      [],
      new Map([['A', { status: 'AVAILABLE', maxAdditionalQuantity: 1 }]]),
    );
    expect(plan.toAdd).toEqual([{ sku: 'A', quantity: 1 }]);
    expect(plan.toAdd[0]).not.toHaveProperty('unitPrice');
  });

  it('rejects malformed historical quantities before any cart mutation', () => {
    expect(() => planReorder(
      [{ sku: 'A', description: 'A', quantity: 0 }],
      [], new Map(),
    )).toThrow(TypeError);
  });
});
