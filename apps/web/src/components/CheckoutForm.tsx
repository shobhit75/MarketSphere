"use client";
import { useState } from "react";
import { ApiError } from "@/lib/api";
import { shippingSchema, type ShippingInput } from "@/lib/schemas";

const fields: { name: keyof ShippingInput; label: string; autoComplete: string; inputMode?: "numeric" }[] = [
  { name: "name", label: "Full name", autoComplete: "name" },
  { name: "line1", label: "Street address", autoComplete: "address-line1" },
  { name: "city", label: "City", autoComplete: "address-level2" },
  { name: "postcode", label: "PIN code", autoComplete: "postal-code", inputMode: "numeric" },
];

export function CheckoutForm({ onSubmit }: { onSubmit: (v: ShippingInput) => Promise<void> }) {
  const [values, setValues] = useState<ShippingInput>({ name: "", line1: "", city: "", postcode: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const parsed = shippingSchema.safeParse(values);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      await onSubmit(parsed.data);
    } catch (err) {
      if (err instanceof ApiError && err.details) setErrors(err.details);
      setFormError(err instanceof ApiError ? err.message : "We couldn't place your order. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      {formError && <p role="alert" className="rounded border border-danger p-3 text-sm font-semibold text-danger">{formError}</p>}
      {fields.map((f) => (
        <div key={f.name}>
          <label htmlFor={f.name} className="mb-1 block text-sm font-semibold">{f.label}</label>
          <input
            id={f.name}
            className="input"
            value={values[f.name]}
            autoComplete={f.autoComplete}
            inputMode={f.inputMode}
            aria-invalid={errors[f.name] ? true : undefined}
            aria-describedby={errors[f.name] ? `${f.name}-err` : undefined}
            onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}
          />
          {errors[f.name] && <p id={`${f.name}-err`} className="mt-1 text-sm text-danger">{errors[f.name]}</p>}
        </div>
      ))}
      <button type="submit" className="btn-primary w-full" disabled={busy}>{busy ? "Placing order…" : "Place order"}</button>
    </form>
  );
}
