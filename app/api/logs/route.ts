import { handle } from "@/lib/http";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return handle(() => {
    const sp = new URL(req.url).searchParams;
    const where: string[] = [];
    const args: string[] = [];
    const orderId = sp.get("orderId");
    const service = sp.get("service");
    const env = sp.get("env");
    if (orderId) { where.push("order_id = ?"); args.push(orderId); }
    if (service) { where.push("service = ?"); args.push(service); }
    if (env) { where.push("(env = ? OR env IS NULL)"); args.push(env); }
    const limit = Math.max(1, Math.min(500, Number(sp.get("limit") ?? 200) || 200));
    const sql = `SELECT * FROM api_log ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY id DESC LIMIT ${limit}`;
    return db().prepare(sql).all(...args);
  });
}

export async function DELETE() {
  return handle(() => {
    db().exec("DELETE FROM api_log");
    return { ok: true };
  });
}
