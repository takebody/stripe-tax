import "server-only";
import { db } from "../db";
import { writeLog } from "../log";
import { InputError } from "../tax";
import type { Env, OrderRow } from "../types";
import type { CardInput, PgPaymentResult } from "./worldpayMock";
import type { PgRefundArgs } from "./gateway";

/**
 * Access Worldpay Payments API (Try environment) — M2 real sandbox adapter.
 * POST /api/payments with a plain card + auto settlement → 202 sentForSettlement,
 * then refunds through the `_actions` links returned on the payment.
 */
const BASE = () => process.env.WORLDPAY_BASE_URL || "https://try.access.worldpay.com";
const API_VERSION = "2024-06-01";

export function worldpayMode(): "mock" | "sandbox" {
  return process.env.WORLDPAY_MODE === "sandbox" ? "sandbox" : "mock";
}

export function worldpayConfig() {
  const username = process.env.WORLDPAY_USERNAME || "";
  const password = process.env.WORLDPAY_PASSWORD || "";
  const entity = process.env.WORLDPAY_ENTITY || "default";
  const base = BASE();
  return { username, password, entity, base, ready: !!username && !!password, liveUrl: /\/\/access\.worldpay\.com/.test(base) };
}

type Action = { href: string; method: string };
type WpData = { paymentId?: string; actions?: Record<string, Action>; outcome?: string };

async function wpRequest(env: Env, orderId: string, method: "POST" | "GET", url: string, body?: unknown) {
  const cfg = worldpayConfig();
  if (!cfg.ready) throw new InputError("Worldpay sandbox credentials are missing (WORLDPAY_USERNAME / WORLDPAY_PASSWORD in .env.local)");
  if (cfg.liveUrl) throw new InputError("Live Worldpay URL is not allowed in this test app");
  const full = url.startsWith("http") ? url : `${cfg.base}${url}`;
  if (!full.startsWith(cfg.base)) throw new InputError("Refusing to call a Worldpay link outside the configured base URL");
  const headers: Record<string, string> = {
    Authorization: "Basic " + Buffer.from(`${cfg.username}:${cfg.password}`).toString("base64"),
    "WP-Api-Version": API_VERSION,
    Accept: "application/json",
  };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const started = Date.now();
  let status = 0;
  let json: any = null;
  try {
    const res = await fetch(full, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store" });
    status = res.status;
    const text = await res.text();
    json = text ? JSON.parse(text) : null;
  } catch (e) {
    json = { error: String(e) };
  }
  writeLog({ orderId, env, service: "worldpay", method, url: full.replace(cfg.base, ""), status, durationMs: Date.now() - started, request: body ?? null, response: json });
  return { status, json };
}

const ok2xx = (s: number) => s >= 200 && s < 300;

export async function worldpaySandboxPay(args: {
  env: Env;
  orderId: string;
  amount: number;
  currency: string;
  card: CardInput;
  billing: { country: string; postal_code: string; city: string; line1: string; state?: string };
}): Promise<PgPaymentResult & { data?: WpData }> {
  const [mm, yy] = args.card.expiry.split("/").map((s) => Number(s.trim()));
  const body = {
    transactionReference: args.orderId,
    merchant: { entity: worldpayConfig().entity },
    instruction: {
      method: "card",
      paymentInstrument: {
        // Payments API (WP-Api-Version 2024-06-01) uses "plain"; "card/plain" is the older Card Payments API.
        type: "plain",
        cardHolderName: args.card.name,
        cardNumber: args.card.number.replace(/\D/g, ""),
        expiryDate: { month: mm, year: yy < 100 ? 2000 + yy : yy },
        cvc: args.card.cvc,
        billingAddress: {
          address1: args.billing.line1,
          city: args.billing.city,
          ...(args.billing.state ? { state: args.billing.state } : {}),
          postalCode: args.billing.postal_code,
          countryCode: args.billing.country,
        },
      },
      narrative: { line1: "Stripe TaxLens" },
      value: { currency: args.currency.toUpperCase(), amount: args.amount },
      settlement: { auto: true },
    },
    channel: "ecom",
  };
  const { status, json } = await wpRequest(args.env, args.orderId, "POST", "/api/payments", body);
  const outcome = json?.outcome as string | undefined;
  if (ok2xx(status) && (outcome === "sentForSettlement" || outcome === "authorized")) {
    const data: WpData = { paymentId: json.paymentId, actions: json._actions ?? {}, outcome };
    return { ok: true, paymentId: json.paymentId ?? json.transactionReference, raw: json, data };
  }
  const reason = outcome ? `${outcome}${json?.refusalDescription ? ` (${json.refusalDescription})` : ""}` : json?.message ?? json?.errorName ?? `HTTP ${status}`;
  return { ok: false, reason, raw: json };
}

function saveData(orderId: string, data: WpData) {
  db().prepare("UPDATE orders SET pg_data_json = ? WHERE id = ?").run(JSON.stringify(data), orderId);
}

export function storeWorldpayData(orderId: string, data: WpData | undefined) {
  if (data) saveData(orderId, data);
}

export async function worldpaySandboxRefund(a: PgRefundArgs): Promise<{ refundId: string }> {
  const { order } = a;
  const data = JSON.parse(order.pg_data_json ?? "{}") as WpData;
  const actions = data.actions ?? {};
  // Full refund only for the first refund of the whole amount; everything else is a partial refund.
  const useFull = a.isFirst && a.isFullRemaining && actions.refundPayment;
  const action = useFull ? actions.refundPayment : actions.partiallyRefundPayment;
  if (!action) throw new InputError(`Worldpay did not return a ${useFull ? "refund" : "partial refund"} link for this payment`);
  // Worldpay: "Reference can contain only alphanumeric characters and hyphens" (order ids have "_").
  const wpReference = a.reference.replace(/[^A-Za-z0-9-]/g, "-").slice(0, 64);
  const body = useFull ? undefined : { reference: wpReference, value: { amount: a.amount, currency: order.currency.toUpperCase() } };
  const { status, json } = await wpRequest(order.env, order.id, (action.method?.toUpperCase() as "POST") || "POST", action.href, body);
  if (!ok2xx(status)) throw new InputError(`Worldpay refund failed: ${json?.message ?? json?.errorName ?? `HTTP ${status}`}`);
  // Keep the latest links for the next refund.
  if (json?._actions) saveData(order.id, { ...data, actions: { ...actions, ...json._actions } });
  return { refundId: `${json?.outcome ?? "refund"}:${a.reference}` };
}

export type { OrderRow };
