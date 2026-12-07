/**
 * MOCK BACKEND (clearly not the production service).
 * Stands in for the Express + PostgreSQL API until it exists. It enforces business rules on the
 * server side of the HTTP boundary (stock, ownership, order states), so the UI never decides them.
 * In Express this maps to: SELECT ... FOR UPDATE on the sku row inside one transaction (Assessment 07).
 * Data lives in process memory and resets on restart.
 */
import { AppError } from "./errors";
import type { Cart, Order, Paginated, Product, Role, Sku, Summary } from "@/lib/types";
import type { ProductInput, ShippingInput } from "@/lib/schemas";

export interface Actor {
  sessionId: string;
  role: Role;
  sellerId?: string;
}

interface State {
  products: Product[];
  carts: Map<string, Map<string, number>>;
  orders: Map<string, Order & { sessionId: string }>;
  seq: number;
}

function seed(): State {
  const mk = (id: string, sellerId: string, sellerName: string, title: string, category: string, rating: number, description: string, skus: [string, number, number][]): Product => ({
    id, sellerId, sellerName, title, category, rating, description,
    skus: skus.map(([label, rupees, stock], i) => ({ id: `${id}-${i + 1}`, productId: id, label, priceCents: rupees * 100, stock, reserved: 0 })),
  });
  const products = [
    mk("p1", "s1", "Kumar Handlooms", "Chanderi cotton stole", "Clothing", 4.6, "Light handwoven stole with a zari border, made in Chanderi.", [["Indigo", 1450, 12], ["Maroon", 1450, 1]]),
    mk("p2", "s1", "Kumar Handlooms", "Block-print bedsheet", "Home", 4.4, "Double bedsheet with two pillow covers, vegetable-dye block print.", [["Double", 2200, 8]]),
    mk("p3", "s2", "Sagar Spices", "Whole garam masala", "Grocery", 4.8, "Small-batch blend, stone-ground on order. Sealed pouch.", [["100 g", 180, 40], ["250 g", 400, 25]]),
    mk("p4", "s2", "Sagar Spices", "Mahua honey", "Grocery", 4.2, "Raw forest honey from Madhya Pradesh, unheated.", [["500 g", 650, 15]]),
    mk("p5", "s3", "Bhopal Brassworks", "Brass diya set", "Home", 4.5, "Set of six hand-finished diyas with a stand.", [["Set of 6", 899, 20]]),
    mk("p6", "s3", "Bhopal Brassworks", "Dhokra horse figurine", "Decor", 4.7, "Lost-wax cast figurine, about 15 cm tall.", [["15 cm", 1800, 3]]),
    mk("p7", "s1", "Kumar Handlooms", "Cotton kurta", "Clothing", 4.1, "Straight-cut kurta with side slits and a mandarin collar.", [["M", 1250, 10], ["L", 1250, 0], ["XL", 1250, 6]]),
    mk("p8", "s2", "Sagar Spices", "Cold-pressed groundnut oil", "Grocery", 4.3, "Wood-pressed, filtered once, bottled in glass.", [["1 L", 420, 30]]),
  ];
  return { products, carts: new Map(), orders: new Map(), seq: 1000 };
}

const g = globalThis as unknown as { __ms?: State };
const st = (): State => (g.__ms ??= seed());
export function resetStore() {
  g.__ms = seed();
}

const available = (s: Sku) => s.stock - s.reserved;
const findSku = (id: string) => {
  for (const p of st().products) {
    const sku = p.skus.find((s) => s.id === id);
    if (sku) return { product: p, sku };
  }
  throw new AppError(404, "SKU_NOT_FOUND", "That product variant doesn't exist.");
};

export function categories(): string[] {
  return [...new Set(st().products.map((p) => p.category))].sort();
}

export function listProducts(q: { q?: string; category?: string; maxPrice?: number; sort?: string; page?: number }): Paginated<Product> {
  const pageSize = 6;
  const term = q.q?.trim().toLowerCase();
  let items = st().products.filter((p) => {
    if (q.category && p.category !== q.category) return false;
    if (term && !`${p.title} ${p.description} ${p.sellerName}`.toLowerCase().includes(term)) return false;
    if (q.maxPrice !== undefined && Math.min(...p.skus.map((s) => s.priceCents)) > q.maxPrice * 100) return false;
    return true;
  });
  const minPrice = (p: Product) => Math.min(...p.skus.map((s) => s.priceCents));
  if (q.sort === "price_asc") items = [...items].sort((a, b) => minPrice(a) - minPrice(b));
  else if (q.sort === "price_desc") items = [...items].sort((a, b) => minPrice(b) - minPrice(a));
  else if (q.sort === "rating") items = [...items].sort((a, b) => b.rating - a.rating);
  const page = Math.max(1, q.page ?? 1);
  return { items: items.slice((page - 1) * pageSize, page * pageSize), page, pageSize, total: items.length };
}

export function getProduct(id: string): Product {
  const p = st().products.find((x) => x.id === id);
  if (!p) throw new AppError(404, "PRODUCT_NOT_FOUND", "We couldn't find that product.");
  return p;
}

/* ---------- cart ---------- */
const cartOf = (a: Actor) => {
  let c = st().carts.get(a.sessionId);
  if (!c) st().carts.set(a.sessionId, (c = new Map()));
  return c;
};

export function getCart(a: Actor): Cart {
  const lines = [...cartOf(a)].map(([skuId, qty]) => {
    const { product, sku } = findSku(skuId);
    return { skuId, productId: product.id, title: product.title, label: sku.label, unitPriceCents: sku.priceCents, qty, available: available(sku) };
  });
  return { lines, subtotalCents: lines.reduce((n, l) => n + l.unitPriceCents * l.qty, 0) };
}

export function addToCart(a: Actor, skuId: string, qty: number): Cart {
  const { sku } = findSku(skuId);
  const next = (cartOf(a).get(skuId) ?? 0) + qty;
  if (next > available(sku)) {
    throw new AppError(409, "OUT_OF_STOCK", available(sku) === 0 ? "This variant is sold out." : `Only ${available(sku)} left in stock.`);
  }
  cartOf(a).set(skuId, next);
  return getCart(a);
}

export function setCartQty(a: Actor, skuId: string, qty: number): Cart {
  const { sku } = findSku(skuId);
  if (!cartOf(a).has(skuId)) throw new AppError(404, "NOT_IN_CART", "That item isn't in your cart.");
  if (qty > available(sku)) throw new AppError(409, "OUT_OF_STOCK", `Only ${available(sku)} left in stock.`);
  cartOf(a).set(skuId, qty);
  return getCart(a);
}

export function removeFromCart(a: Actor, skuId: string): Cart {
  cartOf(a).delete(skuId);
  return getCart(a);
}

/* ---------- checkout & orders ---------- */
export function checkout(a: Actor, shipping: ShippingInput): Order {
  const cart = cartOf(a);
  if (cart.size === 0) throw new AppError(400, "EMPTY_CART", "Your cart is empty.");
  // Validate every line first, then reserve all-or-nothing (single synchronous block = atomic here).
  const problems: Record<string, string> = {};
  for (const [skuId, qty] of cart) {
    const { product, sku } = findSku(skuId);
    if (qty > available(sku)) problems[skuId] = `${product.title} (${sku.label}): only ${available(sku)} left`;
  }
  if (Object.keys(problems).length) throw new AppError(409, "OUT_OF_STOCK", "Some items are no longer available in the quantity you chose.", problems);

  const lines = [...cart].map(([skuId, qty]) => {
    const { product, sku } = findSku(skuId);
    sku.reserved += qty;
    return { skuId, title: product.title, label: sku.label, unitPriceCents: sku.priceCents, qty };
  });
  const now = new Date().toISOString();
  const order = {
    id: `ORD-${++st().seq}`,
    sessionId: a.sessionId,
    createdAt: now,
    status: "pending_payment" as const,
    lines,
    totalCents: lines.reduce((n, l) => n + l.unitPriceCents * l.qty, 0),
    shipping,
    history: [{ status: "pending_payment" as const, at: now }],
  };
  st().orders.set(order.id, order);
  cart.clear();
  return strip(order);
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
const strip = ({ sessionId: _s, ...o }: Order & { sessionId: string }): Order => o;

function ownedOrder(a: Actor, id: string) {
  const o = st().orders.get(id);
  // Same 404 for "missing" and "someone else's" so order IDs can't be probed.
  if (!o || (o.sessionId !== a.sessionId && a.role !== "admin")) throw new AppError(404, "ORDER_NOT_FOUND", "We couldn't find that order.");
  return o;
}

export const listOrders = (a: Actor): Order[] =>
  [...st().orders.values()].filter((o) => o.sessionId === a.sessionId).map(strip).reverse();

export const getOrder = (a: Actor, id: string): Order => strip(ownedOrder(a, id));

/** Sandbox payment. Idempotent: paying an already-paid order returns it unchanged. */
export function payOrder(a: Actor, id: string): Order {
  const o = ownedOrder(a, id);
  if (o.status !== "pending_payment") return strip(o);
  for (const l of o.lines) {
    const { sku } = findSku(l.skuId);
    sku.reserved -= l.qty;
    sku.stock -= l.qty;
  }
  o.status = "paid";
  o.history.push({ status: "paid", at: new Date().toISOString() });
  return strip(o);
}

/* ---------- seller & admin ---------- */
function requireSeller(a: Actor): string {
  if (a.role !== "seller" || !a.sellerId) throw new AppError(403, "FORBIDDEN", "Switch to a seller account to use this page.");
  return a.sellerId;
}
function requireAdmin(a: Actor) {
  if (a.role !== "admin") throw new AppError(403, "FORBIDDEN", "Only marketplace administrators can view this page.");
}

export const sellerProducts = (a: Actor) => st().products.filter((p) => p.sellerId === requireSeller(a));

export function createProduct(a: Actor, input: ProductInput): Product {
  const sellerId = requireSeller(a);
  const base = st().products.find((p) => p.sellerId === sellerId);
  const id = `p${st().products.length + 1}`;
  const product: Product = {
    id, sellerId, sellerName: base?.sellerName ?? sellerId, title: input.title, description: input.description,
    category: input.category, rating: 0,
    skus: [{ id: `${id}-1`, productId: id, label: input.skuLabel, priceCents: Math.round(input.priceRupees * 100), stock: input.stock, reserved: 0 }],
  };
  st().products.push(product);
  return product;
}

export function setStock(a: Actor, skuId: string, stock: number): Product {
  const sellerId = requireSeller(a);
  const { product, sku } = findSku(skuId);
  if (product.sellerId !== sellerId) throw new AppError(403, "FORBIDDEN", "You can only change stock for your own products.");
  if (stock < sku.reserved) throw new AppError(409, "BELOW_RESERVED", `${sku.reserved} units are held for open orders; stock can't go below that.`);
  sku.stock = stock;
  return product;
}

export function sellerSummary(a: Actor): Summary {
  const mine = sellerProducts(a);
  const skus = mine.flatMap((p) => p.skus);
  const orders = [...st().orders.values()].filter((o) => o.status !== "pending_payment");
  const revenue = orders.flatMap((o) => o.lines).filter((l) => mine.some((p) => p.skus.some((s) => s.id === l.skuId))).reduce((n, l) => n + l.unitPriceCents * l.qty, 0);
  return { products: mine.length, variants: skus.length, unitsInStock: skus.reduce((n, s) => n + s.stock, 0), lowStockVariants: skus.filter((s) => s.stock <= 3).length, revenueCents: revenue };
}

export function adminSummary(a: Actor): Summary {
  requireAdmin(a);
  const orders = [...st().orders.values()];
  return {
    sellers: new Set(st().products.map((p) => p.sellerId)).size,
    products: st().products.length,
    orders: orders.length,
    paidOrders: orders.filter((o) => o.status !== "pending_payment").length,
    gmvCents: orders.filter((o) => o.status !== "pending_payment").reduce((n, o) => n + o.totalCents, 0),
  };
}

export function adminSellers(a: Actor) {
  requireAdmin(a);
  const map = new Map<string, { id: string; name: string; products: number; units: number }>();
  for (const p of st().products) {
    const e = map.get(p.sellerId) ?? { id: p.sellerId, name: p.sellerName, products: 0, units: 0 };
    e.products += 1;
    e.units += p.skus.reduce((n, s) => n + s.stock, 0);
    map.set(p.sellerId, e);
  }
  return [...map.values()];
}
