export const RETURN_TYPES = ['DEVOLUCION_DINERO', 'CAMBIO'] as const;
export const RETURN_REASONS = ['PRODUCTO_DEFECTUOSO', 'PRODUCTO_DANADO', 'PRODUCTO_INCORRECTO', 'OTRO'] as const;
export const RETURN_STATES = ['SOLICITADA', 'EN_EVALUACION', 'APROBADA', 'RECHAZADA', 'COMPLETADA'] as const;
/** Reasons for which Postventa (G5) requires at least one uploaded evidence. */
export const REASONS_REQUIRING_EVIDENCE: readonly ReturnReason[] = ['PRODUCTO_DEFECTUOSO', 'PRODUCTO_DANADO', 'PRODUCTO_INCORRECTO'];
export const RETURN_WINDOW_DAYS = 7;

export type ReturnType = (typeof RETURN_TYPES)[number];
export type ReturnReason = (typeof RETURN_REASONS)[number];
export type ReturnState = (typeof RETURN_STATES)[number];

export interface ReturnEvidenceInput { type: 'IMAGEN' | 'DOCUMENTO'; url: string }
export interface ReturnItemInput { sku: string; quantity: number }

export interface CreateReturnInput {
  type: ReturnType;
  reason: ReturnReason;
  description?: string;
  items: ReturnItemInput[];
  evidence: ReturnEvidenceInput[];
}

/** Payload sent to Postventa `POST /api/v2/devoluciones` (productoId is the one Ventas gave for the order line). */
export interface PostventaReturnRequest {
  pedidoId: string;
  tipo: ReturnType;
  motivo: ReturnReason;
  descripcion?: string;
  items: Array<{ productoId: string; cantidad: number }>;
  evidencias?: Array<{ tipo: 'IMAGEN' | 'DOCUMENTO'; url: string }>;
}

export interface ReturnSummary {
  returnId: string;
  orderId: string;
  type: ReturnType;
  state: ReturnState;
  reason: ReturnReason;
  refundState?: string;
  createdAt: string;
}

export interface ReturnDetail extends ReturnSummary {
  description?: string;
  items: Array<{ productId: string; quantity: number }>;
  evidenceCount: number;
  resolution?: {
    decision: 'APROBADA' | 'RECHAZADA';
    resolutionType: 'CAMBIO' | 'REEMBOLSO' | 'RECHAZO';
    rationale?: string;
    resolvedAt?: string;
    requiresPhysicalReturn?: boolean;
    refund?: { state: string; amount?: number; currency?: string };
  };
  history: Array<{ state: ReturnState; actor: string; at: string }>;
}

export interface ReturnEligibility {
  eligible: boolean;
  /** Present when not eligible: why the button must not be offered. */
  reason?: 'ORDER_NOT_DELIVERED' | 'RETURN_WINDOW_EXPIRED';
  /** Last moment to request a return (delivery + 7 days), when the delivery date is known. */
  deadline?: string;
}

export interface UploadedEvidence { type: 'IMAGEN' | 'DOCUMENTO'; url: string; fileName?: string; sizeBytes?: number }

export abstract class ReturnsGateway {
  abstract create(payload: PostventaReturnRequest, token: string, correlationId: string): Promise<ReturnSummary>;
  abstract listMine(token: string, correlationId: string): Promise<ReturnSummary[]>;
  abstract get(returnId: string, token: string, correlationId: string): Promise<ReturnDetail>;
  abstract uploadEvidence(file: { buffer: Buffer; mimeType: string; fileName: string }, token: string, correlationId: string): Promise<UploadedEvidence>;
}
