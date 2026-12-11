import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { ApiError } from './api-error';
import { qaDiagnostic } from '../observability/qa-diagnostic-log';
import { captureExceptionToSentry } from '../observability/sentry-reporter';

interface JsonResponse {
  status(code: number): JsonResponse;
  json(body: unknown): void;
}

@Catch()
export class ApiErrorFilter implements ExceptionFilter {
  constructor(private readonly fallback: BaseExceptionFilter) {}

  private readonly logger = new Logger(ApiErrorFilter.name);

  catch(error: unknown, host: ArgumentsHost): void {
    const request = host.switchToHttp().getRequest<{ originalUrl?: string; url?: string; method?: string; requestId?: string }>();
    const path = (request.originalUrl ?? request.url ?? '').split('?')[0];
    const diagnosticRoute = path === '/api/v1/checkout/quotes' ? 'checkout_quote'
      : path === '/api/v1/checkout/benefits' ? 'checkout_benefit'
        : path === '/api/v1/checkout/preparations' ? 'checkout_preparation'
          : path === '/api/v1/checkout/orders' ? 'checkout_order'
            : /^\/api\/v1\/checkout\/operations\/[^/]+$/u.test(path) ? 'checkout_operation_read'
              : /^\/api\/v1\/orders\/[^/]+\/csat$/u.test(path) ? 'csat_submit'
                : path === '/api/v1/orders/me' ? 'orders_list'
                  : /^\/api\/v1\/orders\/[^/]+$/u.test(path) ? 'order_detail' : undefined;
    const rawStatus = error instanceof HttpException ? error.getStatus() : 500;
    const rawBody = error instanceof HttpException ? error.getResponse() : undefined;
    const nestedErr = typeof rawBody === 'object' && rawBody !== null ? (rawBody as Record<string, unknown>).error : undefined;
    const extractedCode = typeof nestedErr === 'object' && nestedErr !== null && typeof (nestedErr as Record<string, unknown>).code === 'string'
      ? (nestedErr as Record<string, unknown>).code as string
      : typeof rawBody === 'object' && rawBody !== null && typeof (rawBody as Record<string, unknown>).code === 'string'
        ? (rawBody as Record<string, unknown>).code as string : undefined;
    if (diagnosticRoute) {
      const code = extractedCode ?? 'INVALID_REQUEST';
      qaDiagnostic('api_diagnostic_rejection', { requestId: request.requestId ?? 'unavailable', route: diagnosticRoute,
        method: request.method ?? 'UNKNOWN', status: rawStatus, code: /^[A-Z0-9_]{1,64}$/u.test(code) ? code : 'UNCLASSIFIED',
        outcome: rawStatus >= 500 ? 'error' : 'rejected' });
    }
    if (rawStatus >= 500) {
      void captureExceptionToSentry(error, {
        route: path,
        method: request.method,
        status: rawStatus,
        requestId: request.requestId,
        errorCode: extractedCode,
      });
    }
    const isWishlist = /^\/api\/v1\/wishlist(?:\/|$)/.test(path) || /^\/api\/v1\/orders\/[^/]+\/csat$/.test(path);
    if (!isWishlist && !(error instanceof HttpException && error.getStatus() === 404)) {
      this.fallback.catch(error, host);
      return;
    }
    const response = host.switchToHttp().getResponse<JsonResponse>();
    if (error instanceof ApiError) {
      response.status(error.getStatus()).json(error.getResponse());
      return;
    }
    const status = error instanceof HttpException ? error.getStatus() : 500;
    // Preserve the shared baseline's route-not-found contract.
    if (status === 404) {
      const body = error instanceof HttpException ? error.getResponse() : undefined;
      if (typeof body === 'object' && body !== null && 'error' in body
        && typeof body.error === 'object' && body.error !== null) {
        response.status(404).json(body);
        return;
      }
      response.status(404).json({ error: 'Ruta no encontrada' });
      return;
    }
    const codes: Record<number, string> = { 400: 'INVALID_REQUEST', 401: 'UNAUTHORIZED', 413: 'PAYLOAD_TOO_LARGE', 415: 'UNSUPPORTED_MEDIA_TYPE', 503: 'AUTH_UNAVAILABLE' };
    const publicStatus = status === 503 ? 503 : status >= 400 && status < 500 ? status : 500;
    if (publicStatus === 500) this.logger.error('Request failed: internal error');
    response.status(publicStatus).json({
      code: codes[publicStatus] ?? 'INTERNAL_ERROR',
      message: publicStatus === 500 ? 'Error interno del servicio' : publicStatus === 503 ? 'Acceso no disponible temporalmente' : 'Solicitud rechazada',
    });
  }
}
