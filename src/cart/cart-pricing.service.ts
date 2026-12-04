import { Injectable, Logger } from '@nestjs/common';
import { isRealCatalogSource } from '../catalog/catalog-mode';
import { createG6Client } from '../catalog/g6-client';
import { applyPriceWindow } from '../catalog/product-price.dto';
import { assertOperationApproved, getRealCommerceAdapter } from '../catalog/real-commerce';
import type { CommerceQuote } from '../catalog/wishlist-catalog';
import { ApiError } from '../http/api-error';
import { mapInBatches } from '../http/map-in-batches';
import type { CartSnapshotDto } from './cart.service';

/** Solo para desarrollo y pruebas locales (catálogo en modo MOCK). Nunca aplica con el catálogo REAL. */
const LOCAL_MOCK_QUOTE: CommerceQuote = { amount: 89.9, currency: 'PEN', version: 1 };
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type CartAvailabilityStatus = 'AVAILABLE' | 'OUT_OF_STOCK' | 'UNDETERMINED';

function extractActiveSkusFromG6Product(payload: Record<string, unknown>): string[] {
  const skus = new Set<string>();
  const hasVariants = payload.tiene_variantes === true;
  if (!hasVariants && typeof payload.sku_base === 'string' && payload.sku_base.trim().length > 0) {
    skus.add(payload.sku_base.trim());
  }
  if (Array.isArray(payload.variants)) {
    for (const raw of payload.variants) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const variant = raw as Record<string, unknown>;
      const state = variant.status ?? variant.estado;
      if (state !== undefined && !['ACTIVE', 'ACTIVA'].includes(String(state))) continue;
      if (typeof variant.sku === 'string' && variant.sku.trim().length > 0) {
        skus.add(variant.sku.trim());
      }
    }
  }
  return [...skus];
}

/**
 * Integración comercial REAL del carrito contra G6 (precio, disponibilidad y elegibilidad de catálogo).
 *
 * Con el catálogo REAL reutiliza los adaptadores homologados de G6 (`getRealCommerceAdapter` y
 * `createG6Client`), respetando los gates de aprobación y fallando cerrado sin inventar precios ni
 * traducir `INDETERMINADO` o fallos de red a `OUT_OF_STOCK`.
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
  async tryQuote(sku: string, productId?: string): Promise<CommerceQuote | undefined> {
    try {
      return await this.quote(sku, productId);
    } catch {
      return undefined;
    }
  }

  /**
   * Valida disponibilidad comercial real en G6 antes de agregar un SKU al carrito (F-016).
   * - `AVAILABLE` / `STOCK_LOW`: permitido.
   * - `OUT_OF_STOCK`: rechaza con `404 SKU_NOT_AVAILABLE`.
   * - `UNDETERMINED` o fallo/gate apagado: falla cerrado con `503 COMMERCE_DATA_UNAVAILABLE`
   *   (nunca se traduce a `OUT_OF_STOCK`, API-CA-F014-01).
   */
  async assertAvailableForCart(sku: string, productId?: string): Promise<void> {
    if (!isRealCatalogSource()) return;
    try {
      assertOperationApproved('availability');
      const { data } = await getRealCommerceAdapter().getAvailability({
        productId: productId?.trim() || sku,
        sku,
      });
      if (data.availability === 'AVAILABLE' || data.availability === 'STOCK_LOW') {
        return;
      }
      if (data.availability === 'OUT_OF_STOCK') {
        throw new ApiError(404, 'SKU_NOT_AVAILABLE', 'El producto solicitado está agotado y no puede agregarse al carrito.');
      }
      throw new ApiError(503, 'COMMERCE_DATA_UNAVAILABLE', 'No pudimos confirmar la disponibilidad de este producto');
    } catch (error) {
      if (error instanceof ApiError) throw error;
      this.logger.warn(`Sin disponibilidad confirmada para el carrito (${error instanceof Error ? error.message : 'error'})`);
      throw new ApiError(503, 'COMMERCE_DATA_UNAVAILABLE', 'No pudimos confirmar la disponibilidad de este producto');
    }
  }

  /**
   * Consulta no bloqueante de disponibilidad comercial en G6 para lectura (F-019),
   * ajuste de cantidad (F-017) y revalidación de fusión (F-020).
   */
  async checkAvailability(sku: string, productId?: string): Promise<CartAvailabilityStatus | undefined> {
    if (!isRealCatalogSource()) return undefined;
    try {
      assertOperationApproved('availability');
      const { data } = await getRealCommerceAdapter().getAvailability({
        productId: productId?.trim() || sku,
        sku,
      });
      if (data.availability === 'AVAILABLE' || data.availability === 'STOCK_LOW') return 'AVAILABLE';
      if (data.availability === 'OUT_OF_STOCK') return 'OUT_OF_STOCK';
      return 'UNDETERMINED';
    } catch (error) {
      this.logger.warn(`Disponibilidad comercial indeterminada para el carrito (${error instanceof Error ? error.message : 'error'})`);
      return 'UNDETERMINED';
    }
  }

  /**
   * Enriquece el snapshot de lectura del carrito (F-019) con disponibilidad comercial de G6
   * sin modificar cantidades locales (API-CA-F019-02) y degradando con `attention` si G6 no responde.
   */
  async enrichCartSnapshot(snapshot: CartSnapshotDto): Promise<CartSnapshotDto> {
    if (!isRealCatalogSource() || snapshot.items.length === 0) return snapshot;
    const items = await mapInBatches(snapshot.items, async (item) => {
      const state = await this.checkAvailability(item.sku);
      if (state === 'OUT_OF_STOCK') {
        return {
          ...item,
          availability: 'OUT_OF_STOCK' as const,
          attention: item.attention ?? 'SIN_STOCK',
        };
      }
      if (state === 'UNDETERMINED') {
        return {
          ...item,
          availability: 'UNAVAILABLE' as const,
          attention: item.attention ?? 'DISPONIBILIDAD_PENDIENTE',
        };
      }
      return {
        ...item,
        availability: 'AVAILABLE' as const,
      };
    });
    return { ...snapshot, items };
  }

  /**
   * Valida en servidor contra el catálogo G6 que el SKU corresponda al productId indicado
   * antes de persistir esa relación en `cart_items` (evita manipulación cliente SKU ↔ productId).
   */
  async verifySkuBelongsToProduct(sku: string, productId: string): Promise<void> {
    if (!isRealCatalogSource()) return;
    const trimmedSku = sku.trim();
    const trimmedProductId = productId.trim();
    if (!UUID_PATTERN.test(trimmedProductId)) {
      throw new ApiError(409, 'SKU_NOT_BELONG_TO_PRODUCT', 'El SKU no corresponde al producto indicado.');
    }
    try {
      const client = createG6Client(process.env);
      const payload = await client.get(`/api/v1/productos/${trimmedProductId}?canal=MARKETPLACE`, undefined, {
        allowProductNotFound: true,
      });
      if (payload === null) {
        throw new ApiError(404, 'SKU_NOT_AVAILABLE', 'El producto solicitado no está disponible en el catálogo.');
      }
      if (typeof payload !== 'object' || Array.isArray(payload)) {
        throw new ApiError(503, 'COMMERCE_DATA_UNAVAILABLE', 'No pudimos verificar el producto en el catálogo.');
      }
      const record = payload as Record<string, unknown>;
      if (record.product_id !== undefined && record.product_id !== trimmedProductId) {
        throw new ApiError(503, 'COMMERCE_DATA_UNAVAILABLE', 'No pudimos verificar el producto en el catálogo.');
      }
      if (record.status !== undefined && record.status !== 'ACTIVO') {
        throw new ApiError(404, 'SKU_NOT_AVAILABLE', 'El producto solicitado no está disponible en el catálogo.');
      }
      const activeSkus = extractActiveSkusFromG6Product(record);
      if (!activeSkus.includes(trimmedSku)) {
        throw new ApiError(409, 'SKU_NOT_BELONG_TO_PRODUCT', 'El SKU no corresponde al producto indicado.');
      }
    } catch (error) {
      if (error instanceof ApiError) throw error;
      this.logger.warn(`No se pudo validar relación SKU-producto en G6 (${error instanceof Error ? error.message : 'error'})`);
      throw new ApiError(503, 'COMMERCE_DATA_UNAVAILABLE', 'No pudimos verificar el producto en el catálogo.');
    }
  }

  /**
   * Verifica elegibilidad del producto en G6 (activo y coincidencia real SKU ↔ productId)
   * antes de mover una línea del carrito a favoritos (F-021).
   * Se ejecuta fuera de cualquier transacción de PostgreSQL.
   */
  async verifyProductEligibleForWishlist(productId: string, sku?: string): Promise<void> {
    if (!isRealCatalogSource()) return;
    const trimmed = productId.trim();
    if (!UUID_PATTERN.test(trimmed)) {
      throw new ApiError(404, 'PRODUCT_NOT_AVAILABLE', 'El producto no cuenta con un identificador válido del catálogo.');
    }
    try {
      const client = createG6Client(process.env);
      const payload = await client.get(`/api/v1/productos/${trimmed}?canal=MARKETPLACE`, undefined, {
        allowProductNotFound: true,
      });
      if (payload === null) {
        throw new ApiError(404, 'PRODUCT_NOT_AVAILABLE', 'El producto ya no está disponible en el catálogo.');
      }
      if (typeof payload !== 'object' || Array.isArray(payload)) {
        throw new ApiError(503, 'CATALOG_UNAVAILABLE', 'No pudimos verificar el producto en el catálogo.');
      }
      const record = payload as Record<string, unknown>;
      if (record.product_id !== undefined && record.product_id !== trimmed) {
        throw new ApiError(503, 'CATALOG_UNAVAILABLE', 'No pudimos verificar el producto en el catálogo.');
      }
      if (record.status !== undefined && record.status !== 'ACTIVO') {
        throw new ApiError(404, 'PRODUCT_NOT_AVAILABLE', 'El producto ya no está disponible en el catálogo.');
      }
      if (sku?.trim()) {
        const activeSkus = extractActiveSkusFromG6Product(record);
        if (!activeSkus.includes(sku.trim())) {
          throw new ApiError(409, 'SKU_NOT_BELONG_TO_PRODUCT', 'El SKU del carrito no corresponde al producto del catálogo.');
        }
      }
    } catch (error) {
      if (error instanceof ApiError) throw error;
      this.logger.warn(`No se pudo verificar elegibilidad en catálogo G6 (${error instanceof Error ? error.message : 'error'})`);
      throw new ApiError(503, 'CATALOG_UNAVAILABLE', 'No pudimos verificar el producto en el catálogo.');
    }
  }
}
