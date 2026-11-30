import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { writeLog } from "@/lib/log";
import { completeStripeOrder, getOrder } from "@/lib/orders";

/** Verifies a Stripe-Signature header (v1 scheme, 5 minute tolerance). */
function verify(payload: string, header: string, secret: string) {
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=") as [string, string]));
  const t = parts.t;
  const sigs = header.split(",").filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
  if (!t || !sigs.length) return false;
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
  const expected = crypto.createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex");
  return sigs.some((s) => s.length === expected.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expected)));
}

export async function POST(req: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: "STRIPE_WEBHOOK_SECRET not set" }, { status: 400 });
  const payload = await req.text();
  if (!verify(payload, req.headers.get("stripe-signature") ?? "", secret)) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }
  const event = JSON.parse(payload);
  const orderId: string | undefined = event.data?.object?.metadata?.order_id;
  writeLog({ orderId, service: "stripe-webhook", method: "EVENT", url: event.type, status: 200, request: { id: event.id, type: event.type }, response: null });

  if (event.type === "payment_intent.succeeded" && orderId && getOrder(orderId)) {
    try {
      await completeStripeOrder(orderId);
    } catch (e) {
      console.error("webhook complete failed", e);
    }
  }
  return NextResponse.json({ received: true });
}
