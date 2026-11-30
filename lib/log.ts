import "server-only";
import { db, nowIso } from "./db";

const SECRET_KEYS = /^(authorization|password|cvc|cvv|card\[cvc\]|number|card_number|cardnumber)$/i;

/** Recursively masks secrets and card numbers before persisting. */
export function mask(value: unknown): unknown {
  if (value == null) return value;
  if (typeof value === "string") {
    return value.replace(/\b(sk|rk)_(test|live)_[A-Za-z0-9]{6,}/g, "$1_$2_****").replace(/\b\d{12,19}\b/g, (m) => `${m.slice(0, 6)}******${m.slice(-4)}`);
  }
  if (Array.isArray(value)) return value.map(mask);
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEYS.test(k) && typeof v === "string") {
        out[k] = /^\d{12,19}$/.test(v) ? `${v.slice(0, 6)}******${v.slice(-4)}` : "****";
      } else if (k === "client_secret" && typeof v === "string") {
        out[k] = v.replace(/_secret_.*/, "_secret_****");
      } else {
        out[k] = mask(v);
      }
    }
    return out;
  }
  return value;
}

export function writeLog(entry: {
  orderId?: string | null;
  env?: string | null;
  service: string;
  method: string;
  url: string;
  status?: number | null;
  durationMs?: number;
  request?: unknown;
  response?: unknown;
}) {
  db()
    .prepare(
      "INSERT INTO api_log(order_id, env, service, method, url, status, duration_ms, request_json, response_json, created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
    )
    .run(
      entry.orderId ?? null,
      entry.env ?? null,
      entry.service,
      entry.method,
      entry.url,
      entry.status ?? null,
      entry.durationMs ?? null,
      entry.request === undefined ? null : JSON.stringify(mask(entry.request)),
      entry.response === undefined ? null : JSON.stringify(mask(entry.response)),
      nowIso(),
    );
}
