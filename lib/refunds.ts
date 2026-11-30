import "server-only";
import { db, nowIso } from "./db";
import { stripeRequest, StripeApiError } from "./stripe";
import { InputError } from "./tax";
import { pgRefund } from "./pg/gateway";
import type { OrderRow, RefundBreakdown, RefundLine, RefundRequest } from "./types";

type RefundRow = { id: number; type: string; amount: number; tax_amount: number; lines_json: string | null };

const getOrder = (id: string) => db().prepare("SELECT * FROM orders WHERE id = ?").get(id) as unknown as OrderRow | undefined;
const refundsOf = (id: string) => db().prepare("SELECT * FROM refund WHERE order_id = ? ORDER BY id").all(id) as unknown as RefundRow[];

/** Money the customer gets back for a reversed line: inclusive amounts already contain tax. */
const moneyOf = (o: OrderRow, amount: number, tax: number) => (o.tax_behavior === "exclusive" ? amount + tax : amount);

/** Local view of what is still refundable (used by the UI; no Stripe calls). */
export function refundable(o: OrderRow) {
  const items = db().prepare("SELECT line_reference, name, qty, amount, tax_amount FROM order_item WHERE order_id = ? ORDER BY id").all(o.id) as unknown as {
    line_reference: string;
    name: string;
    qty: number;
    amount: number;
    tax_amount: number;
  }[];
  const shipTax = (() => {
    try {
      return JSON.parse(o.calculation_json ?? "{}").shipping_cost?.amount_tax ?? 0;
    } catch {
      return 0;
    }
  })();
  const done = reversedSoFar(o.id);
  const refundedMoney = refundsOf(o.id).reduce((s, r) => s + r.amount, 0);
  return {
    lines: items.map((i) => {
      const d = done.lines.get(i.line_reference) ?? { quantity: 0, amount: 0, amount_tax: 0 };
      return {
        reference: i.line_reference,
        name: i.name,
        quantity: i.qty - d.quantity,
        ordered: i.qty,
        amount: i.amount - d.amount,
        amount_tax: i.tax_amount - d.amount_tax,
        unitMoney: Math.round(moneyOf(o, i.amount, i.tax_amount) / Math.max(1, i.qty)),
      };
    }),
    shipping: { amount: o.shipping - done.shipping.amount, amount_tax: shipTax - done.shipping.amount_tax, money: moneyOf(o, o.shipping - done.shipping.amount, shipTax - done.shipping.amount_tax) },
    remainingMoney: o.total - refundedMoney,
  };
}

function reversedSoFar(orderId: string) {
  const lines = new Map<string, { quantity: number; amount: number; amount_tax: number }>();
  const shipping = { amount: 0, amount_tax: 0 };
  for (const r of refundsOf(orderId)) {
    if (!r.lines_json) continue;
    const b = JSON.parse(r.lines_json) as RefundBreakdown;
    for (const l of b.lines) {
      const cur = lines.get(l.reference) ?? { quantity: 0, amount: 0, amount_tax: 0 };
      lines.set(l.reference, { quantity: cur.quantity + l.quantity, amount: cur.amount + l.amount, amount_tax: cur.amount_tax + l.amount_tax });
    }
    shipping.amount += b.shipping.amount;
    shipping.amount_tax += b.shipping.amount_tax;
  }
  return { lines, shipping };
}

export async function refundOrder(orderId: string, req: RefundRequest) {
  const order = getOrder(orderId);
  if (!order) throw new InputError("Order not found");
  if (order.status !== "paid" && order.status !== "partially_refunded") throw new InputError(`Only paid orders can be refunded (status: ${order.status})`);
  if (!order.pg_payment_id) throw new InputError("Order has no PG payment");

  const previous = refundsOf(orderId);
  const n = previous.length + 1;
  const reference = `${order.id}-refund-${n}`;
  const left = refundable(order);
  if (left.remainingMoney <= 0) throw new InputError("Nothing left to refund");

  // Original tax transaction lines (ids are needed for partial reversals).
  type TxnLine = { id: string; reference: string; amount: number; amount_tax: number; quantity: number };
  let txnLines: TxnLine[] = [];
  if (order.tax_transaction_id) {
    const li = await stripeRequest(order.env, "GET", `/v1/tax/transactions/${order.tax_transaction_id}/line_items`, { limit: 100 }, { orderId });
    txnLines = li.data as TxnLine[];
  }

  // 1) Decide what to reverse.
  let breakdown: RefundBreakdown | null = null; // null = flat amount (known after the reversal)
  let money: number;
  let reversalParams: Record<string, unknown>;

  const lineBreakdown = (wanted: { reference: string; quantity: number }[], withShipping: boolean): RefundBreakdown => {
    const lines: RefundLine[] = [];
    for (const w of wanted) {
      if (w.quantity <= 0) continue;
      const rem = left.lines.find((l) => l.reference === w.reference);
      if (!rem) throw new InputError(`Unknown line ${w.reference}`);
      if (w.quantity > rem.quantity) throw new InputError(`Only ${rem.quantity} × ${rem.name} left to refund`);
      // Last units take the exact remainder, so rounding never leaves a cent behind.
      const all = w.quantity === rem.quantity;
      lines.push({
        reference: w.reference,
        quantity: w.quantity,
        amount: all ? rem.amount : Math.round((rem.amount * w.quantity) / rem.quantity),
        amount_tax: all ? rem.amount_tax : Math.round((rem.amount_tax * w.quantity) / rem.quantity),
      });
    }
    const shipping = withShipping ? { amount: left.shipping.amount, amount_tax: left.shipping.amount_tax } : { amount: 0, amount_tax: 0 };
    if (!lines.length && !shipping.amount && !shipping.amount_tax) throw new InputError("Select at least one item or shipping to refund");
    return { lines, shipping };
  };

  const partialParams = (b: RefundBreakdown) => {
    const p: Record<string, unknown> = { mode: "partial", original_transaction: order.tax_transaction_id, reference };
    const items = b.lines
      .filter((l) => l.amount || l.amount_tax)
      .map((l) => {
        const orig = txnLines.find((t) => t.reference === l.reference);
        if (!orig) throw new InputError(`Line ${l.reference} not found on the tax transaction`);
        return { original_line_item: orig.id, reference: `${l.reference}-r${n}`, amount: -l.amount, amount_tax: -l.amount_tax, quantity: l.quantity };
      });
    if (items.length) p.line_items = items;
    if (b.shipping.amount || b.shipping.amount_tax) p.shipping_cost = { amount: -b.shipping.amount, amount_tax: -b.shipping.amount_tax };
    return p;
  };

  const sumMoney = (b: RefundBreakdown) =>
    b.lines.reduce((s, l) => s + moneyOf(order, l.amount, l.amount_tax), 0) + moneyOf(order, b.shipping.amount, b.shipping.amount_tax);

  if (req.type === "full") {
    breakdown = lineBreakdown(
      left.lines.map((l) => ({ reference: l.reference, quantity: l.quantity })).filter((l) => l.quantity > 0),
      true,
    );
    money = left.remainingMoney;
    // A full reversal is only valid when nothing was reversed before; otherwise reverse the remainder.
    reversalParams = previous.length ? partialParams(breakdown) : { mode: "full", original_transaction: order.tax_transaction_id, reference };
  } else if (req.type === "partial") {
    breakdown = lineBreakdown(req.lines, req.shipping);
    money = sumMoney(breakdown);
    if (money > left.remainingMoney) money = left.remainingMoney;
    reversalParams = partialParams(breakdown);
  } else {
    money = Math.round(Number(req.amount));
    if (!Number.isInteger(money) || money <= 0) throw new InputError("Amount must be a positive number");
    if (money > left.remainingMoney) throw new InputError(`At most ${left.remainingMoney} can be refunded`);
    reversalParams = { mode: "partial", original_transaction: order.tax_transaction_id, reference, flat_amount: -money };
  }
  if (money <= 0) throw new InputError("Refund amount is zero");

  // 2) Refund the money at the PG.
  const pg = await pgRefund({ order, amount: money, reference, isFullRemaining: money === left.remainingMoney, isFirst: previous.length === 0 });

  // 3) Record the tax reversal.
  let reversalId: string | null = null;
  let detail: string | null = null;
  if (order.tax_transaction_id) {
    try {
      const rev = await stripeRequest(
        order.env,
        "POST",
        "/v1/tax/transactions/create_reversal",
        { ...reversalParams, metadata: { order_id: order.id, pg_refund_id: pg.refundId, refund_type: req.type } },
        { idempotencyKey: `rev-${reference}`, orderId },
      );
      reversalId = rev.id;
      if (!breakdown) {
        // Flat amount: read back how Stripe spread it over the lines.
        const revLines = await stripeRequest(order.env, "GET", `/v1/tax/transactions/${rev.id}/line_items`, { limit: 100 }, { orderId });
        breakdown = {
          lines: (revLines.data as any[]).map((l) => {
            const orig = txnLines.find((t) => t.id === l.reversal?.original_line_item);
            return { reference: orig?.reference ?? l.reference, quantity: 0, amount: -l.amount, amount_tax: -l.amount_tax };
          }),
          shipping: { amount: -(rev.shipping_cost?.amount ?? 0), amount_tax: -(rev.shipping_cost?.amount_tax ?? 0) },
        };
      }
    } catch (e) {
      detail = `Refunded at the PG, but the tax reversal failed: ${e instanceof StripeApiError ? e.message : String(e)}`;
    }
  } else {
    detail = "Refunded, but no tax transaction existed to reverse";
  }

  const b = breakdown ?? { lines: [], shipping: { amount: 0, amount_tax: 0 } };
  const taxReversed = b.lines.reduce((s, l) => s + l.amount_tax, 0) + b.shipping.amount_tax;
  db()
    .prepare("INSERT INTO refund(order_id, type, amount, tax_amount, pg_refund_id, tax_reversal_id, lines_json, created_at) VALUES(?,?,?,?,?,?,?,?)")
    .run(orderId, req.type, money, taxReversed, pg.refundId, reversalId, JSON.stringify(b), nowIso());

  const refundedTotal = previous.reduce((s, r) => s + r.amount, 0) + money;
  const status = refundedTotal >= order.total ? "refunded" : "partially_refunded";
  db().prepare("UPDATE orders SET status = ?, status_detail = ? WHERE id = ?").run(status, detail, orderId);
}
