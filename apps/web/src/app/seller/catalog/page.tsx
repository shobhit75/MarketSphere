"use client";

import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiError, api } from "@/lib/api";
import { Empty, ErrorState, Loading } from "@/components/States";
import { useSellerProducts, useSellerWarehouses } from "@/lib/hooks";
import { formatMoney } from "@/lib/money";

const blank = {
  name: "",
  description: "",
  category: "",
  skuCode: "",
  variant: "",
  priceMinor: "",
  currency: "INR",
  openingStock: "0",
  warehouseId: "",
};

export default function SellerCatalogPage() {
  const products = useSellerProducts();
  const warehouses = useSellerWarehouses();
  const queryClient = useQueryClient();
  const [form, setForm] = useState(blank);
  const [notice, setNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: async () => {
      const product = await api.createSellerProduct({
        name: form.name,
        description: form.description,
        category: form.category,
        skuCode: form.skuCode,
        attributes: form.variant.trim() ? { variant: form.variant.trim() } : {},
        priceMinor: form.priceMinor,
        currency: form.currency,
      });

      const sku = product.skus[0];
      const openingStock = Number(form.openingStock);
      if (openingStock > 0 && sku && form.warehouseId) {
        await api.receiveStock(sku.id, form.warehouseId, openingStock);
      }
      return { product, stockReceived: openingStock > 0 && Boolean(sku && form.warehouseId) };
    },
    onSuccess: async (result) => {
      setForm(blank);
      setFormError(null);
      setNotice(result.stockReceived
        ? "Product and opening stock were saved."
        : "Product and SKU were created. No opening stock was received.");
      await queryClient.invalidateQueries();
    },
    onError: (error) => {
      setFormError(error instanceof ApiError ? error.message : "Could not create the product.");
    },
  });

  if (products.isPending || warehouses.isPending) return <Loading label="Loading seller catalog" />;
  if (products.isError) return <ErrorState error={products.error} retry={() => void products.refetch()} />;
  if (warehouses.isError) return <ErrorState error={warehouses.error} retry={() => void warehouses.refetch()} />;

  function submit(event: FormEvent) {
    event.preventDefault();
    setNotice(null);
    setFormError(null);
    if (!form.name.trim() || !form.category.trim() || !form.skuCode.trim() || !/^\d+$/.test(form.priceMinor)) {
      setFormError("Enter a product name, category, SKU code and price in paise.");
      return;
    }
    const stock = Number(form.openingStock);
    if (!Number.isInteger(stock) || stock < 0 || stock > 100000) {
      setFormError("Opening stock must be a whole number from 0 to 100000.");
      return;
    }
    if (stock > 0 && !form.warehouseId) {
      setFormError("Choose a warehouse to receive opening stock.");
      return;
    }
    create.mutate();
  }

  return (
    <div className="content-grid">
      <section className="page-stack">
        <div className="section-heading"><h1>Your catalog</h1><span className="muted">{products.data.length} products</span></div>
        {products.data.length === 0 ? <Empty title="No products yet" hint="Create your first product using the form." /> : (
          <ul className="list-stack">
            {products.data.map((product) => (
              <li className="section-card" key={product.id}>
                <div className="section-heading"><div><h2>{product.name}</h2><p className="muted">{product.category} · {product.status}</p></div></div>
                <ul className="list-compact">
                  {product.skus.map((sku) => (
                    <li className="summary-row" key={sku.id}>
                      <span>{sku.skuCode} · {sku.label}</span>
                      <span>{formatMoney(sku.priceMinor, sku.currency)} · {sku.available} available</span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </section>

      <form className="form-card page-stack" onSubmit={submit}>
        <h2>Add a product</h2>
        {formError && <p className="error-message" role="alert">{formError}</p>}
        {notice && <p className="success-message" role="status">{notice}</p>}
        <label><span>Product name</span><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={120} required /></label>
        <label><span>Description</span><textarea className="input textarea" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} maxLength={2000} /></label>
        <label><span>Category</span><input className="input" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} maxLength={80} required /></label>
        <label><span>SKU code</span><input className="input" value={form.skuCode} onChange={(e) => setForm({ ...form, skuCode: e.target.value })} maxLength={64} required /></label>
        <label><span>Variant / attribute</span><input className="input" value={form.variant} onChange={(e) => setForm({ ...form, variant: e.target.value })} placeholder="Colour: indigo" /></label>
        <label><span>Price (minor units / paise)</span><input className="input" inputMode="numeric" value={form.priceMinor} onChange={(e) => setForm({ ...form, priceMinor: e.target.value })} required /></label>
        <label><span>Currency</span><input className="input" value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value.toUpperCase() })} maxLength={3} required /></label>
        <label><span>Opening stock</span><input className="input" type="number" min={0} max={100000} value={form.openingStock} onChange={(e) => setForm({ ...form, openingStock: e.target.value })} /></label>
        <label><span>Warehouse for opening stock</span>
          <select className="input" value={form.warehouseId} onChange={(e) => setForm({ ...form, warehouseId: e.target.value })}>
            <option value="">Choose warehouse</option>
            {warehouses.data.map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.code} · {warehouse.name}</option>)}
          </select>
        </label>
        <p className="small-copy muted">Product/SKU creation and a stock receipt are separate backend transactions. The page reports clearly if only the product step succeeds.</p>
        <button className="button button-primary" disabled={create.isPending}>{create.isPending ? "Saving…" : "Create product"}</button>
      </form>
    </div>
  );
}
