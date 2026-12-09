import { Inject, Injectable, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { CheckoutOperationState } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import {
  ListOrdersQuery,
  ORDERS_PROVIDER,
  OrdersHistoryResponse,
  OrdersProvider,
  ReorderOrder,
  OrderDetail,
  OrderTotal,
} from './orders.types';
import { MOCK_CUSTOMER_IDS } from './fixtures/orders.fixture';
import { PrismaService } from '../prisma/prisma.service';
import { parseShipmentStatusUpdatedEvent } from '../webhooks/ventas/shipment-event';
import { G2TrackingProvider } from './providers/g2-tracking.provider';

@Injectable()
export class OrdersService {
  constructor(
    private readonly config: ConfigService,
    @Inject(ORDERS_PROVIDER) private readonly provider: OrdersProvider,
    private readonly prisma: PrismaService,
    @Optional() private readonly g2Tracking?: G2TrackingProvider,
  ) {}

  async listMyOrders(
    customerId: string,
    query: ListOrdersQuery,
    accessToken: string,
  ): Promise<OrdersHistoryResponse> {
    const source = this.config.get<string>('ORDERS_SOURCE', 'unconfigured');
    const environment = this.config.get<string>('NODE_ENV', 'development');

    if (source === 'real' && environment !== 'test') {
      return this.provider.listForCustomer(customerId, query, accessToken);
    }
    if (source !== 'mock' || environment === 'production') {
      throw new ServiceUnavailableException({
        error: { code: 'ORDERS_INTEGRATION_UNAVAILABLE' },
      });
    }

    if (
      !(MOCK_CUSTOMER_IDS as readonly string[]).includes(customerId)
    ) {
      throw new ServiceUnavailableException({
        error: { code: 'MOCK_CUSTOMER_NOT_CONFIGURED' },
      });
    }

    return this.provider.listForCustomer(customerId, query, accessToken);
  }

  async getOrderForCustomer(customerId: string, orderId: string, accessToken: string, includeTrackingContact = false) {
    const source = this.config.get<string>('ORDERS_SOURCE', 'unconfigured');
    const environment = this.config.get<string>('NODE_ENV', 'development');
    if (source === 'real' && environment !== 'test') {
      return includeTrackingContact
        ? this.provider.getForCustomer(orderId, accessToken, customerId, true)
        : this.provider.getForCustomer(orderId, accessToken, customerId);
    }
    if (source !== 'mock' || environment === 'production') {
      throw new ServiceUnavailableException({ error: { code: 'ORDERS_INTEGRATION_UNAVAILABLE' } });
    }
    if (!(MOCK_CUSTOMER_IDS as readonly string[]).includes(customerId)) {
      throw new ServiceUnavailableException({ error: { code: 'MOCK_CUSTOMER_NOT_CONFIGURED' } });
    }
    return this.provider.getForCustomer(orderId, accessToken, customerId);
  }

  async getOrderDetail(customerId: string, orderId: string, accessToken: string): Promise<OrderDetail> {
    const order = await this.getOrderForCustomer(customerId, orderId, accessToken);
    if (order.orderId !== orderId) throw new NotFoundException({ error: { code: 'ORDER_NOT_FOUND' } });
    if (this.config.get<string>('ORDERS_SOURCE') !== 'real' ||
        (order.payment?.subtotal !== undefined && order.payment.discount !== undefined && order.payment.shipping !== undefined)) {
      return order;
    }

    // A failure to read optional historical amounts must not hide the authorized order.
    const checkout = await this.prisma.checkoutOperation.findFirst({
      where: { customerId, externalOrderId: orderId, state: CheckoutOperationState.SUCCEEDED },
      orderBy: [{ completedAt: 'desc' }, { id: 'desc' }],
      select: { preparedQuoteSnapshot: true },
    }).catch(() => null);
    const snapshot = checkout?.preparedQuoteSnapshot;
    if (typeof snapshot !== 'object' || snapshot === null || Array.isArray(snapshot)) return order;

    const subtotal = snapshotCents(snapshot.subtotal, order.total);
    const discount = snapshotCents(snapshot.discount, order.total);
    const shipping = snapshotCents(snapshot.shipping, order.total);
    if (subtotal === undefined || discount === undefined || shipping === undefined ||
        subtotal - discount + shipping !== Math.round(order.total.amount * 100)) return order;

    const payment = { subtotal: subtotal / 100, discount: discount / 100, shipping: shipping / 100 };
    if (Object.entries(payment).some(([key, value]) => {
      const fromSales = order.payment?.[key as keyof typeof payment];
      return fromSales !== undefined && Math.round(fromSales * 100) !== Math.round(value * 100);
    })) return order;
    return { ...order, payment };
  }

  async getOrderForReorder(customerId: string, orderId: string, accessToken: string): Promise<ReorderOrder> {
    const source = this.config.get<string>('ORDERS_SOURCE', 'unconfigured');
    const environment = this.config.get<string>('NODE_ENV', 'development');
    if (source === 'real' && environment !== 'test') {
      if (!this.provider.getForReorder) {
        throw new ServiceUnavailableException({ error: { code: 'ORDERS_INTEGRATION_UNAVAILABLE' } });
      }
      return this.provider.getForReorder(orderId, accessToken, customerId);
    }
    if (source !== 'mock' || environment === 'production') {
      throw new ServiceUnavailableException({ error: { code: 'ORDERS_INTEGRATION_UNAVAILABLE' } });
    }
    if (!(MOCK_CUSTOMER_IDS as readonly string[]).includes(customerId)) {
      throw new ServiceUnavailableException({ error: { code: 'MOCK_CUSTOMER_NOT_CONFIGURED' } });
    }
    if (!this.provider.getForReorder) {
      throw new ServiceUnavailableException({ error: { code: 'ORDERS_INTEGRATION_UNAVAILABLE' } });
    }
    return this.provider.getForReorder(orderId, accessToken, customerId);
  }

  async getMyOrderTracking(customerId: string, orderId: string, accessToken: string) {
    // G5 authorizes the buyer before the local inbox can be consulted.
    const summary = await this.getOrderForCustomer(customerId, orderId, accessToken, true);
    if (summary.orderId !== orderId) {
      throw new NotFoundException({ error: { code: 'ORDER_NOT_FOUND' } });
    }

    // Ownership remains verified by G5 before the independent dispatch read.
    // G2 is explicitly selected; a failure never falls back to the local inbox.
    const orderMilestones = summary.history?.filter(({ state }) => state === 'PAGADO' || state === 'EN_PREPARACION');
    const context = {
      ...(summary.delivery ? { delivery: summary.delivery } : {}),
      ...(summary.maskedContact ? { maskedContact: summary.maskedContact } : {}),
      ...(orderMilestones?.length ? { orderMilestones } : {}),
    };
    const trackingSource = this.config.get<string>('ORDERS_TRACKING_SOURCE', 'g5-inbox');
    if (trackingSource === 'g2') {
      if (!this.g2Tracking) {
        throw new ServiceUnavailableException({ error: { code: 'TRACKING_UNAVAILABLE' } });
      }
      const tracking = await this.g2Tracking.getTracking(orderId);
      if (!tracking) return null;
      const beforeDispatch = ['CREADO', 'PAGADO', 'EN_PREPARACION', 'PREPARANDO', 'ASIGNADO', 'PROGRAMADO', 'PENDIENTE'];
      const shipmentStarted = tracking.milestones.some(({ state }) =>
        ['DESPACHADO', 'EN_CAMINO', 'EN_RUTA', 'EN_TRANSITO', 'ENTREGADO'].includes(state.toUpperCase()),
      );
      return beforeDispatch.includes(tracking.state.toUpperCase()) && !shipmentStarted ? null : { ...tracking, ...context };
    }
    if (trackingSource !== 'g5-inbox') {
      throw new ServiceUnavailableException({ error: { code: 'TRACKING_UNAVAILABLE' } });
    }

    let state = summary.state;
    let trackingNumber: string | undefined;
    let estimatedDelivery: string | undefined;
    const milestones: Array<{ state: string; at: string }> = [];

    if (this.config.get<string>('ORDERS_SOURCE') === 'real') {
      const rows = await this.prisma.shipmentEventInbox.findMany({
        where: { orderId },
        select: { payload: true },
      });
      const events = rows.flatMap(({ payload }) => {
        const event = parseShipmentStatusUpdatedEvent(payload);
        return event?.data.orderId === orderId && (
          event.data.publicStatus === 'DESPACHADO' || event.data.publicStatus === 'ENTREGADO'
        ) ? [event] : [];
      }).sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)
        || a.eventId.localeCompare(b.eventId));

      const seenMilestones = new Set<string>();
      for (const { data, timestamp } of events) {
        const at = new Date(timestamp).toISOString();
        const key = `${data.publicStatus}:${at}`;
        if (!seenMilestones.has(key)) {
          seenMilestones.add(key);
          milestones.push({ state: data.publicStatus, at });
        }
        // An out-of-order dispatch cannot regress a delivered or cancelled order.
        if (state === 'ANULADO') continue;
        if (state === 'ENTREGADO' && data.publicStatus === 'DESPACHADO') {
          trackingNumber ??= data.trackingNumber;
          continue;
        }
        state = data.publicStatus;
        trackingNumber = data.trackingNumber;
        estimatedDelivery = data.estimatedDeliveryDate ?? undefined;
      }
    }

    if (state === 'CREADO' || state === 'PAGADO' || state === 'EN_PREPARACION') return null;
    return {
      state,
      ...(trackingNumber ? { trackingNumber } : {}),
      ...(estimatedDelivery ? { estimatedDelivery } : {}),
      milestones,
      ...context,
    };
  }
}

function snapshotCents(value: unknown, total: OrderTotal): number | undefined {
  if (typeof value !== 'object' || value === null || !('amount' in value) || !('currency' in value) ||
      value.currency !== total.currency || typeof value.amount !== 'number' || value.amount < 0) return undefined;
  const cents = Math.round(value.amount * 100);
  return Number.isSafeInteger(cents) ? cents : undefined;
}
