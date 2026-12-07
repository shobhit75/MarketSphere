"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  currentCustomerId,
  currentRole,
  currentSellerId,
  setDemoIdentity,
  setDemoRole,
  type DemoRole,
} from "@/lib/api";

export function Header() {
  const [role, setRole] = useState<DemoRole>("customer");
  const [identity, setIdentity] = useState("1");
  const queryClient = useQueryClient();

  useEffect(() => {
    const selected = currentRole();
    setRole(selected);
    setIdentity(selected === "seller" ? currentSellerId() : currentCustomerId());
  }, []);

  function changeRole(next: DemoRole) {
    setRole(next);
    setDemoRole(next);
    const nextId = next === "seller" ? currentSellerId() : currentCustomerId();
    setIdentity(nextId);
    queryClient.clear();
  }

  function saveIdentity() {
    const clean = identity.trim();
    if (!/^[1-9]\\d{0,18}$/.test(clean)) return;
    setDemoIdentity(role, clean);
    queryClient.clear();
  }

  return (
    <header className="site-header">
      <div className="site-header-inner">
        <Link href="/" className="brand">MarketSphere</Link>
        <nav aria-label="Main navigation" className="main-nav">
          <Link href="/">Shop</Link>
          <Link href="/login">Sign in</Link>
          {role === "customer" ? (
            <>
              <Link href="/cart">Cart</Link>
              <Link href="/orders">Orders</Link>
            </>
          ) : (
            <>
              <Link href="/seller">Overview</Link>
              <Link href="/seller/catalog">Catalog</Link>
              <Link href="/seller/inventory">Inventory</Link>
              <Link href="/seller/returns">Returns</Link>
              <Link href="/seller/commissions">Commission ledger</Link>
            </>
          )}
        </nav>
        <div className="demo-controls">
          <label>
            <span>Demo role</span>
            <select value={role} onChange={(event) => changeRole(event.target.value as DemoRole)}>
              <option value="customer">Customer</option>
              <option value="seller">Seller</option>
            </select>
          </label>
          <label>
            <span>{role === "seller" ? "Seller ID" : "Customer ID"}</span>
            <input value={identity} inputMode="numeric" onChange={(event) => setIdentity(event.target.value)} onBlur={saveIdentity} />
          </label>
          <button className="button button-quiet" type="button" onClick={saveIdentity}>Apply</button>
        </div>
      </div>
      <div className="demo-notice">
        Local development identity only. This is not authentication; production routes reject these demo headers.
      </div>
    </header>
  );
}
