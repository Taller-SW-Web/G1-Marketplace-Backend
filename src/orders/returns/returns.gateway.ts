import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiError } from '../../http/api-error';
import { httpMetricsRegistry } from '../../observability/http-metrics.registry';
import { qaDiagnostic } from '../../observability/qa-diagnostic-log';
import {
  PostventaReturnRequest, RETURN_REASONS, RETURN_STATES, RETURN_TYPES, ReturnDetail, ReturnsGateway,
  ReturnReason, ReturnState, ReturnSummary, ReturnType, UploadedEvidence,
} from './returns.types';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string | undefined => typeof value === 'string' && value.trim() ? value : undefined;
const isoDate = (value: unknown): string | undefined =>
  typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : undefined;
const oneOf = <T extends string>(list: readonly T[], value: unknown): T | undefined =>
  list.find((item) => item === value);

/** Postventa (G5) returns client. It forwards only the already validated buyer token and never retries a mutation. */
@Injectable()
export class PostventaReturnsGateway extends ReturnsGateway {
  constructor(private readonly config: ConfigService) { super(); }

  private baseUrl(): URL {
    const raw = this.config.get<string>('RETURNS_POSTVENTA_BASE_URL') || this.config.get<string>('CSAT_POSTVENTA_BASE_URL', '');
    try {
      const base = new URL(raw);
      const localHttp = this.config.get('NODE_ENV') !== 'production' && base.protocol === 'http:'
        && ['localhost', '127.0.0.1'].includes(base.hostname);
      if (base.username || base.password || base.search || base.hash || base.pathname !== '/'
        || (base.protocol !== 'https:' && !localHttp)) throw new Error('Configuration');
      return base;
    } catch { throw new ApiError(503, 'RETURNS_UNAVAILABLE', 'Devoluciones no disponibles temporalmente'); }
  }

  private timeout(upload: boolean): number {
    const value = Number(this.config.get(upload ? 'RETURNS_UPLOAD_TIMEOUT_MS' : 'RETURNS_TIMEOUT_MS', upload ? 20000 : 10000));
    if (!Number.isInteger(value) || value < 100 || value > 30000) {
      throw new ApiError(503, 'RETURNS_UNAVAILABLE', 'Devoluciones no disponibles temporalmente');
    }
    return value;
  }

  private async call(operation: string, method: 'GET' | 'POST', path: string, token: string, correlationId: string,
    options: { json?: unknown; form?: FormData; mutation?: boolean } = {}): Promise<Response> {
    const mutation = options.mutation ?? method === 'POST';
    const url = new URL(path, this.baseUrl());
    const timeout = this.timeout(options.form !== undefined);
    const startedAt = Date.now();
    try {
      const response = await fetch(url, {
        method, redirect: 'error', signal: AbortSignal.timeout(timeout),
        headers: {
          Authorization: `Bearer ${token}`, Accept: 'application/json', 'X-Correlation-Id': correlationId,
          ...(options.json !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(options.json !== undefined ? { body: JSON.stringify(options.json) } : {}),
        ...(options.form ? { body: options.form } : {}),
      });
      const durationMs = Date.now() - startedAt;
      httpMetricsRegistry.recordExternalCall('G5', response.status, durationMs);
      qaDiagnostic('provider_call_finished', { provider: 'G5', operation, correlationId,
        outcome: response.status >= 500 ? 'http_failure' : 'response_received', httpStatus: response.status, durationMs });
      return response;
    } catch {
      const durationMs = Date.now() - startedAt;
      httpMetricsRegistry.recordExternalCall('G5', null, durationMs);
      qaDiagnostic('provider_call_finished', { provider: 'G5', operation, correlationId, outcome: 'uncertain', durationMs });
      if (mutation) throw new ApiError(502, 'RESULT_UNCERTAIN', 'Resultado de la devolución por confirmar');
      throw new ApiError(503, 'RETURNS_UNAVAILABLE', 'Devoluciones no disponibles temporalmente');
    }
  }

  private async errorCode(response: Response): Promise<string | undefined> {
    try {
      const body: unknown = await response.json();
      return isRecord(body) ? text(body.codigo) ?? text(body.code) : undefined;
    } catch { return undefined; }
  }

  /** Maps a non-success Postventa response to a stable BFF error. A mutation with an unknown 5xx stays uncertain. */
  private async fail(response: Response, mutation: boolean): Promise<never> {
    const code = await this.errorCode(response);
    const { status } = response;
    if (status === 401) throw new ApiError(401, 'UNAUTHORIZED', 'Autenticación requerida');
    if (status === 403 || (status === 404 && (code === 'PEDIDO_NO_ENCONTRADO' || code === 'DEVOLUCION_NO_ENCONTRADA'))) {
      throw new ApiError(404, code === 'DEVOLUCION_NO_ENCONTRADA' ? 'RETURN_NOT_FOUND' : 'ORDER_NOT_AVAILABLE', 'No disponible');
    }
    if (status === 400) {
      if (code === 'EVIDENCIA_REQUERIDA') throw new ApiError(400, 'EVIDENCE_REQUIRED', 'Adjunta al menos una evidencia para este motivo');
      if (code === 'EVIDENCIA_INVALIDA') throw new ApiError(400, 'EVIDENCE_INVALID', 'La evidencia adjunta no es válida');
      if (code === 'ITEM_INVALIDO') throw new ApiError(400, 'INVALID_RETURN_ITEMS', 'Revisa los productos y cantidades de la devolución');
      if (code === 'ARCHIVO_REQUERIDO' || code === 'ARCHIVO_INVALIDO') throw new ApiError(400, 'EVIDENCE_FILE_INVALID', 'El archivo no es válido');
      if (code === 'PLAZO_VENCIDO') throw new ApiError(422, 'RETURN_WINDOW_EXPIRED', 'El plazo de 7 días para solicitar la devolución venció');
      throw new ApiError(400, 'INVALID_REQUEST', 'Solicitud de devolución inválida');
    }
    if (status === 409) {
      if (code === 'PEDIDO_NO_ENTREGADO') throw new ApiError(422, 'ORDER_NOT_DELIVERED', 'El pedido aún no fue entregado');
      if (code === 'DEVOLUCION_EN_CURSO') throw new ApiError(409, 'RETURN_IN_PROGRESS', 'Ya existe una devolución en curso para esos productos');
    }
    if (status >= 500 && mutation) throw new ApiError(502, 'RESULT_UNCERTAIN', 'Resultado de la devolución por confirmar');
    throw new ApiError(503, 'RETURNS_UNAVAILABLE', 'Devoluciones no disponibles temporalmente');
  }

  async create(payload: PostventaReturnRequest, token: string, correlationId: string): Promise<ReturnSummary> {
    const response = await this.call('return_create', 'POST', '/api/v2/devoluciones', token, correlationId, { json: payload });
    if (response.status !== 201) return this.fail(response, true);
    let body: unknown;
    try { body = await response.json(); } catch { body = undefined; }
    const returnId = isRecord(body) ? text(body.devolucionId) : undefined;
    const type = isRecord(body) ? oneOf(RETURN_TYPES, body.tipo) : undefined;
    const state = isRecord(body) ? oneOf(RETURN_STATES, body.estado) : undefined;
    const createdAt = isRecord(body) ? isoDate(body.fechaRegistro) : undefined;
    // G5 created the case (201). An unreadable body must not hide it: the buyer can see it on the order.
    if (!returnId || !type || !state || !createdAt) throw new ApiError(502, 'RESULT_UNCERTAIN', 'Resultado de la devolución por confirmar');
    return { returnId, orderId: payload.pedidoId, type, state, reason: payload.motivo, createdAt };
  }

  async listMine(token: string, correlationId: string): Promise<ReturnSummary[]> {
    const all: ReturnSummary[] = [];
    for (let page = 0; page < 5; page += 1) {
      const response = await this.call('return_list', 'GET', `/api/v2/devoluciones/me?pagina=${page}&tamano=100`, token, correlationId);
      if (response.status !== 200) return this.fail(response, false);
      let body: unknown;
      try { body = await response.json(); } catch { throw new ApiError(503, 'RETURNS_UNAVAILABLE', 'Devoluciones no disponibles temporalmente'); }
      if (!isRecord(body) || !Array.isArray(body.contenido)) throw new ApiError(503, 'RETURNS_UNAVAILABLE', 'Devoluciones no disponibles temporalmente');
      for (const raw of body.contenido) {
        const summary = this.summary(raw);
        if (summary) all.push(summary);
      }
      const totalPages = isRecord(body) && Number.isSafeInteger(body.totalPaginas) ? Number(body.totalPaginas) : 1;
      if (page + 1 >= totalPages) break;
    }
    return all;
  }

  async get(returnId: string, token: string, correlationId: string): Promise<ReturnDetail> {
    const response = await this.call('return_read', 'GET', `/api/v2/devoluciones/${encodeURIComponent(returnId)}`, token, correlationId);
    if (response.status !== 200) return this.fail(response, false);
    let body: unknown;
    try { body = await response.json(); } catch { body = undefined; }
    const detail = this.detail(body);
    if (!detail) throw new ApiError(503, 'RETURNS_UNAVAILABLE', 'Devoluciones no disponibles temporalmente');
    return detail;
  }

  async uploadEvidence(file: { buffer: Buffer; mimeType: string; fileName: string }, token: string, correlationId: string): Promise<UploadedEvidence> {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(file.buffer)], { type: file.mimeType }), file.fileName);
    const response = await this.call('return_evidence_upload', 'POST', '/api/v2/devoluciones/evidencias/upload', token, correlationId,
      { form, mutation: false });
    if (response.status !== 201) return this.fail(response, false);
    let body: unknown;
    try { body = await response.json(); } catch { body = undefined; }
    const type = isRecord(body) ? oneOf(['IMAGEN', 'DOCUMENTO'] as const, body.tipo) : undefined;
    const url = isRecord(body) ? text(body.url) : undefined;
    if (!type || !url || url.length > 500) throw new ApiError(503, 'RETURNS_UNAVAILABLE', 'Devoluciones no disponibles temporalmente');
    return { type, url,
      ...(isRecord(body) && text(body.nombreArchivoOriginal) ? { fileName: text(body.nombreArchivoOriginal) } : {}),
      ...(isRecord(body) && Number.isSafeInteger(body.tamanioBytes) ? { sizeBytes: Number(body.tamanioBytes) } : {}) };
  }

  private summary(raw: unknown): ReturnSummary | undefined {
    if (!isRecord(raw)) return undefined;
    const returnId = text(raw.devolucionId);
    const orderId = text(raw.pedidoId);
    const type = oneOf(RETURN_TYPES, raw.tipo) as ReturnType | undefined;
    const state = oneOf(RETURN_STATES, raw.estado) as ReturnState | undefined;
    const reason = oneOf(RETURN_REASONS, raw.motivo) as ReturnReason | undefined;
    const createdAt = isoDate(raw.fechaRegistro);
    if (!returnId || !orderId || !type || !state || !reason || !createdAt) return undefined;
    return { returnId, orderId, type, state, reason, createdAt,
      ...(text(raw.estadoReembolso) ? { refundState: text(raw.estadoReembolso) } : {}) };
  }

  private detail(raw: unknown): ReturnDetail | undefined {
    const base = this.summary(raw);
    if (!base || !isRecord(raw)) return undefined;
    const items = Array.isArray(raw.items) ? raw.items.flatMap((item) => isRecord(item) && text(item.productoId)
      && Number.isSafeInteger(item.cantidad) ? [{ productId: String(item.productoId), quantity: Number(item.cantidad) }] : []) : [];
    const history = Array.isArray(raw.historial) ? raw.historial.flatMap((entry) => {
      if (!isRecord(entry)) return [];
      const state = oneOf(RETURN_STATES, entry.estado);
      const at = isoDate(entry.fecha);
      return state && at ? [{ state, actor: text(entry.actor) ?? 'SISTEMA', at }] : [];
    }) : [];
    const detail: ReturnDetail = { ...base, items, history,
      evidenceCount: Array.isArray(raw.evidencias) ? raw.evidencias.length : 0,
      ...(text(raw.descripcion) ? { description: text(raw.descripcion) } : {}) };
    const resolution = raw.resolucion;
    if (isRecord(resolution)) {
      const decision = oneOf(['APROBADA', 'RECHAZADA'] as const, resolution.decision);
      const resolutionType = oneOf(['CAMBIO', 'REEMBOLSO', 'RECHAZO'] as const, resolution.tipoResolucion);
      if (decision && resolutionType) {
        const refund = isRecord(resolution.reembolso) && text(resolution.reembolso.estado)
          ? { state: String(resolution.reembolso.estado),
            ...(typeof resolution.reembolso.monto === 'number' && Number.isFinite(resolution.reembolso.monto) ? { amount: resolution.reembolso.monto } : {}),
            ...(text(resolution.reembolso.moneda) ? { currency: text(resolution.reembolso.moneda) } : {}) }
          : undefined;
        detail.resolution = { decision, resolutionType,
          ...(text(resolution.fundamento) ? { rationale: text(resolution.fundamento) } : {}),
          ...(isoDate(resolution.fechaResolucion) ? { resolvedAt: isoDate(resolution.fechaResolucion) } : {}),
          ...(typeof resolution.requiereDevolucionFisica === 'boolean' ? { requiresPhysicalReturn: resolution.requiereDevolucionFisica } : {}),
          ...(refund ? { refund } : {}) };
      }
    }
    return detail;
  }
}
