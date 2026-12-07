"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useCart, useCheckoutQuote } from "@/lib/hooks";
import { formatMoney } from "@/lib/money";
import { Empty, ErrorState, Loading } from "@/components/States";

export default function CheckoutPage() {
  const cart = useCart();
  const cartFingerprint = cart.data?.items
    .map((item) => item.skuId + ":" + item.quantity + ":" + item.unitPriceMinor)
    .join("|") ?? "pending";
  const quote = useCheckoutQuote(Boolean(cart.data && cart.data.items.length > 0), cartFingerprint);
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

  const quoteCurrency = quote.data?.currency ?? cart.data.currency;

  return (
    <div className="content-grid">
      <section className="page-stack">
        <p className="eyebrow">Checkout</p>
        <h1>Review and reserve your items</h1>
        <p className="muted">This milestone creates a pending order and reserves stock for 15 minutes. Address capture, shipping rates and payment integration are intentionally not enabled yet.</p>
        {quote.isPending && <p className="muted">Calculating a server-side price quote…</p>}
        {quote.isError && (
          <div className="page-stack">
            <p className="muted" role="status">
              A fresh quote is unavailable. The cart values shown are a current snapshot; order placement will still validate prices and stock.
            </p>
            <button type="button" className="button button-quiet" onClick={() => void quote.refetch()}>Retry quote</button>
          </div>
        )}
        {quote.data && (
          <div className="summary-card" aria-label="Server-side price quote">
            <h2>Server-side quote</h2>
            <p className="muted">Read-only preview from the processing service. It is not a price lock.</p>
            <p className="summary-row"><span>Subtotal</span><strong>{formatMoney(String(quote.data.subtotal_minor), quoteCurrency)}</strong></p>
            <p className="summary-row"><span>Discount</span><strong>−{formatMoney(String(quote.data.discount_minor), quoteCurrency)}</strong></p>
            <p className="summary-row"><span>Shipping</span><strong>{formatMoney(String(quote.data.shipping_minor), quoteCurrency)}</strong></p>
            <p className="summary-row summary-total"><span>Quoted total</span><strong>{formatMoney(String(quote.data.total_minor), quoteCurrency)}</strong></p>
          </div>
        )}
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
        <p className="summary-row summary-total">
          <span>{quote.data ? "Cart snapshot" : "Cart estimate"}</span>
          <strong>{formatMoney(cart.data.subtotalMinor, cart.data.currency)}</strong>
        </p>
      </aside>
    </div>
  );
}
