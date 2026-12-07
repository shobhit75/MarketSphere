import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CheckoutForm } from "./CheckoutForm";
import { ApiError } from "@/lib/api";

async function fillValid() {
  const u = userEvent.setup();
  await u.type(screen.getByLabelText("Full name"), "Asha Verma");
  await u.type(screen.getByLabelText("Street address"), "12 Lake Road");
  await u.type(screen.getByLabelText("City"), "Bhopal");
  await u.type(screen.getByLabelText("PIN code"), "462001");
  return u;
}

describe("CheckoutForm", () => {
  it("submits valid details", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<CheckoutForm onSubmit={onSubmit} />);
    const u = await fillValid();
    await u.click(screen.getByRole("button", { name: "Place order" }));
    expect(onSubmit).toHaveBeenCalledWith({ name: "Asha Verma", line1: "12 Lake Road", city: "Bhopal", postcode: "462001" });
  });

  it("shows visible errors and doesn't submit empty input", async () => {
    const onSubmit = vi.fn();
    render(<CheckoutForm onSubmit={onSubmit} />);
    await userEvent.click(screen.getByRole("button", { name: "Place order" }));
    expect(await screen.findByText("Enter a 6-digit PIN code")).toBeInTheDocument();
    expect(screen.getByLabelText("PIN code")).toHaveAttribute("aria-invalid", "true");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("shows a safe message when the server rejects the order (failure path)", async () => {
    const onSubmit = vi.fn().mockRejectedValue(new ApiError(409, "OUT_OF_STOCK", "Some items are no longer available in the quantity you chose."));
    render(<CheckoutForm onSubmit={onSubmit} />);
    const u = await fillValid();
    await u.click(screen.getByRole("button", { name: "Place order" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("no longer available");
  });
});
