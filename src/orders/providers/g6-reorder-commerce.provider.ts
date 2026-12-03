import { Injectable } from '@nestjs/common';
import { G6CheckoutProvider } from '../../checkout/external/g6-checkout.provider';
import { ProviderError } from '../../checkout/external/provider-error';
import { ReorderCommerceProvider, ReorderSkuCheck } from '../reorder.types';

const CURRENT_PRICE_UNAVAILABLE = new Set(['G6_PRICE_NOT_AVAILABLE', 'G6_PRICE_NOT_YET_VALID', 'G6_PRICE_EXPIRED']);

/** F-031 read-only commercial check; G6 returns no exact remaining stock count. */
@Injectable()
export class G6ReorderCommerceProvider implements ReorderCommerceProvider {
  constructor(private readonly g6: G6CheckoutProvider) {}

  async checkSku(input: { sku: string; requestedQuantity: number; currentQuantity: number }): Promise<ReorderSkuCheck> {
    const { sku, requestedQuantity, currentQuantity } = input;
    if (!sku.trim() || sku.length > 256 || /[\u0000-\u001f\u007f]/u.test(sku) ||
        !Number.isSafeInteger(requestedQuantity) || requestedQuantity < 1 ||
        !Number.isSafeInteger(currentQuantity) || currentQuantity < 0) {
      throw new ProviderError(503, 'COMMERCE_DATA_UNAVAILABLE');
    }

    let quote;
    try {
      quote = await this.g6.getPrice(sku, 'reorder');
    } catch (error) {
      if (error instanceof ProviderError && CURRENT_PRICE_UNAVAILABLE.has(error.code)) return { status: 'NOT_AVAILABLE' };
      throw error;
    }

    const maxAdditionalQuantity = Math.min(requestedQuantity, Math.max(0, 99 - currentQuantity));
    if (maxAdditionalQuantity === 0) return { status: 'AVAILABLE', maxAdditionalQuantity: 0, quote };

    const inventory = await this.g6.verifyQuantities([
      { sku, quantity: currentQuantity + maxAdditionalQuantity },
    ], 'reorder');
    if (!inventory.available) {
      // G6 only confirms INSUFICIENTE; it does not provide a safe partial quantity.
      return { status: 'STOCK_LIMIT' };
    }
    return { status: 'AVAILABLE', maxAdditionalQuantity, quote };
  }
}
