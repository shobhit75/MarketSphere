import { z } from "zod";

// Shared by the checkout form (UX) and the mock API (authority). The backend repeats these checks;
// the browser copy only gives faster feedback.
export const shippingSchema = z.object({
  name: z.string().trim().min(2, "Enter the recipient's full name"),
  line1: z.string().trim().min(5, "Enter the street address"),
  city: z.string().trim().min(2, "Enter the city"),
  postcode: z.string().trim().regex(/^\d{6}$/, "Enter a 6-digit PIN code"),
});
export type ShippingInput = z.infer<typeof shippingSchema>;

export const addToCartSchema = z.object({
  skuId: z.string().min(1),
  qty: z.number().int().min(1, "Quantity must be at least 1").max(10, "You can add up to 10 per order"),
});

export const setQtySchema = z.object({
  qty: z.number().int().min(1).max(10),
});

export const productInputSchema = z.object({
  title: z.string().trim().min(3, "Title needs at least 3 characters").max(80),
  description: z.string().trim().min(10, "Describe the product in at least 10 characters").max(1000),
  category: z.string().trim().min(2, "Choose a category"),
  skuLabel: z.string().trim().min(1, "Name the first variant").max(40),
  priceRupees: z.number().positive("Price must be above zero").max(1_000_000),
  stock: z.number().int().min(0, "Stock cannot be negative").max(100_000),
});
export type ProductInput = z.infer<typeof productInputSchema>;

export const stockSchema = z.object({
  stock: z.number().int().min(0, "Stock cannot be negative").max(100_000),
});
