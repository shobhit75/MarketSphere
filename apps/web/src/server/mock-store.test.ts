import { beforeEach, describe, expect, it } from "vitest";
import { AppError } from "./errors";
import * as s from "./mock-store";

const alice: s.Actor = { sessionId: "alice", role: "customer" };
const bob: s.Actor = { sessionId: "bob", role: "customer" };
const seller: s.Actor = { sessionId: "sel", role: "seller", sellerId: "s1" };
const ship = { name: "Asha Verma", line1: "12 Lake Road", city: "Bhopal", postcode: "462001" };
const code = (fn: () => unknown) => { try { fn(); } catch (e) { return e instanceof AppError ? e.code : "OTHER"; } return "NONE"; };

beforeEach(() => s.resetStore());

describe("checkout", () => {
  it("places an order, reserves stock and empties the cart (success)", () => {
    s.addToCart(alice, "p3-1", 2);
    const order = s.checkout(alice, ship);
    expect(order.status).toBe("pending_payment");
    expect(s.getCart(alice).lines).toHaveLength(0);
    expect(s.getProduct("p3").skus[0]!.reserved).toBe(2);
  });

  it("lets only one of two customers buy the last item (boundary / concurrency)", () => {
    s.addToCart(alice, "p1-2", 1); // p1-2 has exactly 1 in stock
    s.addToCart(bob, "p1-2", 1);
    expect(s.checkout(alice, ship).status).toBe("pending_payment");
    expect(code(() => s.checkout(bob, ship))).toBe("OUT_OF_STOCK");
  });

  it("rejects quantities above stock (invalid input)", () => {
    expect(code(() => s.addToCart(alice, "p1-2", 2))).toBe("OUT_OF_STOCK");
    expect(code(() => s.addToCart(alice, "nope", 1))).toBe("SKU_NOT_FOUND");
  });

  it("refuses an empty cart (failure path)", () => {
    expect(code(() => s.checkout(alice, ship))).toBe("EMPTY_CART");
  });

  it("charges stock once even if payment is submitted twice (idempotent)", () => {
    s.addToCart(alice, "p3-1", 2);
    const { id } = s.checkout(alice, ship);
    s.payOrder(alice, id);
    s.payOrder(alice, id);
    const sku = s.getProduct("p3").skus[0]!;
    expect(sku.stock).toBe(38);
    expect(sku.reserved).toBe(0);
  });
});

describe("authorization", () => {
  it("hides other customers' orders", () => {
    s.addToCart(alice, "p3-1", 1);
    const { id } = s.checkout(alice, ship);
    expect(code(() => s.getOrder(bob, id))).toBe("ORDER_NOT_FOUND");
  });

  it("blocks customers from seller and admin data", () => {
    expect(code(() => s.sellerProducts(alice))).toBe("FORBIDDEN");
    expect(code(() => s.adminSummary(alice))).toBe("FORBIDDEN");
  });

  it("stops a seller changing another seller's stock", () => {
    expect(code(() => s.setStock(seller, "p3-1", 5))).toBe("FORBIDDEN");
    expect(s.setStock(seller, "p1-1", 5).skus[0]!.stock).toBe(5);
  });

  it("won't drop stock below units held for open orders", () => {
    s.addToCart(alice, "p1-1", 3);
    s.checkout(alice, ship);
    expect(code(() => s.setStock(seller, "p1-1", 2))).toBe("BELOW_RESERVED");
  });
});

describe("discovery", () => {
  it("filters, sorts and paginates", () => {
    expect(s.listProducts({ category: "Grocery" }).total).toBe(3);
    expect(s.listProducts({ q: "honey" }).items[0]!.id).toBe("p4");
    expect(s.listProducts({ sort: "price_asc" }).items[0]!.id).toBe("p3");
    expect(s.listProducts({ page: 2 }).items).toHaveLength(2);
  });
});
