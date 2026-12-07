"use client";
import Link from "next/link";
import { Empty, ErrorState, Loading } from "@/components/States";
import { useCart, useCartMutations } from "@/lib/hooks";
import { formatMoney } from "@/lib/money";
import { ApiError } from "@/lib/api";

export default function CartPage() {
  const cart = useCart();
  const { setQty, remove } = useCartMutations();
  if (cart.isPending) return <Loading label="Loading your cart" />;
  if (cart.isError) return <ErrorState error={cart.error} retry={() => cart.refetch()} />;
  if (cart.data.lines.length === 0) return <Empty title="Your cart is empty" hint="Find something from an independent seller."><Link href="/" className="btn-primary">Browse products</Link></Empty>;
  const mutErr = setQty.error ?? remove.error;

  return (
    <div className="grid gap-8 md:grid-cols-[1fr_280px]">
      <section aria-labelledby="cart-h">
        <h1 id="cart-h" className="mb-4 font-display text-3xl font-bold">Your cart</h1>
        {mutErr && <p role="alert" className="mb-3 font-semibold text-danger">{mutErr instanceof ApiError ? mutErr.message : "Couldn't update your cart."}</p>}
        <ul className="space-y-3">
          {cart.data.lines.map((l) => (
            <li key={l.skuId} className="panel flex flex-wrap items-center gap-4">
              <div className="min-w-0 flex-1">
                <Link href={`/products/${l.productId}`} className="font-semibold hover:underline">{l.title}</Link>
                <p className="text-sm text-muted">{l.label} · {formatMoney(l.unitPriceCents)} each</p>
                {l.qty > l.available && <p className="text-sm font-semibold text-danger">Only {l.available} left. Lower the quantity to check out.</p>}
              </div>
              <label className="text-sm">
                <span className="sr-only">Quantity for {l.title}</span>
                <input type="number" min={1} max={10} className="input w-20" defaultValue={l.qty} key={l.qty}
                  onBlur={(e) => { const n = Math.floor(Number(e.target.value)); if (n >= 1 && n !== l.qty) setQty.mutate({ skuId: l.skuId, qty: n }); }} />
              </label>
              <p className="w-24 text-right font-semibold">{formatMoney(l.unitPriceCents * l.qty)}</p>
              <button className="btn-quiet" onClick={() => remove.mutate(l.skuId)} aria-label={`Remove ${l.title} from cart`}>Remove</button>
            </li>
          ))}
        </ul>
      </section>
      <aside className="panel h-fit">
        <h2 className="font-display text-xl font-bold">Order summary</h2>
        <p className="mt-3 flex justify-between"><span>Subtotal</span><strong>{formatMoney(cart.data.subtotalCents)}</strong></p>
        <p className="mt-1 text-sm text-muted">Shipping and discounts are added in later assessments.</p>
        <Link href="/checkout" className="btn-primary mt-4 w-full">Continue to checkout</Link>
      </aside>
    </div>
  );
}
