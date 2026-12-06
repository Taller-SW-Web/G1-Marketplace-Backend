import type { Prisma } from '@prisma/client';

export async function lockCartOwner(tx: Prisma.TransactionClient, { customerId, sessionHash }:
  { customerId?: string; sessionHash?: string }): Promise<void> {
  const owner = customerId ? `customer:${customerId}` : `session:${sessionHash}`;
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`cart:${owner}`}, 0))::text`;
}
