import type { CheckoutOperation, Prisma } from '@prisma/client';
import { lockCartOwner } from '../cart/cart-owner-lock';

export type PurchasedCartItem = { id: string; quantity: number };
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;

export function readPurchasedCartItems(snapshot: Prisma.JsonValue | null | undefined): PurchasedCartItem[] {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return [];
  const items = snapshot.purchasedCartItems;
  if (!Array.isArray(items)) return [];
  const result = new Map<string, PurchasedCartItem>();
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item) ||
        typeof item.id !== 'string' || !UUID.test(item.id) || result.has(item.id) ||
        typeof item.quantity !== 'number' || !Number.isSafeInteger(item.quantity) || item.quantity < 1) return [];
    result.set(item.id, { id: item.id, quantity: item.quantity });
  }
  return [...result.values()];
}

export async function removePurchasedCartItems(tx: Prisma.TransactionClient,
  operation: Pick<CheckoutOperation, 'customerId' | 'cartId' | 'preparedQuoteSnapshot'>): Promise<void> {
  const purchased = readPurchasedCartItems(operation.preparedQuoteSnapshot);
  if (!purchased.length) return;
  await lockCartOwner(tx, { customerId: operation.customerId });
  const cart = await tx.cart.findFirst({
    where: { id: operation.cartId, customerId: operation.customerId, state: 'ACTIVE' },
    select: { items: { where: { id: { in: purchased.map(({ id }) => id) } }, select: { id: true, quantity: true } } },
  });
  if (!cart?.items.length) return;

  for (const item of cart.items) {
    const purchasedQuantity = purchased.find(({ id }) => id === item.id)!.quantity;
    if (item.quantity <= purchasedQuantity) await tx.cartItem.delete({ where: { id: item.id } });
    else await tx.cartItem.update({ where: { id: item.id }, data: { quantity: { decrement: purchasedQuantity } } });
  }
  await tx.cart.update({ where: { id: operation.cartId }, data: { version: { increment: 1 } } });
}
