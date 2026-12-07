"use client";

import Link from "next/link";
import { use } from "react";
import { useOrder } from "@/lib/hooks";
import { formatMoney } from "@/lib/money";
import { ErrorState, Loading } from "@/components/States";

export default function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const order = useOrder(id);
  if (order.isPending) return <Loading label="Loading order" />;
  if (order.isError) return <ErrorState error={order.error} retry={() => void order.refetch()} />;

  return (
    <article className="page-stack narrow-page">
      <p className="eyebrow">Order confirmation</p>
      <h1>Order #{order.data.id}</h1>
      <div className="notice">
        <strong>Pending payment</strong>
        <p>This order currently reserves inventory. No payment provider is connected in this milestone. Reservations expire after 15 minutes unless a payment workflow is added.</p>
      </div>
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
