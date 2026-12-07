"use client";
import { use } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ErrorState, Loading } from "@/components/States";
import { api, ApiError } from "@/lib/api";
import { useOrder } from "@/lib/hooks";
import { formatMoney } from "@/lib/money";
import { statusLabel, trackingSteps } from "@/lib/status";

export default function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const order = useOrder(id);
  const qc = useQueryClient();
  const pay = useMutation({ mutationFn: () => api.payOrder(id), onSuccess: () => qc.invalidateQueries() });
  if (order.isPending) return <Loading label="Loading order" />;
  if (order.isError) return <ErrorState error={order.error} retry={() => order.refetch()} />;
  const o = order.data;
  const reached = new Set(o.history.map((h) => h.status));

  return (
    <article className="max-w-2xl">
      <h1 className="font-display text-3xl font-bold">Order {o.id}</h1>
      <p className="mt-1 text-muted">Placed {new Date(o.createdAt).toLocaleString("en-IN")}</p>

      <ol aria-label="Tracking" className="mt-6 space-y-2">
        {trackingSteps.map((s) => (
          <li key={s} className={`flex items-center gap-3 ${reached.has(s) ? "font-semibold" : "text-muted"}`}>
            <span aria-hidden className={`h-3 w-3 rounded-full ${reached.has(s) ? "bg-ok" : "border border-line bg-white"}`} />
            {statusLabel[s]}
            <span className="sr-only">{reached.has(s) ? " (done)" : " (not yet)"}</span>
          </li>
        ))}
      </ol>

      {o.status === "pending_payment" && (
        <div className="panel mt-6">
          <p className="font-semibold">Your items are held for you. Complete the sandbox payment to confirm.</p>
          <button className="btn-primary mt-3" onClick={() => pay.mutate()} disabled={pay.isPending}>{pay.isPending ? "Paying…" : `Pay ${formatMoney(o.totalCents)} (sandbox)`}</button>
          {pay.isError && <p role="alert" className="mt-2 font-semibold text-danger">{pay.error instanceof ApiError ? pay.error.message : "Payment failed. Try again."}</p>}
        </div>
      )}

      <h2 className="mt-8 font-display text-xl font-bold">Items</h2>
      <ul className="mt-2 divide-y divide-line">
        {o.lines.map((l) => <li key={l.skuId} className="flex justify-between py-2"><span>{l.qty} × {l.title} ({l.label})</span><span>{formatMoney(l.unitPriceCents * l.qty)}</span></li>)}
      </ul>
      <p className="mt-2 flex justify-between font-bold"><span>Total</span><span>{formatMoney(o.totalCents)}</span></p>
      <h2 className="mt-8 font-display text-xl font-bold">Delivering to</h2>
      <p className="mt-1">{o.shipping.name}, {o.shipping.line1}, {o.shipping.city} {o.shipping.postcode}</p>
    </article>
  );
}
