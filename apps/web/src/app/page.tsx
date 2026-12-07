"use client";

import { useMemo, useState } from "react";
import { ProductTile } from "@/components/ProductTile";
import { Empty, ErrorState, Loading } from "@/components/States";
import { useCategories, useProducts } from "@/lib/hooks";
import type { ProductQuery } from "@/lib/api";

export default function StorefrontPage() {
  const [searchDraft, setSearchDraft] = useState("");
  const [query, setQuery] = useState<ProductQuery>({ page: 1, limit: 100 });
  const products = useProducts(query);
  const categories = useCategories();

  const sortedProducts = useMemo(() => {
    const items = [...(products.data?.items ?? [])];
    if (query.sort === "price_asc") {
      items.sort((a, b) => { const left = BigInt(a.skus[0]?.priceMinor ?? "0"); const right = BigInt(b.skus[0]?.priceMinor ?? "0"); return left < right ? -1 : left > right ? 1 : 0; });
    } else if (query.sort === "price_desc") {
      items.sort((a, b) => { const left = BigInt(a.skus[0]?.priceMinor ?? "0"); const right = BigInt(b.skus[0]?.priceMinor ?? "0"); return left > right ? -1 : left < right ? 1 : 0; });
    }
    return items;
  }, [products.data, query.sort]);

  function update(patch: Partial<ProductQuery>) {
    setQuery((current) => ({ ...current, ...patch }));
  }

  return (
    <div className="page-stack">
      <section className="hero">
        <p className="eyebrow">Independent sellers · Real PostgreSQL catalog</p>
        <h1>Discover products from local makers</h1>
        <p>Browse active products and variants supplied by sellers in the MarketSphere marketplace.</p>
      </section>

      <section className="filter-bar" aria-label="Product filters">
        <form className="search-form" role="search" onSubmit={(event) => {
          event.preventDefault();
          update({ q: searchDraft || undefined });
        }}>
          <label className="sr-only" htmlFor="product-search">Search products</label>
          <input id="product-search" className="input" type="search" placeholder="Search products…" value={searchDraft} onChange={(event) => setSearchDraft(event.target.value)} />
          <button className="button button-primary" type="submit">Search</button>
        </form>
        <label>
          <span>Category</span>
          <select className="input" value={query.category ?? ""} onChange={(event) => update({ category: event.target.value || undefined })}>
            <option value="">All categories</option>
            {categories.data?.map((category) => <option value={category} key={category}>{category}</option>)}
          </select>
        </label>
        <label>
          <span>Sort</span>
          <select className="input" value={query.sort ?? "relevance"} onChange={(event) => update({ sort: event.target.value as ProductQuery["sort"] })}>
            <option value="relevance">Featured</option>
            <option value="price_asc">Price: low to high</option>
            <option value="price_desc">Price: high to low</option>
          </select>
        </label>
      </section>

      {products.isPending && <Loading label="Loading catalog" />}
      {products.isError && <ErrorState error={products.error} retry={() => void products.refetch()} />}
      {products.data && sortedProducts.length === 0 && (
        <Empty title="No matching products" hint="Try a different search phrase or clear the category filter.">
          <button className="button button-quiet" onClick={() => { setSearchDraft(""); setQuery({ page: 1, limit: 100 }); }}>Clear filters</button>
        </Empty>
      )}
      {products.data && sortedProducts.length > 0 && (
        <section>
          <div className="section-heading">
            <h2>Marketplace catalog</h2>
            <span className="muted">{sortedProducts.length} products</span>
          </div>
          <ul className="product-grid">
            {sortedProducts.map((product) => <ProductTile key={product.id} product={product} />)}
          </ul>
        </section>
      )}
    </div>
  );
}
