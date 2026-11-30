import "server-only";
import { getSetting } from "../db";
import { writeLog } from "../log";
import type { Env, MockResult } from "../types";

export type CardInput = { number: string; expiry: string; cvc: string; name: string };

export type PgPaymentResult =
  | { ok: true; paymentId: string; raw: unknown }
  | { ok: false; reason: string; raw: unknown };

export type PgRefundResult = { ok: true; refundId: string; raw: unknown } | { ok: false; reason: string; raw: unknown };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

/**
 * Mock of the Access Worldpay (AWP) card payments API.
 * The request/response shapes mirror AWP's "card/plain" authorize + auto-settle flow closely
 * enough that the M2 real adapter can replace this behind the same interface.
 */
export async function worldpayMockPay(args: {
  env: Env;
  orderId: string;
  amount: number;
  currency: string;
  card: CardInput;
  billing: { country: string; postal_code: string; city: string; line1: string };
}): Promise<PgPaymentResult> {
  const result = getSetting("worldpay_mock_result", "success") as MockResult;
  const [mm, yy] = args.card.expiry.split("/").map((s) => s.trim());
  const request = {
    transactionReference: args.orderId,
    merchant: { entity: "default" },
    instruction: {
      method: "card",
      paymentInstrument: {
        type: "plain",
        cardHolderName: args.card.name,
        cardNumber: args.card.number.replace(/\s+/g, ""),
        expiryDate: { month: Number(mm), year: 2000 + Number(yy) },
        billingAddress: { address1: args.billing.line1, city: args.billing.city, postalCode: args.billing.postal_code, countryCode: args.billing.country },
        cvc: args.card.cvc,
      },
      narrative: { line1: "Stripe Tax Tester" },
      value: { currency: args.currency.toUpperCase(), amount: args.amount },
      settlement: { auto: true },
    },
  };
  const started = Date.now();
  await sleep(result === "timeout" ? 3000 : 400);

  let status: number;
  let response: Record<string, unknown>;
  if (result === "success") {
    status = 201;
    response = {
      outcome: "authorized",
      transactionReference: args.orderId,
      paymentId: `wp_mock_${rid()}`,
      schemeReference: "MCC" + Math.floor(Math.random() * 1e9),
      issuer: { authorizationCode: String(Math.floor(100000 + Math.random() * 899999)) },
      riskFactors: [],
      paymentInstrument: { type: "card/plain+masked", cardBin: request.instruction.paymentInstrument.cardNumber.slice(0, 6), lastFour: request.instruction.paymentInstrument.cardNumber.slice(-4) },
      _mock: true,
    };
  } else if (result === "refused") {
    status = 201;
    response = { outcome: "refused", refusalCode: "5", refusalDescription: "REFUSED", transactionReference: args.orderId, _mock: true };
  } else {
    status = 504;
    response = { errorName: "gatewayTimeout", message: "Mock timeout from Worldpay", _mock: true };
  }
  writeLog({ orderId: args.orderId, env: args.env, service: "worldpay", method: "POST", url: "mock://try.access.worldpay.com/api/payments", status, durationMs: Date.now() - started, request, response });

  if (status === 201 && response.outcome === "authorized") return { ok: true, paymentId: String(response.paymentId), raw: response };
  return { ok: false, reason: String(response.refusalDescription ?? response.message ?? "failed"), raw: response };
}

export async function worldpayMockRefund(args: { env: Env; orderId: string; paymentId: string; amount: number; currency: string; reference: string; partial?: boolean }): Promise<PgRefundResult> {
  const started = Date.now();
  await sleep(300);
  const request = args.partial ? { reference: args.reference, value: { amount: args.amount, currency: args.currency.toUpperCase() } } : null;
  const response = { outcome: args.partial ? "sentForPartialRefund" : "sentForRefund", paymentId: args.paymentId, refundId: `wp_mock_rf_${rid()}`, _mock: true };
  const path = args.partial ? "partialRefunds" : "refunds";
  writeLog({ orderId: args.orderId, env: args.env, service: "worldpay", method: "POST", url: `mock://try.access.worldpay.com/api/payments/${args.paymentId}/${path}`, status: 202, durationMs: Date.now() - started, request, response });
  return { ok: true, refundId: response.refundId, raw: response };
}
