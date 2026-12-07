export type DemoRole = "customer" | "seller";

const API_BASE = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000/api/v1").replace(/\/$/, "");

type ClerkTokenProvider = () => Promise<string | null>;
let clerkTokenProvider: ClerkTokenProvider | null = null;

export function setClerkTokenProvider(provider: ClerkTokenProvider | null): void {
  clerkTokenProvider = provider;
}

export interface AuthenticatedIdentity {
  subject: string;
  role: "customer" | "seller" | "support_agent" | "operations_analyst" | "finance_admin" | "platform_admin";
  customerId: string | null;
  sellerId: string | null;
  authMethod: "clerk" | "demo";
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly requestId?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function storageRead(key: string): string | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageWrite(key: string, value: string): void {
  try {
    if (typeof window !== "undefined") window.localStorage.setItem(key, value);
  } catch {
    // A storage restriction should not prevent the storefront from rendering.
  }
}

export function currentRole(): DemoRole {
  return storageRead("ms-role") === "seller" ? "seller" : "customer";
}

export function setDemoRole(role: DemoRole): void {
  storageWrite("ms-role", role);
}

export function currentCustomerId(): string {
  return storageRead("ms-customer-id") ?? "1";
}

export function currentSellerId(): string {
  return storageRead("ms-seller-id") ?? "1";
}

export function setDemoIdentity(role: DemoRole, id: string): void {
  storageWrite(role === "customer" ? "ms-customer-id" : "ms-seller-id", id);
}

type Identity = "none" | "customer" | "seller";

async function request<T>(
  path: string,
  init: RequestInit = {},
  identity: Identity = "none",
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("accept", "application/json");
  if (init.body !== undefined && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }

  if (identity !== "none" && process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY) {
    // Never fall back to demo identity headers when Clerk is configured.
    const token = await clerkTokenProvider?.();
    if (token) headers.set("Authorization", `Bearer ${token}`);
  } else {
    if (identity === "customer") headers.set("X-Demo-Customer-ID", currentCustomerId());
    if (identity === "seller") headers.set("X-Demo-Seller-ID", currentSellerId());
  }

  let response: Response;
  try {
    response = await fetch(API_BASE + path, {
      ...init,
      headers,
      cache: "no-store",
    });
  } catch {
    throw new ApiError(0, "NETWORK_ERROR", "Cannot reach the MarketSphere API. Check that Docker Compose is running.");
  }

  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const payload = body as {
      error?: { code?: string; message?: string; requestId?: string };
    } | null;
    throw new ApiError(
      response.status,
      payload?.error?.code ?? "HTTP_ERROR",
      payload?.error?.message ?? "The request could not be completed.",
      payload?.error?.requestId,
    );
  }

  const envelope = body as { data?: T } | null;
  if (!envelope || !("data" in envelope)) {
    throw new ApiError(response.status, "INVALID_RESPONSE", "The API returned an unexpected response.");
  }
  return envelope.data as T;
}

const json = (method: string, value?: unknown): RequestInit => ({
  method,
  ...(value === undefined ? {} : { body: JSON.stringify(value) }),
});

export interface ProductSku {
  id: string;
  skuCode: string;
  label: string;
  attributes: Record<string, unknown>;
  priceMinor: string;
  currency: string;
  onHand: number;
  reserved: number;
  available: number;
}

export interface Product {
  id: string;
  sellerId: string;
  sellerName: string;
  name: string;
  description: string | null;
  category: string;
  status: string;
  skus: ProductSku[];
}

interface CatalogRow {
  productId: string;
  productName: string;
  description: string | null;
  category: string;
  sellerId: string;
  skuId: string;
  skuCode: string;
  attributes: Record<string, unknown>;
  priceMinor: string;
  currency: string;
  availableQuantity: number;
}

function attributeLabel(attributes: Record<string, unknown>, fallback: string): string {
  const entries = Object.entries(attributes);
  if (!entries.length) return fallback;
  return entries.map(([key, value]) => `${key}: ${String(value)}`).join(" · ");
}

function groupCatalogRows(rows: CatalogRow[]): Product[] {
  const byProduct = new Map<string, Product>();
  for (const row of rows) {
    let product = byProduct.get(row.productId);
    if (!product) {
      product = {
        id: row.productId,
        sellerId: row.sellerId,
        sellerName: "Seller #" + row.sellerId,
        name: row.productName,
        description: row.description,
        category: row.category,
        status: "active",
        skus: [],
      };
      byProduct.set(row.productId, product);
    }
    product.skus.push({
      id: row.skuId,
      skuCode: row.skuCode,
      label: attributeLabel(row.attributes ?? {}, row.skuCode),
      attributes: row.attributes ?? {},
      priceMinor: row.priceMinor,
      currency: row.currency.trim(),
      onHand: row.availableQuantity,
      reserved: 0,
      available: row.availableQuantity,
    });
  }
  return [...byProduct.values()];
}

export interface ProductQuery {
  q?: string;
  category?: string;
  page?: number;
  limit?: number;
  sort?: "relevance" | "price_asc" | "price_desc";
}

export interface CartLine {
  skuId: string;
  skuCode: string;
  productId: string;
  productName: string;
  sellerId: string;
  quantity: number;
  unitPriceMinor: string;
  currency: string;
  availableQuantity: number;
}

export interface Cart {
  id: string | null;
  status: "active" | "empty";
  items: CartLine[];
  subtotalMinor: string;
  currency: string;
}

export interface Warehouse {
  id: string;
  code: string;
  name: string;
  city: string | null;
}

export interface OrderLine {
  orderItemId: string;
  skuId: string;
  skuCode: string;
  productName: string;
  sellerId: string;
  warehouseId: string;
  quantity: number;
  unitPriceMinor: string;
  lineTotalMinor: string;
}

export interface PaymentIntent {
  paymentId: string;
  orderId: string;
  providerRef: string;
  amountMinor: string;
  currency: string;
  status: "pending" | "succeeded" | "failed";
  mode: "sandbox";
  replayed: boolean;
}

export interface PaymentResult {
  duplicate: boolean;
  alreadyProcessed: boolean;
  paymentId: string;
  orderId: string;
  paymentStatus: "succeeded" | "failed";
  orderStatus: string;
  committedReservations: number;
  committedQuantity: number;
}

export type ReturnStatus = "requested" | "approved" | "received" | "refunded" | "rejected";

export interface ReturnItem {
  id: string;
  orderItemId: string;
  skuId: string;
  skuCode: string;
  productName: string;
  sellerId: string;
  warehouseId: string;
  quantity: number;
  restock: boolean;
  unitPriceMinor: string;
  lineTotalMinor: string;
}

export interface ReturnRecord {
  id: string;
  orderId: string;
  status: ReturnStatus;
  reason: string | null;
  createdAt: string;
  sellerId: string;
  items: ReturnItem[];
}

export interface SellerCommissionBalance {
  currency: string;
  accruedMinor: string;
  reversedMinor: string;
  netMinor: string;
}

export interface SellerCommissionEntry {
  id: string;
  kind: "accrual" | "reversal";
  orderItemId: string;
  returnId: string | null;
  orderId: string;
  currency: string;
  productName: string;
  baseMinor: string;
  rateBps: number;
  amountMinor: string;
  createdAt: string;
}

export interface SellerCommissionStatement {
  balances: SellerCommissionBalance[];
  entries: SellerCommissionEntry[];
}

export interface Order {
  id: string;
  status: "pending" | "confirmed" | "paid" | "cancelled" | "fulfilled";
  currency: string;
  totalMinor: string;
  createdAt: string;
  itemCount: number;
  items?: OrderLine[];
}

export interface CatalogFeed {
  currency: string;
  returned: number;
  rankingVersion: string;
  candidateCount: number;
  truncated: boolean;
  items: Product[];
}

export interface RecommendationRequest {
  preferredCategories?: string[];
  recentlyViewedCategories?: string[];
  excludedProductIds?: string[];
  maxPriceMinor?: string;
  currency?: string;
  limit?: number;
}

interface ProcessingCatalogProduct {
  id: string;
  name: string;
  description: string | null;
  category: string;
  sellerId: string;
  sku: {
    id: string;
    code: string;
    priceMinor: string;
    currency: string;
    availableQuantity: number;
    attributes: Record<string, unknown>;
  };
}

function mapProcessingProduct(product: ProcessingCatalogProduct): Product {
  return {
    id: product.id,
    sellerId: product.sellerId,
    sellerName: "Seller #" + product.sellerId,
    name: product.name,
    description: product.description,
    category: product.category,
    status: "active",
    skus: [{
      id: product.sku.id,
      skuCode: product.sku.code,
      label: attributeLabel(product.sku.attributes ?? {}, product.sku.code),
      attributes: product.sku.attributes ?? {},
      priceMinor: product.sku.priceMinor,
      currency: product.sku.currency,
      onHand: product.sku.availableQuantity,
      reserved: 0,
      available: product.sku.availableQuantity,
    }],
  };
}

export interface RecommendationResult {
  currency: string;
  returned: number;
  fallbackUsed: boolean;
  rankingVersion: string;
  candidateCount: number;
  truncated: boolean;
  items: Array<{
    rank: number;
    scoreBps: number;
    reason: string;
    product: Product;
  }>;
}

export interface CheckoutQuote {
  quote_id: string;
  currency: string;
  lines: Array<{
    sku_id: string;
    quantity: number;
    unit_price_minor: number;
    subtotal_minor: number;
    discount_minor: number;
    total_minor: number;
  }>;
  subtotal_minor: number;
  discount_minor: number;
  shipping_minor: number;
  total_minor: number;
}

export const api = {
  authMe: (token?: string) => request<AuthenticatedIdentity>(
    "/auth/me",
    token ? { headers: { Authorization: `Bearer ${token}` } } : {},
    token ? "none" : "customer",
  ),

  bootstrapAuth: (token: string) =>
    request<AuthenticatedIdentity>("/auth/bootstrap", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    }),

  catalogFeed: async (query: { category?: string; currency?: string; limit?: number } = {}): Promise<CatalogFeed> => {
    const params = new URLSearchParams();
    params.set("limit", String(Math.min(100, Math.max(1, query.limit ?? 100))));
    if (query.category) params.set("category", query.category);
    if (query.currency) params.set("currency", query.currency);
    const result = await request<{
      currency: string;
      returned: number;
      rankingVersion: string;
      candidateCount: number;
      truncated: boolean;
      items: Array<{
        rank: number;
        scoreBps: number;
        product: {
          id: string;
          name: string;
          description: string | null;
          category: string;
          sellerId: string;
          sku: {
            id: string;
            code: string;
            priceMinor: string;
            currency: string;
            availableQuantity: number;
            attributes: Record<string, unknown>;
          };
        };
      }>;
    }>(`/catalog/feed?${params}`);

    return {
      ...result,
      items: result.items.map(({ product }) => ({
        id: product.id,
        sellerId: product.sellerId,
        sellerName: "Seller #" + product.sellerId,
        name: product.name,
        description: product.description,
        category: product.category,
        status: "active",
        skus: [{
          id: product.sku.id,
          skuCode: product.sku.code,
          label: attributeLabel(product.sku.attributes ?? {}, product.sku.code),
          attributes: product.sku.attributes ?? {},
          priceMinor: product.sku.priceMinor,
          currency: product.sku.currency,
          onHand: product.sku.availableQuantity,
          reserved: 0,
          available: product.sku.availableQuantity,
        }],
      })),
    };
  },

  recommendations: async (input: RecommendationRequest = {}): Promise<RecommendationResult> => {
    const result = await request<Omit<RecommendationResult, "items"> & {
      items: Array<{
        rank: number;
        scoreBps: number;
        reason: string;
        product: ProcessingCatalogProduct;
      }>;
    }>(
      "/catalog/recommendations",
      json("POST", {
        preferredCategories: input.preferredCategories ?? [],
        recentlyViewedCategories: input.recentlyViewedCategories ?? [],
        excludedProductIds: input.excludedProductIds ?? [],
        ...(input.maxPriceMinor === undefined ? {} : { maxPriceMinor: input.maxPriceMinor }),
        ...(input.currency === undefined ? {} : { currency: input.currency }),
        limit: input.limit ?? 8,
      }),
      "customer",
    );

    return {
      ...result,
      items: result.items.map((item) => ({
        ...item,
        product: mapProcessingProduct(item.product),
      })),
    };
  },

  checkoutQuote: () =>
    request<CheckoutQuote>("/checkout/quote", { method: "POST" }, "customer"),


  products: async (query: ProductQuery = {}): Promise<{ items: Product[]; page: number; limit: number; returned: number }> => {
    const params = new URLSearchParams();
    params.set("page", String(query.page ?? 1));
    params.set("limit", String(Math.min(100, Math.max(1, query.limit ?? 100))));
    if (query.q?.trim()) params.set("q", query.q.trim());
    if (query.category) params.set("category", query.category);
    const result = await request<CatalogRow[] & { pagination?: never }>(`/catalog/products?${params}`);
    let items = groupCatalogRows(result as unknown as CatalogRow[]);
    if (query.sort === "price_asc") {
      items = items.sort((a, b) => BigInt(a.skus[0]?.priceMinor ?? "0") < BigInt(b.skus[0]?.priceMinor ?? "0") ? -1 : 1);
    } else if (query.sort === "price_desc") {
      items = items.sort((a, b) => BigInt(a.skus[0]?.priceMinor ?? "0") > BigInt(b.skus[0]?.priceMinor ?? "0") ? -1 : 1);
    }
    return { items, page: query.page ?? 1, limit: query.limit ?? 100, returned: items.length };
  },

  product: async (id: string): Promise<Product> => {
    const rows = await request<CatalogRow[]>(`/catalog/products/${encodeURIComponent(id)}`);
    const product = groupCatalogRows(rows)[0];
    if (!product) throw new ApiError(404, "PRODUCT_NOT_FOUND", "Product was not found.");
    return product;
  },

  categories: async (): Promise<string[]> => {
    const result = await api.products({ limit: 100 });
    return [...new Set(result.items.map((product) => product.category))].sort();
  },

  cart: async (): Promise<Cart> => {
    const data = await request<{
      id: string | null;
      status: "active" | "empty";
      items: CartLine[];
    }>("/cart", {}, "customer");
    const subtotal = data.items.reduce((sum, item) => sum + BigInt(item.unitPriceMinor) * BigInt(item.quantity), 0n);
    return {
      ...data,
      subtotalMinor: subtotal.toString(),
      currency: data.items[0]?.currency ?? "INR",
    };
  },

  addToCart: async (skuId: string, quantity: number): Promise<Cart> => {
    const cart = await api.cart();
    const existing = cart.items.find((line) => line.skuId === skuId);
    const nextQuantity = (existing?.quantity ?? 0) + quantity;
    if (existing && nextQuantity > existing.availableQuantity) {
      throw new ApiError(409, "INSUFFICIENT_STOCK", `Only ${existing.availableQuantity} units are available.`);
    }
    await request("/cart/items", json("PUT", { skuId, quantity: nextQuantity }), "customer");
    return api.cart();
  },

  setCartQuantity: async (skuId: string, quantity: number): Promise<Cart> => {
    await request("/cart/items", json("PUT", { skuId, quantity }), "customer");
    return api.cart();
  },

  removeFromCart: async (skuId: string): Promise<Cart> => {
    await request(`/cart/items/${encodeURIComponent(skuId)}`, { method: "DELETE" }, "customer");
    return api.cart();
  },

  checkout: async (): Promise<Order> => {
    const cart = await api.cart();
    if (!cart.id) throw new ApiError(409, "CART_EMPTY", "Your cart is empty.");
    let key = storageRead("ms-checkout-idempotency");
    if (!key) {
      key = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Date.now());
      storageWrite("ms-checkout-idempotency", key);
    }
    const data = await request<{
      orderId: string;
      status: Order["status"];
      currency: string;
      totalMinor: string;
      items: Array<{ quantity: number }>;
    }>("/checkout", {
      method: "POST",
      headers: { "Idempotency-Key": key },
      body: JSON.stringify({ cartId: cart.id }),
    }, "customer");
    try { window.localStorage.removeItem("ms-checkout-idempotency"); } catch { /* ignore */ }
    return {
      id: data.orderId,
      status: data.status,
      currency: data.currency,
      totalMinor: data.totalMinor,
      createdAt: new Date().toISOString(),
      itemCount: data.items.reduce((sum, item) => sum + item.quantity, 0),
    };
  },

  createPaymentIntent: async (orderId: string): Promise<PaymentIntent> => {
    const storageKey = "ms-payment-intent-key-" + orderId;
    let key = storageRead(storageKey);
    if (!key) {
      key = typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : "payment-" + Date.now();
      storageWrite(storageKey, key);
    }
    return request<PaymentIntent>(
      `/orders/${encodeURIComponent(orderId)}/payment-intents`,
      { method: "POST", headers: { "Idempotency-Key": key } },
      "customer",
    );
  },

  completeSandboxPayment: async (
    paymentId: string,
    status: "succeeded" | "failed",
  ): Promise<PaymentResult> => {
    const result = await request<PaymentResult>(
      `/payments/${encodeURIComponent(paymentId)}/sandbox-complete`,
      json("POST", { status }),
      "customer",
    );
    try {
      window.localStorage.removeItem("ms-payment-intent-key-" + result.orderId);
    } catch {
      // Storage can be unavailable in privacy-restricted browsers.
    }
    return result;
  },

  requestReturn: (
    orderId: string,
    input: { reason?: string; items: Array<{ orderItemId: string; quantity: number }> },
  ) => request<ReturnRecord>(
    `/orders/${encodeURIComponent(orderId)}/returns`,
    json("POST", input),
    "customer",
  ),

  orderReturns: (orderId: string) =>
    request<ReturnRecord[]>(`/orders/${encodeURIComponent(orderId)}/returns`, {}, "customer"),

  createRefundIntent: async (returnId: string): Promise<PaymentIntent> => {
    const storageKey = "ms-refund-intent-key-" + returnId;
    let key = storageRead(storageKey);
    if (!key) {
      key = typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : "refund-" + Date.now();
      storageWrite(storageKey, key);
    }
    return request<PaymentIntent>(
      `/returns/${encodeURIComponent(returnId)}/refund-intents`,
      { method: "POST", headers: { "Idempotency-Key": key } },
      "customer",
    );
  },

  sellerCommissions: () => request<SellerCommissionStatement>("/seller/commissions", {}, "seller"),

  sellerReturns: () => request<ReturnRecord[]>("/seller/returns", {}, "seller"),

  reviewReturn: (
    returnId: string,
    decision: "approved" | "rejected",
  ) => request<ReturnRecord>(
    `/seller/returns/${encodeURIComponent(returnId)}/review`,
    json("POST", { decision }),
    "seller",
  ),

  receiveReturn: (returnId: string, restock: boolean) =>
    request<ReturnRecord>(
      `/seller/returns/${encodeURIComponent(returnId)}/receive`,
      json("POST", { restock }),
      "seller",
    ),

  orders: async (): Promise<Order[]> => {
    const rows = await request<Array<{
      id: string;
      status: Order["status"];
      currency: string;
      totalMinor: string;
      createdAt: string;
      itemCount: number;
    }>>("/orders?limit=100", {}, "customer");
    return rows.map((row) => ({ ...row, createdAt: new Date(row.createdAt).toISOString() }));
  },

  order: async (id: string): Promise<Order> => {
    const row = await request<{
      id: string;
      status: Order["status"];
      currency: string;
      total_minor: string;
      created_at: string;
      items: OrderLine[];
    }>(`/orders/${encodeURIComponent(id)}`, {}, "customer");
    return {
      id: row.id,
      status: row.status,
      currency: row.currency,
      totalMinor: row.total_minor,
      createdAt: new Date(row.created_at).toISOString(),
      itemCount: row.items.reduce((sum, item) => sum + item.quantity, 0),
      items: row.items,
    };
  },

  warehouses: () => request<Warehouse[]>("/seller/warehouses", {}, "seller"),
  sellerProducts: async (): Promise<Product[]> => {
    const rows = await request<Array<{
      id: string;
      sellerId: string;
      name: string;
      description: string | null;
      category: string;
      status: string;
      skus: Array<{
        id: string;
        skuCode: string;
        attributes: Record<string, unknown>;
        priceMinor: string;
        currency: string;
        onHand: number;
        reserved: number;
        available: number;
      }>;
    }>>("/seller/products", {}, "seller");
    return rows.map((product) => ({
      ...product,
      sellerName: "Your store",
      skus: product.skus.map((sku) => ({
        ...sku,
        label: attributeLabel(sku.attributes ?? {}, sku.skuCode),
      })),
    }));
  },

  createSellerProduct: (input: {
    name: string;
    description: string;
    category: string;
    skuCode: string;
    attributes: Record<string, string>;
    priceMinor: string;
    currency: string;
  }) => request<Product>("/seller/products", json("POST", input), "seller"),

  receiveStock: async (skuId: string, warehouseId: string, quantity: number) => {
    const storageKey = "ms-receipt-" + skuId + "-" + warehouseId + "-" + quantity;
    let key = storageRead(storageKey);
    if (!key) {
      key = typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : "stock-" + Date.now() + "-" + Math.random().toString(16).slice(2);
      storageWrite(storageKey, key);
    }
    const result = await request<{ skuId: string; warehouseId: string; quantity: number; replayed: boolean }>(
      `/seller/skus/${encodeURIComponent(skuId)}/stock-receipts`,
      { method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify({ warehouseId, quantity }) },
      "seller",
    );
    try { window.localStorage.removeItem(storageKey); } catch { /* ignore */ }
    return result;
  },
};
