"use client";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ErrorState, Loading } from "@/components/States";
import { api, ApiError } from "@/lib/api";
import { useSellerProducts } from "@/lib/hooks";
import type { Sku } from "@/lib/types";

function Row({ title, sku }: { title: string; sku: Sku }) {
  const qc = useQueryClient();
  const [v, setV] = useState(String(sku.stock));
  const save = useMutation({ mutationFn: () => api.setStock(sku.id, Number(v)), onSuccess: () => qc.invalidateQueries() });
  const bad = v === "" || !Number.isInteger(Number(v)) || Number(v) < 0;
  return (
    <tr className="border-t border-line">
      <td className="py-2 pr-3">{title}</td>
      <td className="pr-3">{sku.label}</td>
      <td className="pr-3">{sku.reserved}</td>
      <td className="pr-3">
        <label><span className="sr-only">Stock for {title} {sku.label}</span>
          <input type="number" min={0} className="input w-24" value={v} aria-invalid={bad || save.isError ? true : undefined} onChange={(e) => { setV(e.target.value); save.reset(); }} />
        </label>
      </td>
      <td>
        <button className="btn-quiet" disabled={bad || save.isPending || Number(v) === sku.stock} onClick={() => save.mutate()}>{save.isPending ? "Saving…" : "Save"}</button>
        {save.isError && <p role="alert" className="mt-1 text-xs text-danger">{save.error instanceof ApiError ? save.error.message : "Couldn't save."}</p>}
        {save.isSuccess && <p role="status" className="mt-1 text-xs text-ok">Saved</p>}
      </td>
    </tr>
  );
}

export default function InventoryPage() {
  const list = useSellerProducts();
  if (list.isPending) return <Loading />;
  if (list.isError) return <ErrorState error={list.error} retry={() => list.refetch()} />;
  return (
    <section aria-labelledby="i-h">
      <h1 id="i-h" className="mb-1 font-display text-3xl font-bold">Inventory</h1>
      <p className="mb-4 text-muted">&ldquo;Held&rdquo; units are reserved for open orders and can&apos;t be removed from stock.</p>
      <div className="panel overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead><tr><th className="pb-2">Product</th><th>Variant</th><th>Held</th><th>In stock</th><th><span className="sr-only">Action</span></th></tr></thead>
          <tbody>{list.data.flatMap((p) => p.skus.map((s) => <Row key={s.id} title={p.title} sku={s} />))}</tbody>
        </table>
      </div>
    </section>
  );
}
