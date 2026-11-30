import "server-only";
import { writeLog } from "./log";
import type { Env } from "./types";

export function stripeKeys(env: Env) {
  const upper = env.toUpperCase();
  const secret = process.env[`STRIPE_SECRET_KEY_${upper}`] || process.env.STRIPE_SECRET_KEY || "";
  const publishable =
    process.env[`STRIPE_PUBLISHABLE_KEY_${upper}`] || process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || "";
  return { secret, publishable };
}

export function keyStatus(env: Env) {
  const { secret, publishable } = stripeKeys(env);
  const live = secret.startsWith("sk_live_") || secret.startsWith("rk_live_") || publishable.startsWith("pk_live_");
  return {
    secretSet: !!secret,
    publishableSet: !!publishable,
    live,
    usable: !!secret && !!publishable && !live,
  };
}

export class StripeApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public body: unknown,
  ) {
    super(message);
  }
}

/** Encodes a nested JSON object as Stripe-style form params (a[b][0][c]=v). */
export function encodeForm(obj: unknown, prefix = "", out: string[] = []): string[] {
  if (obj === undefined || obj === null) return out;
  if (Array.isArray(obj)) {
    obj.forEach((v, i) => encodeForm(v, `${prefix}[${i}]`, out));
  } else if (typeof obj === "object") {
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      encodeForm(v, prefix ? `${prefix}[${k}]` : k, out);
    }
  } else {
    out.push(`${encodeURIComponent(prefix)}=${encodeURIComponent(String(obj))}`);
  }
  return out;
}

export async function stripeRequest<T = any>(
  env: Env,
  method: "GET" | "POST" | "DELETE",
  path: string,
  params?: Record<string, unknown>,
  opts: { idempotencyKey?: string; orderId?: string | null } = {},
): Promise<T> {
  const { secret } = stripeKeys(env);
  const status = keyStatus(env);
  if (!secret) throw new StripeApiError(`Stripe secret key for "${env}" is not configured (.env.local)`, 500, null);
  if (status.live) throw new StripeApiError("Live keys are not allowed in this test app", 500, null);

  // STRIPE_API_BASE lets you point at a local stub for offline testing; defaults to the real API.
  let url = `${process.env.STRIPE_API_BASE || "https://api.stripe.com"}${path}`;
  const form = params ? encodeForm(params).join("&") : "";
  const headers: Record<string, string> = { Authorization: `Bearer ${secret}` };
  let body: string | undefined;
  if (method === "GET" || method === "DELETE") {
    if (form) url += (url.includes("?") ? "&" : "?") + form;
  } else {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = form;
  }
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;

  const started = Date.now();
  let res: Response;
  let json: any;
  try {
    res = await fetch(url, { method, headers, body, cache: "no-store" });
    json = await res.json();
  } catch (e) {
    writeLog({ orderId: opts.orderId, env, service: "stripe", method, url: path, status: 0, durationMs: Date.now() - started, request: params, response: { error: String(e) } });
    throw new StripeApiError(`Network error calling Stripe: ${String(e)}`, 502, null);
  }
  writeLog({
    orderId: opts.orderId,
    env,
    service: "stripe",
    method,
    url: path,
    status: res.status,
    durationMs: Date.now() - started,
    request: params ?? null,
    response: json,
  });
  if (!res.ok) {
    throw new StripeApiError(json?.error?.message ?? `Stripe error ${res.status}`, res.status, json);
  }
  return json as T;
}
