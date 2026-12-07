import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  HttpException,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../security/auth.guard';
import { AuthenticatedRequest } from '../security/auth.types';
import { CheckoutService } from './checkout.service';
import { CreateOrderRequestDto } from './dto/contact.dto';
import { CreateDeliveryAddressDto } from './dto/delivery-address.dto';
import { ApplyBenefitDto, CreateQuoteDto, PrepareCheckoutDto } from './dto/quote.dto';
import { randomUUID } from 'node:crypto';
import { diagnosticCorrelation, diagnosticFingerprint, qaDiagnostic } from '../observability/qa-diagnostic-log';

interface StatusResponse {
  status(code: number): unknown;
  setHeader(name: string, value: string): unknown;
}

@Controller('api/v1/checkout')
@UseGuards(AuthGuard)
export class CheckoutController {
  constructor(private readonly checkout: CheckoutService) {}

  @Get('delivery-addresses')
  @Header('Cache-Control', 'no-store, private')
  async listAddresses(@Req() request: AuthenticatedRequest) {
    const addresses = await this.checkout.listAddresses(
      this.customerId(request),
      this.accessToken(request),
    );
    return { data: addresses };
  }

  @Post('delivery-addresses')
  @Header('Cache-Control', 'no-store, private')
  async createAddress(
    @Req() request: AuthenticatedRequest,
    @Body() input: CreateDeliveryAddressDto,
  ) {
    const address = await this.checkout.createAddress(
      this.customerId(request),
      this.accessToken(request),
      input,
    );
    return { data: address };
  }

  @Post('quotes')
  @HttpCode(HttpStatus.OK)
  async createQuote(
    @Req() request: AuthenticatedRequest,
    @Body() input: CreateQuoteDto,
  ) {
    const requestId = request.requestId ?? randomUUID();
    const sessionHash = this.cartSession(request);
    const quote = await this.checkout.createQuote(this.customerId(request), this.accessToken(request), input, sessionHash);
    const lines = Array.isArray(quote.lines) ? quote.lines : [];
    const snapshotHash = diagnosticFingerprint({
      quoteId: quote.quoteId,
      lines: lines.map(({ sku, quantity, unitPrice }) => ({ sku, quantity, unitPrice })),
      subtotal: quote.subtotal, discount: quote.discount, shipping: quote.shipping, total: quote.total,
      shippingSource: quote.sources?.shipping,
    });
    qaDiagnostic('checkout_quote_finished', { requestId, correlationId: diagnosticCorrelation(quote.quoteId), outcome: 'success',
      pricingSource: quote.sources?.pricing ?? 'unknown', shippingSource: quote.sources?.shipping ?? 'unknown',
      inventorySource: quote.sources?.inventoryRevalidation ?? 'unknown', lineCount: lines.length,
      snapshotHash,
      couponValid: quote.couponValidation?.valid ?? null,
      benefitApplied: Boolean(quote.selectedBenefit),
      subtotalAmount: quote.subtotal?.amount ?? 0, discountAmount: quote.discount?.amount ?? 0, shippingAmount: quote.shipping?.amount ?? 0,
      totalAmount: quote.total?.amount ?? 0, currency: quote.total?.currency ?? 'unknown', quoteExpiresAt: quote.expiresAt ?? 'unknown' });
    return { data: quote };
  }

  @Post('benefits')
  @HttpCode(HttpStatus.OK)
  async applyBenefit(
    @Req() request: AuthenticatedRequest,
    @Body() input: ApplyBenefitDto,
  ) {
    const requestId = request.requestId ?? randomUUID();
    const quote = await this.checkout.applyBenefit(this.customerId(request), input);
    qaDiagnostic('checkout_benefit_finished', { requestId, correlationId: diagnosticCorrelation(quote.quoteId),
      outcome: quote.selectedBenefit ? 'applied' : 'not_applied', benefitApplied: Boolean(quote.selectedBenefit) });
    return { data: quote };
  }

  @Post('preparations')
  async prepare(
    @Req() request: AuthenticatedRequest,
    @Body() input: PrepareCheckoutDto,
  ) {
    const requestId = request.requestId ?? randomUUID();
    const operation = await this.checkout.prepare(
      this.customerId(request), input, this.header(request, 'idempotency-key'), this.cartSession(request),
    );
    qaDiagnostic('checkout_preparation_finished', { requestId, correlationId: diagnosticCorrelation(operation.checkoutOperationId),
      state: operation.state, revalidationSource: operation.revalidationSource ?? 'unknown', outcome: 'success' });
    return { data: operation };
  }

  @Post('orders')
  async createOrder(
    @Req() request: AuthenticatedRequest,
    @Body() input: CreateOrderRequestDto,
    @Res({ passthrough: true }) response: StatusResponse,
  ) {
    const requestId = request.requestId ?? randomUUID();
    const startedAt = Date.now();
    try {
      const result = await this.checkout.createOrder(
        this.customerId(request),
        input,
        this.header(request, 'idempotency-key'),
        this.cartSession(request),
        this.accessToken(request),
      );
      this.setRetryAfter(response, result.retryAfterSeconds);
      response.status(result.status);
      qaDiagnostic('checkout_order_finished', { requestId, correlationId: diagnosticCorrelation(result.data.checkoutOperationId),
        state: result.data.state, orderState: result.data.orderState ?? 'unknown', status: result.status,
        recoveryRequired: result.data.recoveryRequired === true,
        totalAmount: result.data.total?.amount ?? 0, currency: result.data.total?.currency ?? 'unknown',
        createdAt: result.data.createdAt ?? 'unknown',
        outcome: result.data.recoveryRequired ? 'uncertain' : result.status >= 400 ? 'rejected' : result.data.state === 'FAILED' ? 'failed' : 'success',
        durationMs: Date.now() - startedAt });
      return { data: result.data };
    } catch (error) {
      this.setRetryAfter(response, this.retryAfterFromError(error));
      throw error;
    }
  }

  @Get('operations/:operationId')
  async getOperation(
    @Req() request: AuthenticatedRequest,
    @Param(
      'operationId',
      new ParseUUIDPipe({
        exceptionFactory: () => new BadRequestException({
          error: { code: 'INVALID_OPERATION_ID' },
        }),
      }),
    ) operationId: string,
    @Res({ passthrough: true }) response: StatusResponse,
  ) {
    const requestId = request.requestId ?? randomUUID();
    const result = await this.checkout.getOperation(
      this.customerId(request), operationId, this.cartSession(request), this.accessToken(request),
    );
    this.setRetryAfter(response, result.retryAfterSeconds);
    response.status(result.status);
    qaDiagnostic('checkout_operation_read_finished', { requestId, correlationId: diagnosticCorrelation(operationId),
      state: result.data.state, orderState: result.data.order?.state ?? 'unknown', status: result.status,
      recoveryRequired: result.data.recoveryRequired === true,
      totalAmount: result.data.order?.total.amount ?? 0, currency: result.data.order?.total.currency ?? 'unknown',
      createdAt: result.data.order?.createdAt ?? 'unknown',
      outcome: result.data.recoveryRequired ? 'uncertain' : 'success' });
    return { data: result.data };
  }

  private customerId(request: AuthenticatedRequest): string {
    if (!request.user?.sub) throw new Error('Authenticated principal missing');
    return request.user.sub;
  }

  private accessToken(request: AuthenticatedRequest): string {
    const value = this.header(request, 'authorization');
    const token = value && /^Bearer\s+([^\s]+)$/i.exec(value)?.[1];
    if (!token) throw new Error('Authenticated bearer token missing');
    return token;
  }

  private header(request: AuthenticatedRequest, name: string): string | undefined {
    const headers = request.headers;
    const value = headers[name] ?? headers[name.toLowerCase()];
    return Array.isArray(value) ? value[0] : value;
  }

  private cartSession(request: AuthenticatedRequest): string | undefined {
    const cookie = this.header(request, 'cookie');
    const session = cookie && /(?:^|;\s*)cart_session=([A-Za-z0-9_-]{16,128})(?:;|$)/.exec(cookie);
    return session?.[1];
  }

  private retryAfterFromError(error: unknown): number | undefined {
    if (!(error instanceof HttpException)) return undefined;
    const body = error.getResponse();
    if (typeof body !== 'object' || body === null || !('error' in body) ||
        typeof body.error !== 'object' || body.error === null || !('retryAfterSeconds' in body.error)) return undefined;
    return typeof body.error.retryAfterSeconds === 'number' ? body.error.retryAfterSeconds : undefined;
  }

  private setRetryAfter(response: StatusResponse, seconds?: number): void {
    if (seconds !== undefined && Number.isInteger(seconds) && seconds >= 0 && seconds <= 86400) {
      response.setHeader('Retry-After', String(seconds));
    }
  }
}
