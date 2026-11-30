import { handle } from "@/lib/http";
import { completeStripeOrder } from "@/lib/orders";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return handle(() => completeStripeOrder(id));
}
