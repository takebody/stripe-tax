import { handle } from "@/lib/http";
import { listCustomers, listDeliveries, listPresets, listProducts } from "@/lib/catalog";
import { db, getSetting } from "@/lib/db";
import { keyStatus, stripeKeys } from "@/lib/stripe";
import type { Env } from "@/lib/types";
import { worldpayConfig, worldpayMode } from "@/lib/pg/worldpay";

export const dynamic = "force-dynamic";

export async function GET() {
  return handle(() => {
    const counts = db().prepare("SELECT env, COUNT(*) AS c FROM orders GROUP BY env").all() as unknown as { env: string; c: number }[];
    const envInfo = (env: Env) => {
      const s = keyStatus(env);
      return { ...s, publishableKey: s.live ? "" : stripeKeys(env).publishable, orders: counts.find((c) => c.env === env)?.c ?? 0 };
    };
    return {
      presets: listPresets(),
      customers: listCustomers(),
      products: listProducts(),
      deliveries: listDeliveries(),
      envs: { test: envInfo("test"), sandbox: envInfo("sandbox") },
      worldpay: { mode: worldpayMode(), mockResult: getSetting("worldpay_mock_result", "success"), sandboxReady: worldpayConfig().ready },
      webhookSecretSet: !!process.env.STRIPE_WEBHOOK_SECRET,
    };
  });
}
