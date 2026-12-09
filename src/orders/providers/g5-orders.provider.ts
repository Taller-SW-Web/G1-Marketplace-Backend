import { HttpService } from '@nestjs/axios';
import { HttpException, Injectable, ServiceUnavailableException, UnauthorizedException, ForbiddenException, NotFoundException, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AxiosError } from 'axios';
import { firstValueFrom } from 'rxjs';
import { randomUUID } from 'node:crypto';
import { ApiError } from '../../http/api-error';
import { OrderLineProductsService, PRODUCT_ID } from '../order-line-products.service';
import { HistoricalOrderLine, OrderDetail, OrdersHistoryResponse, OrdersProvider, ListOrdersQuery, ReorderOrder } from '../orders.types';
import { diagnosticCorrelation, qaDiagnostic } from '../../observability/qa-diagnostic-log';

type G5Order = {
  pedidoId: string;
  estado: string;
  total: number;
  moneda: string;
  fechaCreacion: string;
};

@Injectable()
export class G5OrdersProvider implements OrdersProvider {
  constructor(
    private readonly http: HttpService,
    private readonly config: ConfigService,
    @Optional() private readonly products?: OrderLineProductsService,
  ) {}

  async listForCustomer(_customerId: string, query: ListOrdersQuery, accessToken?: string): Promise<OrdersHistoryResponse> {
    const correlationId = randomUUID();
    const startedAt = Date.now();
    const baseUrl = this.config.get<string>('VENTAS_BASE_URL');
    let base: URL;
    try { base = new URL(baseUrl ?? ''); } catch { throw this.unavailable(); }
    const localHttp = this.config.get<string>('NODE_ENV') !== 'production' && base.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
      if (!accessToken || this.config.get<string>('G5_SALES_INTEGRATION_APPROVED') !== 'true' ||
        this.config.get<string>('AUTH_ENABLED') !== 'true' || this.config.get<boolean>('USE_MOCKS', false) || (base.protocol !== 'https:' && !localHttp) ||
        base.username || base.password || base.pathname !== '/' || base.search || base.hash) {
      throw this.unavailable();
    }

    const page = query.page + 1;
    let upstreamStatus: number | undefined;
    try {
      const response = await this.get<unknown>(new URL('/api/v1/pedidos/me', base).href, {
        params: {
          page,
          pageSize: query.pageSize,
          ...(query.includeLines ? { incluirItems: true } : {}),
          ...(query.state ? { estado: query.state } : {}),
          ...(query.from ? { desde: query.from } : {}),
          ...(query.to ? { hasta: query.to } : {}),
        },
        headers: { Accept: 'application/json', Authorization: `Bearer ${accessToken}`, 'X-Correlation-Id': correlationId },
        timeout: this.config.get<number>('HTTP_TIMEOUT_MS', 3000),
        maxRedirects: 0,
        proxy: false,
      });
      upstreamStatus = response.status;
      qaDiagnostic('provider_call_finished', { provider: 'G5', operation: 'orders_list', correlationId,
        outcome: 'response_received', httpStatus: response.status, durationMs: Date.now() - startedAt });
      if (response.status !== 200 || !isRecord(response.data) || !Array.isArray(response.data.items) ||
          !Number.isSafeInteger(response.data.total) || Number(response.data.total) < 0 ||
          response.data.page !== page || response.data.pageSize !== query.pageSize) throw this.unavailable();
      const mapped = response.data.items.map((raw) => {
        const order = mapOrder(raw);
        if (!order || !isRecord(raw)) throw this.unavailable();
        const lines = query.includeLines ? mapListLines(raw.items, order.total.currency) : undefined;
        return { order, lines };
      });
      const entries = mapped.flatMap(({ lines }) => lines ?? []);
      const enriched = entries.length && this.products
        ? await this.products.enrichByProductId(entries)
        : entries.map(({ line }) => line);
      let offset = 0;
      const orders = mapped.map(({ order, lines }) => {
        if (lines === undefined) return order;
        const start = offset;
        offset += lines.length;
        return { ...order, lines: enriched.slice(start, offset) };
      });
      const totalElements = Number(response.data.total);
      qaDiagnostic('sales_orders_list_result', { provider: 'G5', operation: 'orders_list', correlationId,
        outcome: 'response_validated', itemCount: orders.length, totalElements, pageNumber: query.page, pageSize: query.pageSize });
      return {
        data: orders,
        page: { number: query.page, size: query.pageSize, totalElements, totalPages: Math.ceil(totalElements / query.pageSize) },
      };
    } catch (error) {
      const diagnosticStatus = upstreamStatus ?? (error as AxiosError).response?.status;
      qaDiagnostic('provider_call_finished', { provider: 'G5', operation: 'orders_list', correlationId,
        outcome: upstreamStatus === 200 && error instanceof ServiceUnavailableException ? 'invalid_response' :
          diagnosticStatus !== undefined && diagnosticStatus < 500 ? 'rejected' : 'uncertain',
        ...(diagnosticStatus !== undefined ? { httpStatus: diagnosticStatus } : {}),
        durationMs: Date.now() - startedAt });
      if (error instanceof ServiceUnavailableException || error instanceof UnauthorizedException || error instanceof ForbiddenException ||
          error instanceof HttpException && error.getStatus() === 429) throw error;
      const { status, data } = (error as AxiosError).response ?? {};
      if (status === 400 && isRecord(data) && typeof data.codigo === 'string' &&
          ['RANGO_FECHAS_INVALIDO', 'FORMATO_INVALIDO', 'PAGINACION_INVALIDA'].includes(data.codigo)) {
        throw new ApiError(400, data.codigo, 'Revisa los filtros de tus pedidos.');
      }
      if (status === 401) throw new UnauthorizedException({ error: { code: 'ORDERS_AUTHENTICATION_FAILED' } });
      if (status === 403) throw new ForbiddenException({ error: { code: 'ORDERS_ACCESS_DENIED' } });
      throw this.unavailable();
    }
  }

  async getForCustomer(orderId: string, accessToken?: string, _customerId?: string, includeTrackingContact = false): Promise<OrderDetail> {
    const correlationId = diagnosticCorrelation(orderId);
    const startedAt = Date.now();
    const base = this.baseUrl();
    if (!accessToken || !/^[A-Za-z0-9._~-]{1,8192}$/u.test(accessToken) ||
        this.config.get<string>('G5_SALES_INTEGRATION_APPROVED') !== 'true' ||
        this.config.get<string>('AUTH_ENABLED') !== 'true' || this.config.get<boolean>('USE_MOCKS', false)) {
      throw this.unavailable();
    }
    if (!/^PED-\d{4}-\d{5}$/u.test(orderId)) throw new NotFoundException({ error: { code: 'ORDER_NOT_FOUND' } });
    let upstreamStatus: number | undefined;
    try {
      const response = await this.get<unknown>(new URL(`/api/v1/pedidos/${encodeURIComponent(orderId)}`, base).href, {
        headers: { Accept: 'application/json', Authorization: `Bearer ${accessToken}`, 'X-Correlation-Id': correlationId },
        timeout: this.config.get<number>('HTTP_TIMEOUT_MS', 3000),
        maxRedirects: 0,
        proxy: false,
      });
      upstreamStatus = response.status;
      qaDiagnostic('provider_call_finished', { provider: 'G5', operation: 'order_detail', correlationId,
        outcome: 'response_received', httpStatus: response.status, durationMs: Date.now() - startedAt });
      if (response.status !== 200 || !isRecord(response.data) || !isRecord(response.data.pago)) throw this.unavailable();
      const mapped = mapOrder({
        pedidoId: response.data.pedidoId,
        estado: response.data.estado,
        total: response.data.pago.total,
        moneda: response.data.pago.moneda,
        fechaCreacion: response.data.fechaCreacion,
      });
      if (!mapped) throw this.unavailable();
      qaDiagnostic('sales_order_result', { provider: 'G5', operation: 'order_detail', correlationId,
        orderState: mapped.state, totalAmount: mapped.total.amount, currency: mapped.total.currency,
        createdAt: mapped.createdAt, outcome: 'response_validated' });
      const maskedContact = includeTrackingContact ? maskTrackingContact(response.data.contacto) : undefined;
      return {
        ...mapped,
        ...mapDetailFields(response.data, response.data.pago, mapped.total.amount),
        ...(maskedContact ? { maskedContact } : {}),
      };
    } catch (error) {
      const diagnosticStatus = upstreamStatus ?? (error as AxiosError).response?.status;
      qaDiagnostic('provider_call_finished', { provider: 'G5', operation: 'order_detail', correlationId,
        outcome: upstreamStatus === 200 && error instanceof ServiceUnavailableException ? 'invalid_response' :
          diagnosticStatus !== undefined && diagnosticStatus < 500 ? 'rejected' : 'uncertain',
        ...(diagnosticStatus !== undefined ? { httpStatus: diagnosticStatus } : {}),
        durationMs: Date.now() - startedAt });
      if (error instanceof ServiceUnavailableException || error instanceof UnauthorizedException ||
          error instanceof ForbiddenException || error instanceof NotFoundException ||
          error instanceof HttpException && error.getStatus() === 429) throw error;
      const status = (error as AxiosError).response?.status;
      if (status === 401) throw new UnauthorizedException({ error: { code: 'ORDERS_AUTHENTICATION_FAILED' } });
      if (status === 403) throw new ForbiddenException({ error: { code: 'ORDERS_ACCESS_DENIED' } });
      if (status === 404) throw new NotFoundException({ error: { code: 'ORDER_NOT_FOUND' } });
      throw this.unavailable();
    }
  }

  /** Reads the buyer-authorized Ventas detail; G1 performs reorder/cart logic locally. */
  async getForReorder(orderId: string, accessToken?: string): Promise<ReorderOrder> {
    const base = this.baseUrl();
    if (!accessToken || !/^[A-Za-z0-9._~-]{1,8192}$/u.test(accessToken) ||
        this.config.get<string>('G5_SALES_INTEGRATION_APPROVED') !== 'true' ||
        this.config.get<string>('AUTH_ENABLED') !== 'true' || this.config.get<boolean>('USE_MOCKS', false)) {
      throw this.unavailable();
    }
    if (!/^PED-\d{4}-\d{5}$/u.test(orderId)) throw new NotFoundException({ error: { code: 'ORDER_NOT_AVAILABLE' } });
    try {
      const response = await this.get<unknown>(new URL(`/api/v1/pedidos/${encodeURIComponent(orderId)}`, base).href, {
        headers: { Accept: 'application/json', Authorization: `Bearer ${accessToken}` },
        timeout: this.config.get<number>('HTTP_TIMEOUT_MS', 3000),
        maxRedirects: 0,
        proxy: false,
      });
      if (response.status !== 200 || !isRecord(response.data) || !isRecord(response.data.pago)
        || !Array.isArray(response.data.items) || response.data.items.length === 0) throw this.unavailable();
      const summary = mapOrder({
        pedidoId: response.data.pedidoId,
        estado: response.data.estado,
        total: response.data.pago.total,
        moneda: response.data.pago.moneda,
        fechaCreacion: response.data.fechaCreacion,
      });
      if (!summary) throw this.unavailable();
      const lines = response.data.items.map((line) => {
        const mapped = mapHistoricalLine(line, summary.total.currency);
        if (!mapped || !isRecord(line)) throw this.unavailable();
        const productId = typeof line.productoId === 'string' && PRODUCT_ID.test(line.productoId)
          ? line.productoId : undefined;
        return { ...mapped, ...(productId ? { productId } : {}) };
      });
      return { ...summary, lines };
    } catch (error) {
      if (error instanceof ServiceUnavailableException || error instanceof UnauthorizedException
        || error instanceof ForbiddenException || error instanceof NotFoundException
        || error instanceof HttpException && error.getStatus() === 429) throw error;
      const status = (error as AxiosError).response?.status;
      if (status === 401) throw new UnauthorizedException({ error: { code: 'ORDERS_AUTHENTICATION_FAILED' } });
      if (status === 403) throw new ForbiddenException({ error: { code: 'ORDERS_ACCESS_DENIED' } });
      if (status === 404) throw new NotFoundException({ error: { code: 'ORDER_NOT_AVAILABLE' } });
      throw this.unavailable();
    }
  }

  private async get<T>(url: string, options: Parameters<HttpService['get']>[1]) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        return await firstValueFrom(this.http.get<T>(url, options));
      } catch (error) {
        const axiosError = error as AxiosError;
        if (axiosError.response?.status !== 429) throw error;
        const retryAfterSeconds = readRetryAfter(axiosError.response.headers?.['retry-after']);
        if (attempt === 0 && retryAfterSeconds !== undefined && retryAfterSeconds <= 60) {
          await new Promise((resolve) => setTimeout(resolve, retryAfterSeconds * 1000));
          continue;
        }
        throw new HttpException({ error: { code: 'SALES_RATE_LIMITED', retryAfterSeconds } }, 429);
      }
    }
    throw this.unavailable();
  }

  private baseUrl(): URL {
    const baseUrl = this.config.get<string>('VENTAS_BASE_URL');
    let base: URL;
    try { base = new URL(baseUrl ?? ''); } catch { throw this.unavailable(); }
    const localHttp = this.config.get<string>('NODE_ENV') !== 'production' && base.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
    if ((base.protocol !== 'https:' && !localHttp) || base.username || base.password || base.pathname !== '/' || base.search || base.hash) {
      throw this.unavailable();
    }
    return base;
  }

  private unavailable(): ServiceUnavailableException {
    return new ServiceUnavailableException({ error: { code: 'ORDERS_INTEGRATION_UNAVAILABLE' } });
  }
}

function readRetryAfter(value: unknown): number | undefined {
  const header = Array.isArray(value) ? value[0] : value;
  if (typeof header !== 'string') return undefined;
  const seconds = /^\d{1,6}$/u.test(header) ? Number(header) : Math.ceil((Date.parse(header) - Date.now()) / 1000);
  return Number.isInteger(seconds) && seconds >= 0 && seconds <= 86400 ? seconds : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const publicStates = new Set<string>(['CREADO', 'PAGADO', 'EN_PREPARACION', 'DESPACHADO', 'ENTREGADO', 'ANULADO']);

function maskTrackingContact(value: unknown): OrderDetail['maskedContact'] {
  if (!isRecord(value)) return undefined;

  const email = typeof value.email === 'string' && value.email.length <= 254
    ? /^([a-z0-9])[^@\s]*@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/iu.exec(value.email.trim())
    : null;
  const digits = typeof value.telefono === 'string' && /^\+?[0-9 ().-]{7,24}$/u.test(value.telefono.trim())
    ? value.telefono.replace(/\D/g, '')
    : '';
  const maskedEmail = email ? email[1] + '***@' + email[2] : undefined;
  const maskedPhone = digits.length >= 7 && digits.length <= 15 ? '*** *** ' + digits.slice(-3) : undefined;
  if (!maskedEmail && !maskedPhone) return undefined;
  return { ...(maskedEmail ? { email: maskedEmail } : {}), ...(maskedPhone ? { phone: maskedPhone } : {}) };
}

function mapDetailFields(data: Record<string, unknown>, pago: Record<string, unknown>, total: number) {
  const payment = {
    subtotal: asAmount(pago.subtotal),
    discount: asAmount(pago.descuentoCupon),
    shipping: asAmount(pago.costoEnvio),
  };
  const { subtotal, discount, shipping } = payment;
  const reconciles = subtotal === undefined || discount === undefined || shipping === undefined ||
    Math.round(subtotal * 100) - Math.round(discount * 100) + Math.round(shipping * 100) === Math.round(total * 100);
  const envio = isRecord(data.envio) ? data.envio : {};
  const delivery = {
    address: asDeliveryText(envio.direccion, 300),
    district: asDeliveryText(envio.distrito, 100),
    province: asDeliveryText(envio.provincia, 100),
    department: asDeliveryText(envio.departamento, 100),
  };
  const history = Array.isArray(data.historialEstados) ? data.historialEstados.flatMap((event): NonNullable<OrderDetail['history']> => {
    if (!isRecord(event) || typeof event.estado !== 'string' || !publicStates.has(event.estado) ||
        typeof event.fecha !== 'string' || !Number.isFinite(Date.parse(event.fecha))) return [];
    return [{ state: event.estado as NonNullable<OrderDetail['history']>[number]['state'], at: new Date(event.fecha).toISOString() }];
  }).sort((a, b) => a.at.localeCompare(b.at)) : [];

  return {
    ...(reconciles && Object.values(payment).some((value) => value !== undefined) ? { payment } : {}),
    ...(Object.values(delivery).some(Boolean) ? { delivery } : {}),
    ...(history.length ? { history } : {}),
  };
}

function asAmount(value: unknown) {
  return typeof value === 'number' && value >= 0 && Number.isSafeInteger(Math.round(value * 100)) ? value : undefined;
}

function asDeliveryText(value: unknown, limit: number) {
  return typeof value === 'string' ? value.trim().slice(0, limit) || undefined : undefined;
}

function mapHistoricalLine(value: unknown, currency: string): HistoricalOrderLine | undefined {
  if (!isRecord(value) || typeof value.sku !== 'string' || !/^[A-Za-z0-9._-]{1,100}$/.test(value.sku) ||
      !Number.isSafeInteger(value.cantidad) || Number(value.cantidad) < 1 ||
      (value.descripcion !== undefined && value.descripcion !== null && typeof value.descripcion !== 'string')) {
    return undefined;
  }
  return {
    sku: value.sku,
    ...(typeof value.precioUnitario === 'number' && Number.isFinite(value.precioUnitario) &&
        value.precioUnitario >= 0 && /^[A-Z]{3}$/.test(currency)
      ? { purchaseUnitPrice: { amount: value.precioUnitario, currency } } : {}),
    ...(typeof value.descripcion === 'string' ? { description: value.descripcion.slice(0, 200) } : {}),
    quantity: Number(value.cantidad),
  };
}

function mapListLines(value: unknown, currency: string) {
  if (!Array.isArray(value)) return undefined;
  const entries: { line: HistoricalOrderLine; productId?: string }[] = [];
  for (const item of value) {
    const line = mapHistoricalLine(item, currency);
    if (!line || !isRecord(item)) return undefined;
    if (line.description?.trim() === '') delete line.description;
    entries.push({ line, productId: typeof item.productoId === 'string' ? item.productoId : undefined });
  }
  return entries;
}

function mapOrder(value: unknown) {
  if (!isRecord(value) || typeof value.pedidoId !== 'string' || !value.pedidoId.trim() ||
      typeof value.estado !== 'string' || !value.estado.trim() || typeof value.total !== 'number' ||
      !Number.isFinite(value.total) || value.total < 0 || typeof value.moneda !== 'string' ||
      !/^[A-Z]{3}$/.test(value.moneda) || typeof value.fechaCreacion !== 'string' ||
      Number.isNaN(Date.parse(value.fechaCreacion))) return undefined;
  return {
    orderId: value.pedidoId,
    state: value.estado,
    total: { amount: value.total, currency: value.moneda },
    createdAt: value.fechaCreacion,
  };
}
