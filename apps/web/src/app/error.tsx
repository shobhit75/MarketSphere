"use client";
export default function GlobalError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div role="alert" className="panel max-w-lg">
      <h1 className="text-2xl font-bold">Something went wrong</h1>
      <p className="mt-2 text-muted">We couldn&apos;t show this page. Try again, and if it keeps happening, come back in a few minutes.</p>
      <button className="btn-primary mt-4" onClick={reset}>Try again</button>
    </div>
  );
}
