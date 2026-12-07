"use client";

import Link from "next/link";
import { use, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError, api } from "@/lib/api";
import { useOrder } from "@/lib/hooks";
import { formatMoney } from "@/lib/money";
import { ErrorState, Loading } from "@/components/States";

export default function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const order = useOrder(id);
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paymentMessage, setPaymentMessage] = useState<string | null>(null);

  if (order.isPending) return <Loading label="Loading order" />;
  if (order.isError) return <ErrorState error={order.error} retry={() => void order.refetch()} />;

  async function completeSandboxPayment(status: "succeeded" | "failed") {
    setBusy(true);
    setPaymentError(null);
    setPaymentMessage(null);
    try {
      const intent = await api.createPaymentIntent(id);
      const result = await api.completeSandboxPayment(intent.paymentId, status);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["order", id] }),
        queryClient.invalidateQueries({ queryKey: ["orders"] }),
      ]);
      if (result.paymentStatus === "succeeded") {
        setPaymentMessage(
          result.duplicate || result.alreadyProcessed
            ? "This sandbox payment was already processed."
            : "Sandbox payment succeeded. Reserved inventory has been committed."
        );
      } else {
        setPaymentMessage("Sandbox payment was declined. The order remains pending; its stock hold will expire or can be retried.");
      }
    } catch (error) {
      setPaymentError(error instanceof ApiError ? error.message : "The sandbox payment could not be completed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="page-stack narrow-page">
      <p className="eyebrow">Order confirmation</p>
      <h1>Order #{order.data.id}</h1>
      {order.data.status === "paid" ? (
        <div className="notice notice-success">
          <strong>Paid in sandbox</strong>
          <p>The sandbox payment was accepted and reserved inventory has been committed. No real money was charged.</p>
        </div>
      ) : order.data.status === "pending" ? (
        <div className="notice">
          <strong>Pending payment</strong>
          <p>This order holds inventory for 15 minutes. A successful sandbox payment commits the reservation. This local simulator sends a signed test event; it does not contact a real payment provider or charge money.</p>
        </div>
      ) : (
        <div className="notice">
          <strong>Order status: {order.data.status}</strong>
          <p>This order is no longer awaiting payment.</p>
        </div>
      )}
      {paymentError && <p role="alert" className="error-message">{paymentError}</p>}
      {paymentMessage && <p role="status" className="success-message">{paymentMessage}</p>}
      {order.data.status === "pending" && (
        <div className="inline-form">
          <button
            type="button"
            className="button button-primary"
            disabled={busy}
            onClick={() => void completeSandboxPayment("succeeded")}
          >
            {busy ? "Processing…" : "Simulate successful sandbox payment"}
          </button>
          <button
            type="button"
            className="button button-quiet"
            disabled={busy}
            onClick={() => void completeSandboxPayment("failed")}
          >
            Simulate decline
          </button>
        </div>
      )}
      <p className="muted">Created {new Date(order.data.createdAt).toLocaleString("en-IN")}</p>
      <h2>Items</h2>
      <ul className="list-stack">
        {order.data.items?.map((item) => (
          <li className="summary-row" key={item.skuId + "-" + item.warehouseId}>
            <span>{item.quantity} × {item.productName} ({item.skuCode})</span>
            <strong>{formatMoney(item.lineTotalMinor, order.data.currency)}</strong>
          </li>
        ))}
      </ul>
      <p className="summary-row summary-total"><span>Total</span><strong>{formatMoney(order.data.totalMinor, order.data.currency)}</strong></p>
      <Link href="/orders" className="button button-quiet">Back to orders</Link>
    </article>
  );
}
