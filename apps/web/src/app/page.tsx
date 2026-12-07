import { ServiceStatus } from "@/components/service-status";

const modules = [
  ["Storefront", "Customer product discovery, cart and checkout"],
  ["Seller workspace", "Catalog, variants and inventory management"],
  ["Marketplace operations", "Orders, returns, commissions and settlements"],
] as const;

export default function HomePage() {
  return (
    <main className="page-shell">
      <header className="hero">
        <p className="eyebrow">ORION LMS · PROJECT 04</p>
        <h1>MarketSphere</h1>
        <p className="intro">
          A multi-vendor commerce platform where customers shop, sellers manage
          inventory, and marketplace operators oversee fulfilment.
        </p>
      </header>
      <section className="panel" aria-labelledby="modules-heading">
        <h2 id="modules-heading">Platform modules</h2>
        <div className="module-grid">
          {modules.map(([title, description]) => (
            <article className="module-card" key={title}>
              <h3>{title}</h3>
              <p>{description}</p>
            </article>
          ))}
        </div>
      </section>
      <section className="panel" aria-labelledby="health-heading">
        <h2 id="health-heading">Local service health</h2>
        <p className="muted">Live checks against the local API containers.</p>
        <ServiceStatus />
      </section>
      <footer>Development scaffold · Synthetic data only · No real payments</footer>
    </main>
  );
}
