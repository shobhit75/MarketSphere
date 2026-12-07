"use client";

import { useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ProductTile } from "@/components/ProductTile";
import { Empty, ErrorState, Loading } from "@/components/States";
import { useCategories, useCatalogFeed, useProducts } from "@/lib/hooks";
import { api, type ProductQuery } from "@/lib/api";

export default function StorefrontPage() {
  const [searchDraft, setSearchDraft] = useState("");
  const [query, setQuery] = useState<ProductQuery>({ page: 1, limit: 100, sort: "relevance" });
  const [recommendationCategory, setRecommendationCategory] = useState("");
  const products = useProducts(query, query.sort !== "relevance" || Boolean(query.q));
  const feed = useCatalogFeed(query.category, query.sort === "relevance" && !query.q);
  const categories = useCategories();
  const recommendations = useMutation({ mutationFn: api.recommendations });

  const usingFeaturedFeed = query.sort === "relevance" && !query.q;
  const sourceProducts = usingFeaturedFeed ? feed.data?.items : products.data?.items;

  const visibleProducts = useMemo(() => {
    const items = [...(sourceProducts ?? [])];
    if (query.sort === "price_asc") {
      items.sort((a, b) => {
        const left = BigInt(a.skus[0]?.priceMinor ?? "0");
        const right = BigInt(b.skus[0]?.priceMinor ?? "0");
        return left < right ? -1 : left > right ? 1 : 0;
      });
    } else if (query.sort === "price_desc") {
      items.sort((a, b) => {
        const left = BigInt(a.skus[0]?.priceMinor ?? "0");
        const right = BigInt(b.skus[0]?.priceMinor ?? "0");
        return left > right ? -1 : left < right ? 1 : 0;
      });
    }
    return items;
  }, [sourceProducts, query.sort]);

  const catalogPending = usingFeaturedFeed ? feed.isPending : products.isPending;
  const catalogError = usingFeaturedFeed ? feed.error : products.error;

  function update(patch: Partial<ProductQuery>) {
    setQuery((current) => ({ ...current, ...patch }));
  }

  function retryCatalog() {
    if (usingFeaturedFeed) void feed.refetch();
    else void products.refetch();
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
          update({ q: searchDraft || undefined, page: 1 });
        }}>
          <label className="sr-only" htmlFor="product-search">Search products</label>
          <input id="product-search" className="input" type="search" placeholder="Search products…" value={searchDraft} onChange={(event) => setSearchDraft(event.target.value)} />
          <button className="button button-primary" type="submit">Search</button>
        </form>
        <label>
          <span>Category</span>
          <select className="input" value={query.category ?? ""} onChange={(event) => update({ category: event.target.value || undefined, page: 1 })}>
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

      {catalogPending && <Loading label={usingFeaturedFeed ? "Ranking marketplace feed" : "Loading catalog"} />}
      {catalogError && <ErrorState error={catalogError} retry={retryCatalog} />}
      {sourceProducts && visibleProducts.length === 0 && (
        <Empty title="No matching products" hint="Try a different search phrase or clear the category filter.">
          <button className="button button-quiet" onClick={() => { setSearchDraft(""); setQuery({ page: 1, limit: 100, sort: "relevance" }); }}>Clear filters</button>
        </Empty>
      )}
      {sourceProducts && visibleProducts.length > 0 && (
        <section>
          <div className="section-heading">
            <h2>{usingFeaturedFeed ? "Featured marketplace feed" : "Marketplace catalog"}</h2>
            <span className="muted">
              {visibleProducts.length} products
              {usingFeaturedFeed && feed.data ? " · " + feed.data.rankingVersion : ""}
            </span>
          </div>
          {usingFeaturedFeed && feed.data?.truncated && (
            <p className="muted">Showing the first 500 eligible catalog candidates to the ranking service.</p>
          )}
          <ul className="product-grid">
            {visibleProducts.map((product) => <ProductTile key={product.id} product={product} />)}
          </ul>
        </section>
      )}

      <section className="page-stack">
        <div className="section-heading">
          <h2>Category recommendations</h2>
          <span className="muted">Deterministic ranking</span>
        </div>
        <p className="muted">
          Choose a category to prioritize it. The API ranks current in-stock catalog data and explains each result.
          Preferences are request-based and are not saved to a customer profile.
        </p>
        <div className="filter-bar">
          <label>
            <span>Preferred category</span>
            <select className="input" value={recommendationCategory} onChange={(event) => setRecommendationCategory(event.target.value)}>
              <option value="">No preference (popular fallback)</option>
              {categories.data?.map((category) => <option value={category} key={category}>{category}</option>)}
            </select>
          </label>
          <button
            className="button button-primary"
            type="button"
            disabled={recommendations.isPending}
            onClick={() => recommendations.mutate({
              preferredCategories: recommendationCategory ? [recommendationCategory] : [],
              recentlyViewedCategories: [],
              excludedProductIds: [],
              limit: 8,
            })}
          >
            {recommendations.isPending ? "Finding products…" : "Get recommendations"}
          </button>
        </div>
        {recommendations.isError && (
          <p role="alert" className="muted">
            {recommendations.error instanceof Error ? recommendations.error.message : "Recommendations could not be loaded."}
          </p>
        )}
        {recommendations.data && (
          <>
            <p className="muted">
              {recommendations.data.rankingVersion}
              {recommendations.data.fallbackUsed ? " · Popularity and availability fallback used" : " · Category affinity applied"}
              {" · "}{recommendations.data.returned} results
            </p>
            {recommendations.data.items.length > 0 ? (
              <ul className="product-grid">
                {recommendations.data.items.map((item) => (
                  <ProductTile key={item.product.id} product={item.product} />
                ))}
              </ul>
            ) : (
              <Empty title="No eligible recommendations" hint="Try another category or broaden the available catalog." />
            )}
          </>
        )}
      </section>
    </div>
  );
}
