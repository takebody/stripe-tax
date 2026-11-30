import { handle } from "@/lib/http";
import { refund } from "@/lib/orders";
import { InputError } from "@/lib/tax";
import type { RefundRequest } from "@/lib/types";

/**
 * Body:
 *  { type: "full" }                                              → refund everything left
 *  { type: "partial", lines: [{reference, quantity}], shipping } → refund items / shipping
 *  { type: "amount", amount }                                    → refund a flat amount (smallest unit)
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return handle(async () => {
    const b = await req.json().catch(() => ({}));
    let r: RefundRequest;
    if (!b.type || b.type === "full") r = { type: "full" };
    else if (b.type === "partial")
      r = {
        type: "partial",
        lines: Array.isArray(b.lines) ? b.lines.map((l: any) => ({ reference: String(l.reference), quantity: Number(l.quantity) || 0 })) : [],
        shipping: b.shipping === true,
      };
    else if (b.type === "amount") r = { type: "amount", amount: Number(b.amount) };
    else throw new InputError(`Unknown refund type ${b.type}`);
    return refund(id, r);
  });
}
