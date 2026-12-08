import { Injectable } from '@nestjs/common';
import { CheckoutOperationState } from '@prisma/client';
import { createG6Client } from '../catalog/g6-client';
import { projectProductDetail } from '../catalog/product-detail.real';
import { projectProductVariants } from '../catalog/product-variants.real';
import { PrismaService } from '../prisma/prisma.service';
import type { HistoricalOrderLine, OrderLineView } from './orders.types';

const PRODUCT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function checkoutProductIds(preparedLines: unknown) {
  const ids = new Map<string, string | null>();
  if (!Array.isArray(preparedLines)) return ids;
  for (const line of preparedLines) {
    if (!isRecord(line) || typeof line.sku !== 'string' ||
        typeof line.productId !== 'string' || !PRODUCT_ID.test(line.productId)) continue;
    const previous = ids.get(line.sku);
    ids.set(line.sku, previous === undefined || previous === line.productId ? line.productId : null);
  }
  return ids;
}

@Injectable()
export class OrderLineProductsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Call only after Ventas has authorized the order for this customer. */
  async enrich(customerId: string, orderId: string, lines: HistoricalOrderLine[]): Promise<OrderLineView[]> {
    if (!lines.length) return lines;
    try {
      const checkout = await this.prisma.checkoutOperation.findFirst({
        where: { customerId, externalOrderId: orderId, state: CheckoutOperationState.SUCCEEDED },
        orderBy: [{ completedAt: 'desc' }, { id: 'desc' }],
        select: { preparedLines: true },
      });
      const ids = checkoutProductIds(checkout?.preparedLines);
      const productIds = [...new Set(lines.flatMap(({ sku }) => {
        const id = ids.get(sku);
        return id ? [id] : [];
      }))];
      if (!productIds.length) return lines;

      const client = createG6Client(process.env);
      const signal = AbortSignal.timeout(4000);
      const catalog = new Map<string, Awaited<ReturnType<typeof this.readProduct>>>();
      let cursor = 0;
      const worker = async () => {
        while (!signal.aborted && cursor < productIds.length) {
          const id = productIds[cursor++];
          catalog.set(id, await this.readProduct(client, id, signal).catch(() => undefined));
        }
      };
      await Promise.all(Array.from({ length: Math.min(3, productIds.length) }, worker));

      return lines.map(line => {
        const id = ids.get(line.sku);
        const entry = id ? catalog.get(id) : undefined;
        if (!entry) return line;
        const { product, variants, baseSku, hasVariants } = entry;
        const variant = variants.find(item => item.sku === line.sku);
        if (hasVariants ? !variant : baseSku !== line.sku) return line;
        const image = variant?.image ?? product.image;
        return { ...line, product: { ...product, ...(image ? { image } : {}) } };
      });
    } catch {
      // A display lookup must never hide historical SKU and quantity.
      return lines;
    }
  }

  private async readProduct(client: ReturnType<typeof createG6Client>, id: string, signal: AbortSignal) {
    const payload = await client.get(`/api/v1/productos/${id}?canal=MARKETPLACE`, undefined, {
      allowProductNotFound: true, signal,
    });
    if (!isRecord(payload) || payload.product_id !== id || typeof payload.name !== 'string' ||
        !payload.name.trim() || typeof payload.slug !== 'string' ||
        payload.slug.length > 120 || !SLUG.test(payload.slug)) return undefined;

    const { data } = projectProductVariants(payload, payload.slug, client.mediaHosts);
    const product: NonNullable<OrderLineView['product']> = { productId: id, slug: payload.slug, name: payload.name };
    try {
      const [image] = projectProductDetail(payload, payload.slug, client.mediaHosts).data.media;
      if (image) product.image = { url: image.url, alt: image.alt };
    } catch { /* Variant media and the verified product name remain usable. */ }
    return { product, ...data };
  }
}
