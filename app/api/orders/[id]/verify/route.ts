import { handle } from "@/lib/http";
import { verifyOrder } from "@/lib/orders";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return handle(() => verifyOrder(id));
}
