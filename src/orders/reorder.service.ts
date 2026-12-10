import {
  BadRequestException,
  ForbiddenException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { CartService } from '../cart/cart.service';
import { PrismaService } from '../prisma/prisma.service';
import { OrdersService } from './orders.service';
import { planReorder, ReorderEligibility } from './reorder-planner';
import { REORDER_COMMERCE_PROVIDER, ReorderCommerceProvider, ReorderResult, ReorderSelection, ReorderSkuCheck } from './reorder.types';
import { OrderLineProductsService, readCheckoutProductIds } from './order-line-products.service';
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

  async reorder(customerId: string | undefined, orderId: string, rawIdempotencyKey: string, accessToken: string, selection?: ReorderSelection[]): Promise<{ data: ReorderResult }> {
    if (!customerId || !customerIdPattern.test(customerId)) {
      throw new UnauthorizedException({ error: { code: 'UNAUTHENTICATED' } });
    }
    if (!/^[A-Za-z0-9-]{1,100}$/.test(orderId)) {
      throw new BadRequestException({ error: { code: 'INVALID_ORDER_ID' } });
    }
    if (!idempotencyKeyPattern.test(rawIdempotencyKey)) {
      throw new BadRequestException({ error: { code: 'IDEMPOTENCY_KEY_REQUIRED' } });
    }
    this.assertEnabled();
    const fingerprint = selection ? createHash('sha256').update(JSON.stringify(
      [...selection].sort((a, b) => a.sku.localeCompare(b.sku)),
    )).digest('hex') : undefined;

    const idempotencyKey = rawIdempotencyKey.toLowerCase();
    const requestKey = { customerId_externalOrderId_idempotencyKey: { customerId, externalOrderId: orderId, idempotencyKey } };
    const previous = await this.prisma.cartReorderOperation.findUnique({ where: requestKey });
    if (previous) return this.replayForOwner(previous, customerId, fingerprint);

    const order = await this.readEligibleOrder(customerId, orderId, accessToken);
    const historicalSkus = new Set(order.lines.map(line => line.sku));
    if (selection?.some(line => !historicalSkus.has(line.sku))) {
      throw new BadRequestException({ error: { code: 'INVALID_REORDER_SELECTION' } });
    }
    const requestedLines = selection ?? order.lines;

    const cartBefore = await this.cart.getCurrentCart({ customerId });
    const cartQuantities = new Map(cartBefore.items.map((item) => [item.sku, item.quantity]));
    const requested = new Map<string, number>();
    for (const line of requestedLines) requested.set(line.sku, (requested.get(line.sku) ?? 0) + line.quantity);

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
    if (selection?.some(({ sku, unitPrice }) => {
      const checked = checks.get(sku);
      return checked?.status === 'AVAILABLE' &&
        (checked.quote.amount !== unitPrice.amount || checked.quote.currency !== unitPrice.currency);
    })) throw new ConflictException({ error: { code: 'REORDER_PRICE_CHANGED' } });
    const planned = planReorder(requestedLines, cartBefore.items, eligibility);
    const salesProductIds = new Map<string, string | null>();
    for (const { sku, productId } of order.lines) {
      if (!productId) continue;
      const previous = salesProductIds.get(sku);
      salesProductIds.set(sku, previous === undefined || previous === productId ? productId : null);
    }
    const needsCheckoutIds = this.config.get('REORDER_SOURCE') === 'g6' &&
      planned.toAdd.some(({ sku }) => !salesProductIds.has(sku));
    const checkoutIds = needsCheckoutIds ? await readCheckoutProductIds(this.prisma, customerId, orderId) : undefined;

    try {
      const data = await this.prisma.$transaction(async (tx) => {
        await this.cart.lockOwner(tx, { customerId });
        const existing = await tx.cartReorderOperation.findUnique({ where: requestKey });
        if (existing) return this.replayForOwner(existing, customerId, fingerprint).data;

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
          const productId = salesProductIds.has(item.sku) ? salesProductIds.get(item.sku) : checkoutIds?.get(item.sku);
          await this.cart.addItemInTransaction(
            tx,
            { customerId, sku: item.sku, quantity: item.quantity, ...(productId ? { productId } : {}) },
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
            result: (fingerprint ? { ...result, selectionFingerprint: fingerprint } : result) as unknown as Prisma.InputJsonValue,
          },
        });
        return result;
      });
      return { data };
    } catch (error) {
      if (!this.isUniqueConstraintError(error)) throw error;
      const raced = await this.prisma.cartReorderOperation.findUnique({ where: requestKey });
      if (raced) return this.replayForOwner(raced, customerId, fingerprint);
      throw error;
    }
  }

  async preview(customerId: string, orderId: string, token: string, products?: OrderLineProductsService) {
    if (!/^[A-Za-z0-9-]{1,100}$/.test(orderId)) {
      throw new BadRequestException({ error: { code: 'INVALID_ORDER_ID' } });
    }
    this.assertEnabled();
    const order = await this.readEligibleOrder(customerId, orderId, token);
    const bySku = new Map<string, { sku: string; quantity: number; description?: string }>();
    for (const { sku, quantity, description } of order.lines) {
      const previous = bySku.get(sku);
      const total = (previous?.quantity ?? 0) + quantity;
      if (!Number.isSafeInteger(total)) {
        throw new ServiceUnavailableException({ error: { code: 'ORDERS_INTEGRATION_UNAVAILABLE' } });
      }
      const label = previous?.description ?? description;
      bySku.set(sku, { sku, quantity: total, ...(label === undefined ? {} : { description: label }) });
    }
    const lines = [...bySku.values()];
    const cart = await this.cart.getCurrentCart({ customerId });
    const quantities = new Map(cart.items.map(line => [line.sku, line.quantity]));
    const display = products ? await products.enrich(customerId, orderId, lines, true) : lines;
    let index = 0;
    const data: Array<(typeof display)[number] & {
      status: ReorderSkuCheck['status'] | 'COMMERCE_DATA_UNAVAILABLE';
      maxQuantity?: number;
      unitPrice?: { amount: number; currency: string };
    }> = [];
    const worker = async () => {
      while (index < display.length) {
        const position = index++;
        const line = display[position];
        try {
          const currentQuantity = quantities.get(line.sku) ?? 0;
          const check = await this.commerce.checkSku({ sku: line.sku, requestedQuantity: 1, currentQuantity });
          if (check.status !== 'AVAILABLE') {
            data[position] = { ...line, status: check.status === 'STOCK_LIMIT' && currentQuantity === 0
              ? 'OUT_OF_STOCK' : check.status };
            continue;
          }
          const { amount, currency } = check.quote;
          if (!Number.isFinite(amount) || amount <= 0 || !/^[A-Z]{3}$/.test(currency) ||
              !Number.isSafeInteger(check.maxAdditionalQuantity) || check.maxAdditionalQuantity < 0) {
            throw new Error('Invalid commerce quote');
          }
          // G6 confirms the requested unit, but does not publish the exact remaining stock.
          // The editor uses the cart limit; the POST checks the final quantity again.
          const maxQuantity = check.maxAdditionalQuantity > 0 ? Math.max(0, 99 - currentQuantity) : 0;
          data[position] = maxQuantity > 0 ? { ...line, status: 'AVAILABLE', maxQuantity, unitPrice: { amount, currency } }
            : { ...line, status: 'STOCK_LIMIT' };
        } catch {
          data[position] = { ...line, status: 'COMMERCE_DATA_UNAVAILABLE' };
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, display.length) }, worker));
    return { data };
  }

  private async readEligibleOrder(customerId: string, orderId: string, token: string) {
    const order = await this.orders.getOrderForReorder(customerId, orderId, token).catch((error: unknown) => {
      if (error instanceof ForbiddenException) throw new NotFoundException({ error: { code: 'ORDER_NOT_AVAILABLE' } });
      throw error;
    });
    if (order.orderId !== orderId || !['PAGADO', 'EN_PREPARACION', 'DESPACHADO', 'ENTREGADO', 'ANULADO'].includes(order.state)) {
      throw new NotFoundException({ error: { code: 'ORDER_NOT_AVAILABLE' } });
    }
    if (!order.lines.length) throw new ServiceUnavailableException({ error: { code: 'ORDERS_INTEGRATION_UNAVAILABLE' } });
    return order;
  }

  private assertEnabled() {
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
  }

  private replayForOwner(receipt: { customerId: string; result: unknown }, customerId: string, fingerprint?: string): { data: ReorderResult } {
    if (receipt.customerId !== customerId) throw new NotFoundException({ error: { code: 'ORDER_NOT_AVAILABLE' } });
    const { selectionFingerprint, ...result } = receipt.result as ReorderResult & { selectionFingerprint?: string };
    if (selectionFingerprint !== fingerprint) {
      throw new ConflictException({ error: { code: 'REORDER_SELECTION_CONFLICT' } });
    }
    return { data: result };
  }

  private isUniqueConstraintError(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
  }
}
