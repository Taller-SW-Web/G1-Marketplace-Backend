import {
  BadRequestException, Body, Controller, Get, Header, HttpCode, Param, Post, Req, UnauthorizedException,
  UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthGuard } from '../../security/auth.guard';
import { AuthenticatedRequest } from '../../security/auth.types';
import { MAX_EVIDENCE_BYTES, ReturnsService } from './returns.service';
import { CreateReturnInput, RETURN_REASONS, RETURN_TYPES, ReturnEvidenceInput } from './returns.types';

const ORDER_ID = /^PED-[0-9]{4}-[0-9]{5,}$/;
const RETURN_ID = /^DEV-[0-9]{4}-[0-9]{4,}$/;
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Strict body parsing: unknown fields and wrong shapes are rejected before anything reaches Postventa. */
export function parseCreateReturn(body: unknown): CreateReturnInput {
  const invalid = () => new BadRequestException({ error: { code: 'INVALID_RETURN_REQUEST' } });
  if (!record(body)) throw invalid();
  const allowed = new Set(['type', 'reason', 'description', 'items', 'evidence']);
  if (Object.keys(body).some((key) => !allowed.has(key))) throw invalid();
  const type = RETURN_TYPES.find((item) => item === body.type);
  const reason = RETURN_REASONS.find((item) => item === body.reason);
  if (!type || !reason || !Array.isArray(body.items) || !body.items.length || body.items.length > 50) throw invalid();
  let description: string | undefined;
  if (body.description !== undefined) {
    if (typeof body.description !== 'string' || body.description.length > 2000) throw invalid();
    description = body.description.trim() || undefined;
  }
  const seen = new Set<string>();
  const items = body.items.map((item: unknown) => {
    if (!record(item) || Object.keys(item).length !== 2 || typeof item.sku !== 'string' || !/^[A-Za-z0-9._-]{1,100}$/.test(item.sku)
      || seen.has(item.sku) || typeof item.quantity !== 'number' || !Number.isSafeInteger(item.quantity)
      || item.quantity < 1 || item.quantity > 99) throw invalid();
    seen.add(item.sku);
    return { sku: item.sku, quantity: item.quantity };
  });
  const rawEvidence = body.evidence ?? [];
  if (!Array.isArray(rawEvidence) || rawEvidence.length > 5) throw invalid();
  const evidence = rawEvidence.map((entry: unknown): ReturnEvidenceInput => {
    if (!record(entry) || Object.keys(entry).length !== 2 || (entry.type !== 'IMAGEN' && entry.type !== 'DOCUMENTO')
      || typeof entry.url !== 'string' || !entry.url || entry.url.length > 500 || !URL.canParse(entry.url)) throw invalid();
    return { type: entry.type, url: entry.url };
  });
  return { type, reason, items, evidence, ...(description ? { description } : {}) };
}

@Controller('api/v1/orders/:orderId/returns')
@UseGuards(AuthGuard)
export class ReturnsController {
  constructor(private readonly returns: ReturnsService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  async overview(@Req() request: AuthenticatedRequest, @Param('orderId') orderId: string) {
    this.assertOrderId(orderId);
    const { customerId, token } = this.buyerSession(request);
    return { data: await this.returns.overview(customerId, orderId, token, request.requestId) };
  }

  @Post()
  @HttpCode(201)
  @Header('Cache-Control', 'private, no-store')
  async create(@Req() request: AuthenticatedRequest, @Param('orderId') orderId: string, @Body() body: unknown) {
    this.assertOrderId(orderId);
    const { customerId, token } = this.buyerSession(request);
    return { data: await this.returns.create(customerId, orderId, token, parseCreateReturn(body), request.requestId) };
  }

  @Post('evidence')
  @HttpCode(201)
  @Header('Cache-Control', 'private, no-store')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_EVIDENCE_BYTES, files: 1, fields: 0 } }))
  async uploadEvidence(@Req() request: AuthenticatedRequest, @Param('orderId') orderId: string,
    @UploadedFile() file: { buffer: Buffer; mimetype: string; originalname: string; size: number } | undefined) {
    this.assertOrderId(orderId);
    const { token } = this.buyerSession(request);
    return { data: await this.returns.uploadEvidence(file, token, request.requestId) };
  }

  @Get(':returnId')
  @Header('Cache-Control', 'private, no-store')
  async detail(@Req() request: AuthenticatedRequest, @Param('orderId') orderId: string, @Param('returnId') returnId: string) {
    this.assertOrderId(orderId);
    if (!RETURN_ID.test(returnId)) throw new BadRequestException({ error: { code: 'INVALID_RETURN_ID' } });
    const { token } = this.buyerSession(request);
    return { data: await this.returns.detail(orderId, returnId, token, request.requestId) };
  }

  private assertOrderId(orderId: string): void {
    if (!ORDER_ID.test(orderId) || orderId.length > 100) throw new BadRequestException({ error: { code: 'INVALID_ORDER_ID' } });
  }

  private buyerSession(request: AuthenticatedRequest): { customerId: string; token: string } {
    const authorization = request.headers.authorization;
    const value = Array.isArray(authorization) ? authorization[0] : authorization;
    const token = typeof value === 'string' ? /^Bearer\s+([^\s]+)$/i.exec(value)?.[1] : undefined;
    if (!request.user?.sub || !token) throw new UnauthorizedException({ error: { code: 'UNAUTHENTICATED' } });
    return { customerId: request.user.sub, token };
  }
}
