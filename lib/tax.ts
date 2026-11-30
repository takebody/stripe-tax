import "server-only";
import { getCustomer, getDelivery, getPreset, getProduct } from "./catalog";
import { stripeRequest } from "./stripe";
import type { CalculationSummary, CheckoutInput, Env } from "./types";

export class InputError extends Error {}

/** Builds the POST /v1/tax/calculations body from the checkout selection. */
export function buildCalculationRequest(input: CheckoutInput): Record<string, unknown> {
  const preset = getPreset(input.presetId);
  if (!preset) throw new InputError("Unknown country preset");
  const customer = getCustomer(input.customerId);
  if (!customer) throw new InputError("Unknown customer");
  if (!input.items.length) throw new InputError("Cart is empty");
  const currency = (input.currency || preset.currency).toLowerCase();

  const line_items = input.items.map((line) => {
    const p = getProduct(line.productId);
    if (!p) throw new InputError(`Unknown product ${line.productId}`);
    const unit = p.prices[currency];
    if (unit === undefined) throw new InputError(`Product "${p.name}" has no ${currency.toUpperCase()} price`);
    return {
      amount: unit * line.qty,
      quantity: line.qty,
      reference: `P${p.id}`,
      tax_code: p.tax_code,
      tax_behavior: input.taxBehavior,
    };
  });

  const body: Record<string, unknown> = {
    currency,
    customer_details: {
      address: customer.address,
      address_source: "shipping",
    },
    line_items,
    expand: ["line_items"],
  };
  // A local warehouse makes this a domestic sale; without it Stripe uses the head office
  // (e.g. US-AZ) and cross-border sales may fall under import rules (often no tax).
  if (preset.ship_from) {
    const { line1, line2, city, state, postal_code, country } = preset.ship_from;
    body.ship_from_details = { address: { line1, line2: line2 || undefined, city, state: state || undefined, postal_code, country } };
  }

  const delivery = getDelivery(input.deliveryId);
  if (delivery) {
    const amt = delivery.prices[currency] ?? 0;
    body.shipping_cost = { amount: amt, tax_code: delivery.tax_code, tax_behavior: input.taxBehavior };
  }
  return body;
}

export function summarize(calc: any, request: Record<string, unknown>): CalculationSummary {
  const lines = (calc.line_items?.data ?? []).map((l: any) => ({
    reference: l.reference,
    amount: l.amount,
    amount_tax: l.amount_tax,
    quantity: l.quantity,
    tax_code: l.tax_code,
  }));
  const subtotal = lines.reduce((s: number, l: { amount: number }) => s + l.amount, 0);
  return {
    id: calc.id,
    currency: calc.currency,
    amount_total: calc.amount_total,
    tax_amount_exclusive: calc.tax_amount_exclusive,
    tax_amount_inclusive: calc.tax_amount_inclusive,
    expires_at: calc.expires_at ?? null,
    subtotal,
    shipping: calc.shipping_cost?.amount ?? 0,
    shipping_tax: calc.shipping_cost?.amount_tax ?? 0,
    tax_breakdown: calc.tax_breakdown ?? [],
    lines,
    request,
  };
}

export async function calculateTax(env: Env, request: Record<string, unknown>) {
  const body = { ...request };
  // Always expand line items so the summary can show per-line tax.
  const expand = new Set<string>([...((body.expand as string[]) ?? []), "line_items"]);
  body.expand = [...expand];
  const calc = await stripeRequest(env, "POST", "/v1/tax/calculations", body);
  return { calc, summary: summarize(calc, request) };
}

export async function retrieveCalculation(env: Env, id: string, orderId?: string) {
  return stripeRequest(env, "GET", `/v1/tax/calculations/${encodeURIComponent(id)}`, { expand: ["line_items"] }, { orderId });
}
