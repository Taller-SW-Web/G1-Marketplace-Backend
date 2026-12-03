import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { CartService } from '../cart/cart.service';
import { PrismaService } from '../prisma/prisma.service';
import { OrdersService } from './orders.service';
import { planReorder, ReorderEligibility } from './reorder-planner';
import { REORDER_COMMERCE_PROVIDER, ReorderCommerceProvider, ReorderResult } from './reorder.types';
import { CHECKOUT_G6_PIN } from '../checkout/external/g6-checkout.provider';

const customerIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const idempotencyKeyPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

@Injectable()
export class ReorderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
    private readonly cart: CartService,
    private readonly config: ConfigService,
    @Inject(REORDER_COMMERCE_PROVIDER) private readonly commerce: ReorderCommerceProvider,
  ) {}

  async reorder(customerId: string | undefined, orderId: string, rawIdempotencyKey: string, accessToken: string): Promise<{ data: ReorderResult }> {
    if (!customerId || !customerIdPattern.test(customerId)) {
      throw new UnauthorizedException({ error: { code: 'UNAUTHENTICATED' } });
    }
    if (!/^[A-Za-z0-9-]{1,100}$/.test(orderId)) {
      throw new BadRequestException({ error: { code: 'INVALID_ORDER_ID' } });
    }
    if (!idempotencyKeyPattern.test(rawIdempotencyKey)) {
      throw new BadRequestException({ error: { code: 'IDEMPOTENCY_KEY_REQUIRED' } });
    }
    const enabled = String(this.config.get('REORDER_ENABLED', 'false')).toLowerCase() === 'true';
    const source = this.config.get<string>('REORDER_SOURCE', 'mock');
    const environment = this.config.get<string>('NODE_ENV', 'development');
    const ordersSource = this.config.get<string>('ORDERS_SOURCE', 'unconfigured');
    const mockMode = source === 'mock' && environment === 'test' && ordersSource === 'mock';
    const g6Mode = source === 'g6' && environment !== 'test' && ordersSource === 'real' &&
      this.config.get<boolean>('USE_MOCKS', false) === false &&
      this.config.get<string>('AUTH_ENABLED') === 'true' &&
      this.config.get<string>('G5_SALES_INTEGRATION_APPROVED') === 'true' &&
      this.config.get<string>('REORDER_G6_INTEGRATION_APPROVED') === 'true' &&
      this.config.get<string>('REORDER_G6_PRICE_APPROVED') === 'true' &&
      this.config.get<string>('REORDER_G6_QUANTITY_APPROVED') === 'true' &&
      this.config.get<string>('REORDER_G6_CONTRACT_VERSION') === CHECKOUT_G6_PIN.version &&
      this.config.get<string>('REORDER_G6_CONTRACT_BLOB') === CHECKOUT_G6_PIN.gitBlob;
    if (!enabled || (!mockMode && !g6Mode)) {
      throw new ServiceUnavailableException({ error: { code: 'REORDER_UNAVAILABLE' } });
    }

    const idempotencyKey = rawIdempotencyKey.toLowerCase();
    const requestKey = { customerId_externalOrderId_idempotencyKey: { customerId, externalOrderId: orderId, idempotencyKey } };
    const previous = await this.prisma.cartReorderOperation.findUnique({ where: requestKey });
    if (previous) return this.replayForOwner(previous, customerId);

    const order = await this.orders.getOrderForReorder(customerId, orderId, accessToken);
    if (order.orderId !== orderId || !['PAGADO', 'EN_PREPARACION', 'DESPACHADO', 'ENTREGADO'].includes(order.state)) {
      throw new NotFoundException({ error: { code: 'ORDER_NOT_AVAILABLE' } });
    }
    if (order.lines.length === 0) {
      throw new ServiceUnavailableException({ error: { code: 'ORDERS_INTEGRATION_UNAVAILABLE' } });
    }

    const cartBefore = await this.cart.getCurrentCart({ customerId });
    const cartQuantities = new Map(cartBefore.items.map((item) => [item.sku, item.quantity]));
    const requested = new Map<string, number>();
    for (const line of order.lines) requested.set(line.sku, (requested.get(line.sku) ?? 0) + line.quantity);

    const checks = new Map<string, Awaited<ReturnType<ReorderCommerceProvider['checkSku']>>>();
    try {
      await Promise.all([...requested].map(async ([sku, quantity]) => {
        checks.set(sku, await this.commerce.checkSku({
          sku,
          requestedQuantity: quantity,
          currentQuantity: cartQuantities.get(sku) ?? 0,
        }));
      }));
    } catch {
      throw new ServiceUnavailableException({ error: { code: 'COMMERCE_DATA_UNAVAILABLE' } });
    }

    const eligibility = new Map<string, ReorderEligibility>();
    for (const [sku, result] of checks) {
      if (!result || typeof result !== 'object') {
        throw new ServiceUnavailableException({ error: { code: 'COMMERCE_DATA_UNAVAILABLE' } });
      }
      if (result.status === 'NOT_AVAILABLE' || result.status === 'OUT_OF_STOCK' || result.status === 'STOCK_LIMIT') {
        eligibility.set(sku, { status: result.status });
        continue;
      }
      if (result.status !== 'AVAILABLE') {
        throw new ServiceUnavailableException({ error: { code: 'COMMERCE_DATA_UNAVAILABLE' } });
      }
      const quote = result.quote;
      const quoteIsValid = quote && Number.isFinite(quote.amount) && quote.amount > 0
        && /^[A-Z]{3}$/.test(quote.currency)
        && Number.isSafeInteger(quote.version) && quote.version >= 0;
      if (!quoteIsValid || !Number.isSafeInteger(result.maxAdditionalQuantity) || result.maxAdditionalQuantity < 0) {
        throw new ServiceUnavailableException({ error: { code: 'COMMERCE_DATA_UNAVAILABLE' } });
      }
      eligibility.set(sku, { status: 'AVAILABLE', maxAdditionalQuantity: result.maxAdditionalQuantity });
    }
    const planned = planReorder(order.lines, cartBefore.items, eligibility);

    try {
      const data = await this.prisma.$transaction(async (tx) => {
        await this.cart.lockOwner(tx, { customerId });
        const existing = await tx.cartReorderOperation.findUnique({ where: requestKey });
        if (existing) return this.replayForOwner(existing, customerId).data;

        const currentCart = await this.cart.getOrCreateCart(tx, { customerId });
        const cartUnchanged = cartBefore.cartId === null
          ? currentCart.items.length === 0
          : currentCart.id === cartBefore.cartId && currentCart.version === cartBefore.version;
        if (!cartUnchanged) throw new ConflictException({ error: { code: 'CART_CONFLICT' } });

        for (const item of planned.toAdd) {
          const check = checks.get(item.sku);
          if (!check || check.status !== 'AVAILABLE' || !eligibility.get(item.sku)
            || eligibility.get(item.sku)?.status !== 'AVAILABLE') {
            throw new ServiceUnavailableException({ error: { code: 'COMMERCE_DATA_UNAVAILABLE' } });
          }
          const expectedTotalQuantity = (cartQuantities.get(item.sku) ?? 0) + item.quantity;
          await this.cart.addItemInTransaction(
            tx,
            { customerId, sku: item.sku, quantity: item.quantity },
            async () => check.quote,
            expectedTotalQuantity,
          );
        }
        const finalCart = await tx.cart.findUnique({ where: { id: currentCart.id } });
        if (!finalCart) throw new ConflictException({ error: { code: 'CART_CONFLICT' } });
        const result: ReorderResult = {
          cartId: finalCart.id,
          version: finalCart.version,
          added: planned.toAdd,
          adjustments: planned.adjustments,
        };
        await tx.cartReorderOperation.create({
          data: {
            externalOrderId: orderId,
            customerId,
            idempotencyKey,
            cartId: finalCart.id,
            result: result as unknown as Prisma.InputJsonValue,
          },
        });
        return result;
      });
      return { data };
    } catch (error) {
      if (!this.isUniqueConstraintError(error)) throw error;
      const raced = await this.prisma.cartReorderOperation.findUnique({ where: requestKey });
      if (raced) return this.replayForOwner(raced, customerId);
      throw error;
    }
  }

  private replayForOwner(receipt: { customerId: string; result: unknown }, customerId: string): { data: ReorderResult } {
    if (receipt.customerId !== customerId) throw new NotFoundException({ error: { code: 'ORDER_NOT_AVAILABLE' } });
    return { data: receipt.result as ReorderResult };
  }

  private isUniqueConstraintError(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
  }
}
