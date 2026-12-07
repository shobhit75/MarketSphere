"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useCart } from "@/lib/hooks";
import { formatMoney } from "@/lib/money";
import { Empty, ErrorState, Loading } from "@/components/States";

export default function CheckoutPage() {
  const cart = useCart();
  const router = useRouter();
  const queryClient = useQueryClient();

  if (cart.isPending) return <Loading label="Preparing checkout" />;
  if (cart.isError) return <ErrorState error={cart.error} retry={() => void cart.refetch()} />;
  if (cart.data.items.length === 0) return <Empty title="Nothing to check out" hint="Add items to your cart first."><Link href="/" className="button button-primary">Browse products</Link></Empty>;

  async function placeOrder() {
    const order = await api.checkout();
    await queryClient.invalidateQueries();
    router.push("/orders/" + order.id);
  }

  return (
    <div className="content-grid">
      <section className="page-stack">
        <p className="eyebrow">Checkout</p>
        <h1>Review and reserve your items</h1>
        <p className="muted">This milestone creates a pending order and reserves stock for 15 minutes. Address capture, shipping rates and payment integration are intentionally not enabled yet.</p>
        <button type="button" className="button button-primary" onClick={() => void placeOrder()}>Place order and reserve stock</button>
      </section>
      <aside className="summary-card">
        <h2>Items in this order</h2>
        <ul className="list-compact">
          {cart.data.items.map((item) => (
            <li key={item.skuId} className="summary-row">
              <span>{item.quantity} × {item.productName} ({item.skuCode})</span>
              <strong>{formatMoney((BigInt(item.unitPriceMinor) * BigInt(item.quantity)).toString(), item.currency)}</strong>
            </li>
          ))}
        </ul>
        <p className="summary-row summary-total"><span>Total</span><strong>{formatMoney(cart.data.subtotalMinor, cart.data.currency)}</strong></p>
      </aside>
    </div>
  );
}
