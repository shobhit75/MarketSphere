import Link from "next/link";
import type { Product } from "@/lib/types";
import { formatMoney } from "@/lib/money";

export function ProductTile({ product }: { product: Product }) {
  const prices = product.skus.map((s) => s.priceCents);
  const from = Math.min(...prices);
  const soldOut = product.skus.every((s) => s.stock - s.reserved <= 0);
  const left = product.skus.reduce((n, s) => n + s.stock - s.reserved, 0);
  return (
    <li className="panel flex flex-col">
      <div aria-hidden className="mb-3 flex h-32 items-end rounded bg-ink/90 p-3 font-display text-3xl font-bold text-saffron">
        {product.title.split(" ").slice(0, 2).map((w) => w[0]).join("")}
      </div>
      <h3 className="font-display text-lg font-bold leading-tight">
        <Link href={`/products/${product.id}`} className="hover:underline">{product.title}</Link>
      </h3>
      <p className="text-sm text-muted">{product.sellerName} · {product.category}</p>
      <p className="mt-2 font-semibold">{product.skus.length > 1 ? "From " : ""}{formatMoney(from)}</p>
      <p className={`mt-1 text-sm ${soldOut ? "text-danger" : left <= 3 ? "text-saffron-dark" : "text-ok"}`}>
        {soldOut ? "Sold out" : left <= 3 ? `Only ${left} left` : "In stock"}
      </p>
    </li>
  );
}
