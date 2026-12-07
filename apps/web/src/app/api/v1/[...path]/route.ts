// MOCK of the Express REST contract (see src/server/mock-store.ts). Replace by pointing
// NEXT_PUBLIC_API_BASE_URL at the real service; the UI only talks to the contract.
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { AppError } from "@/server/errors";
import * as store from "@/server/mock-store";
import { addToCartSchema, productInputSchema, setQtySchema, shippingSchema, stockSchema } from "@/lib/schemas";
import type { Role } from "@/lib/types";

type Ctx = { params: Promise<{ path: string[] }> };

async function route(req: NextRequest, path: string[]): Promise<{ body: unknown; status?: number }> {
  const sessionId = req.headers.get("x-session-id");
  if (!sessionId || sessionId.length > 100) throw new AppError(400, "MISSING_SESSION", "Missing session.");
  const role = (["customer", "seller", "admin"].includes(req.headers.get("x-demo-role") ?? "") ? req.headers.get("x-demo-role") : "customer") as Role;
  const actor: store.Actor = { sessionId, role, sellerId: role === "seller" ? "s1" : undefined };
  const body = async () => req.json().catch(() => { throw new AppError(400, "INVALID_JSON", "The request body isn't valid JSON."); });
  const [a, b, c, d] = path;
  const m = req.method;
  const q = req.nextUrl.searchParams;

  if (m === "GET" && a === "categories") return { body: store.categories() };
  if (m === "GET" && a === "products" && !b) {
    const maxPrice = q.get("maxPrice");
    return { body: store.listProducts({ q: q.get("q") ?? undefined, category: q.get("category") ?? undefined, maxPrice: maxPrice ? Number(maxPrice) : undefined, sort: q.get("sort") ?? undefined, page: Number(q.get("page") ?? 1) || 1 }) };
  }
  if (m === "GET" && a === "products" && b) return { body: store.getProduct(b) };
  if (m === "GET" && a === "cart") return { body: store.getCart(actor) };
  if (m === "POST" && a === "cart" && b === "items") { const i = addToCartSchema.parse(await body()); return { body: store.addToCart(actor, i.skuId, i.qty), status: 201 }; }
  if (m === "PATCH" && a === "cart" && b === "items" && c) return { body: store.setCartQty(actor, c, setQtySchema.parse(await body()).qty) };
  if (m === "DELETE" && a === "cart" && b === "items" && c) return { body: store.removeFromCart(actor, c) };
  if (m === "POST" && a === "checkout") return { body: store.checkout(actor, shippingSchema.parse(await body())), status: 201 };
  if (m === "GET" && a === "orders" && !b) return { body: store.listOrders(actor) };
  if (m === "GET" && a === "orders" && b && !c) return { body: store.getOrder(actor, b) };
  if (m === "POST" && a === "orders" && b && c === "pay") return { body: store.payOrder(actor, b) };
  if (m === "GET" && a === "seller" && b === "products") return { body: store.sellerProducts(actor) };
  if (m === "POST" && a === "seller" && b === "products") return { body: store.createProduct(actor, productInputSchema.parse(await body())), status: 201 };
  if (m === "PATCH" && a === "seller" && b === "skus" && c && d === "stock") return { body: store.setStock(actor, c, stockSchema.parse(await body()).stock) };
  if (m === "GET" && a === "seller" && b === "summary") return { body: store.sellerSummary(actor) };
  if (m === "GET" && a === "admin" && b === "summary") return { body: store.adminSummary(actor) };
  if (m === "GET" && a === "admin" && b === "sellers") return { body: store.adminSellers(actor) };
  throw new AppError(404, "NOT_FOUND", "No such endpoint.");
}

async function handle(req: NextRequest, ctx: Ctx) {
  const requestId = crypto.randomUUID();
  const headers = { "x-request-id": requestId, "cache-control": "no-store" };
  try {
    const { path } = await ctx.params;
    const out = await route(req, path);
    return NextResponse.json(out.body, { status: out.status ?? 200, headers });
  } catch (e) {
    if (e instanceof ZodError) {
      const details = Object.fromEntries(e.issues.map((i) => [i.path.join(".") || "body", i.message]));
      return NextResponse.json({ error: { code: "VALIDATION_FAILED", message: "Some fields need attention.", details }, requestId }, { status: 400, headers });
    }
    if (e instanceof AppError) return NextResponse.json({ error: { code: e.code, message: e.message, details: e.details }, requestId }, { status: e.status, headers });
    console.error(JSON.stringify({ level: "error", requestId, msg: e instanceof Error ? e.message : "unknown" }));
    return NextResponse.json({ error: { code: "INTERNAL", message: "Something went wrong on our side. Try again." }, requestId }, { status: 500, headers });
  }
}

export { handle as GET, handle as POST, handle as PATCH, handle as DELETE };
