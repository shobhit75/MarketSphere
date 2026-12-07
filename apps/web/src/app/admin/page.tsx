"use client";
import { ErrorState, Loading } from "@/components/States";
import { useAdminSellers, useAdminSummary } from "@/lib/hooks";
import { formatMoney } from "@/lib/money";

export default function AdminPage() {
  const s = useAdminSummary();
  const sellers = useAdminSellers();
  if (s.isPending) return <Loading />;
  if (s.isError) return <ErrorState error={s.error} retry={() => s.refetch()} />;
  const d = s.data;
  const cards: [string, string][] = [["Sellers", String(d.sellers)], ["Products", String(d.products)], ["Orders", String(d.orders)], ["Paid orders", String(d.paidOrders)], ["Paid order value", formatMoney(d.gmvCents ?? 0)]];
  return (
    <section aria-labelledby="a-h">
      <h1 id="a-h" className="mb-4 font-display text-3xl font-bold">Marketplace dashboard</h1>
      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map(([k, v]) => <div key={k} className="panel"><dt className="text-sm text-muted">{k}</dt><dd className="font-display text-3xl font-bold">{v}</dd></div>)}
      </dl>
      <h2 className="mb-2 mt-8 font-display text-xl font-bold">Sellers</h2>
      {sellers.data && (
        <div className="panel overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead><tr><th className="pb-2">Seller</th><th>Products</th><th>Units in stock</th></tr></thead>
            <tbody>{sellers.data.map((r) => <tr key={r.id} className="border-t border-line"><td className="py-2">{r.name}</td><td>{r.products}</td><td>{r.units}</td></tr>)}</tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-sm text-muted">Commissions, disputes and seller approval arrive with later assessments.</p>
    </section>
  );
}
