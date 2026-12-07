import { ForbiddenException, Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { SecurityUserEvent } from './security-user-event';
import {
  RecordSecurityUserEventResult,
  SecurityUserEventInboxService,
} from './security-user-event-inbox.service';

export type SecurityUserReactionResult = RecordSecurityUserEventResult | 'stale';

const INVALIDATION_STATUS_BY_EVENT: Record<string, string> = {
  'usuario.bloqueado': 'BLOCKED',
  'usuario.eliminado': 'DEACTIVATED',
  'usuario.desactivado': 'DEACTIVATED',
  'usuario.roles_cambiados': 'ROLE_CHANGED',
};

@Injectable()
export class SecurityUserReactionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inbox: SecurityUserEventInboxService,
    @Optional() private readonly config?: ConfigService,
  ) {}

  async handleEvent(event: SecurityUserEvent): Promise<SecurityUserReactionResult> {
    return this.prisma.$transaction(async (tx) => {
      const receipt = await this.inbox.recordWithClient(tx, event);
      if (receipt === 'duplicate') return 'duplicate';

      const invalidationStatus = INVALIDATION_STATUS_BY_EVENT[event.eventType];
      const isRestorationEvent =
        event.eventType === 'usuario.desbloqueado' || event.eventType === 'usuario.reactivado';
      if (!invalidationStatus && !isRestorationEvent) {
        return 'recorded';
      }

      const occurredAt = new Date(event.occurredAt);
      if (typeof (tx as { $executeRaw?: unknown }).$executeRaw === 'function') {
        // Serialize per-user state transitions across concurrent transactions, even before a row exists.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(CAST(${event.userId} AS text), 0))`;
      }
      const existingState = await tx.securityUserState.findUnique({
        where: { userId: event.userId },
        select: { status: true, invalidatedAt: true, lastEventOccurredAt: true },
      });
      const latestAppliedAt = existingState?.lastEventOccurredAt ?? existingState?.invalidatedAt ?? null;
      // Discard out-of-order events older than the latest event applied to this user.
      if (latestAppliedAt && occurredAt.getTime() < latestAppliedAt.getTime()) {
        return 'stale';
      }

      if (invalidationStatus) {
        // A role change must not downgrade an active BLOCKED or DEACTIVATED restriction.
        const effectiveStatus = event.eventType === 'usuario.roles_cambiados'
          && (existingState?.status === 'BLOCKED' || existingState?.status === 'DEACTIVATED')
          ? existingState.status
          : invalidationStatus;

        await tx.securityUserState.upsert({
          where: { userId: event.userId },
          create: {
            userId: event.userId,
            status: effectiveStatus,
            invalidatedAt: occurredAt,
            lastEventOccurredAt: occurredAt,
            lastEventId: event.eventId,
            lastEventType: event.eventType,
          },
          update: {
            status: effectiveStatus,
            invalidatedAt: occurredAt,
            lastEventOccurredAt: occurredAt,
            lastEventId: event.eventId,
            lastEventType: event.eventType,
          },
        });
        await tx.authSession.deleteMany({ where: { customerId: event.userId } });
        await tx.wishlistItem.deleteMany({ where: { customerId: event.userId } });
        await tx.cartItem.deleteMany({ where: { cart: { customerId: event.userId } } });
        // Preserve carts linked to checkout_operations to keep checkout history intact and avoid FK failure.
        await tx.cart.deleteMany({
          where: { customerId: event.userId, checkoutOperations: { none: {} } },
        });
        await tx.cart.updateMany({
          where: { customerId: event.userId, checkoutOperations: { some: {} }, state: 'ACTIVE' },
          data: { state: 'ABANDONED' },
        });
        return 'recorded';
      }

      await tx.securityUserState.upsert({
        where: { userId: event.userId },
        create: {
          userId: event.userId,
          status: 'ACTIVE',
          lastEventOccurredAt: occurredAt,
          lastEventId: event.eventId,
          lastEventType: event.eventType,
        },
        update: {
          status: 'ACTIVE',
          lastEventOccurredAt: occurredAt,
          lastEventId: event.eventId,
          lastEventType: event.eventType,
        },
      });
      return 'recorded';
    });
  }

  async assertUserAllowed(userId: string, tokenIssuedAtMs?: number): Promise<void> {
    const enabled = this.config?.get<unknown>('SECURITY_EVENTS_ENABLED');
    if (this.config && enabled !== true && enabled !== 'true') return;

    const state = await this.prisma.securityUserState.findUnique({
      where: { userId },
      select: { status: true, invalidatedAt: true },
    });
    if (!state) return;

    if (state.status === 'BLOCKED' || state.status === 'DEACTIVATED') {
      throw new ForbiddenException({ error: { code: 'USER_ACCESS_BLOCKED' } });
    }
    if (state.status === 'ROLE_CHANGED' && state.invalidatedAt) {
      if (tokenIssuedAtMs === undefined || tokenIssuedAtMs < state.invalidatedAt.getTime()) {
        throw new UnauthorizedException({ error: { code: 'SESSION_INVALIDATED' } });
      }
    }
  }

  async assertNoUnreconciledStates(): Promise<void> {
    const unreconciledCount = await this.prisma.securityUserState.count({
      where: { lastEventOccurredAt: null },
    });
    if (unreconciledCount > 0) {
      throw new Error(
        `Cannot start security event consumer with ${unreconciledCount} unreconciled security_user_states row(s) missing last_event_occurred_at; reconcile against G7 before enabling SECURITY_EVENTS_ENABLED`,
      );
    }
  }
}
