import { Injectable, Logger } from '@nestjs/common';
import { isRealCatalogSource } from '../catalog/catalog-mode';
import { applyPriceWindow } from '../catalog/product-price.dto';
import { assertOperationApproved, getRealCommerceAdapter } from '../catalog/real-commerce';
import type { CommerceQuote } from '../catalog/wishlist-catalog';
import { ApiError } from '../http/api-error';

/** Solo para desarrollo y pruebas locales (catálogo en modo MOCK). Nunca aplica con el catálogo REAL. */
const LOCAL_MOCK_QUOTE: CommerceQuote = { amount: 89.9, currency: 'PEN', version: 1 };

/**
 * Precio vigente de un SKU para el carrito.
 *
 * Con el catálogo REAL es el mismo precio que ve el cliente en la ficha: se consulta a G6 con el
 * adaptador homologado y se aplica la misma regla de vigencia de ofertas. Si no hay un precio
 * confirmado NO se inventa uno: el producto no se agrega (503 COMMERCE_DATA_UNAVAILABLE).
 */
@Injectable()
export class CartPricingService {
  private readonly logger = new Logger(CartPricingService.name);

  async quote(sku: string, productId?: string): Promise<CommerceQuote> {
    if (!isRealCatalogSource()) return LOCAL_MOCK_QUOTE;
    try {
      assertOperationApproved('price');
      const { data } = await getRealCommerceAdapter().getPrice({ productId: productId?.trim() || sku, sku });
      const price = applyPriceWindow(data.price, new Date());
      const amount = price.saleAmount ?? price.regularAmount;
      if (!Number.isFinite(amount) || amount <= 0 || price.currency !== 'PEN'
        || !Number.isSafeInteger(price.priceVersion) || price.priceVersion < 0) {
        throw new Error('INVALID_PRICE');
      }
      return { amount, currency: 'PEN', version: price.priceVersion };
    } catch (error) {
      this.logger.warn(`Sin precio confirmado para el carrito (${error instanceof Error ? error.message : 'error'})`);
      throw new ApiError(503, 'COMMERCE_DATA_UNAVAILABLE', 'No pudimos confirmar el precio de este producto');
    }
  }

  /** Igual que `quote`, pero sin lanzar: sirve para refrescar un precio sin bloquear la operación. */
  async tryQuote(sku: string): Promise<CommerceQuote | undefined> {
    try {
      return await this.quote(sku);
    } catch {
      return undefined;
    }
  }
}
