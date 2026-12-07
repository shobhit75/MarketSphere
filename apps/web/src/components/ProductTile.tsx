import Link from "next/link";
import type { Product } from "@/lib/api";
import { formatMoney } from "@/lib/money";

export function ProductTile({ product }: { product: Product }) {
  const firstSku = product.skus[0];
  const soldOut = product.skus.every((sku) => sku.available <= 0);
  const lowStock = product.skus.reduce((sum, sku) => sum + sku.available, 0);
  return (
    <li className="product-card">
      <div className="product-mark" aria-hidden>{product.name.split(" ").slice(0, 2).map((word) => word[0]).join("")}</div>
      <p className="eyebrow">{product.category}</p>
      <h2><Link href={"/products/" + product.id}>{product.name}</Link></h2>
      <p className="muted">{product.sellerName}</p>
      {firstSku && <p className="product-price">From {formatMoney(firstSku.priceMinor, firstSku.currency)}</p>}
      <p className={soldOut ? "stock stock-out" : lowStock <= 3 ? "stock stock-low" : "stock stock-ok"}>
        {soldOut ? "Sold out" : lowStock <= 3 ? lowStock + " available" : "In stock"}
      </p>
      <Link className="text-link" href={"/products/" + product.id}>View product</Link>
    </li>
  );
}
