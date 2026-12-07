"use client";
import Link from "next/link";
import { use, useState } from "react";
import { ErrorState, Loading } from "@/components/States";
import { useCartMutations, useProduct } from "@/lib/hooks";
import { formatMoney } from "@/lib/money";
import { ApiError } from "@/lib/api";

export default function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: p, isPending, error, refetch } = useProduct(id);
  const { add } = useCartMutations();
  const [skuId, setSkuId] = useState<string>();
  const [qty, setQty] = useState(1);

  if (isPending) return <Loading label="Loading product" />;
  if (error) return <ErrorState error={error} retry={() => refetch()} />;
  const sku = p.skus.find((s) => s.id === (skuId ?? p.skus.find((x) => x.stock - x.reserved > 0)?.id ?? p.skus[0]!.id))!;
  const left = sku.stock - sku.reserved;

  return (
    <article className="grid gap-8 md:grid-cols-2">
      <div aria-hidden className="flex h-72 items-end rounded-md bg-ink p-6 font-display text-6xl font-bold text-saffron">{p.title}</div>
      <div>
        <nav aria-label="Breadcrumb" className="mb-2 text-sm text-muted"><Link href="/" className="underline">Shop</Link> / {p.category}</nav>
        <h1 className="font-display text-3xl font-bold">{p.title}</h1>
        <p className="mt-1 text-muted">Sold by {p.sellerName} · rated {p.rating || "new"}</p>
        <p className="mt-4 max-w-prose">{p.description}</p>
        <p className="mt-4 text-2xl font-bold">{formatMoney(sku.priceCents)}</p>

        <fieldset className="mt-4">
          <legend className="mb-1 text-sm font-semibold">Option</legend>
          <div className="flex flex-wrap gap-2">
            {p.skus.map((s) => {
              const out = s.stock - s.reserved <= 0;
              return (
                <label key={s.id} className={`btn-quiet cursor-pointer ${s.id === sku.id ? "border-ink bg-ink text-white" : ""} ${out ? "opacity-60" : ""}`}>
                  <input type="radio" name="sku" className="sr-only" checked={s.id === sku.id} onChange={() => { setSkuId(s.id); setQty(1); add.reset(); }} />
                  {s.label}{out ? " (sold out)" : ""}
                </label>
              );
            })}
          </div>
        </fieldset>

        <div className="mt-4 flex items-end gap-3">
          <div>
            <label htmlFor="qty" className="mb-1 block text-sm font-semibold">Quantity</label>
            <input id="qty" type="number" min={1} max={Math.max(1, Math.min(10, left))} className="input w-24" value={qty} onChange={(e) => setQty(Math.max(1, Math.floor(Number(e.target.value) || 1)))} />
          </div>
          <button className="btn-primary" disabled={left <= 0 || add.isPending} onClick={() => add.mutate({ skuId: sku.id, qty })}>
            {left <= 0 ? "Sold out" : add.isPending ? "Adding…" : "Add to cart"}
          </button>
        </div>
        <p className="mt-2 text-sm text-muted" aria-live="polite">
          {add.isSuccess && <>Added to cart. <Link href="/cart" className="underline">Go to cart</Link></>}
          {add.isError && <span role="alert" className="font-semibold text-danger">{add.error instanceof ApiError ? add.error.message : "Couldn't add this item."}</span>}
          {!add.isSuccess && !add.isError && (left > 0 && left <= 3 ? `Only ${left} left.` : "")}
        </p>
      </div>
    </article>
  );
}
