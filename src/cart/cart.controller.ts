import {
  BadRequestException,
  UnauthorizedException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { CartService } from './cart.service';
import { CartPricingService } from './cart-pricing.service';
import { AddCartItemDto } from './dto/add-cart-item.dto';
import { UpdateCartItemQuantityDto } from './dto/update-cart-item-quantity.dto';
import { OptionalAuthGuard } from '../security/optional-auth.guard';
import { AuthenticatedRequest } from '../security/auth.types';
import { isRealCatalogSource } from '../catalog/catalog-mode';
import type { CommerceQuote } from '../catalog/wishlist-catalog';
import { ApiError } from '../http/api-error';
import { mapInBatches } from '../http/map-in-batches';
import * as crypto from 'crypto';
import { mockSkuForProductId } from './mock-product-sku';

interface ResponseLike {
  setHeader(name: string, value: string): void;
  status(code: number): unknown;
}

function parseSessionCookie(cookieHeader?: string | string[]): string | null {
  if (!cookieHeader || typeof cookieHeader !== 'string') return null;
  const match = cookieHeader.match(/cart_session=([a-zA-Z0-9_-]+)/);
  return match ? match[1] : null;
}

function buildSessionCookie(value: string, maxAge?: number): string {
  const parts = [`cart_session=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (maxAge !== undefined) parts.push(`Max-Age=${maxAge}`);
  if (process.env.NODE_ENV === 'production') parts.push('Secure');
  return parts.join('; ');
}

@Controller(['api/v1/carts', 'api/cart'])
@UseGuards(OptionalAuthGuard)
export class CartController {
  constructor(
    private readonly cartService: CartService,
    private readonly pricing: CartPricingService,
  ) {}

  private resolveSession(
    req: AuthenticatedRequest,
    res: ResponseLike,
  ): { sessionHash?: string; customerId?: string } {
    // 1. Obtener customerId directamente desde el principal autenticado (validado criptográficamente por AuthGuard)
    const customerId = req.user?.sub;

    // 2. Manejo de sesión anónima si no hay usuario autenticado
    let sessionHash = parseSessionCookie(req.headers['cookie']);

    if (!customerId && !sessionHash) {
      sessionHash = crypto.randomUUID();
      res.setHeader('Set-Cookie', buildSessionCookie(sessionHash));
    }

    return { sessionHash: sessionHash || undefined, customerId };
  }

  @Post(['current/items', 'items'])
  @Header('Cache-Control', 'no-store, private')
  async addItem(
    @Body() body: AddCartItemDto,
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: ResponseLike,
  ) {
    const { sessionHash, customerId } = this.resolveSession(req, res);
    const normalizedSku = body.sku?.trim() || undefined;
    const normalizedProductId = body.productId?.trim() || undefined;
    if (!normalizedSku && !normalizedProductId) {
      throw new BadRequestException({
        error: { code: 'PRODUCT_OR_SKU_REQUIRED' },
      });
    }
    let sku: string;
    let resolvedSimpleSku = false;
    if (normalizedSku) {
      sku = normalizedSku;
    } else if (isRealCatalogSource()) {
      sku = await this.pricing.resolveSimpleProductSku(normalizedProductId!);
      resolvedSimpleSku = true;
    } else {
      sku = mockSkuForProductId(normalizedProductId!);
    }
    // Disponibilidad, precio vigente y correspondencia SKU ↔ productId se confirman en G6 ANTES de abrir la transacción.
    const [, commercial] = await Promise.all([
      this.pricing.assertAvailableForCart(sku, normalizedProductId),
      this.pricing.quote(sku, normalizedProductId),
      ...(normalizedProductId && !resolvedSimpleSku
        ? [this.pricing.verifySkuBelongsToProduct(sku, normalizedProductId)]
        : []),
    ]);
    const result = await this.cartService.addItemToCart({
      sessionHash,
      customerId,
      sku,
      ...(normalizedProductId ? { productId: normalizedProductId } : {}),
      quantity: body.quantity,
    }, async () => commercial);

    res.status(result.status);
    return {
      status: result.code,
      data: result.data,
    };
  }

  @Patch(['current/items/:sku', 'items/:sku'])
  @Header('Cache-Control', 'no-store, private')
  async updateItemQuantity(
    @Param('sku') sku: string,
    @Body() body: UpdateCartItemQuantityDto,
    @Headers('if-match') ifMatch: string | undefined,
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: ResponseLike,
  ) {
    const { sessionHash, customerId } = this.resolveSession(req, res);
    const expectedVersion = ifMatch ? parseInt(ifMatch, 10) : undefined;
    const currentQuantity = await this.cartService.getCurrentItemQuantity({
      sessionHash,
      customerId,
      sku,
    });
    const isIncrease = currentQuantity !== null && body.quantity > currentQuantity;
    // Al cambiar la cantidad se refresca el precio vigente; si G6 informa OUT_OF_STOCK solo se bloquean aumentos (se permite disminuir).
    const [commercial, availability] = await Promise.all([
      this.pricing.tryQuote(sku),
      isIncrease ? this.pricing.checkAvailability(sku) : Promise.resolve(undefined),
    ]);
    if (isIncrease && availability === 'OUT_OF_STOCK') {
      throw new ApiError(404, 'SKU_NOT_AVAILABLE', 'El producto está agotado y no puede aumentarse la cantidad.');
    }
    const snapshot = await this.cartService.updateItemQuantity({
      sessionHash,
      customerId,
      sku,
      quantity: body.quantity,
      expectedVersion: Number.isInteger(expectedVersion) ? expectedVersion : undefined,
    }, commercial ? async () => commercial : undefined);

    return {
      status: 'OK',
      data: snapshot,
    };
  }

  @Delete(['current/items/:sku', 'items/:sku'])
  @Header('Cache-Control', 'no-store, private')
  async removeItem(
    @Param('sku') sku: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: ResponseLike,
  ) {
    // A no-op DELETE must not mint a guest session or create a cart.
    const customerId = req.user?.sub;
    const sessionHash = parseSessionCookie(req.headers['cookie']) || undefined;
    const expectedVersion = ifMatch ? parseInt(ifMatch, 10) : undefined;
    const result = await this.cartService.removeItemFromCart({
      sessionHash,
      customerId,
      sku,
      expectedVersion: Number.isInteger(expectedVersion) ? expectedVersion : undefined,
    });

    if (result.version !== null) {
      res.setHeader('X-Cart-Version', String(result.version));
    }
    res.status(204);
    return;
  }

  @Get(['current', ''])
  @Header('Cache-Control', 'no-store, private')
  async getCart(
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: ResponseLike,
  ) {
    const { sessionHash, customerId } = this.resolveSession(req, res);
    const localSnapshot = await this.cartService.getCurrentCart({
      sessionHash,
      customerId,
    });
    const snapshot = await this.pricing.enrichCartSnapshot(localSnapshot);

    return {
      status: 'OK',
      data: snapshot,
    };
  }

  @Post(['current/merge-anonymous', 'merge-anonymous'])
  @Header('Cache-Control', 'no-store, private')
  async mergeAnonymous(
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: ResponseLike,
  ) {
    if (!req.user?.sub) {
      throw new UnauthorizedException({
        code: 'UNAUTHENTICATED',
        message: 'Inicia sesión para fusionar el carrito.',
      });
    }

    const sessionHash = parseSessionCookie(req.headers['cookie']);
    let revalidatedQuotes: Map<string, CommerceQuote> | undefined;
    let outOfStockSkus: Set<string> | undefined;

    if (sessionHash && isRealCatalogSource()) {
      const anonItems = await this.cartService.getAnonymousCartItems(sessionHash);
      if (anonItems.length > 0) {
        revalidatedQuotes = new Map();
        outOfStockSkus = new Set();
        await mapInBatches(anonItems, async (item) => {
          const [quote, availability] = await Promise.all([
            this.pricing.tryQuote(item.sku, item.productId ?? undefined),
            this.pricing.checkAvailability(item.sku, item.productId ?? undefined),
          ]);
          if (quote) revalidatedQuotes!.set(item.sku, quote);
          if (availability === 'OUT_OF_STOCK') outOfStockSkus!.add(item.sku);
        });
      }
    }

    const result = await this.cartService.mergeAnonymousCart({
      customerId: req.user.sub,
      sessionHash: sessionHash || undefined,
      ...(revalidatedQuotes ? { revalidatedQuotes } : {}),
      ...(outOfStockSkus ? { outOfStockSkus } : {}),
    });

    if (result.cartId) {
      res.setHeader('X-Cart-Version', String(result.version));
    }

    if (result.merged) {
      // Invalida la cookie anónima tras commit exitoso (RN-F020-01)
      res.setHeader('Set-Cookie', buildSessionCookie('', 0));
    }

    return {
      status: 'OK',
      data: result,
    };
  }

  @Post(['current/items/:sku/move-to-wishlist', 'items/:sku/move-to-wishlist'])
  @Header('Cache-Control', 'no-store, private')
  async moveItemToWishlist(
    @Param('sku') sku: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: ResponseLike,
  ) {
    if (!req.user?.sub) {
      throw new UnauthorizedException({
        code: 'UNAUTHENTICATED',
        message: 'Inicia sesión para mover productos a favoritos.',
      });
    }

    const realCatalog = isRealCatalogSource();
    if (realCatalog) {
      const activeItem = await this.cartService.getActiveItemForCustomer(req.user.sub, sku);
      if (activeItem) {
        if (!activeItem.productId?.trim()) {
          throw new ApiError(
            404,
            'PRODUCT_NOT_AVAILABLE',
            'No se puede mover a favoritos sin identificador de producto de catálogo.',
          );
        }
        await this.pricing.verifyProductEligibleForWishlist(activeItem.productId, sku);
      }
    }

    const expectedVersion = ifMatch ? parseInt(ifMatch.replace(/["']/g, ''), 10) : undefined;
    const result = await this.cartService.moveItemToWishlist({
      customerId: req.user.sub,
      sku,
      expectedVersion: Number.isInteger(expectedVersion) ? expectedVersion : undefined,
      requireStoredProductId: realCatalog,
    });

    res.setHeader('X-Cart-Version', String(result.version));
    return {
      status: 'OK',
      data: result,
    };
  }
}
