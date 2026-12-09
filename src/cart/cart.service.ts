import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Cart, CartItem, CartState, Prisma } from '@prisma/client';
import { CommerceQuote } from '../catalog/wishlist-catalog';
import { ApiError } from '../http/api-error';
import { lockCartOwner } from './cart-owner-lock';

export interface AddCartParams {
  sessionHash?: string;
  customerId?: string;
  sku: string;
  productId?: string;
  quantity?: number;
}

export interface CartItemDto {
  sku: string;
  productId?: string;
  quantity: number;
  product?: {
    slug: string;
    name: string;
    imageUrl?: string;
  };
  unitPrice?: {
    amount: number;
    currency: string;
    version: number;
  };
  availability?: 'AVAILABLE' | 'OUT_OF_STOCK' | 'UNAVAILABLE';
  attention?: string | null;
}

export interface CartSnapshotDto {
  cartId: string | null;
  version: number;
  items: CartItemDto[];
  subtotal?: {
    amount: number;
    currency: string;
  } | null;
}


export type MergeAdjustmentReason = 'OUT_OF_STOCK' | 'COMMERCE_POLICY' | 'STOCK_LIMIT';

export interface MergeAdjustmentDto {
  sku: string;
  requestedQuantity: number;
  confirmedQuantity: number;
  reason: MergeAdjustmentReason;
}

export interface MergePriceChangeDto {
  sku: string;
  previousUnitPrice: number;
  confirmedUnitPrice: number;
  currency: string;
}

export interface MoveToWishlistResultDto {
  cartId: string;
  version: number;
  productId: string;
  wishlistCreated: boolean;
}

export interface CartMergeResultDto {
  cartId: string;
  version: number;
  merged: boolean;
  adjustments: MergeAdjustmentDto[];
  priceChanges: MergePriceChangeDto[];
}

export interface AddItemResult {
  status: 200 | 201;
  code: 'ITEM_CREATED' | 'ITEM_INCREMENTED';
  data: CartSnapshotDto;
}

type CartWithItems = Cart & { items: CartItem[] };

const MAX_CART_ITEM_QUANTITY = 99;

function roundCurrencyAmount(value: number): number {
  return Math.round(value * 100) / 100;
}

function toMoneyCents(value: number): number {
  return Math.round(value * 100);
}

function parseSnapshotPrice(value: unknown): number | undefined {
  if (value === null || value === undefined) return undefined;
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return undefined;
  return roundCurrencyAmount(numeric);
}

function normalizePositiveIntegerLimit(value: number | undefined): number | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) return undefined;
  return value;
}

/**
 * Resuelve la cantidad confirmada y el motivo de ajuste para una línea disponible durante la fusión.
 * Precedencia cuando coinciden límites (después de OUT_OF_STOCK):
 *   - Si ambos límites reducen la cantidad, prevalece el más restrictivo.
 *   - En empate, prevalece COMMERCE_POLICY sobre STOCK_LIMIT.
 */
function resolveMergeQuantityCap(params: {
  requestedQuantity: number;
  commercePolicyLimit?: number;
  stockLimit?: number;
}): { confirmedQuantity: number; reason?: 'COMMERCE_POLICY' | 'STOCK_LIMIT' } {
  const { requestedQuantity } = params;
  const effectiveStockLimit = Math.min(
    MAX_CART_ITEM_QUANTITY,
    normalizePositiveIntegerLimit(params.stockLimit) ?? MAX_CART_ITEM_QUANTITY,
  );
  const effectiveCommerceLimit = normalizePositiveIntegerLimit(params.commercePolicyLimit);

  const commerceBinds =
    effectiveCommerceLimit !== undefined && effectiveCommerceLimit < requestedQuantity;
  const stockBinds = effectiveStockLimit < requestedQuantity;

  if (commerceBinds && stockBinds) {
    if (effectiveCommerceLimit <= effectiveStockLimit) {
      return { confirmedQuantity: effectiveCommerceLimit, reason: 'COMMERCE_POLICY' };
    }
    return { confirmedQuantity: effectiveStockLimit, reason: 'STOCK_LIMIT' };
  }
  if (commerceBinds) {
    return { confirmedQuantity: effectiveCommerceLimit, reason: 'COMMERCE_POLICY' };
  }
  if (stockBinds) {
    return { confirmedQuantity: effectiveStockLimit, reason: 'STOCK_LIMIT' };
  }
  return { confirmedQuantity: requestedQuantity };
}

/**
 * Detecta cambios de precio unitario tras revalidación con G6 para líneas que permanecen en el carrito.
 * Cuando el SKU existe en ambos carritos, prioriza el snapshot anónimo (último precio visto antes del login)
 * y usa el snapshot previo del titular como respaldo si el anónimo ya coincidía con el vigente.
 */
function detectMergePriceChange(params: {
  sku: string;
  anonUnitPrice: unknown;
  existingUnitPrice?: unknown;
  validQuote?: CommerceQuote;
}): MergePriceChangeDto | undefined {
  const { sku, anonUnitPrice, existingUnitPrice, validQuote } = params;
  if (!validQuote) return undefined;

  const confirmedUnitPrice = roundCurrencyAmount(validQuote.amount);
  const confirmedCents = toMoneyCents(confirmedUnitPrice);
  const anonPrevious = parseSnapshotPrice(anonUnitPrice);
  const existingPrevious = parseSnapshotPrice(existingUnitPrice);

  let previousUnitPrice: number | undefined;
  if (anonPrevious !== undefined && toMoneyCents(anonPrevious) !== confirmedCents) {
    previousUnitPrice = anonPrevious;
  } else if (existingPrevious !== undefined && toMoneyCents(existingPrevious) !== confirmedCents) {
    previousUnitPrice = existingPrevious;
  }

  if (previousUnitPrice === undefined) return undefined;

  return {
    sku,
    previousUnitPrice,
    confirmedUnitPrice,
    currency: validQuote.currency,
  };
}

@Injectable()
export class CartService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Obtener o crear carrito activo para la sesión o cliente
   */
  async getOrCreateCart(
    tx: Prisma.TransactionClient,
    params: { sessionHash?: string; customerId?: string },
  ): Promise<CartWithItems> {
    const { sessionHash, customerId } = params;
    let cart: CartWithItems | null = null;

    if (customerId) {
      cart = await tx.cart.findFirst({
        where: { customerId, state: CartState.ACTIVE },
        include: { items: true },
      });

      if (!cart && sessionHash) {
        const anonCart = await tx.cart.findFirst({
          where: {
            anonymousSessionHash: sessionHash,
            customerId: null,
            state: CartState.ACTIVE,
          },
          include: { items: true },
        });
        if (anonCart) {
          cart = await tx.cart.update({
            where: { id: anonCart.id },
            data: { customerId, anonymousSessionHash: null },
            include: { items: true },
          });
        }
      }
    } else if (sessionHash) {
      cart = await tx.cart.findFirst({
        where: { anonymousSessionHash: sessionHash, state: CartState.ACTIVE },
        include: { items: true },
      });
    }

    if (!cart) {
      cart = await tx.cart.create({
        data: {
          customerId: customerId ?? null,
          // Authenticated requests may still carry the anonymous cart cookie.
          // A cart must have exactly one owner, as enforced by carts_owner_required_chk.
          anonymousSessionHash: customerId ? null : sessionHash ?? null,
          state: CartState.ACTIVE,
          currency: 'PEN',
          version: 1,
        },
        include: { items: true },
      });
    }

    return cart;
  }

  /**
   * TASK-F016-BE-001: Agregar ítem al carrito en transacción segura
   */
  async addItemToCart(
    params: AddCartParams,
    quote?: (sku: string, totalQuantity: number) => Promise<CommerceQuote>,
  ): Promise<AddItemResult> {
    return this.prisma.$transaction((tx) => this.addItemInTransaction(tx, params, quote));
  }

  async lockOwner(tx: Prisma.TransactionClient, params: { customerId?: string; sessionHash?: string }): Promise<void> {
    await lockCartOwner(tx, params);
  }

  async getActiveItemQuantity(params: { customerId: string; sku: string }): Promise<number> {
    const item = await this.prisma.cartItem.findFirst({
      where: { sku: params.sku.trim(), cart: { customerId: params.customerId, state: CartState.ACTIVE } },
      select: { quantity: true },
    });
    return item?.quantity ?? 0;
  }

  async getCurrentItemQuantity(params: {
    sessionHash?: string;
    customerId?: string;
    sku: string;
  }): Promise<number | null> {
    const trimmedSku = params.sku?.trim();
    if (!trimmedSku) return null;
    let cartId: string | null = null;
    if (params.customerId) {
      const authCart = await this.prisma.cart.findFirst({
        where: { customerId: params.customerId, state: CartState.ACTIVE },
        select: { id: true },
      });
      cartId = authCart?.id ?? null;
      if (!cartId && params.sessionHash) {
        const anonCart = await this.prisma.cart.findFirst({
          where: { anonymousSessionHash: params.sessionHash, customerId: null, state: CartState.ACTIVE },
          select: { id: true },
        });
        cartId = anonCart?.id ?? null;
      }
    } else if (params.sessionHash) {
      const anonCart = await this.prisma.cart.findFirst({
        where: { anonymousSessionHash: params.sessionHash, state: CartState.ACTIVE },
        select: { id: true },
      });
      cartId = anonCart?.id ?? null;
    }
    if (!cartId) return null;
    const item = await this.prisma.cartItem.findUnique({
      where: { cartId_sku: { cartId, sku: trimmedSku } },
      select: { quantity: true },
    });
    return item?.quantity ?? null;
  }

  async getActiveItemForCustomer(customerId: string, sku: string): Promise<{ productId: string | null } | null> {
    const trimmedSku = sku?.trim();
    if (!customerId || !trimmedSku) return null;
    const item = await this.prisma.cartItem.findFirst({
      where: { sku: trimmedSku, cart: { customerId, state: CartState.ACTIVE } },
      select: { productId: true },
    });
    return item ? { productId: item.productId } : null;
  }

  async getAnonymousCartItems(sessionHash: string): Promise<Array<{ sku: string; productId: string | null }>> {
    if (!sessionHash) return [];
    const cart = await this.prisma.cart.findFirst({
      where: { anonymousSessionHash: sessionHash, state: CartState.ACTIVE },
      select: { items: { select: { sku: true, productId: true } } },
    });
    return cart?.items ?? [];
  }

  private normalizeProductId(value?: string): string | undefined {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > 100 || /[\u0000-\u001f\u007f]/u.test(trimmed)) return undefined;
    return trimmed;
  }

  async addItemInTransaction(tx: Prisma.TransactionClient, params: AddCartParams,
    quote?: (sku: string, totalQuantity: number) => Promise<CommerceQuote>,
    expectedTotalQuantity?: number): Promise<AddItemResult> {
    const { sessionHash, customerId, sku } = params;
    const quantity = params.quantity ?? 1;

    if (!sku || typeof sku !== 'string' || sku.trim() === '') {
      throw new BadRequestException({
        code: 'INVALID_SKU',
        message: 'El parámetro sku es requerido.',
      });
    }

    const parsedQty = Number(quantity);
    if (!Number.isInteger(parsedQty) || parsedQty < 1 || parsedQty > 99) {
      throw new BadRequestException({
        code: 'INVALID_QUANTITY',
        message: 'La cantidad debe ser un entero entre 1 y 99.',
      });
    }

    await this.lockOwner(tx, { sessionHash, customerId });
    const cart = await this.getOrCreateCart(tx, { sessionHash, customerId });

    const existingItem = await tx.cartItem.findUnique({
      where: {
        cartId_sku: {
          cartId: cart.id,
          sku: sku.trim(),
        },
      },
    });

    let isCreated = false;
    const totalQuantity = (existingItem?.quantity ?? 0) + parsedQty;
    if (expectedTotalQuantity !== undefined && totalQuantity !== expectedTotalQuantity) {
      throw new ConflictException({ code: 'CART_CHANGED_RETRY', message: 'El carrito cambió; vuelve a intentarlo' });
    }
    const commercial = quote ? await quote(sku.trim(), totalQuantity) : undefined;
    if (commercial && (!Number.isFinite(commercial.amount) || commercial.amount < 0
      || commercial.currency !== cart.currency || !Number.isSafeInteger(commercial.version) || commercial.version < 0)) {
      throw new ConflictException({ code: 'COMMERCE_DATA_UNAVAILABLE', message: 'Cotización no válida' });
    }

    const normalizedProductId = this.normalizeProductId(params.productId);

    if (existingItem) {
      const newQuantity = existingItem.quantity + parsedQty;
      if (newQuantity > 99) {
        throw new ConflictException({
          code: 'STOCK_LIMIT_REACHED',
          message: 'La cantidad excede el límite permitido de 99 unidades por ítem.',
        });
      }

      await tx.cartItem.update({
        where: { id: existingItem.id },
        data: {
          quantity: newQuantity,
          ...(!existingItem.productId && normalizedProductId ? { productId: normalizedProductId } : {}),
          ...(commercial ? {
            unitPriceSnapshot: new Prisma.Decimal(commercial.amount), priceVersion: String(commercial.version), quotedAt: new Date(),
          } : {}),
        },
      });
    } else {
      // Un producto nuevo solo entra al carrito con un precio vigente confirmado: no existe precio de respaldo.
      if (!commercial) {
        throw new ServiceUnavailableException({
          code: 'COMMERCE_DATA_UNAVAILABLE',
          message: 'No pudimos confirmar el precio de este producto',
        });
      }
      isCreated = true;
      await tx.cartItem.create({
        data: {
          cartId: cart.id,
          sku: sku.trim(),
          ...(normalizedProductId ? { productId: normalizedProductId } : {}),
          quantity: parsedQty,
          unitPriceSnapshot: new Prisma.Decimal(commercial.amount),
          priceVersion: String(commercial.version),
          quotedAt: new Date(),
        },
      });
    }

    const updatedCart = await tx.cart.update({
      where: { id: cart.id },
      data: { version: { increment: 1 } },
      include: { items: true },
    });

    return {
      status: isCreated ? 201 : 200,
      code: isCreated ? 'ITEM_CREATED' : 'ITEM_INCREMENTED',
      data: {
        cartId: updatedCart.id,
        version: updatedCart.version,
        items: updatedCart.items.map((it) => ({
          sku: it.sku,
          ...(it.productId ? { productId: it.productId } : {}),
          quantity: it.quantity,
          unitPrice: it.unitPriceSnapshot
            ? {
                amount: Number(it.unitPriceSnapshot),
                currency: updatedCart.currency,
                version: parseInt(it.priceVersion || '1', 10),
              }
            : undefined,
        })),
      },
    };
  }

  /**
   * TASK-F017-BE-001: Actualizar cantidad de un ítem en el carrito
   */
  async updateItemQuantity(
    params: {
      sessionHash?: string;
      customerId?: string;
      sku: string;
      quantity: number;
      expectedVersion?: number;
    },
    quote?: (sku: string, totalQuantity: number) => Promise<CommerceQuote>,
  ): Promise<CartSnapshotDto> {
    return this.prisma.$transaction((tx) => this.updateItemQuantityInTransaction(tx, params, quote));
  }

  async updateItemQuantityInTransaction(
    tx: Prisma.TransactionClient,
    params: {
      sessionHash?: string;
      customerId?: string;
      sku: string;
      quantity: number;
      expectedVersion?: number;
    },
    quote?: (sku: string, totalQuantity: number) => Promise<CommerceQuote>,
  ): Promise<CartSnapshotDto> {
    const { sessionHash, customerId, sku, quantity, expectedVersion } = params;

    if (!sku || typeof sku !== 'string' || sku.trim() === '') {
      throw new BadRequestException({
        code: 'INVALID_SKU',
        message: 'El parámetro sku es requerido.',
      });
    }

    const parsedQty = Number(quantity);
    if (!Number.isInteger(parsedQty) || parsedQty < 1 || parsedQty > 99) {
      throw new BadRequestException({
        code: 'INVALID_QUANTITY',
        message: 'La cantidad debe ser un entero entre 1 y 99. La cantidad 0 no es admitida.',
      });
    }

    await this.lockOwner(tx, { sessionHash, customerId });
    const cart = await this.getOrCreateCart(tx, { sessionHash, customerId });

    if (expectedVersion !== undefined && cart.version !== expectedVersion) {
      throw new ConflictException({
        code: 'CART_CONFLICT',
        message: `Conflicto de versión en carrito: versión actual ${cart.version}, versión esperada ${expectedVersion}.`,
      });
    }

    const existingItem = await tx.cartItem.findUnique({
      where: {
        cartId_sku: {
          cartId: cart.id,
          sku: sku.trim(),
        },
      },
    });

    if (!existingItem) {
      throw new NotFoundException({
        code: 'CART_ITEM_NOT_FOUND',
        message: `El ítem con SKU ${sku} no existe en el carrito.`,
      });
    }

    const commercial = quote ? await quote(sku.trim(), parsedQty) : undefined;
    if (commercial && (!Number.isFinite(commercial.amount) || commercial.amount < 0
      || commercial.currency !== cart.currency || !Number.isSafeInteger(commercial.version) || commercial.version < 0)) {
      throw new ConflictException({ code: 'COMMERCE_DATA_UNAVAILABLE', message: 'Cotización no válida' });
    }

    await tx.cartItem.update({
      where: { id: existingItem.id },
      data: {
        quantity: parsedQty,
        updatedAt: new Date(),
        ...(commercial
          ? {
              unitPriceSnapshot: new Prisma.Decimal(commercial.amount),
              priceVersion: String(commercial.version),
            }
          : {}),
      },
    });

    const updatedCart = await tx.cart.update({
      where: { id: cart.id },
      data: { version: { increment: 1 } },
      include: { items: true },
    });

    return {
      cartId: updatedCart.id,
      version: updatedCart.version,
      items: updatedCart.items.map((it) => ({
        sku: it.sku,
        ...(it.productId ? { productId: it.productId } : {}),
        quantity: it.quantity,
        unitPrice: it.unitPriceSnapshot
          ? {
              amount: Number(it.unitPriceSnapshot),
              currency: updatedCart.currency,
              version: parseInt(it.priceVersion || '1', 10),
            }
          : undefined,
      })),
    };
  }

  /**
   * TASK-F018-BE-001 / TASK-F018-DB-001: Quitar un ítem del carrito de forma idempotente (F-018)
   */
  async removeItemFromCart(params: {
    sessionHash?: string;
    customerId?: string;
    sku: string;
    expectedVersion?: number;
  }): Promise<{ mutated: boolean; version: number | null }> {
    return this.prisma.$transaction(async (tx) => {
      return this.removeItemFromCartInTransaction(tx, params);
    });
  }

  async removeItemFromCartInTransaction(
    tx: Prisma.TransactionClient,
    params: {
      sessionHash?: string;
      customerId?: string;
      sku: string;
      expectedVersion?: number;
    },
  ): Promise<{ mutated: boolean; version: number | null }> {
    const { sessionHash, customerId, sku, expectedVersion } = params;

    if (!sku || typeof sku !== 'string' || sku.trim() === '') {
      throw new BadRequestException({
        code: 'INVALID_SKU',
        message: 'El parámetro sku es requerido.',
      });
    }

    const trimmedSku = sku.trim();
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(trimmedSku)) {
      throw new BadRequestException({
        code: 'INVALID_SKU',
        message: 'Formato de SKU inválido.',
      });
    }

    if (customerId || sessionHash) {
      await this.lockOwner(tx, { sessionHash, customerId });
    }

    let cart: CartWithItems | null = null;
    if (customerId) {
      cart = await tx.cart.findFirst({
        where: { customerId, state: CartState.ACTIVE },
        include: { items: true },
      });
    }
    if (!cart && sessionHash) {
      cart = await tx.cart.findFirst({
        where: {
          anonymousSessionHash: sessionHash,
          ...(customerId ? { customerId: null } : {}),
          state: CartState.ACTIVE,
        },
        include: { items: true },
      });
    }

    if (!cart) return { mutated: false, version: null };

    if (expectedVersion !== undefined && cart.version !== expectedVersion) {
      throw new ConflictException({
        code: 'CART_CONFLICT',
        message: `Conflicto de versión en carrito: versión actual ${cart.version}, versión esperada ${expectedVersion}.`,
      });
    }

    const existingItem = await tx.cartItem.findUnique({
      where: {
        cartId_sku: {
          cartId: cart.id,
          sku: trimmedSku,
        },
      },
    });

    if (!existingItem) {
      // Idempotente (RN-F018-03 / API-CA-F018-01): si ya no existe, resultado final seguro sin mutación
      return { mutated: false, version: cart.version };
    }

    if (customerId && !cart.customerId) {
      cart = await tx.cart.update({
        where: { id: cart.id },
        data: { customerId, anonymousSessionHash: null },
        include: { items: true },
      });
    }

    await tx.cartItem.delete({
      where: { id: existingItem.id },
    });

    const updatedCart = await tx.cart.update({
      where: { id: cart.id },
      data: { version: { increment: 1 } },
    });

    return { mutated: true, version: updatedCart.version };
  }

  /**
   * TASK-F019-BE-001: Obtener carrito actual
   */
  async getCurrentCart(params: {
    sessionHash?: string;
    customerId?: string;
  }): Promise<CartSnapshotDto> {
    const { sessionHash, customerId } = params;
    let cart: CartWithItems | null = null;

    if (customerId) {
      cart = await this.prisma.cart.findFirst({
        where: { customerId, state: CartState.ACTIVE },
        include: { items: true },
      });
      if (!cart && sessionHash) {
        cart = await this.prisma.cart.findFirst({
          where: { anonymousSessionHash: sessionHash, state: CartState.ACTIVE },
          include: { items: true },
        });
      }
    } else if (sessionHash) {
      cart = await this.prisma.cart.findFirst({
        where: { anonymousSessionHash: sessionHash, state: CartState.ACTIVE },
        include: { items: true },
      });
    }

    if (!cart) {
      return {
        cartId: null,
        version: 0,
        items: [],
        subtotal: null,
      };
    }

    const hasIncompletePrices = cart.items.some((it) => it.unitPriceSnapshot === null);
    const subtotal = (cart.items.length > 0 && !hasIncompletePrices)
      ? {
          amount: Number(
            cart.items.reduce(
              (sum, it) => sum + Number(it.unitPriceSnapshot) * it.quantity,
              0,
            ).toFixed(2),
          ),
          currency: cart.currency,
        }
      : null;

    return {
      cartId: cart.id,
      version: cart.version,
      items: cart.items.map((it) => ({
        sku: it.sku,
        ...(it.productId ? { productId: it.productId } : {}),
        quantity: it.quantity,
        unitPrice: it.unitPriceSnapshot
          ? {
              amount: Number(it.unitPriceSnapshot),
              currency: cart.currency,
              version: parseInt(it.priceVersion || '1', 10),
            }
          : undefined,
        availability: 'AVAILABLE',
        attention: it.unitPriceSnapshot === null ? 'PRECIO_PENDIENTE' : null,
      })),
      subtotal,
    };
  }

  /**
   * TASK-F020-BE-001 / TASK-F020-DB-001: Fusionar carrito anónimo al iniciar sesión (F-020 / O-007)
   */
  async mergeAnonymousCart(params: {
    customerId: string;
    sessionHash?: string;
    revalidatedQuotes?: ReadonlyMap<string, CommerceQuote>;
    outOfStockSkus?: ReadonlySet<string>;
    commercePolicyLimits?: ReadonlyMap<string, number>;
    stockLimits?: ReadonlyMap<string, number>;
  }): Promise<CartMergeResultDto> {
    const {
      customerId,
      sessionHash,
      revalidatedQuotes,
      outOfStockSkus,
      commercePolicyLimits,
      stockLimits,
    } = params;
    if (!customerId) {
      throw new UnauthorizedException({ code: 'UNAUTHENTICATED' });
    }

    if (!sessionHash) {
      const userCart = await this.prisma.cart.findFirst({
        where: { customerId, state: CartState.ACTIVE },
      });
      return {
        cartId: userCart?.id ?? '',
        version: userCart?.version ?? 0,
        merged: false,
        adjustments: [],
        priceChanges: [],
      };
    }

    return this.prisma.$transaction(async (tx) => {
      await this.lockOwner(tx, { customerId });

      // 1. Buscar carrito anónimo activo
      const anonymousCart = await tx.cart.findFirst({
        where: { anonymousSessionHash: sessionHash, state: CartState.ACTIVE },
        include: { items: true },
      });

      // Si no existe carrito anónimo activo o no tiene ítems
      if (!anonymousCart || anonymousCart.items.length === 0) {
        const userCart = await tx.cart.findFirst({
          where: { customerId, state: CartState.ACTIVE },
        });
        return {
          cartId: userCart?.id ?? '',
          version: userCart?.version ?? 0,
          merged: false,
          adjustments: [],
          priceChanges: [],
        };
      }

      // 2. Buscar o crear carrito del usuario titular
      let userCart = await tx.cart.findFirst({
        where: { customerId, state: CartState.ACTIVE },
        include: { items: true },
      });

      if (!userCart) {
        userCart = await tx.cart.create({
          data: {
            customerId,
            currency: anonymousCart.currency,
            state: CartState.ACTIVE,
            version: 0,
          },
          include: { items: true },
        });
      }

      const adjustments: MergeAdjustmentDto[] = [];
      const priceChanges: MergePriceChangeDto[] = [];

      // 3. Fusionar cada ítem del carrito anónimo al carrito del usuario (RN-F020-02)
      for (const anonItem of anonymousCart.items) {
        const existingItem = userCart.items.find((it) => it.sku === anonItem.sku);
        const quote = revalidatedQuotes?.get(anonItem.sku);
        const validQuote =
          quote &&
          Number.isFinite(quote.amount) &&
          quote.amount > 0 &&
          quote.currency === userCart.currency &&
          Number.isSafeInteger(quote.version) &&
          quote.version >= 0
            ? quote
            : undefined;

        const requestedQuantity = (existingItem?.quantity ?? 0) + anonItem.quantity;

        // Precedencia máxima: OUT_OF_STOCK prima sobre COMMERCE_POLICY y STOCK_LIMIT.
        if (outOfStockSkus?.has(anonItem.sku)) {
          const confirmedQuantity = existingItem?.quantity ?? 0;
          adjustments.push({
            sku: anonItem.sku,
            requestedQuantity,
            confirmedQuantity,
            reason: 'OUT_OF_STOCK',
          });

          // Si el SKU ya existía en el carrito del titular (confirmedQuantity > 0) y G6 devuelve
          // una cotización válida, persistimos el precio vigente y reportamos priceChanges[].
          // Si era solo anónimo (confirmedQuantity === 0), queda fuera de la fusión y no entra en priceChanges[].
          if (existingItem && confirmedQuantity > 0 && validQuote) {
            const priceChange = detectMergePriceChange({
              sku: anonItem.sku,
              anonUnitPrice: anonItem.unitPriceSnapshot,
              existingUnitPrice: existingItem.unitPriceSnapshot,
              validQuote,
            });
            if (priceChange) {
              priceChanges.push(priceChange);
            }
            await tx.cartItem.update({
              where: { id: existingItem.id },
              data: {
                ...(!existingItem.productId && anonItem.productId ? { productId: anonItem.productId } : {}),
                unitPriceSnapshot: new Prisma.Decimal(validQuote.amount),
                priceVersion: String(validQuote.version),
                quotedAt: new Date(),
                updatedAt: new Date(),
              },
            });
          }
          continue;
        }

        const { confirmedQuantity, reason } = resolveMergeQuantityCap({
          requestedQuantity,
          commercePolicyLimit: commercePolicyLimits?.get(anonItem.sku),
          stockLimit: stockLimits?.get(anonItem.sku),
        });

        if (reason) {
          adjustments.push({
            sku: anonItem.sku,
            requestedQuantity,
            confirmedQuantity,
            reason,
          });
        }

        const priceChange = detectMergePriceChange({
          sku: anonItem.sku,
          anonUnitPrice: anonItem.unitPriceSnapshot,
          existingUnitPrice: existingItem?.unitPriceSnapshot,
          validQuote,
        });
        if (priceChange) {
          priceChanges.push(priceChange);
        }

        if (existingItem) {
          await tx.cartItem.update({
            where: { id: existingItem.id },
            data: {
              quantity: confirmedQuantity,
              ...(!existingItem.productId && anonItem.productId ? { productId: anonItem.productId } : {}),
              ...(validQuote
                ? {
                    unitPriceSnapshot: new Prisma.Decimal(validQuote.amount),
                    priceVersion: String(validQuote.version),
                    quotedAt: new Date(),
                  }
                : {}),
              updatedAt: new Date(),
            },
          });
        } else {
          await tx.cartItem.create({
            data: {
              cartId: userCart.id,
              sku: anonItem.sku,
              productId: anonItem.productId,
              variantId: anonItem.variantId,
              quantity: confirmedQuantity,
              unitPriceSnapshot: validQuote
                ? new Prisma.Decimal(validQuote.amount)
                : anonItem.unitPriceSnapshot,
              priceVersion: validQuote ? String(validQuote.version) : anonItem.priceVersion,
              quotedAt: validQuote ? new Date() : anonItem.quotedAt,
            },
          });
        }
      }

      // 4. Incrementar versión del carrito autenticado
      const updatedUserCart = await tx.cart.update({
        where: { id: userCart.id },
        data: {
          version: { increment: 1 },
          updatedAt: new Date(),
        },
      });

      // 5. Marcar carrito anónimo como MERGED y enlazarlo con mergedIntoCartId (RN-F020-01)
      await tx.cart.update({
        where: { id: anonymousCart.id },
        data: {
          state: CartState.MERGED,
          mergedIntoCartId: updatedUserCart.id,
          mergedAt: new Date(),
          updatedAt: new Date(),
        },
      });

      return {
        cartId: updatedUserCart.id,
        version: updatedUserCart.version,
        merged: true,
        adjustments,
        priceChanges,
      };
    });
  }


  /**
   * TASK-F021-BE-001 / TASK-F021-DB-001: Mover ítem del carrito a favoritos (Wishlist) (F-021)
   */
  async moveItemToWishlist(params: {
    customerId: string;
    sku: string;
    expectedVersion?: number;
    requireStoredProductId?: boolean;
  }): Promise<MoveToWishlistResultDto> {
    const { customerId, sku, expectedVersion, requireStoredProductId = false } = params;

    if (!customerId) {
      throw new UnauthorizedException({
        code: 'UNAUTHENTICATED',
        message: 'Inicia sesión para mover productos a favoritos.',
      });
    }

    if (!sku || typeof sku !== 'string' || sku.trim() === '') {
      throw new BadRequestException({
        code: 'INVALID_SKU',
        message: 'El SKU no puede estar vacío.',
      });
    }

    const trimmedSku = sku.trim();
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(trimmedSku)) {
      throw new BadRequestException({
        code: 'INVALID_SKU',
        message: 'Formato de SKU inválido.',
      });
    }

    return this.prisma.$transaction(async (tx) => {
      await this.lockOwner(tx, { customerId });

      const cart = await tx.cart.findFirst({
        where: { customerId, state: CartState.ACTIVE },
        include: { items: true },
      });

      if (!cart) {
        throw new NotFoundException({
          code: 'CART_ITEM_NOT_FOUND',
          message: `El ítem con SKU ${trimmedSku} no se encuentra en el carrito.`,
        });
      }

      if (expectedVersion !== undefined && cart.version !== expectedVersion) {
        throw new ConflictException({
          code: 'CART_CONFLICT',
          message: `Conflicto de versión en carrito: versión actual ${cart.version}, versión esperada ${expectedVersion}.`,
        });
      }

      const existingItem = cart.items.find((it) => it.sku === trimmedSku);
      if (!existingItem) {
        throw new NotFoundException({
          code: 'CART_ITEM_NOT_FOUND',
          message: `El ítem con SKU ${trimmedSku} no se encuentra en el carrito.`,
        });
      }

      let productId = existingItem.productId?.trim() || '';
      if (!productId) {
        if (requireStoredProductId) {
          throw new ApiError(
            404,
            'PRODUCT_NOT_AVAILABLE',
            'No se puede mover a favoritos sin identificador de producto de catálogo.',
          );
        }
        productId = existingItem.sku.replace(/^SKU-/, 'PRD-');
      }

      // RN-F021-03 / RN-F021-04: Verificar o insertar en WishlistItem a nivel productId
      let wishlistCreated = false;
      const existingFavorite = await tx.wishlistItem.findUnique({
        where: {
          customerId_productId: {
            customerId,
            productId,
          },
        },
      });

      if (!existingFavorite) {
        await tx.wishlistItem.create({
          data: {
            customerId,
            productId,
          },
        });
        wishlistCreated = true;
      }

      // Eliminar el ítem del carrito solo tras asegurar el favorito (CA-F021-01)
      await tx.cartItem.delete({
        where: { id: existingItem.id },
      });

      // Incrementar versión del carrito
      const updatedCart = await tx.cart.update({
        where: { id: cart.id },
        data: {
          version: { increment: 1 },
          updatedAt: new Date(),
        },
      });

      return {
        cartId: updatedCart.id,
        version: updatedCart.version,
        productId,
        wishlistCreated,
      };
    });
  }
}
