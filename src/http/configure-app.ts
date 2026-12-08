import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BaseExceptionFilter } from '@nestjs/core';
import compression from 'compression';
import { SaveWishlistItemDto, wishlistValidationError } from '../wishlist/product-id';
import { accessLogMiddleware } from './access-log.middleware';
import { ApiErrorFilter } from './api-error.filter';
import { corsOptions } from './cors-options';
import { requestIdMiddleware } from './request-id.middleware';
import { securityHeadersMiddleware } from './security-headers.middleware';
import { validationExceptionFactory } from './validation-exception.factory';
import { CreateDeliveryAddressDto } from '../checkout/dto/delivery-address.dto';
import { CreateOrderRequestDto } from '../checkout/dto/contact.dto';
import { ApplyBenefitDto, CreateQuoteDto, PrepareCheckoutDto } from '../checkout/dto/quote.dto';

const PUBLIC_CATALOG_READ = /^\/api\/v1\/catalog\/(?:home|filters|products)(?:\?.*)?$/;

export function isPublicCatalogRead(method: string, requestUrl: string | undefined): boolean {
  return method === 'GET' && PUBLIC_CATALOG_READ.test(requestUrl ?? '');
}

export function configureApp(app: INestApplication): void {
  app.getHttpAdapter().getInstance().disable('x-powered-by');
  app.use(securityHeadersMiddleware);
  app.use(requestIdMiddleware);
  app.use(compression({
    threshold: 1024,
    // Avoid compressing authenticated/session responses; only these public GETs are eligible.
    filter: (request, response) => isPublicCatalogRead(request.method, request.url) &&
      compression.filter(request, response),
  }));
  app.use(accessLogMiddleware);
  app.use((req: { url: string }, res: { setHeader(name: string, value: string): void }, next: () => void) => {
    if (/^\/api\/v1\/(wishlist|orders|auth|password)(?:[/?]|$)/.test(req.url)) res.setHeader('Cache-Control', 'no-store, private');
    next();
  });
  const config = app.get(ConfigService);
  const origins = config.get<string[]>('CORS_ORIGINS', []);
  app.enableCors(corsOptions(origins));
  const defaultValidationError = new ValidationPipe().createExceptionFactory();
  app.useGlobalPipes(new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
    forbidUnknownValues: true,
    exceptionFactory: (errors) => errors.some((error) => error.target instanceof SaveWishlistItemDto)
      ? wishlistValidationError(errors)
      : errors.some((error) => [CreateDeliveryAddressDto, CreateOrderRequestDto, ApplyBenefitDto, CreateQuoteDto, PrepareCheckoutDto]
        .some((dto) => error.target instanceof dto))
        ? validationExceptionFactory(errors)
        : defaultValidationError(errors),
  }));
  app.useGlobalFilters(new ApiErrorFilter(new BaseExceptionFilter(app.getHttpAdapter())));
}
