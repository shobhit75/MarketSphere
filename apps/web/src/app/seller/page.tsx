"use client";

import { ErrorState, Loading } from "@/components/States";
import { useSellerProducts } from "@/lib/hooks";
import { formatMoney } from "@/lib/money";

export default function SellerHome() {
  const query = useSellerProducts();
  if (query.isPending) return <Loading label="Loading seller workspace" />;
  if (query.isError) return <ErrorState error={query.error} retry={() => void query.refetch()} />;

  const products = query.data;
  const skus = products.flatMap((product) => product.skus);
  const onHand = skus.reduce((sum, sku) => sum + sku.onHand, 0);
  const reserved = skus.reduce((sum, sku) => sum + sku.reserved, 0);
  const lowStock = skus.filter((sku) => sku.available <= 3).length;
  const metrics = [
    ["Products", products.length.toString()],
    ["Variants / SKUs", skus.length.toString()],
    ["Units on hand", onHand.toString()],
    ["Units reserved", reserved.toString()],
    ["Low-stock SKUs", lowStock.toString()],
  ];

  return (
    <section className="page-stack">
      <p className="eyebrow">Seller workspace</p>
      <h1>Inventory and catalog overview</h1>
      <dl className="metric-grid">
        {metrics.map(([label, value]) => <div className="metric-card" key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <section className="section-card">
        <div className="section-heading"><h2>Your products</h2><span className="muted">{products.length} products</span></div>
        {products.length === 0 ? <p className="muted">No products yet. Add your first catalog item.</p> : (
          <ul className="list-compact">
            {products.map((product) => (
              <li className="summary-row" key={product.id}>
                <span>{product.name} <small className="muted">({product.skus.length} SKU)</small></span>
                <strong>{product.skus.length ? formatMoney(product.skus[0]!.priceMinor, product.skus[0]!.currency) : "—"}</strong>
              </li>
            ))}
          </ul>
        )}
      </section>
    </section>
  );
}
