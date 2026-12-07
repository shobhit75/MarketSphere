"use client";

import Link from "next/link";
import { use, useState } from "react";
import { useCartMutations, useProduct } from "@/lib/hooks";
import { formatMoney } from "@/lib/money";
import { ApiError } from "@/lib/api";
import { ErrorState, Loading } from "@/components/States";

export default function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const product = useProduct(id);
  const cart = useCartMutations();
  const [skuId, setSkuId] = useState<string | undefined>();
  const [quantity, setQuantity] = useState(1);

  if (product.isPending) return <Loading label="Loading product" />;
  if (product.isError) return <ErrorState error={product.error} retry={() => void product.refetch()} />;
  const selected = product.data.skus.find((sku) => sku.id === (skuId ?? product.data.skus[0]?.id));
  if (!selected) return <ErrorState error={new Error("This product has no sellable variants.")} />;

  return (
    <div className="detail-grid">
      <section className="product-art" aria-hidden>
        <span>{product.data.name.split(" ").slice(0, 2).map((word) => word[0]).join("")}</span>
      </section>
      <section className="page-stack">
        <p className="eyebrow">{product.data.category} · {product.data.sellerName}</p>
        <h1>{product.data.name}</h1>
        <p className="muted">{product.data.description || "Seller-provided product."}</p>
        <p className="price-large">{formatMoney(selected.priceMinor, selected.currency)}</p>

        <fieldset className="page-stack">
          <legend className="field-label">Variant</legend>
          <div className="choice-list">
            {product.data.skus.map((sku) => (
              <label className={"choice " + (sku.id === selected.id ? "choice-selected" : "")} key={sku.id}>
                <input type="radio" name="sku" value={sku.id} checked={sku.id === selected.id} onChange={() => { setSkuId(sku.id); setQuantity(1); cart.add.reset(); }} />
                <span>{sku.label}</span>
                {sku.available <= 0 && <small>Sold out</small>}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="inline-form">
          <label>
            <span>Quantity</span>
            <input className="input quantity-input" type="number" min={1} max={Math.max(1, Math.min(10, selected.available))} value={quantity} onChange={(event) => setQuantity(Math.max(1, Number(event.target.value) || 1))} />
          </label>
          <button className="button button-primary" disabled={selected.available <= 0 || cart.add.isPending || quantity > selected.available} onClick={() => cart.add.mutate({ skuId: selected.id, quantity })}>
            {cart.add.isPending ? "Adding…" : selected.available <= 0 ? "Sold out" : "Add to cart"}
          </button>
        </div>
        {selected.available > 0 && selected.available <= 3 && <p className="stock stock-low">Only {selected.available} available.</p>}
        {cart.add.isSuccess && <p role="status" className="success-message">Added to cart. <Link href="/cart">View cart</Link></p>}
        {cart.add.isError && <p role="alert" className="error-message">{cart.add.error instanceof ApiError ? cart.add.error.message : "Could not add this item."}</p>}
      </section>
    </div>
  );
}
