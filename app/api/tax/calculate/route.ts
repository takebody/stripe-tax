import { handle, parseEnv } from "@/lib/http";
import { buildCalculationRequest, calculateTax } from "@/lib/tax";

export async function POST(req: Request) {
  return handle(async () => {
    const body = await req.json();
    const env = parseEnv(body.env);
    // `override` = user-edited request body from "Edit Request Body JSON".
    const request =
      body.override && typeof body.override === "object" ? body.override : buildCalculationRequest({ ...body.input, env });
    const { summary } = await calculateTax(env, request);
    return summary;
  });
}

/** Returns the request body that would be sent, without calling Stripe. */
export async function PUT(req: Request) {
  return handle(async () => {
    const body = await req.json();
    return buildCalculationRequest({ ...body.input, env: parseEnv(body.env) });
  });
}
