import { handle, parseEnv } from "@/lib/http";
import { createOrder, listOrders } from "@/lib/orders";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return handle(() => {
    const env = new URL(req.url).searchParams.get("env");
    return listOrders(env ?? undefined);
  });
}

export async function POST(req: Request) {
  return handle(async () => {
    const b = await req.json();
    return createOrder({
      env: parseEnv(b.env),
      mode: b.mode === "worldpay" ? "worldpay" : "stripe",
      presetId: Number(b.presetId),
      customerId: Number(b.customerId),
      calculationId: String(b.calculationId ?? ""),
      card: b.card,
      useTestCard: b.useTestCard === true,
    });
  });
}
