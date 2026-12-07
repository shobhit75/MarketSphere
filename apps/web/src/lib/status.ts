import type { OrderStatus } from "./types";

export const statusLabel: Record<OrderStatus, string> = {
  pending_payment: "Waiting for payment",
  paid: "Paid",
  packed: "Packed",
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled",
};
export const trackingSteps: OrderStatus[] = ["pending_payment", "paid", "packed", "shipped", "delivered"];
