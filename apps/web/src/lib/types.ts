export type Role = "customer" | "seller" | "admin";

export interface Sku {
  id: string;
  productId: string;
  label: string;
  priceCents: number;
  stock: number;
  reserved: number;
}

export interface Product {
  id: string;
  sellerId: string;
  sellerName: string;
  title: string;
  description: string;
  category: string;
  rating: number;
  skus: Sku[];
}

export interface CartLine {
  skuId: string;
  productId: string;
  title: string;
  label: string;
  unitPriceCents: number;
  qty: number;
  available: number;
}

export interface Cart {
  lines: CartLine[];
  subtotalCents: number;
}

export type OrderStatus = "pending_payment" | "paid" | "packed" | "shipped" | "delivered" | "cancelled";

export interface OrderLine {
  skuId: string;
  title: string;
  label: string;
  unitPriceCents: number;
  qty: number;
}

export interface Order {
  id: string;
  createdAt: string;
  status: OrderStatus;
  lines: OrderLine[];
  totalCents: number;
  shipping: { name: string; line1: string; city: string; postcode: string };
  history: { status: OrderStatus; at: string }[];
}

export interface Paginated<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface ApiErrorBody {
  error: { code: string; message: string; details?: Record<string, string> };
  requestId: string;
}

export interface Summary {
  [label: string]: number;
}
