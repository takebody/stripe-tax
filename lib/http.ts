import "server-only";
import { NextResponse } from "next/server";
import { StripeApiError } from "./stripe";
import { InputError } from "./tax";
import type { Env } from "./types";

export function parseEnv(v: unknown): Env {
  return v === "test" ? "test" : "sandbox";
}

export async function handle(fn: () => Promise<unknown> | unknown) {
  try {
    const data = await fn();
    return NextResponse.json(data ?? { ok: true });
  } catch (e) {
    if (e instanceof InputError) return NextResponse.json({ error: e.message }, { status: 400 });
    if (e instanceof StripeApiError) {
      const status = e.status >= 400 && e.status < 600 ? e.status : 502;
      return NextResponse.json({ error: e.message, stripe: (e.body as any)?.error ?? null }, { status });
    }
    console.error(e);
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
