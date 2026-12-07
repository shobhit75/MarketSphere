"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { UserButton, useAuth } from "@clerk/nextjs";
import { useQueryClient } from "@tanstack/react-query";
import {
  api,
  currentCustomerId,
  currentRole,
  currentSellerId,
  setDemoIdentity,
  setDemoRole,
  type DemoRole,
} from "@/lib/api";

function ClerkRoleLinks() {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const [role, setRole] = useState<DemoRole>("customer");

  useEffect(() => {
    let cancelled = false;
    if (!isSignedIn) {
      setRole("customer");
      return () => { cancelled = true; };
    }

    void getToken()
      .then((token) => token ? api.authMe(token) : null)
      .then((identity) => {
        if (!cancelled) setRole(identity?.role === "seller" ? "seller" : "customer");
      })
      .catch(() => {
        if (!cancelled) setRole("customer");
      });

    return () => { cancelled = true; };
  }, [getToken, isSignedIn]);

  if (!isLoaded) return <span className="muted">Loading account…</span>;

  return (
    <>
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
    </>
  );
}

function ClerkAccountControl() {
  const { isLoaded, isSignedIn } = useAuth();

  if (!isLoaded) return null;
  return isSignedIn ? <UserButton /> : <Link href="/login">Sign in</Link>;
}

export function Header() {
  const [role, setRole] = useState<DemoRole>("customer");
  const [identity, setIdentity] = useState("1");
  const queryClient = useQueryClient();
  const clerkEnabled = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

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
    if (!/^[1-9]\d{0,18}$/.test(clean)) return;
    setDemoIdentity(role, clean);
    queryClient.clear();
  }

  return (
    <header className="site-header">
      <div className="site-header-inner">
        <Link href="/" className="brand">MarketSphere</Link>
        <nav aria-label="Main navigation" className="main-nav">
          <Link href="/">Shop</Link>
          {clerkEnabled ? (
            <ClerkRoleLinks />
          ) : role === "customer" ? (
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
        {clerkEnabled ? (
          <div className="demo-controls"><ClerkAccountControl /></div>
        ) : (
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
        )}
      </div>
      {!clerkEnabled && (
        <div className="demo-notice">
          Local development identity only. This is not authentication; production routes reject these demo headers.
        </div>
      )}
    </header>
  );
}
