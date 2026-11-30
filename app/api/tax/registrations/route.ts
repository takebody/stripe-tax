import { handle, parseEnv } from "@/lib/http";
import { stripeRequest } from "@/lib/stripe";
import { InputError } from "@/lib/tax";

/**
 * Creates a Stripe Tax registration (sandbox only, starts now).
 * Body: { env, country, type, state?, extra? }  e.g. { country: "US", type: "state_sales_tax", state: "CA" }
 */
export async function POST(req: Request) {
  return handle(async () => {
    const b = await req.json();
    const env = parseEnv(b.env);
    const country = String(b.country ?? "").toUpperCase();
    const type = String(b.type ?? "");
    if (!/^[A-Z]{2}$/.test(country) || !type) throw new InputError("country (ISO-2) and type are required");
    const key = country.toLowerCase();
    const opts: Record<string, unknown> = { type, ...(b.state ? { state: String(b.state).toUpperCase() } : {}), ...(b.extra ?? {}) };
    const r = await stripeRequest(env, "POST", "/v1/tax/registrations", { country, active_from: "now", country_options: { [key]: opts } });
    return { id: r.id, country: r.country, status: r.status, options: r.country_options?.[key] ?? null };
  });
}

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return handle(async () => {
    const env = parseEnv(new URL(req.url).searchParams.get("env"));
    const [regs, settings] = await Promise.all([
      stripeRequest(env, "GET", "/v1/tax/registrations", { status: "all", limit: 100 }),
      stripeRequest(env, "GET", "/v1/tax/settings"),
    ]);
    return {
      registrations: (regs.data as any[]).map((r) => {
        const opt = r.country_options?.[String(r.country ?? "").toLowerCase()];
        return {
        id: r.id,
        country: r.country,
        state: opt?.state ?? null,
        status: r.status,
        type: opt?.type ?? null,
        active_from: r.active_from,
        expires_at: r.expires_at,
        };
      }),
      settings: {
        status: settings.status,
        head_office: settings.head_office?.address ?? null,
        defaults: settings.defaults,
        missing_fields: settings.status_details?.pending?.missing_fields ?? [],
      },
    };
  });
}
