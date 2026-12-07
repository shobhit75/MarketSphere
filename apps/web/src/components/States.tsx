import { ApiError } from "@/lib/api";

export const Loading = ({ label = "Loading" }: { label?: string }) => (
  <p role="status" className="py-10 text-muted">{label}…</p>
);

export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  const msg = error instanceof ApiError ? error.message : "Something went wrong. Try again.";
  const ref = error instanceof ApiError && error.requestId ? ` (ref ${error.requestId.slice(0, 8)})` : "";
  return (
    <div role="alert" className="panel border-danger">
      <p className="font-semibold text-danger">{msg}</p>
      {ref && <p className="mt-1 text-xs text-muted">Quote this reference if you contact support{ref}</p>}
      {retry && <button className="btn-quiet mt-3" onClick={retry}>Try again</button>}
    </div>
  );
}

export const Empty = ({ title, hint, children }: { title: string; hint: string; children?: React.ReactNode }) => (
  <div className="panel text-center">
    <p className="font-display text-lg font-bold">{title}</p>
    <p className="mt-1 text-muted">{hint}</p>
    {children && <div className="mt-4">{children}</div>}
  </div>
);
