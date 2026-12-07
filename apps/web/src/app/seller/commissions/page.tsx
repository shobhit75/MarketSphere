"use client";

import { ErrorState, Loading } from "@/components/States";
import { useSellerCommissions } from "@/lib/hooks";
import { formatMoney } from "@/lib/money";

export default function SellerCommissionsPage() {
  const statement = useSellerCommissions();

  if (statement.isPending) return <Loading label="Loading commission ledger" />;
  if (statement.isError) return <ErrorState error={statement.error} retry={() => void statement.refetch()} />;

  return (
    <section className="page-stack">
      <p className="eyebrow">Seller workspace</p>
      <h1>Commission ledger</h1>
      <p className="muted">
        Sale accruals and return reversals recorded for your seller account. This is a commission ledger view,
        not a payout statement; no settlement or bank transfer is recorded here.
      </p>

      <section className="page-stack">
        <h2>Balances by currency</h2>
        {statement.data.balances.length === 0 ? (
          <p className="muted">No commission entries have been recorded yet.</p>
        ) : (
          <dl className="metric-grid">
            {statement.data.balances.map((balance) => (
              <div className="metric-card" key={balance.currency}>
                <dt>{balance.currency} · accrued</dt>
                <dd>{formatMoney(balance.accruedMinor, balance.currency)}</dd>
                <dt>Reversed</dt>
                <dd>{formatMoney(balance.reversedMinor, balance.currency)}</dd>
                <dt>Net commission</dt>
                <dd>{formatMoney(balance.netMinor, balance.currency)}</dd>
              </div>
            ))}
          </dl>
        )}
      </section>

      <section className="page-stack">
        <div className="section-heading">
          <h2>Ledger entries</h2>
          <span className="muted">Latest {statement.data.entries.length}</span>
        </div>
        {statement.data.entries.length === 0 ? (
          <p className="muted">A commission accrual is recorded after a successful sandbox charge.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Entry</th>
                  <th>Product</th>
                  <th>Order / return</th>
                  <th>Base amount</th>
                  <th>Rate</th>
                  <th>Commission</th>
                  <th>Recorded</th>
                </tr>
              </thead>
              <tbody>
                {statement.data.entries.map((entry) => (
                  <tr key={entry.id}>
                    <td><span className="status-pill">{entry.kind}</span></td>
                    <td>{entry.productName}</td>
                    <td>
                      <span>#{entry.orderId}</span>
                      {entry.returnId && <small className="muted block">Return #{entry.returnId}</small>}
                    </td>
                    <td>{formatMoney(entry.baseMinor, entry.currency)}</td>
                    <td>{(entry.rateBps / 100).toFixed(2)}%</td>
                    <td>
                      {entry.kind === "reversal" ? "−" : ""}
                      {formatMoney(entry.amountMinor, entry.currency)}
                    </td>
                    <td>{new Date(entry.createdAt).toLocaleString("en-IN")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </section>
  );
}
