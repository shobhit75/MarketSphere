import type { ApiErrorBody, Cart, Order, Paginated, Product, Role, Summary } from "./types";
import type { ProductInput, ShippingInput } from "./schemas";

const BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "/api/v1";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: Record<string, string>,
    public requestId?: string,
  ) {
    super(message);
  }
}

// localStorage can throw (private mode, SSR); never let that break rendering.
function read(key: string): string | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
export function write(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

export function sessionId(): string {
  let id = read("ms-session");
  if (!id) {
    id = crypto.randomUUID();
    write("ms-session", id);
  }
  return id;
}
export const currentRole = (): Role => (read("ms-role") as Role | null) ?? "customer";

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: {
        "content-type": "application/json",
        "x-session-id": sessionId(),
        // Demo-only identity header. The real API will use JWT + RBAC (Assessment 04).
        "x-demo-role": currentRole(),
        ...init.headers,
      },
    });
  } catch {
    throw new ApiError(0, "NETWORK", "Can't reach the server. Check your connection and try again.");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const e = (body as ApiErrorBody | null)?.error;
    throw new ApiError(res.status, e?.code ?? "UNKNOWN", e?.message ?? "Something went wrong.", e?.details, (body as ApiErrorBody | null)?.requestId);
  }
  return body as T;
}

const json = (method: string, data?: unknown): RequestInit => ({ method, body: data === undefined ? undefined : JSON.stringify(data) });

export interface ProductQuery {
  q?: string;
  category?: string;
  maxPrice?: number;
  sort?: "relevance" | "price_asc" | "price_desc" | "rating";
  page?: number;
}

export const api = {
  products: (query: ProductQuery) => {
    const p = new URLSearchParams();
    Object.entries(query).forEach(([k, v]) => v !== undefined && v !== "" && p.set(k, String(v)));
    return request<Paginated<Product>>(`/products?${p}`);
  },
  categories: () => request<string[]>("/categories"),
  product: (id: string) => request<Product>(`/products/${encodeURIComponent(id)}`),
  cart: () => request<Cart>("/cart"),
  addToCart: (skuId: string, qty: number) => request<Cart>("/cart/items", json("POST", { skuId, qty })),
  setQty: (skuId: string, qty: number) => request<Cart>(`/cart/items/${skuId}`, json("PATCH", { qty })),
  removeFromCart: (skuId: string) => request<Cart>(`/cart/items/${skuId}`, json("DELETE")),
  checkout: (shipping: ShippingInput) => request<Order>("/checkout", json("POST", shipping)),
  orders: () => request<Order[]>("/orders"),
  order: (id: string) => request<Order>(`/orders/${id}`),
  payOrder: (id: string) => request<Order>(`/orders/${id}/pay`, json("POST")),
  sellerProducts: () => request<Product[]>("/seller/products"),
  createProduct: (input: ProductInput) => request<Product>("/seller/products", json("POST", input)),
  setStock: (skuId: string, stock: number) => request<Product>(`/seller/skus/${skuId}/stock`, json("PATCH", { stock })),
  sellerSummary: () => request<Summary>("/seller/summary"),
  adminSummary: () => request<Summary>("/admin/summary"),
  adminSellers: () => request<{ id: string; name: string; products: number; units: number }[]>("/admin/sellers"),
};
