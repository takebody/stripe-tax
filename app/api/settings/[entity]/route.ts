import { handle } from "@/lib/http";
import { assignMissingCards, db, setSetting } from "@/lib/db";
import { normalizeCardNumber } from "@/lib/testcards";
import { InputError } from "@/lib/tax";

const str = (v: unknown, name: string) => {
  const s = String(v ?? "").trim();
  if (!s) throw new InputError(`${name} is required`);
  return s;
};

const pricesOf = (v: unknown) => {
  if (!v || typeof v !== "object") throw new InputError("prices must be an object {currency: amount}");
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
    const amt = Number(n);
    if (!Number.isInteger(amt) || amt < 0) throw new InputError(`Invalid price for ${k}`);
    out[k.toLowerCase()] = amt;
  }
  return JSON.stringify(out);
};

function upsert(entity: string, b: any) {
  const d = db();
  const id = b.id ? Number(b.id) : null;
  switch (entity) {
    case "presets": {
      const sf = b.ship_from;
      const shipFrom = sf
        ? JSON.stringify({ line1: str(sf.line1, "ship_from.line1"), line2: sf.line2 || undefined, city: str(sf.city, "ship_from.city"), state: sf.state || undefined, postal_code: str(sf.postal_code, "ship_from.postal_code"), country: str(sf.country, "ship_from.country").toUpperCase() })
        : null;
      const vals = [str(b.code, "code").toUpperCase(), str(b.name, "name"), str(b.currency, "currency").toLowerCase(), b.default_tax_behavior === "exclusive" ? "exclusive" : "inclusive", String(b.flag ?? ""), Number(b.sort ?? 0), shipFrom];
      if (id) d.prepare("UPDATE country_preset SET code=?, name=?, currency=?, default_tax_behavior=?, flag=?, sort=?, ship_from_json=? WHERE id=?").run(...vals, id);
      else d.prepare("INSERT INTO country_preset(code, name, currency, default_tax_behavior, flag, sort, ship_from_json) VALUES(?,?,?,?,?,?,?)").run(...vals);
      return;
    }
    case "customers": {
      const a = b.address ?? {};
      const address = JSON.stringify({ line1: str(a.line1, "address.line1"), line2: a.line2 || undefined, city: str(a.city, "address.city"), state: a.state || undefined, postal_code: str(a.postal_code, "address.postal_code"), country: str(a.country, "address.country").toUpperCase() });
      const cardOf = (c: any, label: string): string | null => {
        if (!c || !String(c.number ?? "").trim()) return null;
        const number = normalizeCardNumber(String(c.number));
        if (!/^\d{13,19}$/.test(number)) throw new InputError(`${label}.number must be 13–19 digits`);
        if (!/^\d{2}\/\d{2}$/.test(String(c.expiry ?? ""))) throw new InputError(`${label}.expiry must be MM/YY`);
        if (!/^\d{3,4}$/.test(String(c.cvc ?? ""))) throw new InputError(`${label}.cvc must be 3–4 digits`);
        return JSON.stringify({ number, expiry: String(c.expiry), cvc: String(c.cvc) });
      };
      const card = cardOf(b.card, "card");
      const wpCard = cardOf(b.worldpayCard, "worldpayCard");
      const vals = [Number(b.preset_id), str(b.user_no, "user_no"), str(b.name, "name"), str(b.email, "email"), address, card, wpCard];
      if (id) d.prepare("UPDATE customer SET preset_id=?, user_no=?, name=?, email=?, address_json=?, card_json=?, worldpay_card_json=? WHERE id=?").run(...vals, id);
      else d.prepare("INSERT INTO customer(preset_id, user_no, name, email, address_json, card_json, worldpay_card_json) VALUES(?,?,?,?,?,?,?)").run(...vals);
      // Empty card → give the customer the next unused test card (Stripe and Worldpay).
      assignMissingCards(d);
      return;
    }
    case "products": {
      const vals = [str(b.name, "name"), str(b.tax_code, "tax_code"), pricesOf(b.prices), Number(b.sort ?? 0)];
      if (id) d.prepare("UPDATE product SET name=?, tax_code=?, prices_json=?, sort=? WHERE id=?").run(...vals, id);
      else d.prepare("INSERT INTO product(name, tax_code, prices_json, sort) VALUES(?,?,?,?)").run(...vals);
      return;
    }
    case "deliveries": {
      const vals = [str(b.name, "name"), String(b.badge ?? ""), str(b.tax_code, "tax_code"), pricesOf(b.prices), Number(b.sort ?? 0)];
      if (id) d.prepare("UPDATE delivery_method SET name=?, badge=?, tax_code=?, prices_json=?, sort=? WHERE id=?").run(...vals, id);
      else d.prepare("INSERT INTO delivery_method(name, badge, tax_code, prices_json, sort) VALUES(?,?,?,?,?)").run(...vals);
      return;
    }
    case "mock": {
      const v = String(b.worldpay_mock_result);
      if (!["success", "refused", "timeout"].includes(v)) throw new InputError("Invalid mock result");
      setSetting("worldpay_mock_result", v);
      return;
    }
    default:
      throw new InputError(`Unknown entity ${entity}`);
  }
}

const TABLE: Record<string, string> = { presets: "country_preset", customers: "customer", products: "product", deliveries: "delivery_method" };

export async function POST(req: Request, ctx: { params: Promise<{ entity: string }> }) {
  const { entity } = await ctx.params;
  return handle(async () => {
    upsert(entity, await req.json());
    return { ok: true };
  });
}

export async function DELETE(req: Request, ctx: { params: Promise<{ entity: string }> }) {
  const { entity } = await ctx.params;
  return handle(() => {
    const table = TABLE[entity];
    if (!table) throw new InputError(`Unknown entity ${entity}`);
    const id = Number(new URL(req.url).searchParams.get("id"));
    db().prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
    return { ok: true };
  });
}
