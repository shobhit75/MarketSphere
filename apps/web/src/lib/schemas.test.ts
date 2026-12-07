import { describe, expect, it } from "vitest";
import { productInputSchema, shippingSchema } from "./schemas";

describe("shippingSchema", () => {
  it("accepts a valid address", () => {
    expect(shippingSchema.safeParse({ name: "Asha Verma", line1: "12 Lake Road", city: "Bhopal", postcode: "462001" }).success).toBe(true);
  });
  it("rejects a bad PIN code", () => {
    const r = shippingSchema.safeParse({ name: "Asha", line1: "12 Lake Road", city: "Bhopal", postcode: "46200" });
    expect(r.success).toBe(false);
  });
});

describe("productInputSchema", () => {
  it("rejects negative stock and zero price", () => {
    const r = productInputSchema.safeParse({ title: "Lamp", description: "A brass lamp, hand finished", category: "Home", skuLabel: "One", priceRupees: 0, stock: -1 });
    expect(r.success).toBe(false);
  });
});
