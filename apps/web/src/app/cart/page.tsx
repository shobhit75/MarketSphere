"use client";

import Link from "next/link";
import { useCart, useCartMutations } from "@/lib/hooks";
import { formatMoney } from "@/lib/money";
import { ApiError } from "@/lib/api";
import { Empty, ErrorState, Loading } from "@/components/States";

export default function CartPage() {
  const cart = useCart();
  const mutations = useCartMutations();

  if (cart.isPending) return <Loading label="Loading your cart" />;
  if (cart.isError) return <ErrorState error={cart.error} retry={() => void cart.refetch()} />;
  if (cart.data.items.length === 0) {
    return <Empty title="Your cart is empty" hint="Browse the marketplace and add a product to get started.">
      <Link className="button button-primary" href="/">Browse products</Link>
    </Empty>;
  }

  const error = mutations.setQuantity.error ?? mutations.remove.error;

  return (
    <div className="content-grid">
      <section className="page-stack">
        <h1>Your cart</h1>
        {error && <p role="alert" className="error-message">{error instanceof ApiError ? error.message : "Could not update the cart."}</p>}
        <ul className="list-stack">
          {cart.data.items.map((item) => (
            <li className="cart-line" key={item.skuId}>
              <div className="cart-line-main">
                <Link href={"/products/" + item.productId} className="text-link">{item.productName}</Link>
                <p className="muted">{item.skuCode} · {formatMoney(item.unitPriceMinor, item.currency)} each</p>
                {item.quantity > item.availableQuantity && <p className="error-message">Only {item.availableQuantity} available. Reduce the quantity before checkout.</p>}
              </div>
              <label className="quantity-control">
                <span>Qty</span>
                <input className="input" type="number" min={1} max={1000} defaultValue={item.quantity} key={item.quantity} onBlur={(event) => {
                  const next = Math.floor(Number(event.target.value));
                  if (next > 0 && next !== item.quantity) mutations.setQuantity.mutate({ skuId: item.skuId, quantity: next });
                }} />
              </label>
              <strong>{formatMoney((BigInt(item.unitPriceMinor) * BigInt(item.quantity)).toString(), item.currency)}</strong>
              <button className="button button-quiet" onClick={() => mutations.remove.mutate(item.skuId)} disabled={mutations.remove.isPending}>Remove</button>
            </li>
          ))}
        </ul>
      </section>
      <aside className="summary-card">
        <h2>Order summary</h2>
        <p className="summary-row"><span>Subtotal</span><strong>{formatMoney(cart.data.subtotalMinor, cart.data.currency)}</strong></p>
        <p className="muted small-copy">Shipping, tax and discounts are not included in this checkout milestone.</p>
        <Link className="button button-primary button-block" href="/checkout">Continue to checkout</Link>
      </aside>
    </div>
  );
}
