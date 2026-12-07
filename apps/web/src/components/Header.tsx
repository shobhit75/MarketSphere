"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { currentRole, write } from "@/lib/api";
import { useCart } from "@/lib/hooks";
import type { Role } from "@/lib/types";

const roleLinks: Record<Role, { href: string; label: string }[]> = {
  customer: [{ href: "/", label: "Shop" }, { href: "/orders", label: "My orders" }],
  seller: [{ href: "/seller", label: "Overview" }, { href: "/seller/catalog", label: "Catalog" }, { href: "/seller/inventory", label: "Inventory" }],
  admin: [{ href: "/admin", label: "Dashboard" }],
};

export function Header() {
  const [role, setRole] = useState<Role>("customer");
  const qc = useQueryClient();
  const cart = useCart();
  useEffect(() => setRole(currentRole()), []);
  const count = cart.data?.lines.reduce((n, l) => n + l.qty, 0) ?? 0;

  return (
    <header className="bg-ink text-white">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
        <Link href="/" className="font-display text-xl font-bold">MarketSphere</Link>
        <nav aria-label="Main" className="flex flex-wrap gap-4 text-sm">
          {roleLinks[role].map((l) => <Link key={l.href} href={l.href} className="underline-offset-4 hover:underline">{l.label}</Link>)}
        </nav>
        <div className="ml-auto flex items-center gap-4 text-sm">
          <label className="flex items-center gap-2">
            <span className="text-white/70">Viewing as</span>
            <select
              className="min-h-9 rounded bg-white px-2 text-ink"
              value={role}
              onChange={(e) => { const r = e.target.value as Role; write("ms-role", r); setRole(r); qc.clear(); window.location.assign(roleLinks[r][0]!.href); }}
            >
              <option value="customer">Customer</option>
              <option value="seller">Seller</option>
              <option value="admin">Admin</option>
            </select>
          </label>
          <Link href="/cart" className="underline-offset-4 hover:underline">Cart ({count})</Link>
        </div>
      </div>
      <p className="bg-saffron px-4 py-1 text-center text-xs font-semibold text-ink">Demo build: sandbox data, simulated sign-in, mock API.</p>
    </header>
  );
}
