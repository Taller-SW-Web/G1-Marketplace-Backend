import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiError } from '../http/api-error';
import { PrismaService } from '../prisma/prisma.service';
import { SubmitCsatDto } from './csat.dto';
import { CsatGateway } from './csat.gateway';
import { randomUUID } from 'node:crypto';
import { qaDiagnostic } from '../observability/qa-diagnostic-log';

@Injectable()
export class CsatService {
  constructor(private readonly config: ConfigService, private readonly prisma: PrismaService,
    private readonly sales: CsatGateway) {}

  private assertEnabled(correlationId: string): void {
    if (this.config.get('CSAT_ENABLED') !== 'true' || this.config.get('CSAT_INTEGRATION_APPROVED') !== 'true'
      || this.config.get('CSAT_PROMPT_APPROVED') !== 'true') {
      qaDiagnostic('csat_finished', { flow: 'CSAT', correlationId, outcome: 'gated', code: 'CSAT_UNAVAILABLE' });
      throw new ApiError(503, 'CSAT_UNAVAILABLE', 'Evaluación no disponible');
    }
  }

  async invitation(customerId: string, orderId: string, token: string, requestId?: string): Promise<{ eligible: boolean }> {
    const correlationId = requestId ?? randomUUID();
    this.assertEnabled(correlationId);
    // The authenticated Sales order is authoritative for ownership and delivery.
    // H-05 carries an order ID but no customer identity.
    if (requestId) await this.sales.assertDelivered(orderId, customerId, token, correlationId);
    else await this.sales.assertDelivered(orderId, customerId, token);
    const confirmedAt = new Date();
    await this.prisma.postDeliveryPrompt.createMany({
      data: { customerId, externalOrderId: orderId, deliveryConfirmedAt: confirmedAt, eligibleAt: confirmedAt },
      skipDuplicates: true,
    });
    const prompt = await this.prisma.postDeliveryPrompt.findUniqueOrThrow({
      where: { customerId_externalOrderId: { customerId, externalOrderId: orderId } },
      select: { state: true },
    });
    return { eligible: prompt.state === 'ELIGIBLE' || prompt.state === 'SHOWN' };
  }

  async markShown(customerId: string, orderId: string, requestId?: string): Promise<void> {
    const correlationId = requestId ?? randomUUID();
    this.assertEnabled(correlationId);
    const now = new Date();
    const { count } = await this.prisma.postDeliveryPrompt.updateMany({
      where: {
        customerId, externalOrderId: orderId, state: 'ELIGIBLE', shownAt: null,
        deliveryConfirmedAt: { lte: now }, eligibleAt: { lte: now },
      },
      data: { state: 'SHOWN', shownAt: now },
    });
    if (count === 1) return;

    const prompt = await this.prisma.postDeliveryPrompt.findUnique({
      where: { customerId_externalOrderId: { customerId, externalOrderId: orderId } },
      select: { state: true, shownAt: true },
    });
    if (prompt?.state === 'SHOWN' && prompt.shownAt && prompt.shownAt.getTime() <= Date.now()) return;
    throw new ApiError(409, 'PROMPT_NOT_ELIGIBLE', 'Evaluación no habilitada');
  }

  async submit(customerId: string, orderId: string, token: string, dto: SubmitCsatDto, requestId?: string): Promise<void> {
    const correlationId = requestId ?? randomUUID();
    this.assertEnabled(correlationId);
    const prompt = await this.prisma.postDeliveryPrompt.findUnique({
      where: { customerId_externalOrderId: { customerId, externalOrderId: orderId } },
      select: { state: true, deliveryConfirmedAt: true, shownAt: true },
    });
    if (prompt?.state === 'SUBMITTED') {
      qaDiagnostic('csat_finished', { flow: 'CSAT', correlationId, state: 'SUBMITTED', outcome: 'duplicate_local', code: 'CSAT_ALREADY_SUBMITTED' });
      throw new ApiError(409, 'CSAT_ALREADY_SUBMITTED', 'La evaluación ya fue registrada');
    }
    if (!prompt) {
      if (requestId) await this.sales.assertDelivered(orderId, customerId, token, correlationId);
      else await this.sales.assertDelivered(orderId, customerId, token);
      qaDiagnostic('csat_finished', { flow: 'CSAT', correlationId, outcome: 'local_rejection', code: 'PROMPT_NOT_ELIGIBLE' });
      throw new ApiError(409, 'PROMPT_NOT_ELIGIBLE', 'Evaluación no habilitada');
    }
    const shown = prompt.state === 'SHOWN' && prompt.shownAt
      && Number.isFinite(prompt.shownAt.getTime()) && prompt.shownAt.getTime() <= Date.now();
    if (!shown || !Number.isFinite(prompt.deliveryConfirmedAt.getTime())
      || prompt.deliveryConfirmedAt.getTime() > Date.now()) {
      qaDiagnostic('csat_finished', { flow: 'CSAT', correlationId, outcome: 'local_rejection', code: 'PROMPT_NOT_ELIGIBLE' });
      throw new ApiError(409, 'PROMPT_NOT_ELIGIBLE', 'Evaluación no habilitada');
    }
    if (requestId) await this.sales.assertDelivered(orderId, customerId, token, correlationId);
    else await this.sales.assertDelivered(orderId, customerId, token);
    const payload = { pedidoId: orderId, clienteId: customerId, canal: 'MARKETPLACE' as const,
      puntuacion: { GOOD: 5, REGULAR: 3, BAD: 1 }[dto.sentiment],
      comentario: [dto.reasons?.length ? `Motivos: [${dto.reasons.join(', ')}]` : '', dto.comment?.trim() ?? ''].filter(Boolean).join(' - ') };
    let duplicate: ApiError | undefined;
    try {
      if (requestId) await this.sales.submit(payload, token, correlationId);
      else await this.sales.submit(payload, token);
    }
    catch (error) {
      if (!(error instanceof ApiError) || error.getStatus() !== 409
        || (error.getResponse() as { code?: string }).code !== 'CSAT_ALREADY_SUBMITTED') throw error;
      duplicate = error;
    }
    // Only provider confirmation (201 or the canonical duplicate) advances local UX state.
    // A lost response leaves the prompt unchanged; a manual retry is reconciled by G5 uniqueness.
    const submittedAt = new Date();
    await this.prisma.postDeliveryPrompt.updateMany({
      where: { customerId, externalOrderId: orderId, state: { not: 'SUBMITTED' } },
      data: { state: 'SUBMITTED', submittedAt, dismissedAt: null },
    });
    qaDiagnostic('csat_finished', { flow: 'CSAT', correlationId, state: 'SUBMITTED',
      outcome: duplicate ? 'provider_duplicate_reconciled' : 'accepted', ...(duplicate ? { code: 'CSAT_ALREADY_SUBMITTED' } : {}) });
    if (duplicate) throw duplicate;
  }
}
