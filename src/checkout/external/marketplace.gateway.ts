import { HttpService } from '@nestjs/axios';
import {
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AxiosError } from 'axios';
import { createHash, randomUUID } from 'node:crypto';
import { firstValueFrom } from 'rxjs';
import {
  CheckoutContact,
  CheckoutQuote,
  DeliveryAddress,
  G2ShippingQuoteSnapshot,
  Money,
  QuoteLine,
  SalesOrder,
} from '../checkout.types';
import { CreateDeliveryAddressDto } from '../dto/delivery-address.dto';
import { record } from '../../auth/g7.client';
import { g7ApimSubscriptionHeaders, isG7ApiBasePath } from '../../auth/g7-apim';
import { G5CheckoutFixture, G5_FIXTURE_ENV, parseG5CheckoutFixture } from '../../config/checkout-g5-fixture';
import { createG6CommerceAdapter } from '../../catalog/g6-commerce.adapter';
import { createG6Auth } from '../../catalog/g6-auth';
import type { CatalogEnvironment } from '../../catalog/types';
import { ProviderError } from './provider-error';
import { G5SalesProvider, G5CreateOrderRequest } from './g5-sales.provider';
import { G6CheckoutProvider, G6_QUANTITY_MAX_LINES } from './g6-checkout.provider';
import { createG6PromotionsAdapter } from './g6-promotions.adapter';
import { G2ShippingQuotesProvider } from './g2-shipping-quotes.provider';

const PRISM_ADDRESS_BASE = 'http://localhost:4010';
const FIXTURE_ADDRESS_BASE = 'http://security.mock';
const G5_FIXTURE_QUOTE_PREFIX = 'Q-G5-MOCK-';
// Retained only for explicitly mocked/local checkout runs.
const MOCK_SHIPPING_PEN = 15;
const G6_PRICE_BATCH_SIZE = 5;
const G6_PRODUCT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

type PricedLine = QuoteLine & { productId: string; unitPrice: Money };

interface Envelope<T> {
  data: T;
}

@Injectable()
export class MarketplaceGateway {
  private g6Commerce?: ReturnType<typeof createG6CommerceAdapter>;
  private g6Authorization?: ReturnType<typeof createG6Auth>;
  private g6Promotions?: ReturnType<typeof createG6PromotionsAdapter>;

  constructor(
    private readonly http: HttpService,
    private readonly config: ConfigService,
    @Optional() private readonly g5Sales?: G5SalesProvider,
    @Optional() private readonly g6Checkout?: G6CheckoutProvider,
    @Optional() private readonly g2ShippingQuotes?: G2ShippingQuotesProvider,
  ) {}

  usesG5Sales(): boolean {
    return this.config.get<string>('CHECKOUT_SALES_SOURCE', 'mock') === 'g5';
  }

  usesG5ContractProductFallback(): boolean {
    return this.config.get<string>('G5_CONTRACT_PRODUCT_FALLBACK_ENABLED', 'false') === 'true';
  }

  isG6ReadOnlyMode(): boolean {
    return this.config.get<string>('CHECKOUT_COMMERCE_SOURCE', 'mock') === 'g6';
  }

  usesG6PromotionsCheckout(): boolean {
    return this.config.get<string>('CHECKOUT_COMMERCE_SOURCE') === 'g6-checkout';
  }

  usesRealG2ShippingQuotes(): boolean {
    return this.usesG6PromotionsCheckout() && !this.config.get<boolean>('USE_MOCKS', false);
  }

  /** `deadlineAt` (ms epoch) acota la consulta a G7 hasta terminar de leer el cuerpo; sin él no cambia nada. */
  async listAddresses(owner: string, accessToken: string, deadlineAt?: number): Promise<DeliveryAddress[]> {
    const result = await this.requestAddresses(owner, accessToken, undefined, deadlineAt);
    if (!record(result) || !Array.isArray(result.direcciones)) {
      throw new ProviderError(503, 'ADDRESS_SERVICE_UNAVAILABLE');
    }
    return result.direcciones.map((address: unknown) => this.mapAddress(address));
  }

  async createAddress(owner: string, accessToken: string, address: CreateDeliveryAddressDto): Promise<DeliveryAddress> {
    const result = await this.requestAddresses(owner, accessToken, {
      id: randomUUID(),
      etiqueta: address.label ?? undefined,
      direccion: address.street,
      distrito: address.district,
      provincia: address.province,
      departamento: address.department,
      referencia: address.reference ?? undefined,
    });
    return this.mapAddress(result);
  }

  private mapAddress(value: unknown): DeliveryAddress {
    if (!record(value) || typeof value.id !== 'string' || !value.id.trim()
      || typeof value.direccion !== 'string' || !value.direccion.trim()
      || typeof value.distrito !== 'string' || !value.distrito.trim()
      || typeof value.provincia !== 'string' || !value.provincia.trim()
      || typeof value.departamento !== 'string' || !value.departamento.trim()) {
      throw new ProviderError(503, 'ADDRESS_SERVICE_UNAVAILABLE');
    }
    return {
      addressId: value.id,
      street: value.direccion,
      district: value.distrito,
      province: value.provincia,
      department: value.departamento,
      ...(typeof value.etiqueta === 'string' ? { label: value.etiqueta } : {}),
      ...(typeof value.referencia === 'string' ? { reference: value.referencia } : {}),
    };
  }

  private async requestAddresses(owner: string, accessToken: string, body?: unknown, deadlineAt?: number): Promise<unknown> {
    const source = this.config.get<string>('CHECKOUT_ADDRESS_SOURCE', 'fixture');
    const mocks = this.config.get<boolean>('USE_MOCKS', false);
    const production = this.config.get<string>('NODE_ENV') === 'production';
    let base: string;
    let headers: Record<string, string> = { Authorization: `Bearer ${accessToken}` };
    if (source === 'g7' && this.config.get<string>('AUTH_ENABLED') === 'true' && !mocks) {
      try {
        const apiBase = new URL(this.config.getOrThrow<string>('G7_API_URL'));
        const local = ['localhost', '127.0.0.1', '[::1]'].includes(apiBase.hostname);
        if (apiBase.username || apiBase.password || apiBase.search || apiBase.hash ||
            !isG7ApiBasePath(apiBase.pathname) ||
            (apiBase.protocol !== 'https:' && !(apiBase.protocol === 'http:' && local && !production))) {
          throw new Error('Invalid G7 API URL');
        }
        base = `${apiBase.origin}${apiBase.pathname.replace(/\/$/u, '')}`;
        headers = { ...g7ApimSubscriptionHeaders(this.config.get('G7_APIM_SUBSCRIPTION_KEY')),
          Authorization: `Bearer ${accessToken}` };
      } catch {
        throw new ProviderError(503, 'ADDRESS_SERVICE_UNAVAILABLE');
      }
    } else if (!production && mocks && source === 'prism') {
      base = PRISM_ADDRESS_BASE;
    } else if (!production && mocks && source === 'fixture') {
      base = FIXTURE_ADDRESS_BASE;
    } else {
      throw new ProviderError(503, 'ADDRESS_SERVICE_UNAVAILABLE');
    }
    const url = `${base}/usuarios/${encodeURIComponent(owner)}/direcciones`;
    const remainingMs = deadlineAt === undefined ? undefined : deadlineAt - Date.now();
    if (remainingMs !== undefined && remainingMs <= 0) throw new ProviderError(504, 'SALES_TIMEOUT');
    try {
      const options = {
        headers, maxRedirects: 0, proxy: false as const,
        // El timeout de Axios es de inactividad: con un plazo total, la señal corta también un cuerpo que llega por partes.
        ...(remainingMs === undefined ? {} : { signal: AbortSignal.timeout(remainingMs) }),
      };
      const response = await firstValueFrom(body === undefined
        ? this.http.get<unknown>(url, options)
        : this.http.post<unknown>(url, body, options));
      if (response.status !== (body === undefined ? 200 : 201)) {
        throw new ProviderError(503, 'ADDRESS_SERVICE_UNAVAILABLE');
      }
      return response.data;
    } catch (error) {
      if (remainingMs !== undefined && (error as AxiosError).code === 'ERR_CANCELED') throw new ProviderError(504, 'SALES_TIMEOUT');
      const status = (error as AxiosError).response?.status ?? 503;
      throw new ProviderError(status, 'ADDRESS_SERVICE_UNAVAILABLE');
    }
  }

  async createQuote(input: {
    address: DeliveryAddress;
    addressId: string;
    cartVersion: number;
    lines: QuoteLine[];
  }, customerId?: string): Promise<CheckoutQuote> {
    if (this.isG6ReadOnlyMode()) return this.createG6ReadOnlyQuote(input);
    if (this.usesG6PromotionsCheckout()) return this.createG6IntegratedQuote(input, customerId);
    const fixture = this.checkoutFixture(customerId);
    if (fixture) {
      this.assertFixtureLines(input.lines, fixture);
      const money = (cents: number): Money => ({ amount: cents / 100, currency: 'PEN' });
      let unitPrice = money(fixture.unitPriceCents);
      let pricingSource: NonNullable<CheckoutQuote['sources']>['pricing'] = 'G5_FIXTURE';
      let inventorySource: NonNullable<CheckoutQuote['sources']>['inventoryRevalidation'] = 'G5_FIXTURE';
      if (this.usesG6Checkout()) {
        if (!this.g6Checkout) throw new ProviderError(503, 'G6_CHECKOUT_INTEGRATION_DISABLED');
        const price = await this.g6Checkout.getPrice(fixture.sku);
        if (Math.round(price.amount * 100) !== fixture.unitPriceCents || price.currency !== 'PEN') {
          throw new ProviderError(409, 'G6_PRICE_FIXTURE_MISMATCH');
        }
        unitPrice = { amount: price.amount, currency: price.currency };
        pricingSource = 'G6_REAL';
        inventorySource = 'G6_REAL';
      }
      const subtotal = Math.round(unitPrice.amount * 100) / 100;
      const shipping = money(fixture.shippingCents);
      const quote: CheckoutQuote = {
        quoteId: `${this.fixtureQuotePrefix(fixture)}${randomUUID()}`,
        expiresAt: new Date(Math.min(Date.now() + 300_000, Date.parse(fixture.expiresAt))).toISOString(),
        subtotal: { amount: subtotal, currency: 'PEN' }, discount: money(0),
        shipping: { ...shipping, estimatedDays: 2 },
        total: { amount: Math.round((subtotal + shipping.amount) * 100) / 100, currency: 'PEN' },
        lines: [{ sku: fixture.sku, quantity: 1, productId: fixture.productId, unitPrice }],
        addressId: input.addressId, cartVersion: input.cartVersion,
        sources: {
          pricing: pricingSource,
          shipping: 'G5_FIXTURE',
          benefits: 'G5_FIXTURE',
          inventoryRevalidation: inventorySource,
        },
      };
      return quote;
    }
    if (this.usesG6Checkout()) throw new ProviderError(503, 'G6_CHECKOUT_SHIPPING_SOURCE_UNAVAILABLE');
    const quote = await this.request<CheckoutQuote>('post', 'http://catalog.mock/checkout-quotes', input);
    return {
      ...quote,
      sources: { pricing: 'MOCK', shipping: 'MOCK', benefits: 'MOCK', inventoryRevalidation: 'MOCK' },
    };
  }

  private async createG6IntegratedQuote(input: {
    address: DeliveryAddress;
    addressId: string;
    cartVersion: number;
    lines: QuoteLine[];
  }, customerId?: string): Promise<CheckoutQuote> {
    if (!customerId) throw new ProviderError(409, 'LINE_NOT_AVAILABLE');
    const lines = this.usesG6MultilineCheckout()
      ? await this.quoteG6CartLines(input.lines)
      : [await this.quoteG6SingleLine(input.lines)];
    const subtotalCents = lines.reduce((sum, line) => sum + Math.round(line.unitPrice.amount * 100) * line.quantity, 0);
    if (!Number.isSafeInteger(subtotalCents)) throw new ProviderError(502, 'G6_PRICE_INVALID_RESPONSE');
    const subtotal = subtotalCents / 100;
    const g2ShippingQuote = this.usesRealG2ShippingQuotes()
      ? await this.requireG2ShippingQuotes().quote({ address: input.address, lines: input.lines })
      : undefined;
    const shipping = g2ShippingQuote
      ? { amount: g2ShippingQuote.amount, currency: g2ShippingQuote.currency, estimatedDays: g2ShippingQuote.estimatedDays }
      : { amount: MOCK_SHIPPING_PEN, currency: 'PEN', estimatedDays: 2 };
    const quote: CheckoutQuote = {
      quoteId: `Q-G6-CHECKOUT-${randomUUID()}`,
      expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      subtotal: { amount: subtotal, currency: 'PEN' }, discount: { amount: 0, currency: 'PEN' },
      shipping,
      total: { amount: Math.round((subtotal + shipping.amount) * 100) / 100, currency: 'PEN' },
      lines,
      addressId: input.addressId, cartVersion: input.cartVersion,
      ...(g2ShippingQuote ? { g2ShippingQuote } : {}),
      sources: { pricing: 'G6_REAL', shipping: g2ShippingQuote ? 'G2_REAL' : 'MOCK', benefits: 'G6_REAL', inventoryRevalidation: 'G6_REAL' },
    };
    return this.g6PromotionsAdapter().evaluateQuote(quote, undefined, customerId);
  }

  private usesG6MultilineCheckout(): boolean {
    return this.config.get<string>('CHECKOUT_G6_MULTILINE_ENABLED') === 'true';
  }

  private approvedG6SingleLine(lines: QuoteLine[]) {
    const sku = this.config.getOrThrow<string>('CHECKOUT_G6_SKU').trim();
    const productId = this.config.getOrThrow<string>('CHECKOUT_G6_PRODUCT_ID').trim();
    if (lines.length !== 1 || lines[0].sku !== sku || lines[0].quantity !== 1) {
      throw new ProviderError(409, 'LINE_NOT_AVAILABLE');
    }
    return { sku, productId, requestId: randomUUID() };
  }

  private async quoteG6SingleLine(lines: QuoteLine[]): Promise<PricedLine> {
    const approved = this.approvedG6SingleLine(lines);
    const commerce = this.g6CommerceAdapter();
    const [price, availability] = await Promise.all([
      commerce.getPrice(approved), commerce.getAvailability(approved),
    ]);
    if (!['AVAILABLE', 'STOCK_LOW'].includes(availability.data.availability)) {
      throw new ProviderError(409, 'STOCK_NOT_AVAILABLE');
    }
    return { ...lines[0], productId: approved.productId,
      unitPrice: { amount: price.data.price.saleAmount ?? price.data.price.regularAmount, currency: 'PEN' },
      availability: availability.data.availability };
  }

  private async quoteG6CartLines(lines: QuoteLine[]): Promise<PricedLine[]> {
    const { stock, priced } = await this.checkG6Cart(lines);
    if (!stock.available) throw new ProviderError(409, 'STOCK_NOT_AVAILABLE');
    return priced;
  }

  private async checkG6Cart(lines: QuoteLine[]) {
    const g6 = this.g6Checkout;
    if (!g6) throw new ProviderError(503, 'G6_CHECKOUT_INTEGRATION_DISABLED');
    if (lines.length === 0 || lines.length > G6_QUANTITY_MAX_LINES ||
        new Set(lines.map((line) => line.sku)).size !== lines.length) {
      throw new ProviderError(409, 'LINE_NOT_AVAILABLE');
    }
    const validLines = lines.map((line) => {
      const { sku, quantity, productId } = line;
      if (!sku.trim() || sku.length > 50 || /[\u0000-\u001f\u007f]/u.test(sku) ||
          !Number.isSafeInteger(quantity) || quantity < 1 || !productId || !G6_PRODUCT_ID.test(productId)) {
        throw new ProviderError(409, 'LINE_NOT_AVAILABLE');
      }
      return { ...line, productId };
    });
    const stock = await g6.verifyQuantities(validLines);
    const priced: PricedLine[] = [];
    if (!stock.available) return { stock, priced };

    // G6 quotes one SKU per price request; keep fan-out bounded for larger carts.
    for (let offset = 0; offset < validLines.length; offset += G6_PRICE_BATCH_SIZE) {
      priced.push(...await Promise.all(validLines.slice(offset, offset + G6_PRICE_BATCH_SIZE).map(async (line) => {
        const price = await g6.getPrice(line.sku);
        const cents = Math.round(price.amount * 100);
        if (!Number.isSafeInteger(cents) || cents < 1 || Math.abs(price.amount * 100 - cents) > 1e-6) {
          throw new ProviderError(502, 'G6_PRICE_INVALID_RESPONSE');
        }
        return { ...line, unitPrice: { amount: cents / 100, currency: price.currency } };
      })));
    }
    return { stock, priced };
  }

  async requoteG2Shipping(input: {
    customerId: string;
    customerAccessToken: string;
    addressId: string;
    lines: QuoteLine[];
    previousQuote: G2ShippingQuoteSnapshot;
  }): Promise<G2ShippingQuoteSnapshot> {
    const addresses = await this.listAddresses(input.customerId, input.customerAccessToken);
    const address = addresses.find((candidate) => candidate.addressId === input.addressId);
    if (!address || address.street !== input.previousQuote.destination.street ||
        address.district !== input.previousQuote.destination.district) {
      throw new ProviderError(409, 'SHIPPING_ADDRESS_CHANGED');
    }
    return this.requireG2ShippingQuotes().quote({ address, lines: input.lines });
  }

  private requireG2ShippingQuotes(): G2ShippingQuotesProvider {
    if (!this.g2ShippingQuotes) throw new ProviderError(503, 'G2_SHIPPING_INTEGRATION_DISABLED');
    return this.g2ShippingQuotes;
  }

  private async createG6ReadOnlyQuote(input: {
    addressId: string;
    cartVersion: number;
    lines: QuoteLine[];
  }): Promise<CheckoutQuote> {
    const sku = this.config.getOrThrow<string>('CHECKOUT_G6_SKU').trim();
    const productId = this.config.getOrThrow<string>('CHECKOUT_G6_PRODUCT_ID').trim();
    if (input.lines.length !== 1 || input.lines[0].sku !== sku || input.lines[0].quantity !== 1) {
      throw new ProviderError(503, 'G6_READ_ONLY_SKU_NOT_APPROVED');
    }
    const adapter = this.g6CommerceAdapter();
    const requestId = randomUUID();
    const [price, availability] = await Promise.all([
      adapter.getPrice({ productId, sku, requestId }),
      adapter.getAvailability({ productId, sku, requestId }),
    ]);
    if (!['AVAILABLE', 'STOCK_LOW'].includes(availability.data.availability)) {
      throw new ProviderError(409, 'STOCK_NOT_AVAILABLE');
    }
    const unitPrice = price.data.price.saleAmount ?? price.data.price.regularAmount;
    const subtotal = Math.round(unitPrice * 100) / 100;
    const now = new Date();
    return {
      quoteId: `Q-G6-READ-${randomUUID()}`,
      expiresAt: new Date(now.getTime() + 5 * 60_000).toISOString(),
      subtotal: { amount: subtotal, currency: 'PEN' },
      discount: { amount: 0, currency: 'PEN' },
      // Required by the shared quote shape; this is explicitly not a shipping quote.
      shipping: { amount: 0, currency: 'PEN', estimatedDays: 0 },
      total: { amount: subtotal, currency: 'PEN' },
      lines: [{ ...input.lines[0], productId,
        unitPrice: { amount: unitPrice, currency: 'PEN' }, availability: availability.data.availability }],
      addressId: input.addressId,
      cartVersion: input.cartVersion,
      sources: {
        pricing: 'G6_REAL',
        shipping: 'NOT_QUOTED',
        benefits: 'NOT_QUOTED',
        inventoryRevalidation: 'G6_REAL',
      },
    };
  }

  private g6CommerceAdapter() {
    if (this.g6Commerce) return this.g6Commerce;
    const keys = [
      'NODE_ENV', 'CATALOG_INTEGRATION_APPROVED', 'PRODUCTOS_BASE_URL', 'PRODUCTOS_AUTH_MODE',
      'PRODUCTOS_SERVICE_TOKEN', 'PRODUCTOS_TIMEOUT_MS', 'G7_TOKEN_URL', 'G7_APIM_SUBSCRIPTION_KEY',
      'PRODUCTOS_CLIENT_SECRET',
      'PRODUCTOS_COMMERCE_CONTRACT_VERSION', 'PRODUCTOS_COMMERCE_CONTRACT_BLOB',
      'PRODUCTOS_PRICE_INTEGRATION_APPROVED', 'PRODUCTOS_AVAILABILITY_INTEGRATION_APPROVED',
    ];
    const env = Object.fromEntries(keys.map((key) => [key, this.config.get<string>(key)])) as CatalogEnvironment;
    this.g6Authorization ??= createG6Auth(env, (url, options) => fetch(url, options),
      Number(env.PRODUCTOS_TIMEOUT_MS || 5000), ['precios:leer', 'inventario:disponibilidad:leer']);
    this.g6Commerce = createG6CommerceAdapter(env, () => this.g6Authorization!.getAuthorization());
    return this.g6Commerce;
  }

  async applyBenefit(quote: CheckoutQuote, couponCode?: string, customerId?: string): Promise<CheckoutQuote> {
    if (quote.sources?.benefits === 'NOT_QUOTED') {
      throw new ProviderError(503, 'BENEFITS_NOT_AVAILABLE_IN_READ_ONLY_MODE');
    }
    if (this.usesG6PromotionsCheckout()) {
      return this.g6PromotionsAdapter().evaluateQuote(quote, couponCode, customerId ?? '');
    }
    const fixture = this.checkoutFixture(customerId);
    if (fixture || quote.quoteId.startsWith(G5_FIXTURE_QUOTE_PREFIX)) {
      this.g5OrderPaymentMethod(customerId, quote.quoteId);
      if (couponCode) throw new ProviderError(422, 'COUPON_NOT_APPLICABLE');
      return quote;
    }
    return this.request('post', 'http://benefits.mock/apply', { quote, couponCode });
  }

  async revalidate(lines: QuoteLine[], customerId?: string, quoteId?: string): Promise<{
    available: boolean;
    revalidatedAt: string;
    source: 'G6_REAL' | 'G5_FIXTURE' | 'MOCK';
  }> {
    if (this.isG6ReadOnlyMode()) throw new ProviderError(503, 'REVALIDATION_DISABLED_IN_READ_ONLY_MODE');
    if (this.usesG6PromotionsCheckout()) {
      if (this.usesG6MultilineCheckout()) {
        const { stock, priced } = await this.checkG6Cart(lines);
        if (priced.some((line, index) => line.unitPrice.amount !== lines[index].unitPrice?.amount ||
            line.unitPrice.currency !== lines[index].unitPrice?.currency)) {
          throw new ProviderError(409, 'REVALIDATION_CHANGED');
        }
        return { ...stock, source: 'G6_REAL' };
      }
      const result = await this.g6CommerceAdapter().getAvailability(this.approvedG6SingleLine(lines));
      return { available: ['AVAILABLE', 'STOCK_LOW'].includes(result.data.availability),
        revalidatedAt: result.data.checkedAt, source: 'G6_REAL' };
    }
    const fixture = this.checkoutFixture(customerId);
    if (this.usesG6Checkout()) {
      if (!this.g6Checkout) throw new ProviderError(503, 'G6_CHECKOUT_INTEGRATION_DISABLED');
      if (!fixture) throw new ProviderError(503, 'G6_CHECKOUT_FIXTURE_REQUIRED');
      this.g5OrderPaymentMethod(customerId, quoteId);
      this.assertFixtureLines(lines, fixture);
      return { ...(await this.g6Checkout.verifyQuantities(lines)), source: 'G6_REAL' };
    }
    if (fixture || quoteId?.startsWith(G5_FIXTURE_QUOTE_PREFIX)) {
      this.g5OrderPaymentMethod(customerId, quoteId);
      if (!fixture) throw new ProviderError(409, 'SALES_ORDER_CONTEXT_INCOMPLETE');
      this.assertFixtureLines(lines, fixture);
      return { available: true, revalidatedAt: new Date().toISOString(), source: 'G5_FIXTURE' };
    }
    return {
      ...await this.request<{ available: boolean; revalidatedAt: string }>('post', 'http://inventory.mock/revalidate', { lines }),
      source: 'MOCK',
    };
  }

  usesG6Checkout(): boolean {
    return this.config.get<string>('CHECKOUT_G6_SOURCE', 'mock') === 'real';
  }

  private g6PromotionsAdapter() {
    if (this.g6Promotions) return this.g6Promotions;
    const keys = [
      'NODE_ENV', 'CATALOG_INTEGRATION_APPROVED', 'PRODUCTOS_BASE_URL', 'PRODUCTOS_AUTH_MODE',
      'PRODUCTOS_SERVICE_TOKEN', 'PRODUCTOS_TIMEOUT_MS', 'G7_TOKEN_URL', 'G7_APIM_SUBSCRIPTION_KEY',
      'PRODUCTOS_CLIENT_SECRET',
      'PRODUCTOS_COMMERCE_CONTRACT_VERSION', 'PRODUCTOS_COMMERCE_CONTRACT_BLOB',
      'PRODUCTOS_PROMOTIONS_INTEGRATION_APPROVED', 'PRODUCTOS_PROMOTIONS_SCOPE_APPROVED',
    ];
    const env = Object.fromEntries(keys.map((key) => [key, this.config.get<string>(key)])) as CatalogEnvironment;
    this.g6Promotions = createG6PromotionsAdapter(env);
    return this.g6Promotions;
  }

  g5OrderPaymentMethod(customerId?: string, quoteId?: string, requested?: string): string | undefined {
    const fixture = this.checkoutFixture(customerId);
    if (!fixture) {
      if (quoteId?.startsWith(G5_FIXTURE_QUOTE_PREFIX)) throw new ProviderError(409, 'SALES_ORDER_CONTEXT_INCOMPLETE');
      return requested;
    }
    if (!quoteId?.startsWith(this.fixtureQuotePrefix(fixture)) || (requested !== undefined && requested !== fixture.paymentMethod)) {
      throw new ProviderError(409, 'SALES_ORDER_CONTEXT_INCOMPLETE');
    }
    return fixture.paymentMethod;
  }

  private checkoutFixture(customerId?: string): G5CheckoutFixture | undefined {
    if (!this.usesG5Sales() || this.usesG6PromotionsCheckout()) return undefined;
    const fixture = parseG5CheckoutFixture(this.config.get(G5_FIXTURE_ENV));
    if (fixture && (customerId !== fixture.customerId || Date.now() >= Date.parse(fixture.expiresAt))) {
      throw new ProviderError(403, 'CHECKOUT_TEST_FIXTURE_UNAVAILABLE');
    }
    return fixture;
  }

  private fixtureQuotePrefix(fixture: G5CheckoutFixture): string {
    const revision = createHash('sha256').update(JSON.stringify(fixture)).digest('hex').slice(0, 16);
    return `${G5_FIXTURE_QUOTE_PREFIX}${revision}-`;
  }

  private assertFixtureLines(lines: QuoteLine[], fixture: G5CheckoutFixture): void {
    if (lines.length !== 1 || lines[0].sku !== fixture.sku || lines[0].quantity !== 1) {
      throw new ProviderError(409, 'LINE_NOT_AVAILABLE');
    }
  }

  createOrder(input: {
    customerId: string;
    checkoutOperationId: string;
    idempotencyKey: string;
    contact: CheckoutContact;
    total: Money;
    quote?: {
      quoteId?: string;
      addressId: string;
      lines: QuoteLine[];
      quoteSnapshot?: {
        subtotal: Money;
        discount: Money;
        shipping: Money & { estimatedDays: number };
        shippingSource?: 'G2_REAL' | 'G5_FIXTURE' | 'MOCK' | 'NOT_QUOTED';
        g2ShippingQuote?: G2ShippingQuoteSnapshot;
        selectedBenefit?: CheckoutQuote['selectedBenefit'];
      };
    };
      paymentMethod?: string;
      deliveryRecipient?: string;
      customerAccessToken?: string;
      /** Límite (ms epoch) del presupuesto total de la creación; solo lo usa Ventas (G5). */
      deadlineAt?: number;
  }): Promise<SalesOrder> {
    if (this.isG6ReadOnlyMode()) throw new ProviderError(503, 'ORDER_CREATION_DISABLED_IN_READ_ONLY_MODE');
    if (this.usesG5Sales()) return this.createG5Order(input);
    const { customerId, checkoutOperationId, idempotencyKey, contact, total } = input;
    const body = { checkoutOperationId, contact, total };
    return this.request('post', 'http://sales.mock/orders', body, {
      'Idempotency-Key': idempotencyKey,
      'X-Mock-Idempotency-Scope': this.mockIdempotencyScope(customerId),
    });
  }

  getOrder(orderId: string, customerAccessToken?: string, remainingMs?: number, correlationRef?: string): Promise<SalesOrder> {
    if (this.usesG5Sales()) {
      if (!this.g5Sales || !customerAccessToken) throw new ProviderError(503, 'SALES_INTEGRATION_DISABLED');
      return this.g5Sales.getOrder(orderId, customerAccessToken, remainingMs, correlationRef);
    }
    return this.request('get', `http://sales.mock/orders/${encodeURIComponent(orderId)}`);
  }

  getOrderByIdempotencyKey(idempotencyKey: string, customerId: string): Promise<SalesOrder> {
    if (this.usesG5Sales()) throw new ProviderError(501, 'SALES_IDEMPOTENCY_LOOKUP_UNSUPPORTED');
    return this.request(
      'get',
      `http://sales.mock/orders/by-idempotency-key/${encodeURIComponent(idempotencyKey)}`,
      undefined,
      { 'X-Mock-Idempotency-Scope': this.mockIdempotencyScope(customerId) },
    );
  }

  private async createG5Order(input: {
    customerId: string;
    checkoutOperationId: string;
    idempotencyKey: string;
    contact: CheckoutContact;
    quote?: {
      quoteId?: string;
      addressId: string;
      lines: QuoteLine[];
      quoteSnapshot?: {
        subtotal: Money;
        discount: Money;
        shipping: Money & { estimatedDays: number };
        shippingSource?: 'G2_REAL' | 'G5_FIXTURE' | 'MOCK' | 'NOT_QUOTED';
        g2ShippingQuote?: G2ShippingQuoteSnapshot;
        selectedBenefit?: CheckoutQuote['selectedBenefit'];
      };
    };
    paymentMethod?: string;
    deliveryRecipient?: string;
    customerAccessToken?: string;
    deadlineAt?: number;
    total: Money;
  }): Promise<SalesOrder> {
    if (!this.g5Sales || !input.customerAccessToken) throw new ProviderError(503, 'SALES_INTEGRATION_DISABLED');
    const quote = input.quote;
    const snapshot = quote?.quoteSnapshot;
    const paymentMethod = this.g5OrderPaymentMethod(input.customerId, quote?.quoteId, input.paymentMethod);
    if (!quote || !snapshot || !paymentMethod?.trim()) {
      throw new ProviderError(409, 'SALES_ORDER_CONTEXT_INCOMPLETE');
    }
    const fixture = this.checkoutFixture(input.customerId);
    if (fixture) {
      this.assertFixtureLines(quote.lines, fixture);
      if (quote.lines[0].productId !== fixture.productId || quote.lines[0].unitPrice?.amount !== fixture.unitPriceCents / 100 ||
          snapshot.shipping.amount !== fixture.shippingCents / 100 ||
          (snapshot.discount.amount > 0 && !snapshot.selectedBenefit?.code)) {
        throw new ProviderError(409, 'SALES_ORDER_CONTEXT_INCOMPLETE');
      }
    }

    let addresses: DeliveryAddress[];
    try {
      addresses = await this.listAddresses(input.customerId, input.customerAccessToken, input.deadlineAt);
    } catch (error) {
      // Un plazo vencido al consultar a G7 es un timeout del pedido, no una dirección no disponible.
      if (error instanceof ProviderError && error.status === 504) throw error;
      throw new ProviderError(503, 'SALES_ADDRESS_UNAVAILABLE');
    }
    const address = addresses.find((candidate) => candidate.addressId === quote.addressId);
    if (!address) throw new ProviderError(409, 'SALES_ADDRESS_UNAVAILABLE');
    // Do not begin a new outbound order if the window elapsed during the address lookup.
    if (fixture) this.checkoutFixture(input.customerId);
    const items = this.g5Items(quote.lines, snapshot.subtotal.amount);
    const discountAmount = snapshot.discount.amount;
    const benefit = snapshot.selectedBenefit;
    if (discountAmount > 0 && (!benefit || benefit.discount.amount !== discountAmount ||
        benefit.discount.currency !== snapshot.discount.currency ||
        (benefit.type === 'COUPON' && !benefit.code?.trim()) ||
        (benefit.type === 'PROMOTION' && !benefit.id.trim()))) {
      throw new ProviderError(409, 'SALES_ORDER_CONTEXT_INCOMPLETE');
    }
    const request: G5CreateOrderRequest = {
      canal: 'MARKETPLACE',
      contacto: {
        clienteId: input.customerId,
        nombreCompleto: input.contact.fullName,
        tipoDocumento: input.contact.documentType,
        numeroDocumento: input.contact.documentNumber,
        ...(input.contact.phone ? { telefono: input.contact.phone } : {}),
        ...(input.contact.email ? { email: input.contact.email } : {}),
      },
      items,
      ...(benefit?.type === 'COUPON' && benefit.code
        ? { cupon: { codigo: benefit.code, descuento: discountAmount, aplicado: true } } : {}),
      envio: {
        modalidad: 'DOMICILIO',
        costo: snapshot.shipping.amount,
        destinatario: input.deliveryRecipient?.trim() || input.contact.fullName,
        departamento: address.department,
        provincia: address.province,
        distrito: address.district,
        direccion: address.street,
        ...(address.reference ? { referencia: address.reference } : {}),
      },
      pago: {
        metodoPago: paymentMethod,
        moneda: snapshot.subtotal.currency as 'PEN' | 'USD',
        subtotal: snapshot.subtotal.amount,
        descuentoCupon: discountAmount,
        costoEnvio: snapshot.shipping.amount,
        total: input.total.amount,
      },
    };
    if (snapshot.subtotal.currency !== snapshot.shipping.currency || snapshot.subtotal.currency !== input.total.currency ||
        Math.round(request.pago.total * 100) !== Math.round((snapshot.subtotal.amount - discountAmount + snapshot.shipping.amount) * 100)) {
      throw new ProviderError(409, 'SALES_ORDER_CONTEXT_INCOMPLETE');
    }
    if (snapshot.shippingSource !== 'G2_REAL') {
      throw new ProviderError(409, 'SHIPPING_RATE_NOT_AUTHORIZED');
    }
    return input.deadlineAt === undefined
      ? this.g5Sales.createOrder(request, input.idempotencyKey, undefined, input.checkoutOperationId)
      : this.g5Sales.createOrder(request, input.idempotencyKey, input.deadlineAt, input.checkoutOperationId);
  }

  private g5Items(lines: QuoteLine[], quoteSubtotal: number): G5CreateOrderRequest['items'] {
    const fallback = this.usesG5ContractProductFallback() && lines.length === 1 &&
      lines[0].sku === 'SKU-AUR-01' && lines[0].quantity === 1 && quoteSubtotal === 129.9;
    const items = lines.map((line) => {
      if (line.productId && line.unitPrice && line.unitPrice.currency === 'PEN' &&
          Number.isFinite(line.unitPrice.amount) && line.unitPrice.amount >= 0) {
        return {
          productoId: line.productId,
          sku: line.sku,
          cantidad: line.quantity,
          precioUnitario: line.unitPrice.amount,
          ...(line.description ? { descripcion: line.description } : {}),
        };
      }
      if (fallback) return {
        productoId: 'PROD-101',
        sku: 'SKU-AUR-01',
        cantidad: 1,
        precioUnitario: 129.9,
        descripcion: 'Audífonos Inalámbricos Bluetooth',
      };
      throw new ProviderError(409, 'SALES_ORDER_CONTEXT_INCOMPLETE');
    });
    const subtotalCents = items.reduce((sum, item) => sum + Math.round(item.precioUnitario * item.cantidad * 100), 0);
    if (subtotalCents !== Math.round(quoteSubtotal * 100)) throw new ProviderError(409, 'SALES_ORDER_CONTEXT_INCOMPLETE');
    return items;
  }

  private mockIdempotencyScope(customerId: string): string {
    return createHash('sha256').update(customerId).digest('hex');
  }

  private async request<T>(
    method: 'get' | 'post',
    url: string,
    body?: unknown,
    headers?: Record<string, string>,
  ): Promise<T> {
    if (!this.config.get<boolean>('USE_MOCKS', false)) {
      throw new ServiceUnavailableException({
        error: { code: 'EXTERNAL_INTEGRATION_DISABLED' },
      });
    }

    try {
      const response =
        method === 'get'
          ? await firstValueFrom(this.http.get<Envelope<T>>(url, { headers }))
          : await firstValueFrom(this.http.post<Envelope<T>>(url, body, { headers }));
      return response.data.data;
    } catch (error) {
      const axiosError = error as AxiosError<{ error?: { code?: string } }>;
      const status = axiosError.response?.status ?? 503;
      const code = axiosError.response?.data?.error?.code ?? 'PROVIDER_UNAVAILABLE';
      throw new ProviderError(status, code);
    }
  }
}
