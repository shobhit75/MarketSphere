"use client";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Empty, ErrorState, Loading } from "@/components/States";
import { api, ApiError } from "@/lib/api";
import { productInputSchema } from "@/lib/schemas";
import { useSellerProducts } from "@/lib/hooks";
import { formatMoney } from "@/lib/money";

const blank = { title: "", description: "", category: "", skuLabel: "", priceRupees: "", stock: "0" };

export default function CatalogPage() {
  const list = useSellerProducts();
  const qc = useQueryClient();
  const [f, setF] = useState(blank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const create = useMutation({
    mutationFn: api.createProduct,
    onSuccess: async () => { setF(blank); await qc.invalidateQueries(); },
    onError: (e) => e instanceof ApiError && e.details && setErrors(e.details),
  });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const parsed = productInputSchema.safeParse({ ...f, priceRupees: Number(f.priceRupees), stock: Number(f.stock) });
    if (!parsed.success) return setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
    setErrors({});
    create.mutate(parsed.data);
  }
  const text = (name: keyof typeof blank, label: string, type = "text") => (
    <div>
      <label htmlFor={name} className="mb-1 block text-sm font-semibold">{label}</label>
      <input id={name} type={type} className="input" value={f[name]} aria-invalid={errors[name] ? true : undefined} aria-describedby={errors[name] ? `${name}-e` : undefined} onChange={(e) => setF({ ...f, [name]: e.target.value })} />
      {errors[name] && <p id={`${name}-e`} className="mt-1 text-sm text-danger">{errors[name]}</p>}
    </div>
  );

  return (
    <div className="grid gap-8 md:grid-cols-[1fr_340px]">
      <section aria-labelledby="c-h">
        <h1 id="c-h" className="mb-4 font-display text-3xl font-bold">Your catalog</h1>
        {list.isPending && <Loading />}
        {list.isError && <ErrorState error={list.error} retry={() => list.refetch()} />}
        {list.data?.length === 0 && <Empty title="No products yet" hint="Add your first product using the form." />}
        <ul className="space-y-3">
          {list.data?.map((p) => (
            <li key={p.id} className="panel">
              <p className="font-semibold">{p.title} <span className="font-normal text-muted">· {p.category}</span></p>
              <p className="text-sm text-muted">{p.skus.map((s) => `${s.label}: ${formatMoney(s.priceCents)}`).join(" · ")}</p>
            </li>
          ))}
        </ul>
      </section>
      <form onSubmit={submit} noValidate className="panel h-fit space-y-3">
        <h2 className="font-display text-xl font-bold">Add a product</h2>
        {create.isError && !(create.error instanceof ApiError && create.error.details) && <p role="alert" className="text-sm font-semibold text-danger">{create.error instanceof ApiError ? create.error.message : "Couldn't save the product."}</p>}
        {create.isSuccess && <p role="status" className="text-sm font-semibold text-ok">Product added.</p>}
        {text("title", "Title")}
        {text("description", "Description")}
        {text("category", "Category")}
        {text("skuLabel", "First variant name")}
        {text("priceRupees", "Price (₹)", "number")}
        {text("stock", "Opening stock", "number")}
        <button className="btn-primary w-full" disabled={create.isPending}>{create.isPending ? "Saving…" : "Add product"}</button>
      </form>
    </div>
  );
}
