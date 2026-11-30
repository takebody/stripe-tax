import { handle } from "@/lib/http";
import { recordTaxTransaction } from "@/lib/orders";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return handle(() => recordTaxTransaction(id));
}
