export interface OrderTotal {
  amount: number;
  currency: string;
}

export interface OrderSummary {
  orderId: string;
  state: string;
  total: OrderTotal;
  createdAt: string;
}

export interface OrderPaymentBreakdown {
  subtotal?: number;
  discount?: number;
  shipping?: number;
}

export interface OrderDetail extends OrderSummary {
  payment?: OrderPaymentBreakdown;
  delivery?: {
    address?: string;
    district?: string;
    province?: string;
    department?: string;
  };
  history?: Array<{ state: PublishedOrderState; at: string }>;
  maskedContact?: { email?: string; phone?: string };
}

export interface HistoricalOrderLine {
  purchaseUnitPrice?: OrderTotal;
  sku: string;
  description?: string;
  quantity: number;
}

export interface OrderLineView extends HistoricalOrderLine {
  product?: {
    productId: string;
    slug: string;
    name: string;
    variantLabel?: string;
    image?: { url: string; alt: string };
  };
}

export interface ReorderOrder extends OrderSummary {
  lines: Array<HistoricalOrderLine & { productId?: string }>;
}

export interface OrdersPage {
  number: number;
  size: number;
  totalElements: number;
  totalPages: number;
}

export interface OrdersHistoryResponse {
  data: Array<OrderSummary & { lines?: OrderLineView[] }>;
  page: OrdersPage;
}

export interface ListOrdersQuery {
  page: number;
  pageSize: number;
  includeLines?: boolean;
  state?: PublishedOrderState;
  from?: string;
  to?: string;
}

export type PublishedOrderState = 'CREADO' | 'PAGADO' | 'EN_PREPARACION' | 'DESPACHADO' | 'ENTREGADO' | 'ANULADO';

export interface OrdersProvider {
  listForCustomer(
    customerId: string,
    query: ListOrdersQuery,
    accessToken?: string,
  ): Promise<OrdersHistoryResponse>;
  getForCustomer(orderId: string, accessToken?: string, customerId?: string, includeTrackingContact?: boolean): Promise<OrderDetail>;
  getForReorder?(orderId: string, accessToken?: string, customerId?: string): Promise<ReorderOrder>;
}

export const ORDERS_PROVIDER = Symbol('ORDERS_PROVIDER');
