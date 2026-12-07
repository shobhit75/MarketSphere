"use client";

import Link from "next/link";
import { useOrders } from "@/lib/hooks";
import { formatMoney } from "@/lib/money";
import { Empty, ErrorState, Loading } from "@/components/States";

export default function OrdersPage() {
  const orders = useOrders();
  if (orders.isPending) return <Loading label="Loading your orders" />;
  if (orders.isError) return <ErrorState error={orders.error} retry={() => void orders.refetch()} />;
  if (orders.data.length === 0) return <Empty title="No orders yet" hint="Orders you place will appear here."><Link href="/" className="button button-primary">Start shopping</Link></Empty>;

  return (
    <section className="page-stack">
      <h1>My orders</h1>
      <ul className="list-stack">
        {orders.data.map((order) => (
          <li key={order.id} className="order-card">
            <div>
              <Link className="text-link" href={"/orders/" + order.id}>Order #{order.id}</Link>
              <p className="muted">{new Date(order.createdAt).toLocaleString("en-IN")} · {order.itemCount} item(s)</p>
            </div>
            <strong>{formatMoney(order.totalMinor, order.currency)}</strong>
            <span className="status-pill">{order.status}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
