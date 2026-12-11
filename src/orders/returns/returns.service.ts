import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { ApiError } from '../../http/api-error';
import { qaDiagnostic } from '../../observability/qa-diagnostic-log';
import { OrdersService } from '../orders.service';
import {
  CreateReturnInput, PostventaReturnRequest, REASONS_REQUIRING_EVIDENCE, RETURN_WINDOW_DAYS, ReturnDetail,
  ReturnEligibility, ReturnSummary, ReturnsGateway, UploadedEvidence,
} from './returns.types';

export const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024;
const EVIDENCE_TYPES: Record<string, 'IMAGEN' | 'DOCUMENTO'> = {
  'image/jpeg': 'IMAGEN', 'image/png': 'IMAGEN', 'image/webp': 'IMAGEN', 'application/pdf': 'DOCUMENTO',
};

/** The declared type is never trusted: the first bytes must match the format (also validated again by G5). */
function matchesSignature(mimeType: string, file: Buffer): boolean {
  if (mimeType === 'image/jpeg') return file.length > 3 && file[0] === 0xff && file[1] === 0xd8 && file[2] === 0xff;
  if (mimeType === 'image/png') return file.length > 8 && file.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mimeType === 'image/webp') return file.length > 12 && file.subarray(0, 4).toString('latin1') === 'RIFF' && file.subarray(8, 12).toString('latin1') === 'WEBP';
  if (mimeType === 'application/pdf') return file.length > 5 && file.subarray(0, 5).toString('latin1') === '%PDF-';
  return false;
}

@Injectable()
export class ReturnsService {
  constructor(private readonly config: ConfigService, private readonly orders: OrdersService,
    private readonly gateway: ReturnsGateway) {}

  /** Same gate style as CSAT: nothing reaches Postventa until the group approves the integration in the environment. */
  private assertEnabled(correlationId: string): void {
    if (this.config.get('RETURNS_ENABLED') !== 'true' || this.config.get('RETURNS_INTEGRATION_APPROVED') !== 'true') {
      qaDiagnostic('return_finished', { flow: 'RETURN', correlationId, outcome: 'gated', code: 'RETURNS_UNAVAILABLE' });
      throw new ApiError(503, 'RETURNS_UNAVAILABLE', 'Devoluciones no disponibles');
    }
  }

  /** Eligibility shown to the buyer. Postventa remains the authority and revalidates owner, state, window and units. */
  eligibility(state: string, history: Array<{ state: string; at: string }> | undefined, now = new Date()): ReturnEligibility {
    if (state !== 'ENTREGADO') return { eligible: false, reason: 'ORDER_NOT_DELIVERED' };
    const deliveredAt = (history ?? []).filter((entry) => entry.state === 'ENTREGADO')
      .map((entry) => Date.parse(entry.at)).filter(Number.isFinite).sort((a, b) => b - a)[0];
    if (deliveredAt === undefined) return { eligible: true };
    const deadline = new Date(deliveredAt + RETURN_WINDOW_DAYS * 24 * 60 * 60 * 1000);
    if (now.getTime() > deadline.getTime()) return { eligible: false, reason: 'RETURN_WINDOW_EXPIRED', deadline: deadline.toISOString() };
    return { eligible: true, deadline: deadline.toISOString() };
  }

  async overview(customerId: string, orderId: string, token: string, requestId?: string):
    Promise<{ eligibility: ReturnEligibility; returns: ReturnSummary[] }> {
    const correlationId = requestId ?? randomUUID();
    this.assertEnabled(correlationId);
    // The authenticated Sales read is authoritative for ownership and for the delivery date.
    const order = await this.orders.getOrderDetail(customerId, orderId, token);
    const returns = (await this.gateway.listMine(token, correlationId)).filter((item) => item.orderId === orderId);
    return { eligibility: this.eligibility(order.state, order.history), returns };
  }

  async create(customerId: string, orderId: string, token: string, input: CreateReturnInput, requestId?: string): Promise<ReturnSummary> {
    const correlationId = requestId ?? randomUUID();
    this.assertEnabled(correlationId);
    if (REASONS_REQUIRING_EVIDENCE.includes(input.reason) && !input.evidence.length) {
      throw new ApiError(400, 'EVIDENCE_REQUIRED', 'Adjunta al menos una evidencia para este motivo');
    }
    // Ventas gives the product id of each purchased line; the client only chooses a SKU and a quantity.
    const order = await this.orders.getOrderForReorder(customerId, orderId, token);
    if (order.orderId !== orderId) throw new ApiError(404, 'ORDER_NOT_AVAILABLE', 'Pedido no disponible');
    const items: PostventaReturnRequest['items'] = [];
    for (const item of input.items) {
      const lines = order.lines.filter((line) => line.sku === item.sku);
      const purchased = lines.reduce((sum, line) => sum + line.quantity, 0);
      if (!purchased || item.quantity > purchased) {
        throw new ApiError(400, 'INVALID_RETURN_ITEMS', 'Revisa los productos y cantidades de la devolución');
      }
      const productId = lines.find((line) => line.productId)?.productId;
      if (!productId) throw new ApiError(422, 'RETURN_PRODUCT_UNRESOLVED', 'No pudimos identificar el producto de este pedido');
      items.push({ productoId: productId, cantidad: item.quantity });
    }
    const payload: PostventaReturnRequest = {
      pedidoId: orderId, tipo: input.type, motivo: input.reason, items,
      ...(input.description ? { descripcion: input.description } : {}),
      ...(input.evidence.length ? { evidencias: input.evidence.map(({ type, url }) => ({ tipo: type, url })) } : {}),
    };
    // A lost response is never retried here: G5 rejects a duplicate for the same units (RETURN_IN_PROGRESS).
    const created = await this.gateway.create(payload, token, correlationId);
    qaDiagnostic('return_finished', { flow: 'RETURN', correlationId, state: created.state, outcome: 'accepted' });
    return created;
  }

  async detail(orderId: string, returnId: string, token: string, requestId?: string): Promise<ReturnDetail> {
    const correlationId = requestId ?? randomUUID();
    this.assertEnabled(correlationId);
    // G5 returns 403/404 for a case of another buyer. The order id must also match the URL.
    const detail = await this.gateway.get(returnId, token, correlationId);
    if (detail.orderId !== orderId) throw new ApiError(404, 'RETURN_NOT_FOUND', 'No disponible');
    return detail;
  }

  async uploadEvidence(file: { buffer: Buffer; mimetype: string; originalname: string; size: number } | undefined,
    token: string, requestId?: string): Promise<UploadedEvidence> {
    const correlationId = requestId ?? randomUUID();
    this.assertEnabled(correlationId);
    if (!file || !file.buffer?.length || file.size > MAX_EVIDENCE_BYTES || !EVIDENCE_TYPES[file.mimetype]
      || !matchesSignature(file.mimetype, file.buffer)) {
      throw new ApiError(400, 'EVIDENCE_FILE_INVALID', 'Adjunta una imagen JPG, PNG o WebP, o un PDF de hasta 5 MB');
    }
    return this.gateway.uploadEvidence({ buffer: file.buffer, mimeType: file.mimetype, fileName: 'evidencia' + extension(file.mimetype) },
      token, correlationId);
  }
}

function extension(mimeType: string): string {
  return { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'application/pdf': '.pdf' }[mimeType] ?? '';
}
