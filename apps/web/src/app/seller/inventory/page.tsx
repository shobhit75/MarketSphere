"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiError, api, type ProductSku, type Warehouse } from "@/lib/api";
import { ErrorState, Loading } from "@/components/States";
import { useSellerProducts, useSellerWarehouses } from "@/lib/hooks";
import { formatMoney } from "@/lib/money";

function StockReceiptRow({ productName, sku, warehouses }: { productName: string; sku: ProductSku; warehouses: Warehouse[] }) {
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.id ?? "");
  const [quantity, setQuantity] = useState("1");
  const [errorText, setErrorText] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const queryClient = useQueryClient();
  const receipt = useMutation({
    mutationFn: () => api.receiveStock(sku.id, warehouseId, Number(quantity)),
    onSuccess: async () => {
      setErrorText(null);
      setSuccess(true);
      setQuantity("1");
      await queryClient.invalidateQueries({ queryKey: ["seller-products"] });
    },
    onError: (error) => setErrorText(error instanceof ApiError ? error.message : "Stock receipt failed."),
  });

  function submit() {
    setErrorText(null);
    setSuccess(false);
    const amount = Number(quantity);
    if (!warehouseId || !Number.isInteger(amount) || amount < 1 || amount > 100000) {
      setErrorText("Choose a warehouse and enter a quantity from 1 to 100000.");
      return;
    }
    receipt.mutate();
  }

  return (
    <tr>
      <td><strong>{productName}</strong><small className="muted block">{sku.skuCode}</small></td>
      <td>{sku.label}</td>
      <td>{sku.onHand}</td>
      <td>{sku.reserved}</td>
      <td>{sku.available}</td>
      <td>{formatMoney(sku.priceMinor, sku.currency)}</td>
      <td className="receipt-controls">
        <select className="input" value={warehouseId} onChange={(event) => setWarehouseId(event.target.value)} aria-label={"Warehouse for " + sku.skuCode}>
          {warehouses.map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.code}</option>)}
        </select>
        <input className="input" type="number" min={1} max={100000} value={quantity} onChange={(event) => setQuantity(event.target.value)} aria-label={"Receipt quantity for " + sku.skuCode} />
        <button className="button button-quiet" onClick={submit} disabled={receipt.isPending || warehouses.length === 0}>{receipt.isPending ? "…" : "Receive"}</button>
        {errorText && <small role="alert" className="error-message">{errorText}</small>}
        {success && <small role="status" className="success-message">Receipt recorded</small>}
      </td>
    </tr>
  );
}

export default function SellerInventoryPage() {
  const products = useSellerProducts();
  const warehouses = useSellerWarehouses();
  if (products.isPending || warehouses.isPending) return <Loading label="Loading inventory" />;
  if (products.isError) return <ErrorState error={products.error} retry={() => void products.refetch()} />;
  if (warehouses.isError) return <ErrorState error={warehouses.error} retry={() => void warehouses.refetch()} />;

  return (
    <section className="page-stack">
      <h1>Inventory</h1>
      <p className="muted">Stock receipts add units to on-hand inventory and append an immutable stock-ledger record. Reserved units remain held for open orders.</p>
      {warehouses.data.length === 0 && <div className="notice">No warehouses are configured yet. Ask the marketplace operator to create one.</div>}
      <div className="table-wrap">
        <table className="data-table">
          <thead><tr><th>Product / SKU</th><th>Variant</th><th>On hand</th><th>Reserved</th><th>Available</th><th>Unit price</th><th>Receive stock</th></tr></thead>
          <tbody>
            {products.data.flatMap((product) => product.skus.map((sku) => (
              <StockReceiptRow key={sku.id} productName={product.name} sku={sku} warehouses={warehouses.data} />
            )))}
          </tbody>
        </table>
      </div>
      {products.data.length === 0 && <p className="muted">Create a product before receiving inventory.</p>}
    </section>
  );
}
