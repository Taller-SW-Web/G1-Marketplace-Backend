export interface Money {
  amount: number;
  currency: string;
}

export interface DeliveryAddress {
  addressId: string;
  label?: string;
  street: string;
  district: string;
  province: string;
  department: string;
  reference?: string;
  phone?: string;
}

export interface QuoteLine {
  sku: string;
  quantity: number;
  /** Trusted catalog/quote metadata, when supplied by the pricing provider. */
  productId?: string;
  description?: string;
  unitPrice?: Money;
  availability?: 'AVAILABLE' | 'STOCK_LOW' | 'OUT_OF_STOCK' | 'UNDETERMINED';
}

export interface G2ShippingQuoteSnapshot {
  destination: { street: string; district: string };
  lines: Array<{ sku: string; quantity: number }>;
  amount: number;
  currency: 'PEN';
  estimatedDays: number;
  quotedAt: string;
  zoneName?: string;
  estimatedDeliveryDate?: string;
}

export interface CheckoutQuote {
  quoteId: string;
  expiresAt: string;
  subtotal: Money;
  discount: Money;
  shipping: Money & { estimatedDays: number };
  total: Money;
  lines: QuoteLine[];
  addressId: string;
  cartVersion: number;
  g2ShippingQuote?: G2ShippingQuoteSnapshot;
  sources?: {
    pricing: 'G6_REAL' | 'G5_FIXTURE' | 'MOCK';
    shipping: 'G2_REAL' | 'G5_FIXTURE' | 'MOCK' | 'NOT_QUOTED';
    benefits: 'G6_REAL' | 'G5_FIXTURE' | 'MOCK' | 'NOT_QUOTED';
    inventoryRevalidation: 'G6_REAL' | 'G5_FIXTURE' | 'MOCK';
  };
  couponValidation?: { valid: boolean; reason?: string };
  selectedBenefit?: {
    type: 'COUPON' | 'PROMOTION';
    id: string;
    discount: Money;
    code?: string;
  };
}

export interface CheckoutContact {
  fullName: string;
  documentType: 'DNI' | 'RUC' | 'CE' | 'PASAPORTE';
  documentNumber: string;
  phone: string;
  email: string;
}

export interface SalesOrder {
  pedidoId: string;
  estado: 'CREADO' | 'PAGADO' | 'EN_PREPARACION' | 'DESPACHADO' | 'ENTREGADO' | 'ANULADO';
  total: Money;
  createdAt: string;
  failureCode?: string;
}

export interface CheckoutOperationView {
  checkoutOperationId: string;
  state: 'PREPARED' | 'SUBMITTED' | 'SUCCEEDED' | 'FAILED';
  orderId?: string;
  orderState?: SalesOrder['estado'];
  total?: Money;
  createdAt?: string;
  revalidatedAt?: string;
  revalidationSource?: 'G6_REAL' | 'G5_FIXTURE' | 'MOCK';
  failureCode?: string;
  recoveryRequired?: boolean;
}

export interface CheckoutOperationStatusView {
  state: CheckoutOperationView['state'];
  order?: {
    orderId: string;
    state: SalesOrder['estado'];
    total: Money;
    createdAt: string;
  };
  failureCode?: string;
  recoveryRequired?: boolean;
}
