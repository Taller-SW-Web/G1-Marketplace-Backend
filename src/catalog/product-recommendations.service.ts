/**
 * Servicio BFF — Productos relacionados (F-015)
 *
 * A valid empty G6 response omits the region. Technical failures stay errors;
 * the BFF filters incomplete cards, deduplicates and excludes the source.
 *
 * REAL candidates and rank come from G6 recommendations; MOCK serves fixtures.
 *
 * @see SPECS/contrato-api/F-015-productos-relacionados.md
 */

import { Injectable } from '@nestjs/common';
import { isRealCatalogSource } from './catalog-mode';
import { createG6Client, G6_CLIENT_CONFIG_KEYS } from './g6-client';
import {
  isRecommendationCard,
  isRecommendationsResponse,
  MAX_RECOMMENDATIONS,
  type RecommendationCardDTO,
  type RecommendationsResponseDTO,
} from './product-recommendations.dto';
import {
  F015_CATALOG_READ_TIMEOUT_MS,
  F015_G6_PIN,
  F015_REQUIRED_SCOPES,
  realProductRecommendations,
} from './product-recommendations.real';
import { MOCK_RECOMMENDATIONS_BY_SLUG } from './product-recommendations.fixture';

const MOCK_LATENCY_MS = 90;

function simulateLatency(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, MOCK_LATENCY_MS));
}

function empty(sourceProductId: string): RecommendationsResponseDTO {
  return { data: [], meta: { sourceProductId } };
}

@Injectable()
export class ProductRecommendationsService {
  private realClient?: {
    values: Array<string | undefined>;
    client: ReturnType<typeof createG6Client>;
  };

  private configuredClient(): ReturnType<typeof createG6Client> {
    const values = [...G6_CLIENT_CONFIG_KEYS.map((key) => process.env[key]), ...F015_REQUIRED_SCOPES];
    if (
      this.realClient &&
      this.realClient.values.every((value, index) => value === values[index])
    ) {
      return this.realClient.client;
    }
    const client = createG6Client({
      ...process.env,
      PRODUCTOS_TIMEOUT_MS: String(F015_CATALOG_READ_TIMEOUT_MS),
    }, fetch, {
      requestedScopes: F015_REQUIRED_SCOPES,
      contractVersion: F015_G6_PIN.version,
      contractSha: F015_G6_PIN.blob,
      approvalKey: 'PRODUCTOS_RECOMMENDATIONS_INTEGRATION_APPROVED',
    });
    this.realClient = { values, client };
    return client;
  }

  /**
   * Obtiene hasta 8 tarjetas completas, sin duplicados ni el producto origen.
   *
   * @param slug - Slug ya validado por el controlador
   */
  async getRecommendations(slug: string, requestId?: string): Promise<RecommendationsResponseDTO> {
    if (isRealCatalogSource()) {
      return realProductRecommendations(
        slug,
        process.env,
        fetch,
        requestId,
        () => this.configuredClient(),
      );
    }

    await simulateLatency();

    const fixture = MOCK_RECOMMENDATIONS_BY_SLUG.get(slug);
    if (!fixture) return empty('UNKNOWN');

    const seen = new Set<string>();
    const cards: RecommendationCardDTO[] = [];
    for (const candidate of fixture.candidates) {
      if (!isRecommendationCard(candidate)) continue;
      if (candidate.productId === fixture.sourceProductId) continue;
      if (seen.has(candidate.productId)) continue;
      seen.add(candidate.productId);
      cards.push(candidate);
      if (cards.length === MAX_RECOMMENDATIONS) break;
    }

    const response: RecommendationsResponseDTO = {
      data: cards,
      meta: { sourceProductId: fixture.sourceProductId },
    };

    // Defensa final: una respuesta que no cumpla el contrato se omite.
    return isRecommendationsResponse(response)
      ? response
      : empty(fixture.sourceProductId);
  }
}
