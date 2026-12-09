import {
  Controller,
  BadRequestException,
  ForbiddenException,
  HttpException,
  UnauthorizedException,
  NotFoundException,
  Optional,
  Body,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Res,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { parseOrdersQuery } from './dto/orders-query.dto';
import { OrdersService } from './orders.service';
import { ReorderService } from './reorder.service';
import { parseReorderSelection } from './reorder-selection';
import { OrderLineProductsService } from './order-line-products.service';
import { AuthGuard } from '../security/auth.guard';
import { AuthenticatedRequest } from '../security/auth.types';

interface ResponseHeaders {
  setHeader(name: string, value: string): void;
}

interface TrackingResponse extends ResponseHeaders {
  status(code: number): void;
}

@Controller('api/v1/orders')
@UseGuards(AuthGuard)
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly config: ConfigService,
    private readonly reorders: ReorderService,
    @Optional() private readonly lineProducts?: OrderLineProductsService,
  ) {}

  @Get('me')
  async listMyOrders(
    @Req() request: AuthenticatedRequest,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: ResponseHeaders,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const source = this.config.get<string>('ORDERS_SOURCE');
    const isMock =
      source === 'mock' &&
      this.config.get<string>('NODE_ENV') !== 'production';
    response.setHeader('X-Orders-Source', isMock ? 'MOCK' : source === 'real' ? 'REAL' : 'UNCONFIGURED');
    const { customerId, token } = this.buyerSession(request);
    try {
      return await this.orders.listMyOrders(customerId, parseOrdersQuery(query), token);
    } catch (error) {
      this.setRetryAfter(response, error);
      throw error;
    }
  }

  @Get(':orderId')
  async getOrder(
    @Req() request: AuthenticatedRequest,
    @Param('orderId') orderId: string,
    @Res({ passthrough: true }) response: ResponseHeaders,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const { customerId, token } = this.buyerSession(request);
    try {
      return await this.orders.getOrderDetail(customerId, orderId, token);
    } catch (error) {
      this.setRetryAfter(response, error);
      if (error instanceof ForbiddenException || error instanceof NotFoundException) {
        throw new NotFoundException({ error: { code: 'ORDER_NOT_AVAILABLE' } });
      }
      throw error;
    }
  }

  @Get(':orderId/lines')
  async getOrderLines(
    @Req() request: AuthenticatedRequest,
    @Param('orderId') orderId: string,
    @Res({ passthrough: true }) response: ResponseHeaders,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const { customerId, token } = this.buyerSession(request);
    try {
      const order = await this.orders.getOrderForReorder(customerId, orderId, token);
      if (order.orderId !== orderId) throw new NotFoundException();
      const lines = order.lines.map(({ productId: _productId, ...line }) => line);
      const data = this.lineProducts
        ? await this.lineProducts.enrich(customerId, orderId, lines)
        : lines;
      return { data };
    } catch (error) {
      this.setRetryAfter(response, error);
      if (error instanceof ForbiddenException || error instanceof NotFoundException) {
        throw new NotFoundException({ error: { code: 'ORDER_NOT_AVAILABLE' } });
      }
      throw error;
    }
  }

  @Get(':orderId/tracking')
  async getTracking(
    @Req() request: AuthenticatedRequest,
    @Param('orderId') orderId: string,
    @Res({ passthrough: true }) response: TrackingResponse,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const { customerId, token } = this.buyerSession(request);
    try {
      const tracking = await this.orders.getMyOrderTracking(customerId, orderId, token);
      if (tracking && 'state' in tracking) return { data: tracking };

      response.status(202);
      return {
        error: { code: 'TRACKING_NOT_READY' },
        ...(tracking?.orderState ? { orderState: tracking.orderState } : {}),
      };
    } catch (error) {
      this.setRetryAfter(response, error);
      throw error;
    }
  }

  @Get(':orderId/reorder-preview')
  async previewReorder(
    @Req() request: AuthenticatedRequest,
    @Param('orderId') orderId: string,
    @Res({ passthrough: true }) response: ResponseHeaders,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const { customerId, token } = this.buyerSession(request);
    try {
      return await this.reorders.preview(customerId, orderId, token, this.lineProducts);
    } catch (error) {
      this.setRetryAfter(response, error);
      throw error;
    }
  }

  @Post(':orderId/reorder')
  @HttpCode(HttpStatus.OK)
  async reorder(
    @Req() request: AuthenticatedRequest,
    @Param('orderId') orderId: string,
    @Body() body: unknown,
  ) {
    const { customerId, token } = this.buyerSession(request);
    if (!/^[A-Za-z0-9-]{1,100}$/.test(orderId)) {
      throw new BadRequestException({ error: { code: 'INVALID_ORDER_ID' } });
    }
    const selection = parseReorderSelection(body);
    const rawKey = request.headers['idempotency-key'];
    const idempotencyKey = Array.isArray(rawKey) ? rawKey[0] : rawKey;
    if (typeof idempotencyKey !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
      throw new BadRequestException({ error: { code: 'IDEMPOTENCY_KEY_REQUIRED' } });
    }
    return selection
      ? this.reorders.reorder(customerId, orderId, idempotencyKey, token, selection)
      : this.reorders.reorder(customerId, orderId, idempotencyKey, token);
  }

  private buyerSession(request: AuthenticatedRequest): { customerId: string; token: string } {
    const authorization = request.headers.authorization;
    const value = Array.isArray(authorization) ? authorization[0] : authorization;
    const token = typeof value === 'string' ? /^Bearer\s+([^\s]+)$/i.exec(value)?.[1] : undefined;
    if (!request.user?.sub || !token) throw new UnauthorizedException({ error: { code: 'UNAUTHENTICATED' } });
    return { customerId: request.user.sub, token };
  }

  private setRetryAfter(response: ResponseHeaders, error: unknown): void {
    if (!(error instanceof HttpException)) return;
    const body = error.getResponse();
    if (typeof body !== 'object' || body === null || !('error' in body) ||
        typeof body.error !== 'object' || body.error === null || !('retryAfterSeconds' in body.error)) return;
    const seconds = body.error.retryAfterSeconds;
    if (typeof seconds === 'number' && Number.isInteger(seconds) && seconds >= 0 && seconds <= 86400) {
      response.setHeader('Retry-After', String(seconds));
    }
  }
}
