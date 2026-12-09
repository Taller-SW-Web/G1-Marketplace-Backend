import { Injectable } from '@nestjs/common';
import { CheckoutOperationState } from '@prisma/client';
import { createG6Client, G6_CLIENT_CONFIG_KEYS } from '../catalog/g6-client';
import { projectProductDetail } from '../catalog/product-detail.real';
import { PrismaService } from '../prisma/prisma.service';
import type { HistoricalOrderLine, OrderLineView } from './orders.types';

export const PRODUCT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function variantImage(images: unknown, name: string, mediaHosts: Set<string>) {
  if (!Array.isArray(images)) return undefined;
  for (const image of images) {
    if (typeof image !== 'string') continue;
    const url = URL.parse(image);
    if (url?.protocol === 'https:' && !url.username && !url.password &&
        !url.hash && mediaHosts.has(url.hostname)) return { url: url.href, alt: name };
  }
  return undefined;
}

function findVariant(variants: unknown[], sku: string) {
  const [match, duplicate] = variants.filter((variant): variant is Record<string, unknown> =>
    isRecord(variant) && variant.sku === sku,
  );
  if (!match || duplicate || typeof match.variant_id !== 'string' || !match.variant_id.trim()) return undefined;
  const status = match.status ?? match.estado;
  return status === undefined || status === 'ACTIVE' || status === 'ACTIVA' ? match : undefined;
}

function readVariantLabel(attributes: unknown): string | undefined {
  if (!Array.isArray(attributes)) return undefined;
  const labels = attributes.flatMap(attribute => {
    if (!isRecord(attribute) || typeof attribute.nombre !== 'string' || !attribute.nombre.trim()) return [];
    const value = isRecord(attribute.valor) ? attribute.valor.nombre : attribute.valor;
    return typeof value === 'string' && value.trim() ? [`${attribute.nombre.trim()}: ${value.trim()}`] : [];
  });
  return labels.length ? labels.join(' · ').slice(0, 200) : undefined;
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

export async function readCheckoutProductIds(prisma: PrismaService, customerId: string, orderId: string) {
  const checkout = await prisma.checkoutOperation.findFirst({
    where: { customerId, externalOrderId: orderId, state: CheckoutOperationState.SUCCEEDED },
    orderBy: [{ completedAt: 'desc' }, { id: 'desc' }],
    select: { preparedLines: true },
  });
  return checkoutProductIds(checkout?.preparedLines);
}

type ProductLookup = { line: HistoricalOrderLine; productId?: string | null };

@Injectable()
export class OrderLineProductsService {
  private realClient?: { values: Array<string | undefined>; client: ReturnType<typeof createG6Client> };

  constructor(private readonly prisma: PrismaService) {}

  private configuredClient() {
    const values = G6_CLIENT_CONFIG_KEYS.map(key => process.env[key]);
    if (this.realClient?.values.every((value, index) => value === values[index])) return this.realClient.client;
    const client = createG6Client(process.env);
    this.realClient = { values, client };
    return client;
  }

  /** Call only after Ventas has authorized the order for this customer. */
  async enrich(customerId: string, orderId: string, lines: HistoricalOrderLine[], includeVariantLabel = false): Promise<OrderLineView[]> {
    if (!lines.length) return lines;
    try {
      const ids = await readCheckoutProductIds(this.prisma, customerId, orderId);
      return await this.enrichByProductId(lines.map(line => ({ line, productId: ids.get(line.sku) })), includeVariantLabel);
    } catch {
      // A display lookup must never hide historical SKU and quantity.
      return lines;
    }
  }

  /** Uses only identifiers from an authorized order. Product reads are shared within the page. */
  async enrichByProductId(entries: ProductLookup[], includeVariantLabel = false): Promise<OrderLineView[]> {
    const productIds = [...new Set(entries.flatMap(({ productId }) =>
      productId && PRODUCT_ID.test(productId) ? [productId] : [],
    ))];
    if (!productIds.length) return entries.map(({ line }) => line);
    try {
      const client = this.configuredClient();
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

      return entries.map(({ line, productId }) => {
        const entry = productId ? catalog.get(productId) : undefined;
        if (!entry) return line;
        const { product, variants, baseSku, hasVariants } = entry;
        const variant = hasVariants ? findVariant(variants, line.sku) : undefined;
        if (hasVariants ? !variant : baseSku !== line.sku) return line;
        const image = variantImage(variant?.images, product.name, client.mediaHosts) ?? product.image;
        const variantLabel = includeVariantLabel ? readVariantLabel(variant?.identifying_attributes) : undefined;
        return { ...line, product: { ...product, ...(image ? { image } : {}), ...(variantLabel ? { variantLabel } : {}) } };
      });
    } catch {
      return entries.map(({ line }) => line);
    }
  }

  private async readProduct(client: ReturnType<typeof createG6Client>, id: string, signal: AbortSignal) {
    const payload = await client.get(`/api/v1/productos/${id}?canal=MARKETPLACE`, undefined, {
      allowProductNotFound: true, signal,
    });
    if (!isRecord(payload) || payload.product_id !== id || typeof payload.name !== 'string' ||
        !payload.name.trim() || typeof payload.slug !== 'string' ||
        payload.slug.length > 120 || !SLUG.test(payload.slug) ||
        (payload.status !== undefined && payload.status !== 'ACTIVO') ||
        typeof payload.tiene_variantes !== 'boolean' || !Array.isArray(payload.variants) ||
        (!payload.tiene_variantes && payload.variants.length !== 0)) return undefined;

    const product: NonNullable<OrderLineView['product']> = { productId: id, slug: payload.slug, name: payload.name };
    try {
      const [image] = projectProductDetail(payload, payload.slug, client.mediaHosts).data.media;
      if (image) product.image = { url: image.url, alt: image.alt };
    } catch { /* Variant media and the verified product name remain usable. */ }
    return { product, hasVariants: payload.tiene_variantes, baseSku: payload.sku_base, variants: payload.variants };
  }
}
