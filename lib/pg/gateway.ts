import "server-only";
import { stripeRequest } from "../stripe";
import { InputError } from "../tax";
import type { OrderRow } from "../types";
import { worldpayMockRefund } from "./worldpayMock";
import { worldpayMode, worldpaySandboxRefund } from "./worldpay";

export type PgRefundArgs = {
  order: OrderRow;
  /** Money to refund, smallest unit. */
  amount: number;
  reference: string;
  /** True when this refund returns everything that is left. */
  isFullRemaining: boolean;
  /** True when no refund was made before. */
  isFirst: boolean;
};

export async function pgRefund(a: PgRefundArgs): Promise<{ refundId: string }> {
  const { order } = a;
  if (order.mode === "stripe") {
    const rf = await stripeRequest(
      order.env,
      "POST",
      "/v1/refunds",
      { payment_intent: order.pg_payment_id, amount: a.amount, metadata: { order_id: order.id, reference: a.reference } },
      { idempotencyKey: `rf-${a.reference}`, orderId: order.id },
    );
    return { refundId: rf.id };
  }

  // Worldpay: the order remembers whether it was paid against the mock or the real sandbox.
  if (order.pg_mock) {
    const rf = await worldpayMockRefund({
      env: order.env,
      orderId: order.id,
      paymentId: order.pg_payment_id!,
      amount: a.amount,
      currency: order.currency,
      reference: a.reference,
      partial: !(a.isFirst && a.isFullRemaining),
    });
    if (!rf.ok) throw new InputError(`Worldpay refund failed: ${rf.reason}`);
    return { refundId: rf.refundId };
  }
  if (worldpayMode() !== "sandbox") throw new InputError("This order was paid on the Worldpay sandbox; set WORLDPAY_MODE=sandbox to refund it");
  return worldpaySandboxRefund(a);
}
