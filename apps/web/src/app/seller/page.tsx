"use client";
import { ErrorState, Loading } from "@/components/States";
import { useSellerSummary } from "@/lib/hooks";
import { formatMoney } from "@/lib/money";

export default function SellerHome() {
  const s = useSellerSummary();
  if (s.isPending) return <Loading />;
  if (s.isError) return <ErrorState error={s.error} retry={() => s.refetch()} />;
  const d = s.data;
  const cards: [string, string][] = [
    ["Products", String(d.products)], ["Variants", String(d.variants)], ["Units in stock", String(d.unitsInStock)],
    ["Low-stock variants", String(d.lowStockVariants)], ["Revenue from paid orders", formatMoney(d.revenueCents ?? 0)],
  ];
  return (
    <section aria-labelledby="s-h">
      <h1 id="s-h" className="mb-4 font-display text-3xl font-bold">Seller overview</h1>
      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map(([k, v]) => <div key={k} className="panel"><dt className="text-sm text-muted">{k}</dt><dd className="font-display text-3xl font-bold">{v}</dd></div>)}
      </dl>
    </section>
  );
}
