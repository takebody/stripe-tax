import "server-only";
import { db, nowIso } from "./db";
import { getCustomer, getPreset, getProduct } from "./catalog";
import { stripeRequest, StripeApiError } from "./stripe";
import { InputError } from "./tax";
import { worldpayMockPay, type CardInput } from "./pg/worldpayMock";
import { storeWorldpayData, worldpayMode, worldpaySandboxPay } from "./pg/worldpay";
import { refundable, refundOrder } from "./refunds";
import type { Env, Mode, OrderRow, RefundRequest, TaxBehavior } from "./types";
import { findTestCard } from "./testcards";

const newOrderId = () => `ord_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`.toUpperCase().replace(/^ORD_/, "ord_");

export function getOrder(id: string): OrderRow | undefined {
  return db().prepare("SELECT * FROM orders WHERE id = ?").get(id) as unknown as OrderRow | undefined;
}

export function listOrders(env?: string) {
  const rows = env
    ? db().prepare("SELECT * FROM orders WHERE env = ? ORDER BY created_at DESC").all(env)
    : db().prepare("SELECT * FROM orders ORDER BY created_at DESC").all();
  return rows as unknown as OrderRow[];
}

export function orderDetail(id: string) {
  const order = getOrder(id);
  if (!order) return null;
  const items = db().prepare("SELECT * FROM order_item WHERE order_id = ? ORDER BY id").all(id);
  const refunds = db().prepare("SELECT * FROM refund WHERE order_id = ? ORDER BY id").all(id);
  return { order, items, refunds, refundable: refundable(order) };
}

function updateOrder(id: string, fields: Partial<OrderRow>) {
  const keys = Object.keys(fields);
  if (!keys.length) return;
  const sql = `UPDATE orders SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`;
  db().prepare(sql).run(...keys.map((k) => (fields as any)[k]), id);
}

export async function createOrder(input: {
  env: Env;
  mode: Mode;
  presetId: number;
  customerId: number;
  calculationId: string;
  card?: CardInput;
  /** Stripe only: pay server-side with the customer's test card token instead of the Payment Element. */
  useTestCard?: boolean;
}) {
  const preset = getPreset(input.presetId);
  const customer = getCustomer(input.customerId);
  if (!preset || !customer) throw new InputError("Unknown preset or customer");
  if (!input.calculationId) throw new InputError("Missing tax calculation. Wait for the tax to be calculated.");

  // Re-read the calculation from Stripe: the server never trusts client-side amounts.
  const calc = await stripeRequest(input.env, "GET", `/v1/tax/calculations/${encodeURIComponent(input.calculationId)}`);
  if (calc.expires_at && calc.expires_at * 1000 < Date.now()) {
    throw new InputError("Tax calculation has expired. Recalculate and try again.");
  }
  const lineList = await stripeRequest(input.env, "GET", `/v1/tax/calculations/${encodeURIComponent(input.calculationId)}/line_items`, { limit: 100 });
  const lines: any[] = lineList.data ?? [];
  const taxBehavior: TaxBehavior = (lines[0]?.tax_behavior ?? "exclusive") as TaxBehavior;
  const subtotal = lines.reduce((s, l) => s + l.amount, 0);
  const shipping = calc.shipping_cost?.amount ?? 0;
  const taxAmount = (calc.tax_amount_exclusive ?? 0) + (calc.tax_amount_inclusive ?? 0);

  const id = newOrderId();
  const d = db();
  d.prepare(
    `INSERT INTO orders(id, env, mode, pg_mock, preset_code, customer_json, currency, tax_behavior, subtotal, shipping, tax_amount, total, status, tax_calculation_id, calculation_json, created_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    input.env,
    input.mode,
    input.mode === "worldpay" && worldpayMode() === "mock" ? 1 : 0,
    preset.code,
    JSON.stringify(customer),
    calc.currency,
    taxBehavior,
    subtotal,
    shipping,
    taxAmount,
    calc.amount_total,
    "pending",
    calc.id,
    JSON.stringify({ ...calc, line_items: { data: lines } }),
    nowIso(),
  );
  const insItem = d.prepare(
    "INSERT INTO order_item(order_id, product_id, name, qty, unit_amount, tax_code, line_reference, amount, tax_amount) VALUES(?,?,?,?,?,?,?,?,?)",
  );
  for (const l of lines) {
    const pid = /^P(\d+)$/.exec(l.reference ?? "")?.[1];
    const product = pid ? getProduct(Number(pid)) : undefined;
    insItem.run(id, product?.id ?? null, product?.name ?? l.reference, l.quantity, Math.round(l.amount / Math.max(1, l.quantity)), l.tax_code, l.reference, l.amount, l.amount_tax);
  }

  if (input.mode === "stripe" && input.useTestCard) {
    const def = customer.card ? findTestCard(customer.card.number) : undefined;
    if (!def) {
      updateOrder(id, { status: "failed", status_detail: "Customer's card is not a known Stripe test card" });
      throw new InputError("This customer's card is not a known Stripe test card. Pick one in Settings → Customers, or enter the card manually.");
    }
    const pi = await stripeRequest(
      input.env,
      "POST",
      "/v1/payment_intents",
      {
        amount: calc.amount_total,
        currency: calc.currency,
        allowed_payment_method_types: ["card"],
        payment_method: def.pm,
        confirm: true,
        capture_method: "automatic",
        description: `Stripe Tax Tester ${id}`,
        receipt_email: customer.email,
        metadata: { order_id: id, tax_calculation: calc.id, pg: "stripe", test_card: def.label },
      },
      { idempotencyKey: `pi-${id}`, orderId: id },
    ).catch((e) => {
      const msg = e instanceof Error ? e.message : String(e);
      updateOrder(id, { status: "failed", status_detail: `Stripe: ${msg}` });
      throw e;
    });
    updateOrder(id, { pg_payment_id: pi.id });
    return { orderId: id, order: await completeStripeOrder(id) };
  }

  if (input.mode === "stripe") {
    const pi = await stripeRequest(
      input.env,
      "POST",
      "/v1/payment_intents",
      {
        amount: calc.amount_total,
        currency: calc.currency,
        // Must match the client's deferred-intent Elements (allowedPaymentMethodTypes: ["card"]);
        // Stripe rejects confirming such Elements against automatic_payment_methods / payment_method_types.
        allowed_payment_method_types: ["card"],
        capture_method: "automatic",
        description: `Stripe Tax Tester ${id}`,
        receipt_email: customer.email,
        metadata: { order_id: id, tax_calculation: calc.id, pg: "stripe" },
      },
      { idempotencyKey: `pi-${id}`, orderId: id },
    );
    updateOrder(id, { pg_payment_id: pi.id });
    return { orderId: id, clientSecret: pi.client_secret as string, order: getOrder(id) };
  }

  // Worldpay: WORLDPAY_MODE=mock (M1) or sandbox (M2, real Access Worldpay Try API)
  if (!input.card) throw new InputError("Card details are required for Worldpay");
  const payArgs = { env: input.env, orderId: id, amount: calc.amount_total, currency: calc.currency, card: input.card, billing: customer.address };
  const pay = worldpayMode() === "sandbox" ? await worldpaySandboxPay(payArgs) : await worldpayMockPay(payArgs);
  if (!pay.ok) {
    updateOrder(id, { status: "failed", status_detail: `Worldpay: ${pay.reason}` });
    return { orderId: id, order: getOrder(id) };
  }
  updateOrder(id, { pg_payment_id: pay.paymentId });
  if ("data" in pay) storeWorldpayData(id, pay.data as Parameters<typeof storeWorldpayData>[1]);
  await recordTaxTransaction(id);
  return { orderId: id, order: getOrder(id) };
}

/** Creates the Stripe Tax transaction for a successfully paid order (idempotent). */
export async function recordTaxTransaction(orderId: string) {
  const order = getOrder(orderId);
  if (!order) throw new InputError("Order not found");
  if (order.tax_transaction_id) return order;
  try {
    const txn = await stripeRequest(
      order.env,
      "POST",
      "/v1/tax/transactions/create_from_calculation",
      {
        calculation: order.tax_calculation_id,
        reference: order.id,
        metadata: { order_id: order.id, pg: order.mode, pg_mock: order.pg_mock ? "true" : "false", pg_payment_id: order.pg_payment_id ?? "" },
      },
      { idempotencyKey: `taxtxn-${order.id}`, orderId: order.id },
    );
    updateOrder(order.id, { tax_transaction_id: txn.id, status: "paid", status_detail: null });
  } catch (e) {
    // Payment succeeded but the tax record failed: flag it so the tester can retry.
    const msg = e instanceof Error ? e.message : String(e);
    updateOrder(order.id, { status: "paid", status_detail: `Tax transaction failed: ${msg}` });
  }
  return getOrder(orderId)!;
}

/** Called by the client after confirmPayment, and by the webhook. */
export async function completeStripeOrder(orderId: string) {
  const order = getOrder(orderId);
  if (!order) throw new InputError("Order not found");
  if (order.mode !== "stripe" || !order.pg_payment_id) throw new InputError("Not a Stripe order");
  if (order.tax_transaction_id) return order;
  // Expand the card so the log shows brand / last4 / country (to trace which customer card paid).
  const pi = await stripeRequest(order.env, "GET", `/v1/payment_intents/${order.pg_payment_id}`, { expand: ["payment_method"] }, { orderId });
  if (pi.status !== "succeeded") {
    if (pi.status === "requires_payment_method" || pi.status === "canceled") {
      updateOrder(orderId, { status: "failed", status_detail: pi.last_payment_error?.message ?? `PaymentIntent ${pi.status}` });
    } else {
      updateOrder(orderId, { status_detail: `PaymentIntent ${pi.status}` });
    }
    return getOrder(orderId)!;
  }
  if (pi.amount !== order.total || pi.currency !== order.currency) {
    updateOrder(orderId, { status: "paid", status_detail: `Amount mismatch: PI ${pi.amount} ${pi.currency} vs order ${order.total} ${order.currency}` });
    return getOrder(orderId)!;
  }
  return recordTaxTransaction(orderId);
}

export async function refund(orderId: string, req: RefundRequest) {
  await refundOrder(orderId, req);
  return orderDetail(orderId);
}

type Check = { label: string; local: number | string; stripe: number | string; ok: boolean };

/** Re-reads the tax transaction(s) from Stripe and compares against the local record. */
export async function verifyOrder(orderId: string) {
  const detail = orderDetail(orderId);
  if (!detail) throw new InputError("Order not found");
  const { order } = detail;
  if (!order.tax_transaction_id) throw new InputError("Order has no tax transaction");
  const txn = await stripeRequest(order.env, "GET", `/v1/tax/transactions/${order.tax_transaction_id}`, undefined, { orderId });
  const lines = await stripeRequest(order.env, "GET", `/v1/tax/transactions/${order.tax_transaction_id}/line_items`, { limit: 100 }, { orderId });
  const lineAmount = (lines.data as any[]).reduce((s, l) => s + l.amount, 0);
  const lineTax = (lines.data as any[]).reduce((s, l) => s + l.amount_tax, 0);
  const shipAmount = txn.shipping_cost?.amount ?? 0;
  const shipTax = txn.shipping_cost?.amount_tax ?? 0;
  const stripeTax = lineTax + shipTax;
  const stripeTotal = order.tax_behavior === "exclusive" ? lineAmount + shipAmount + stripeTax : lineAmount + shipAmount;

  const checks: Check[] = [
    { label: "Reference", local: order.id, stripe: txn.reference, ok: txn.reference === order.id },
    { label: "Currency", local: order.currency, stripe: txn.currency, ok: txn.currency === order.currency },
    { label: "Line amount", local: order.subtotal, stripe: lineAmount, ok: lineAmount === order.subtotal },
    { label: "Shipping", local: order.shipping, stripe: shipAmount, ok: shipAmount === order.shipping },
    { label: "Tax amount", local: order.tax_amount, stripe: stripeTax, ok: stripeTax === order.tax_amount },
    { label: "Total", local: order.total, stripe: stripeTotal, ok: stripeTotal === order.total },
    { label: "Ship-to country", local: JSON.parse(order.customer_json).address.country, stripe: txn.customer_details?.address?.country ?? "", ok: txn.customer_details?.address?.country === JSON.parse(order.customer_json).address.country },
  ];

  const calcShipFrom = (() => {
    try {
      return JSON.parse(order.calculation_json ?? "{}").ship_from_details?.address?.country ?? "";
    } catch {
      return "";
    }
  })();
  const txnShipFrom = txn.ship_from_details?.address?.country ?? "";
  if (calcShipFrom || txnShipFrom) {
    checks.push({ label: "Ship-from country", local: calcShipFrom || "—", stripe: txnShipFrom || "—", ok: calcShipFrom === txnShipFrom });
  }

  const reversals: { id: string; checks: Check[] }[] = [];
  for (const r of detail.refunds as any[]) {
    if (!r.tax_reversal_id) continue;
    const rev = await stripeRequest(order.env, "GET", `/v1/tax/transactions/${r.tax_reversal_id}`, undefined, { orderId });
    const revLines = await stripeRequest(order.env, "GET", `/v1/tax/transactions/${r.tax_reversal_id}/line_items`, { limit: 100 }, { orderId });
    const revTax = (revLines.data as any[]).reduce((s, l) => s + l.amount_tax, 0) + (rev.shipping_cost?.amount_tax ?? 0);
    reversals.push({
      id: rev.id,
      checks: [
        { label: "Type", local: "reversal", stripe: rev.type, ok: rev.type === "reversal" },
        { label: "Original", local: order.tax_transaction_id, stripe: rev.reversal?.original_transaction ?? "", ok: rev.reversal?.original_transaction === order.tax_transaction_id },
        { label: "Reversed tax", local: -r.tax_amount, stripe: revTax, ok: revTax === -r.tax_amount },
      ],
    });
  }
  const allOk = checks.every((c) => c.ok) && reversals.every((r) => r.checks.every((c) => c.ok));
  return { ok: allOk, checks, reversals, transaction: { id: txn.id, type: txn.type, tax_date: txn.tax_date, created: txn.created } };
}
