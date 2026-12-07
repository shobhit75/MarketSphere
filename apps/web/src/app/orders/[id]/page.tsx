"use client";

import Link from "next/link";
import { use, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiError, api, type OrderLine } from "@/lib/api";
import { useOrder, useOrderReturns } from "@/lib/hooks";
import { formatMoney } from "@/lib/money";
import { ErrorState, Loading } from "@/components/States";

export default function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const order = useOrder(id);
  const returns = useOrderReturns(id);
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paymentMessage, setPaymentMessage] = useState<string | null>(null);
  const [returnReason, setReturnReason] = useState("");
  const [returnQuantities, setReturnQuantities] = useState<Record<string, string>>({});
  const [returnMessage, setReturnMessage] = useState<string | null>(null);
  const [refundBusyId, setRefundBusyId] = useState<string | null>(null);
  const [refundMessage, setRefundMessage] = useState<string | null>(null);
  const [refundError, setRefundError] = useState<string | null>(null);

  const returnRequest = useMutation({
    mutationFn: (value: { item: OrderLine; quantity: number }) =>
      api.requestReturn(id, {
        reason: returnReason.trim() || undefined,
        items: [{ orderItemId: value.item.orderItemId, quantity: value.quantity }],
      }),
    onSuccess: async (_result, variables) => {
      setReturnMessage("Return request submitted. The seller must review it before goods can be received.");
      setReturnQuantities((current) => ({ ...current, [variables.item.orderItemId]: "1" }));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["order-returns", id] }),
        queryClient.invalidateQueries({ queryKey: ["order", id] }),
      ]);
    },
  });

  async function simulateRefund(returnId: string) {
    setRefundBusyId(returnId);
    setRefundError(null);
    setRefundMessage(null);
    try {
      const intent = await api.createRefundIntent(returnId);
      const result = await api.completeSandboxPayment(intent.paymentId, "succeeded");
      if (result.paymentStatus !== "succeeded") throw new Error("Sandbox refund did not succeed.");
      setRefundMessage("Sandbox refund succeeded. The return is now marked refunded; no real money moved.");
      await queryClient.invalidateQueries({ queryKey: ["order-returns", id] });
    } catch (error) {
      setRefundError(error instanceof ApiError ? error.message : error instanceof Error ? error.message : "The sandbox refund could not be completed.");
    } finally {
      setRefundBusyId(null);
    }
  }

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

  const returnable = order.data.status === "paid" || order.data.status === "fulfilled";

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

      <section className="page-stack">
        <h2>Items</h2>
        <ul className="list-stack">
          {order.data.items?.map((item) => (
            <li className="section-card page-stack" key={item.orderItemId}>
              <div className="summary-row">
                <span>{item.quantity} × {item.productName} ({item.skuCode})</span>
                <strong>{formatMoney(item.lineTotalMinor, order.data.currency)}</strong>
              </div>
              {returnable && (
                <div className="inline-form">
                  <label>
                    <span className="field-label">Return quantity</span>
                    <input
                      className="input quantity-input"
                      type="number"
                      min={1}
                      max={item.quantity}
                      value={returnQuantities[item.orderItemId] ?? "1"}
                      onChange={(event) => setReturnQuantities((current) => ({
                        ...current,
                        [item.orderItemId]: event.target.value,
                      }))}
                    />
                  </label>
                  <button
                    className="button button-quiet"
                    type="button"
                    disabled={returnRequest.isPending}
                    onClick={() => {
                      const quantity = Number(returnQuantities[item.orderItemId] ?? "1");
                      if (!Number.isInteger(quantity) || quantity < 1 || quantity > item.quantity) {
                        setReturnMessage("Enter a whole number between 1 and the quantity ordered.");
                        return;
                      }
                      setReturnMessage(null);
                      returnRequest.mutate({ item, quantity });
                    }}
                  >
                    Request return
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>

      {returnable && (
        <section className="section-card page-stack">
          <h2>Return request details</h2>
          <label>
            <span>Reason (optional)</span>
            <textarea
              className="input textarea"
              maxLength={500}
              value={returnReason}
              onChange={(event) => setReturnReason(event.target.value)}
              placeholder="Tell the seller why you are returning the item"
            />
          </label>
          <p className="muted small-copy">Requests are submitted one seller/order line at a time. Return quantities across all non-rejected requests cannot exceed the amount ordered.</p>
          {returnRequest.isError && (
            <p className="error-message" role="alert">
              {returnRequest.error instanceof ApiError ? returnRequest.error.message : "Could not submit the return request."}
            </p>
          )}
          {returnMessage && <p className="success-message" role="status">{returnMessage}</p>}
        </section>
      )}

      <section className="page-stack">
        <div className="section-heading">
          <h2>Return history</h2>
          {returns.data && <span className="muted">{returns.data.length} request(s)</span>}
        </div>
        {returns.isPending && <Loading label="Loading return history" />}
        {returns.isError && <ErrorState error={returns.error} retry={() => void returns.refetch()} />}
        {returns.data?.length === 0 && <p className="muted">No return requests for this order.</p>}
        {returns.data?.map((record) => (
          <div className="section-card page-stack" key={record.id}>
            <div className="section-heading">
              <strong>Return #{record.id}</strong>
              <span className="status-pill">{record.status}</span>
            </div>
            {record.reason && <p className="muted">{record.reason}</p>}
            <ul className="list-compact">
              {record.items.map((item) => (
                <li className="summary-row" key={item.id}>
                  <span>{item.quantity} × {item.productName} ({item.skuCode})</span>
                  <span className="muted">{item.restock ? "Restocked" : "Not restocked"}</span>
                </li>
              ))}
            </ul>
            {record.status === "received" && (
              <div className="page-stack">
                <p className="small-copy muted">Goods have been received. A refund has not yet been recorded.</p>
                <button
                  type="button"
                  className="button button-primary"
                  disabled={refundBusyId !== null}
                  onClick={() => void simulateRefund(record.id)}
                >
                  {refundBusyId === record.id ? "Processing…" : "Simulate sandbox refund"}
                </button>
              </div>
            )}
            {record.status === "refunded" && (
              <p className="success-message">Sandbox refund recorded. No real money was moved.</p>
            )}
          </div>
        ))}
        {refundError && <p className="error-message" role="alert">{refundError}</p>}
        {refundMessage && <p className="success-message" role="status">{refundMessage}</p>}
      </section>

      <p className="summary-row summary-total"><span>Total</span><strong>{formatMoney(order.data.totalMinor, order.data.currency)}</strong></p>
      <Link href="/orders" className="button button-quiet">Back to orders</Link>
    </article>
  );
}
