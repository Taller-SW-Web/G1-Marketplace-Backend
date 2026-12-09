/** G6-owned F-015 candidates enriched with Marketplace catalog cards. */

import { Logger } from '@nestjs/common';
import { CatalogError } from './errors';
import { createG6Client } from './g6-client';
import {
  isRecommendationCard,
  isRecommendationsResponse,
  MAX_RECOMMENDATIONS,
  type RecommendationCardDTO,
  type RecommendationsResponseDTO,
} from './product-recommendations.dto';
import type { CatalogEnvironment, CatalogFetch } from './types';

export const RECOMMENDATIONS_SCOPE = 'recomendaciones:leer';
export const CATALOG_READ_SCOPE = 'catalogo:leer';
export const F015_REQUIRED_SCOPES = [CATALOG_READ_SCOPE, RECOMMENDATIONS_SCOPE] as const;
/** Cold G7 client-credentials token acquisition budget shared with F-015 work. */
export const F015_G7_TOKEN_TIMEOUT_MS = 2500;
/** Per-operation budget leaves room for the full dependency chain in the FE's 18 s integration window. */
export const F015_CATALOG_READ_TIMEOUT_MS = 2500;
/** G6 may finish its internal Promotions → Catalog → Inventory chain after the normal catalog read budget. */
export const RECOMMENDATIONS_READ_TIMEOUT_MS = 8000;
export const F015_UPSTREAM_BUDGET_MS =
  F015_G7_TOKEN_TIMEOUT_MS + F015_CATALOG_READ_TIMEOUT_MS + RECOMMENDATIONS_READ_TIMEOUT_MS +
  F015_CATALOG_READ_TIMEOUT_MS;
export const F015_G6_PIN = {
  version: '0.7.0-rc.3',
  commit: '40524e96c6973f84d74160076781702fe2a3da19',
  blob: 'e094988f0f0d92a7a4241c1dc30a5e50d9ff709a',
} as const;
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const logger = new Logger('ProductRecommendations');

function empty(sourceProductId = 'UNKNOWN'): RecommendationsResponseDTO {
  return { data: [], meta: { sourceProductId } };
}

/** Projects a catalog product into a complete card; no price/currency is inferred. */
export function projectRecommendationCard(
  product: unknown,
  mediaHosts: Set<string>,
  presentationOrder: number,
): RecommendationCardDTO | null {
  if (!record(product)) return null;
  const { product_id, slug, name, images, status } = product;
  if (!text(product_id) || !text(slug) || !SLUG_PATTERN.test(slug) || slug.length > 120 || !text(name)) return null;
  if (status !== undefined && status !== 'ACTIVO') return null;
  if (!Array.isArray(images) || images.length === 0 || !text(images[0])) return null;
  let imageUrl: URL;
  try { imageUrl = new URL(images[0]); } catch { return null; }
  if (imageUrl.protocol !== 'https:' || imageUrl.username || imageUrl.password || imageUrl.hash ||
      !mediaHosts.has(imageUrl.hostname)) return null;
  const card: RecommendationCardDTO = {
    productId: product_id, slug, name,
    image: { url: imageUrl.href, alt: name }, type: 'CROSS_SELL', price: null, presentationOrder,
  };
  return isRecommendationCard(card) ? card : null;
}

interface Candidate {
  productId: string;
  type: 'CROSS_SELL' | 'UPSELL';
  rulePriority: number;
  presentationOrder: number;
  availability: 'DISPONIBLE' | 'STOCK_BAJO' | 'AGOTADO';
}

function parseCandidates(payload: unknown): Candidate[] {
  if (!record(payload) || !Array.isArray(payload.recommendations))
    throw new CatalogError('CATALOG_UNAVAILABLE', 503, 'INVALID_RECOMMENDATION_RESPONSE');
  return payload.recommendations.map((value: unknown) => {
    if (!record(value) || !text(value.product_id) || !['CROSS_SELL', 'UPSELL'].includes(String(value.type)) ||
      !Number.isSafeInteger(value.rule_priority) || (value.rule_priority as number) < 0 ||
      !Number.isSafeInteger(value.presentation_order) || (value.presentation_order as number) < 1 ||
      !['DISPONIBLE', 'STOCK_BAJO', 'AGOTADO'].includes(String(value.availability)))
      throw new CatalogError('CATALOG_UNAVAILABLE', 503, 'INVALID_RECOMMENDATION_CANDIDATE');
    return {
      productId: value.product_id,
      type: value.type as Candidate['type'],
      rulePriority: value.rule_priority as number,
      presentationOrder: value.presentation_order as number,
      availability: value.availability as Candidate['availability'],
    };
  });
}

/**
 * Calls the source detail to resolve its productId, asks G6 for ranked active
 * candidates, then enriches IDs from the G6 catalog. Technical failures throw
 * and are mapped to a correlated 5xx response by the controller/filter.
 */
export async function realProductRecommendations(
  slug: string,
  env: CatalogEnvironment = process.env,
  fetchImpl: CatalogFetch = fetch,
  requestId?: string,
  createClient: () => ReturnType<typeof createG6Client> = () =>
    createG6Client({ ...env, PRODUCTOS_TIMEOUT_MS: String(F015_CATALOG_READ_TIMEOUT_MS) }, fetchImpl, {
      requestedScopes: F015_REQUIRED_SCOPES,
      contractVersion: F015_G6_PIN.version,
      contractSha: F015_G6_PIN.blob,
      approvalKey: 'PRODUCTOS_RECOMMENDATIONS_INTEGRATION_APPROVED',
    }),
): Promise<RecommendationsResponseDTO> {
  if (!SLUG_PATTERN.test(slug) || slug.length > 120)
    throw new CatalogError('INVALID_FILTER', 400, 'INVALID_PRODUCT_SLUG');
  if (env.CATALOG_SOURCE !== 'real' || env.BFF_MODE !== 'real')
    throw new CatalogError('CATALOG_UNAVAILABLE', 503, 'PROVIDER_NOT_APPROVED');

  // All outbound work, including a cold G7 token request, shares one 15.5 s
  // deadline. Per-call limits below remain tighter where the contract requires.
  const requestSignal = AbortSignal.timeout(F015_UPSTREAM_BUDGET_MS);
  const client = createClient();
  const sourcePayload = await client.get(
    `/api/v1/productos/por-slug/${encodeURIComponent(slug)}?canal=MARKETPLACE`,
    requestId, { allowProductNotFound: true, notFoundIsError: true, timeoutMs: F015_CATALOG_READ_TIMEOUT_MS, signal: requestSignal },
  );
  if (sourcePayload === null)
    throw new CatalogError('NOT_FOUND', 404, 'PRODUCTO_NO_ENCONTRADO');
  if (!record(sourcePayload) || !text(sourcePayload.product_id))
    throw new CatalogError('CATALOG_UNAVAILABLE', 503, 'INVALID_RECOMMENDATION_SOURCE');

  const sourceProductId = sourcePayload.product_id;
  const params = new URLSearchParams({ productoId: sourceProductId, canal: 'MARKETPLACE' });
  const candidatePayload = await client.get(`/api/v1/recomendaciones?${params}`, requestId, {
    timeoutMs: RECOMMENDATIONS_READ_TIMEOUT_MS, signal: requestSignal,
  });
  const parsedCandidates = parseCandidates(candidatePayload);
  const eligibleCandidates = parsedCandidates
    .filter(candidate => candidate.availability !== 'AGOTADO' && candidate.productId !== sourceProductId)
    .sort((a, b) => a.rulePriority - b.rulePriority || a.presentationOrder - b.presentationOrder);

  const seenIds = new Set<string>([sourceProductId]);
  const seenSlugs = new Set<string>();
  const data: RecommendationCardDTO[] = [];
  const enrichmentCandidates: Candidate[] = [];
  for (const candidate of eligibleCandidates) {
    if (seenIds.has(candidate.productId)) continue;
    seenIds.add(candidate.productId);
    if (enrichmentCandidates.length >= MAX_RECOMMENDATIONS) continue;
    enrichmentCandidates.push(candidate);
  }
  const duplicateIdCount = eligibleCandidates.length - seenIds.size + 1;
  const uniqueEligibleCount = eligibleCandidates.length - duplicateIdCount;
  logger.log(JSON.stringify({
    event: 'f015_recommendation_candidates',
    requestId,
    receivedCount: parsedCandidates.length,
    unavailableCount: parsedCandidates.filter(candidate => candidate.availability === 'AGOTADO').length,
    sourceProductCount: parsedCandidates.filter(candidate => candidate.productId === sourceProductId).length,
    eligibleCount: eligibleCandidates.length,
    duplicateIdCount,
    cappedCount: uniqueEligibleCount - enrichmentCandidates.length,
    selectedForEnrichmentCount: enrichmentCandidates.length,
  }));

  // Enrich a bounded set concurrently. Promise.all preserves the G6 ranking
  // order while keeping the slowest detail read within one per-request budget.
  const enriched = await Promise.all(enrichmentCandidates.map(async candidate => {
    const product = await client.get(
      `/api/v1/productos/${encodeURIComponent(candidate.productId)}?canal=MARKETPLACE`,
      requestId, { allowProductNotFound: true, timeoutMs: F015_CATALOG_READ_TIMEOUT_MS, signal: requestSignal },
    );
    if (product === null) return null;
    const card = projectRecommendationCard(product, client.mediaHosts, 0);
    return card ? { ...card, type: candidate.type } : null;
  }));

  let unenrichedCount = 0;
  let duplicateSlugCount = 0;
  for (const card of enriched) {
    if (!card) {
      unenrichedCount += 1;
      continue;
    }
    if (seenSlugs.has(card.slug)) {
      duplicateSlugCount += 1;
      continue;
    }
    seenSlugs.add(card.slug);
    data.push({ ...card, presentationOrder: data.length });
  }
  logger.log(JSON.stringify({
    event: 'f015_recommendation_enrichment',
    requestId,
    attemptedCount: enrichmentCandidates.length,
    unenrichedOrRejectedCount: unenrichedCount,
    duplicateSlugCount,
    finalCount: data.length,
  }));

  const response: RecommendationsResponseDTO = { data, meta: { sourceProductId } };
  if (!isRecommendationsResponse(response))
    throw new CatalogError('CATALOG_UNAVAILABLE', 503, 'INVALID_RECOMMENDATION_RESPONSE');
  return response;
}
