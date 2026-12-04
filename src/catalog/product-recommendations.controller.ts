/**
 * Controlador BFF — Productos relacionados (F-015)
 *
 * Endpoint: GET /api/v1/catalog/products/:slug/recommendations
 *
 * Un arreglo vacío de G6 es válido. Fallos técnicos conservan un 5xx BFF para
 * que el cliente pueda distinguirlos de la ausencia de recomendaciones.
 *
 * G6 calls require the F-015 operation gate, contract pin and service grant.
 *
 * @see SPECS/contrato-api/F-015-productos-relacionados.md
 */

import {
  Controller,
  Get,
  Param,
  Req,
  UseFilters,
  UseInterceptors,
} from '@nestjs/common';
import { BffCatalogException } from './bff-catalog.exception';
import { CatalogSourceInterceptor } from './catalog-source.interceptor';
import { ProblemDetailsFilter } from '../http/problem-details.filter';
import type { RecommendationsResponseDTO } from './product-recommendations.dto';
import { ProductRecommendationsService } from './product-recommendations.service';
import { validateProductSlug } from './product-slug';
import { CatalogError } from './errors';

interface RecommendationRequest { requestId?: string }

const INVALID_PRODUCT_SLUG = 'INVALID_PRODUCT_SLUG';

@Controller('api/v1/catalog/products')
@UseInterceptors(CatalogSourceInterceptor)
@UseFilters(new ProblemDetailsFilter())
export class ProductRecommendationsController {
  constructor(
    private readonly productRecommendations: ProductRecommendationsService,
  ) {}

  @Get(':slug/recommendations')
  async getRecommendations(
    @Param('slug') slug: string,
    @Req() request: RecommendationRequest,
  ): Promise<RecommendationsResponseDTO> {
    const validation = validateProductSlug(slug);
    if (!validation.valid) {
      throw new BffCatalogException(
        400,
        INVALID_PRODUCT_SLUG,
        validation.error ?? 'Slug inválido',
      );
    }

    try {
      return await this.productRecommendations.getRecommendations(slug, request.requestId);
    } catch (error) {
      if (error instanceof BffCatalogException) throw error;
      if (error instanceof CatalogError) {
        const status = error.status;
        const code = status === 400
          ? INVALID_PRODUCT_SLUG
          : status === 404
            ? 'NOT_FOUND'
            : 'RECOMMENDATIONS_UNAVAILABLE';
        throw new BffCatalogException(status, code, 'No se pudieron obtener las recomendaciones');
      }
      throw new BffCatalogException(503, 'RECOMMENDATIONS_UNAVAILABLE', 'No se pudieron obtener las recomendaciones');
    }
  }
}
