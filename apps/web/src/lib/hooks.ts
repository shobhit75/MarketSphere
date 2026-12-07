"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ProductQuery } from "./api";

export const useProducts = (query: ProductQuery, enabled = true) =>
  useQuery({ queryKey: ["products", query], queryFn: () => api.products(query), enabled });

export const useCatalogFeed = (category?: string, enabled = true) =>
  useQuery({
    queryKey: ["catalog-feed", category ?? "all"],
    queryFn: () => api.catalogFeed({ category, limit: 100 }),
    enabled,
    staleTime: 30_000,
  });

export const useCheckoutQuote = (enabled = true, cartFingerprint = "default") =>
  useQuery({
    queryKey: ["checkout-quote", cartFingerprint],
    queryFn: api.checkoutQuote,
    enabled,
    staleTime: 5_000,
    retry: false,
  });

export const useCategories = () =>
  useQuery({ queryKey: ["categories"], queryFn: api.categories, staleTime: 60_000 });

export const useProduct = (id: string) =>
  useQuery({ queryKey: ["product", id], queryFn: () => api.product(id) });

export const useCart = () =>
  useQuery({ queryKey: ["cart"], queryFn: api.cart });

export const useOrders = () =>
  useQuery({ queryKey: ["orders"], queryFn: api.orders });

export const useOrder = (id: string) =>
  useQuery({ queryKey: ["order", id], queryFn: () => api.order(id) });

export const useOrderReturns = (id: string) =>
  useQuery({ queryKey: ["order-returns", id], queryFn: () => api.orderReturns(id) });

export const useSellerCommissions = () =>
  useQuery({ queryKey: ["seller-commissions"], queryFn: api.sellerCommissions, retry: false });

export const useSellerReturns = () =>
  useQuery({ queryKey: ["seller-returns"], queryFn: api.sellerReturns, retry: false });

export const useSellerProducts = () =>
  useQuery({ queryKey: ["seller-products"], queryFn: api.sellerProducts, retry: false });

export const useSellerWarehouses = () =>
  useQuery({ queryKey: ["seller-warehouses"], queryFn: api.warehouses, retry: false });

export function useCartMutations() {
  const qc = useQueryClient();
  const invalidate = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["cart"] }),
      qc.invalidateQueries({ queryKey: ["products"] }),
    ]);
  };
  return {
    add: useMutation({ mutationFn: (value: { skuId: string; quantity: number }) => api.addToCart(value.skuId, value.quantity), onSuccess: invalidate }),
    setQuantity: useMutation({ mutationFn: (value: { skuId: string; quantity: number }) => api.setCartQuantity(value.skuId, value.quantity), onSuccess: invalidate }),
    remove: useMutation({ mutationFn: (skuId: string) => api.removeFromCart(skuId), onSuccess: invalidate }),
  };
}
