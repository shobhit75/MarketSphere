"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { CheckoutForm } from "@/components/CheckoutForm";
import { Empty, ErrorState, Loading } from "@/components/States";
import { api } from "@/lib/api";
import { useCart } from "@/lib/hooks";
import { formatMoney } from "@/lib/money";

export default function CheckoutPage() {
  const cart = useCart();
  const router = useRouter();
  const qc = useQueryClient();
  if (cart.isPending) return <Loading />;
  if (cart.isError) return <ErrorState error={cart.error} retry={() => cart.refetch()} />;
  if (cart.data.lines.length === 0) return <Empty title="Nothing to check out" hint="Add an item to your cart first."><Link href="/" className="btn-primary">Browse products</Link></Empty>;

  return (
    <div className="grid gap-8 md:grid-cols-2">
      <section aria-labelledby="ship-h">
        <h1 id="ship-h" className="mb-4 font-display text-3xl font-bold">Delivery address</h1>
        <CheckoutForm
          onSubmit={async (shipping) => {
            const order = await api.checkout(shipping);
            await qc.invalidateQueries();
            router.push(`/orders/${order.id}`);
          }}
        />
      </section>
      <aside className="panel h-fit">
        <h2 className="font-display text-xl font-bold">You&apos;re buying</h2>
        <ul className="mt-3 space-y-1 text-sm">
          {cart.data.lines.map((l) => <li key={l.skuId} className="flex justify-between"><span>{l.qty} × {l.title} ({l.label})</span><span>{formatMoney(l.unitPriceCents * l.qty)}</span></li>)}
        </ul>
        <p className="mt-3 flex justify-between border-t border-line pt-3 font-bold"><span>Total</span><span>{formatMoney(cart.data.subtotalCents)}</span></p>
        <p className="mt-2 text-xs text-muted">Stock is held for you when you place the order. Payment is a sandbox on the next screen; no real money moves.</p>
      </aside>
    </div>
  );
}
