"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ProductQuery } from "./api";

export const useProducts = (q: ProductQuery) => useQuery({ queryKey: ["products", q], queryFn: () => api.products(q) });
export const useCategories = () => useQuery({ queryKey: ["categories"], queryFn: api.categories, staleTime: 5 * 60_000 });
export const useProduct = (id: string) => useQuery({ queryKey: ["product", id], queryFn: () => api.product(id) });
export const useCart = () => useQuery({ queryKey: ["cart"], queryFn: api.cart });
export const useOrders = () => useQuery({ queryKey: ["orders"], queryFn: api.orders });
export const useOrder = (id: string) => useQuery({ queryKey: ["order", id], queryFn: () => api.order(id) });
export const useSellerProducts = () => useQuery({ queryKey: ["seller-products"], queryFn: api.sellerProducts, retry: false });
export const useSellerSummary = () => useQuery({ queryKey: ["seller-summary"], queryFn: api.sellerSummary, retry: false });
export const useAdminSummary = () => useQuery({ queryKey: ["admin-summary"], queryFn: api.adminSummary, retry: false });
export const useAdminSellers = () => useQuery({ queryKey: ["admin-sellers"], queryFn: api.adminSellers, retry: false });

export function useCartMutations() {
  const qc = useQueryClient();
  const done = () => Promise.all([qc.invalidateQueries({ queryKey: ["cart"] }), qc.invalidateQueries({ queryKey: ["products"] })]);
  return {
    add: useMutation({ mutationFn: (v: { skuId: string; qty: number }) => api.addToCart(v.skuId, v.qty), onSuccess: done }),
    setQty: useMutation({ mutationFn: (v: { skuId: string; qty: number }) => api.setQty(v.skuId, v.qty), onSuccess: done }),
    remove: useMutation({ mutationFn: (skuId: string) => api.removeFromCart(skuId), onSuccess: done }),
  };
}
