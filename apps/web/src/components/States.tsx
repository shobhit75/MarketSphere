import type { ReactNode } from "react";
import { ApiError } from "@/lib/api";

export function Loading({ label = "Loading" }: { label?: string }) {
  return <p role="status" className="state-message">{label}…</p>;
}

export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  const message = error instanceof ApiError ? error.message : "Something went wrong. Please try again.";
  const reference = error instanceof ApiError ? error.requestId : undefined;
  return (
    <div role="alert" className="state-card state-error">
      <strong>{message}</strong>
      {reference && <small>Reference: {reference}</small>}
      {retry && <button type="button" className="button button-quiet" onClick={retry}>Try again</button>}
    </div>
  );
}

export function Empty({
  title,
  hint,
  children,
}: {
  title: string;
  hint: string;
  children?: ReactNode;
}) {
  return (
    <div className="state-card">
      <h2>{title}</h2>
      <p className="muted">{hint}</p>
      {children && <div className="state-actions">{children}</div>}
    </div>
  );
}
