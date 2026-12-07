"use client";
import { useState } from "react";
import { ProductTile } from "@/components/ProductTile";
import { Empty, ErrorState, Loading } from "@/components/States";
import { useCategories, useProducts } from "@/lib/hooks";
import type { ProductQuery } from "@/lib/api";

export default function Storefront() {
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState<ProductQuery>({ sort: "relevance", page: 1 });
  const products = useProducts(query);
  const categories = useCategories();
  const set = (patch: ProductQuery) => setQuery((q) => ({ ...q, page: 1, ...patch }));
  const pages = products.data ? Math.max(1, Math.ceil(products.data.total / products.data.pageSize)) : 1;

  return (
    <div className="grid gap-8 md:grid-cols-[220px_1fr]">
      <aside aria-label="Filters" className="space-y-5">
        <form role="search" onSubmit={(e) => { e.preventDefault(); set({ q: draft }); }}>
          <label htmlFor="q" className="mb-1 block text-sm font-semibold">Search products</label>
          <div className="flex gap-2">
            <input id="q" type="search" className="input" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Honey, kurta…" />
            <button className="btn-primary" type="submit">Search</button>
          </div>
        </form>
        <div>
          <label htmlFor="cat" className="mb-1 block text-sm font-semibold">Category</label>
          <select id="cat" className="input" value={query.category ?? ""} onChange={(e) => set({ category: e.target.value || undefined })}>
            <option value="">All categories</option>
            {categories.data?.map((c) => <option key={c}>{c}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="max" className="mb-1 block text-sm font-semibold">Highest starting price (₹)</label>
          <input id="max" type="number" min={0} className="input" value={query.maxPrice ?? ""} onChange={(e) => set({ maxPrice: e.target.value === "" ? undefined : Math.max(0, Number(e.target.value)) })} />
        </div>
        <div>
          <label htmlFor="sort" className="mb-1 block text-sm font-semibold">Sort by</label>
          <select id="sort" className="input" value={query.sort} onChange={(e) => set({ sort: e.target.value as ProductQuery["sort"] })}>
            <option value="relevance">Featured</option>
            <option value="price_asc">Price: low to high</option>
            <option value="price_desc">Price: high to low</option>
            <option value="rating">Top rated</option>
          </select>
        </div>
      </aside>

      <section aria-labelledby="results">
        <h1 id="results" className="mb-4 font-display text-3xl font-bold">Made by independent sellers</h1>
        {products.isPending && <Loading label="Loading products" />}
        {products.isError && <ErrorState error={products.error} retry={() => products.refetch()} />}
        {products.data && products.data.items.length === 0 && (
          <Empty title="No products match" hint="Try a shorter search or clear a filter.">
            <button className="btn-quiet" onClick={() => { setDraft(""); setQuery({ sort: "relevance", page: 1 }); }}>Clear filters</button>
          </Empty>
        )}
        {products.data && products.data.items.length > 0 && (
          <>
            <p className="mb-3 text-sm text-muted" aria-live="polite">{products.data.total} products</p>
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{products.data.items.map((p) => <ProductTile key={p.id} product={p} />)}</ul>
            <nav aria-label="Pagination" className="mt-6 flex items-center gap-3">
              <button className="btn-quiet" disabled={(query.page ?? 1) <= 1} onClick={() => setQuery({ ...query, page: (query.page ?? 1) - 1 })}>Previous</button>
              <span className="text-sm">Page {query.page ?? 1} of {pages}</span>
              <button className="btn-quiet" disabled={(query.page ?? 1) >= pages} onClick={() => setQuery({ ...query, page: (query.page ?? 1) + 1 })}>Next</button>
            </nav>
          </>
        )}
      </section>
    </div>
  );
}
