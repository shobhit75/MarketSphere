"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { ErrorState, Empty, Loading } from "@/components/States";
import { useSellerReturns } from "@/lib/hooks";

export default function SellerReturnsPage() {
  const returns = useSellerReturns();
  const queryClient = useQueryClient();

  const review = useMutation({
    mutationFn: (value: { returnId: string; decision: "approved" | "rejected" }) =>
      api.reviewReturn(value.returnId, value.decision),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["seller-returns"] });
    },
  });

  const receive = useMutation({
    mutationFn: (value: { returnId: string; restock: boolean }) =>
      api.receiveReturn(value.returnId, value.restock),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["seller-returns"] }),
        queryClient.invalidateQueries({ queryKey: ["seller-products"] }),
        queryClient.invalidateQueries({ queryKey: ["products"] }),
      ]);
    },
  });

  if (returns.isPending) return <Loading label="Loading return requests" />;
  if (returns.isError) return <ErrorState error={returns.error} retry={() => void returns.refetch()} />;

  return (
    <section className="page-stack">
      <div className="section-heading">
        <div>
          <p className="eyebrow">Seller workspace</p>
          <h1>Returns</h1>
        </div>
        <span className="muted">{returns.data.length} return(s)</span>
      </div>
      <p className="muted">Review customer requests, then mark approved goods received. Restocking returns returned units to the original fulfilment warehouse and records an inventory ledger movement.</p>

      {(review.isError || receive.isError) && (
        <p className="error-message" role="alert">
          {(review.error ?? receive.error) instanceof Error
            ? (review.error ?? receive.error)!.message
            : "The return action could not be completed."}
        </p>
      )}

      {returns.data.length === 0 ? (
        <Empty title="No return requests" hint="Customer return requests for your products will appear here." />
      ) : (
        <ul className="list-stack">
          {returns.data.map((record) => (
            <li className="section-card page-stack" key={record.id}>
              <div className="section-heading">
                <div>
                  <p className="eyebrow">Return #{record.id} · Order #{record.orderId}</p>
                  <h2>{record.items.length} order line(s)</h2>
                </div>
                <span className="status-pill">{record.status}</span>
              </div>
              <p className="muted">{record.reason || "No reason supplied by customer"}</p>
              <ul className="list-compact">
                {record.items.map((item) => (
                  <li className="summary-row" key={item.id}>
                    <span>{item.quantity} × {item.productName} ({item.skuCode})</span>
                    <span className="muted">{item.restock ? "Restocked" : "Not restocked"}</span>
                  </li>
                ))}
              </ul>

              {record.status === "requested" && (
                <div className="inline-form">
                  <button
                    className="button button-primary"
                    type="button"
                    disabled={review.isPending}
                    onClick={() => review.mutate({ returnId: record.id, decision: "approved" })}
                  >
                    {review.isPending ? "Saving…" : "Approve"}
                  </button>
                  <button
                    className="button button-quiet"
                    type="button"
                    disabled={review.isPending}
                    onClick={() => review.mutate({ returnId: record.id, decision: "rejected" })}
                  >
                    Reject
                  </button>
                </div>
              )}

              {record.status === "approved" && (
                <div className="page-stack">
                  <p className="small-copy muted">Confirm physical receipt. Choose restock only if the returned goods are saleable.</p>
                  <div className="inline-form">
                    <button
                      className="button button-primary"
                      type="button"
                      disabled={receive.isPending}
                      onClick={() => receive.mutate({ returnId: record.id, restock: true })}
                    >
                      {receive.isPending ? "Saving…" : "Received + restock"}
                    </button>
                    <button
                      className="button button-quiet"
                      type="button"
                      disabled={receive.isPending}
                      onClick={() => receive.mutate({ returnId: record.id, restock: false })}
                    >
                      Received, do not restock
                    </button>
                  </div>
                </div>
              )}

              {record.status === "received" && (
                <p className="success-message">
                  Received · {record.items.every((item) => item.restock) ? "inventory restocked" : "inventory not restocked"}
                </p>
              )}

              {record.status === "rejected" && <p className="muted small-copy">Request rejected. No inventory or refund transaction was recorded.</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
