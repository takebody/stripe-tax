import { handle } from "@/lib/http";
import { orderDetail } from "@/lib/orders";
import { InputError } from "@/lib/tax";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return handle(() => {
    const d = orderDetail(id);
    if (!d) throw new InputError("Order not found");
    return d;
  });
}
