"use client";
import Link from "next/link";
import { Empty, ErrorState, Loading } from "@/components/States";
import { useOrders } from "@/lib/hooks";
import { formatMoney } from "@/lib/money";
import { statusLabel } from "@/lib/status";

export default function OrdersPage() {
  const orders = useOrders();
  if (orders.isPending) return <Loading label="Loading your orders" />;
  if (orders.isError) return <ErrorState error={orders.error} retry={() => orders.refetch()} />;
  if (orders.data.length === 0) return <Empty title="No orders yet" hint="Orders you place show up here with live tracking."><Link href="/" className="btn-primary">Start shopping</Link></Empty>;
  return (
    <section aria-labelledby="o-h">
      <h1 id="o-h" className="mb-4 font-display text-3xl font-bold">My orders</h1>
      <ul className="space-y-3">
        {orders.data.map((o) => (
          <li key={o.id} className="panel flex flex-wrap items-center justify-between gap-3">
            <div>
              <Link href={`/orders/${o.id}`} className="font-semibold underline">{o.id}</Link>
              <p className="text-sm text-muted">{new Date(o.createdAt).toLocaleDateString("en-IN")} · {o.lines.length} item(s)</p>
            </div>
            <p className="font-semibold">{formatMoney(o.totalCents)}</p>
            <p className="text-sm">{statusLabel[o.status]}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
