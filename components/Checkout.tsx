"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { loadStripe, type Stripe, type StripeElements } from "@stripe/stripe-js";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { api, DASHBOARD, fmtMoney } from "@/lib/format";
import type { CalculationSummary, Customer, OrderRow, TaxBehavior, TaxBreakdownRow } from "@/lib/types";
import { findTestCard, findWorldpayCard, normalizeCardNumber } from "@/lib/testcards";
import { useApp } from "./context";
import { Badge, Button, Card, CopyText, cx, Field, inputCls, Json, Modal, Notice, Spinner, StatusBadge } from "./ui";

const stripeCache = new Map<string, Promise<Stripe | null>>();
function getStripe(pk: string) {
  if (!stripeCache.has(pk)) stripeCache.set(pk, loadStripe(pk));
  return stripeCache.get(pk)!;
}

type StripeRef = { stripe: Stripe | null; elements: StripeElements | null };

function StripeHooks({ refObj }: { refObj: React.MutableRefObject<StripeRef> }) {
  const stripe = useStripe();
  const elements = useElements();
  refObj.current = { stripe, elements };
  return null;
}

export function describeRate(b: TaxBreakdownRow) {
  const d = b.tax_rate_details;
  if (!d) return b.taxability_reason;
  const where = [d.country, d.state].filter(Boolean).join("-");
  return `${where} ${(d.display_name || d.tax_type || "tax").toUpperCase()} ${d.percentage_decimal}%`;
}

const REASON_HINT: Record<string, string> = {
  not_collecting: "Not registered here — Stripe Tax collects no tax. Add a registration under Tax → Locations.",
  not_subject_to_tax: "Not subject to tax in this jurisdiction.",
  product_exempt: "Product is exempt (check tax code).",
  zero_rated: "Zero-rated.",
  reverse_charge: "Reverse charge applies.",
  customer_exempt: "Customer is exempt.",
};

type Result = { order: OrderRow; calc: CalculationSummary; error?: string };

export default function Checkout() {
  const { boot, env, mode, preset, currency } = useApp();
  const envInfo = boot.envs[env];
  const customers = useMemo(() => boot.customers.filter((c) => c.preset_id === preset?.id), [boot.customers, preset?.id]);
  const [custIdx, setCustIdx] = useState(0);
  const customer = customers[custIdx];

  const firstProduct = boot.products.find((p) => p.prices[currency] !== undefined);
  const [cart, setCart] = useState<Record<number, number>>(firstProduct ? { [firstProduct.id]: 1 } : {});
  const [deliveryId, setDeliveryId] = useState<number>(boot.deliveries[0]?.id ?? 0);
  const [taxBehavior, setTaxBehavior] = useState<TaxBehavior>(preset?.default_tax_behavior ?? "inclusive");
  const [payTab, setPayTab] = useState<"direct" | "saved">("direct");
  const [saveMode, setSaveMode] = useState<"save" | "none" | "user">("none");
  const [card, setCard] = useState(() => cardFor(customer));
  // Stripe: "auto" pays server-side with the customer's test card token; "manual" uses the Payment Element.
  const [cardEntry, setCardEntry] = useState<"auto" | "manual">("auto");
  const testCard = customer?.card ? findTestCard(customer.card.number) : undefined;
  const stripeAuto = mode === "stripe" && cardEntry === "auto" && !!testCard;

  // Re-fill card details whenever the customer changes.
  useEffect(() => {
    setCard(cardFor(customer));
  }, [customer?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const [calc, setCalc] = useState<CalculationSummary | null>(null);
  const [calcErr, setCalcErr] = useState<string | null>(null);
  const [calcLoading, setCalcLoading] = useState(false);
  const [override, setOverride] = useState<Record<string, unknown> | null>(null);
  const [jsonOpen, setJsonOpen] = useState(false);

  const [peError, setPeError] = useState<string | null>(null);
  const [placing, setPlacing] = useState(false);
  const [placeErr, setPlaceErr] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const stripeRef = useRef<StripeRef>({ stripe: null, elements: null });

  const items = Object.entries(cart)
    .filter(([, q]) => q > 0)
    .map(([id, qty]) => ({ productId: Number(id), qty }));
  const input = preset && customer ? { presetId: preset.id, customerId: customer.id, items, deliveryId, taxBehavior, currency } : null;
  const inputKey = JSON.stringify(input);

  // Recalculate whenever the selection changes (debounced).
  const seq = useRef(0);
  useEffect(() => {
    if (!input || !envInfo.usable) return;
    if (!items.length) {
      setCalc(null);
      setCalcErr("Cart is empty");
      return;
    }
    setOverride(null);
    const my = ++seq.current;
    setCalcLoading(true);
    const t = setTimeout(async () => {
      try {
        const s = await api<CalculationSummary>("/api/tax/calculate", { method: "POST", json: { env, input } });
        if (my === seq.current) {
          setCalc(s);
          setCalcErr(null);
        }
      } catch (e) {
        if (my === seq.current) {
          setCalc(null);
          setCalcErr((e as Error).message);
        }
      } finally {
        if (my === seq.current) setCalcLoading(false);
      }
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inputKey, env, envInfo.usable]);

  async function calcWithOverride(body: Record<string, unknown>) {
    const my = ++seq.current;
    setCalcLoading(true);
    try {
      const s = await api<CalculationSummary>("/api/tax/calculate", { method: "POST", json: { env, override: body } });
      if (my === seq.current) {
        setOverride(body);
        setCalc(s);
        setCalcErr(null);
      }
    } catch (e) {
      if (my === seq.current) setCalcErr((e as Error).message);
      throw e;
    } finally {
      if (my === seq.current) setCalcLoading(false);
    }
  }

  // Handle a return from a 3DS redirect (rare with redirect: "if_required").
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const orderId = sp.get("order");
    if (orderId && sp.get("payment_intent")) {
      window.history.replaceState(null, "", "/");
      api<OrderRow>(`/api/orders/${orderId}/complete`, { method: "POST" }).then((order) => {
        const c = order.calculation_json ? JSON.parse(order.calculation_json) : null;
        setResult({ order, calc: c ? summaryFromRaw(c) : (null as never) });
      });
    }
  }, []);

  const setQty = (id: number, qty: number) => setCart((c) => ({ ...c, [id]: Math.max(0, Math.min(99, qty)) }));

  const total = calc?.amount_total ?? 0;
  const canPlace = !!calc && !calcLoading && !placing && envInfo.usable && items.length > 0 && total > 0;

  async function placeOrder() {
    if (!calc || !input) return;
    setPlacing(true);
    setPlaceErr(null);
    try {
      if (stripeAuto) {
        const created = await api<{ orderId: string; order: OrderRow }>("/api/orders", {
          method: "POST",
          json: { env, mode, presetId: input.presetId, customerId: input.customerId, calculationId: calc.id, useTestCard: true },
        });
        setResult({ order: created.order, calc });
      } else if (mode === "stripe") {
        const { stripe, elements } = stripeRef.current;
        if (!stripe || !elements) throw new Error("Stripe.js is not ready");
        const sub = await elements.submit();
        if (sub.error) throw new Error(sub.error.message);
        const created = await api<{ orderId: string; clientSecret: string }>("/api/orders", {
          method: "POST",
          json: { env, mode, presetId: input.presetId, customerId: input.customerId, calculationId: calc.id },
        });
        const conf = await stripe.confirmPayment({
          elements,
          clientSecret: created.clientSecret,
          confirmParams: { return_url: `${window.location.origin}/?order=${created.orderId}` },
          redirect: "if_required",
        });
        const order = await api<OrderRow>(`/api/orders/${created.orderId}/complete`, { method: "POST" });
        setResult({ order, calc, error: conf.error?.message });
      } else {
        const created = await api<{ orderId: string; order: OrderRow }>("/api/orders", {
          method: "POST",
          json: { env, mode, presetId: input.presetId, customerId: input.customerId, calculationId: calc.id, card },
        });
        setResult({ order: created.order, calc });
      }
    } catch (e) {
      setPlaceErr((e as Error).message);
    } finally {
      setPlacing(false);
    }
  }

  function resetForm() {
    setCart(firstProduct ? { [firstProduct.id]: 1 } : {});
    setDeliveryId(boot.deliveries[0]?.id ?? 0);
    setTaxBehavior(preset?.default_tax_behavior ?? "inclusive");
    setResult(null);
    setPlaceErr(null);
    setOverride(null);
  }

  if (!preset) return <Notice>No country presets. Add one in Settings.</Notice>;

  const body = (
    <div className="rounded-3xl border border-line bg-white p-6">
      <div className="mb-5 flex items-start justify-between border-b border-line pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent-soft text-[20px]">🛒</div>
          <div>
            <h1 className="text-[20px] font-bold">Checkout</h1>
            <div className="label-caps">
              Review customer details and selected items to proceed with payment · {mode === "stripe" ? "Stripe PG + Stripe Tax" : `Worldpay (${boot.worldpay.mode}) + Stripe Tax`}
            </div>
          </div>
        </div>
        <Button size="sm" onClick={resetForm}>
          ↺ Reset form
        </Button>
      </div>

      {result ? (
        <ResultPanel result={result} onNew={resetForm} />
      ) : (
        <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
          <div className="flex flex-col gap-5">
            {/* Customer */}
            <Card title="Customer">
              {customers.length === 0 ? (
                <Notice>No customers for {preset.code}. Add one in Settings.</Notice>
              ) : (
                <>
                  <div className="mb-3 flex items-center gap-2">
                    <Button size="sm" variant="ghost" disabled={custIdx === 0} onClick={() => setCustIdx((i) => i - 1)}>
                      ‹
                    </Button>
                    <div className="flex flex-1 flex-wrap justify-center gap-2">
                      {customers.map((c, i) => (
                        <button
                          key={c.id}
                          onClick={() => setCustIdx(i)}
                          className={cx("rounded-lg px-3 py-1.5 text-[11px] font-bold uppercase", i === custIdx ? "bg-accent text-white" : "bg-canvas text-muted hover:text-ink")}
                        >
                          👤 {c.name}
                        </button>
                      ))}
                    </div>
                    <Button size="sm" variant="ghost" disabled={custIdx >= customers.length - 1} onClick={() => setCustIdx((i) => i + 1)}>
                      ›
                    </Button>
                  </div>
                  {customer && (
                    <dl className="grid grid-cols-[90px_1fr] gap-y-1.5 rounded-xl bg-canvas p-3 text-[11px]">
                      <dt className="label-caps">User No</dt>
                      <dd className="text-right font-semibold">{customer.user_no}</dd>
                      <dt className="label-caps">Name</dt>
                      <dd className="text-right font-semibold">{customer.name}</dd>
                      <dt className="label-caps">Email</dt>
                      <dd className="text-right">{customer.email}</dd>
                      <dt className="label-caps">Ship to</dt>
                      <dd className="text-right">
                        {[customer.address.line1, customer.address.city, customer.address.state, customer.address.postal_code].filter(Boolean).join(", ")}{" "}
                        <Badge tone="purple">{customer.address.country}</Badge>
                      </dd>
                      <dt className="label-caps">Test card</dt>
                      <dd className="text-right">
                        {(() => {
                          // Show the card for the selected PG (each PG needs its own test numbers).
                          const c = mode === "worldpay" ? customer.worldpayCard : customer.card;
                          const label = mode === "worldpay" ? (c ? findWorldpayCard(c.number)?.label : undefined) : c ? findTestCard(c.number)?.label : undefined;
                          return c ? (
                            <>
                              <span className="font-mono">•••• {c.number.slice(-4)}</span> <span className="text-muted">{label ?? "custom"}</span>{" "}
                              <Badge tone={mode === "worldpay" ? "blue" : "purple"}>{mode === "worldpay" ? "WORLDPAY" : "STRIPE"}</Badge>
                            </>
                          ) : (
                            <span className="text-muted">none</span>
                          );
                        })()}
                      </dd>
                      <dt className="label-caps">Ships from</dt>
                      <dd className="text-right">
                        {preset.ship_from ? (
                          <>
                            {[preset.ship_from.city, preset.ship_from.state].filter(Boolean).join(", ")} <Badge tone="blue">{preset.ship_from.country} warehouse</Badge>
                          </>
                        ) : (
                          <span className="text-muted">Stripe head office</span>
                        )}
                      </dd>
                    </dl>
                  )}
                </>
              )}
            </Card>

            {/* Items */}
            <Card title="Items" right={<span className="label-caps">{currency.toUpperCase()}</span>}>
              <div className="scroll-thin flex max-h-56 flex-col gap-2 overflow-y-auto pr-1">
                {boot.products.map((p) => {
                  const price = p.prices[currency];
                  return (
                    <div key={p.id} className="flex items-center justify-between rounded-xl border border-line px-3 py-2.5">
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-7 w-7 items-center justify-center rounded-md bg-canvas text-[12px]">▦</span>
                        <div>
                          <div className="text-[12px] font-medium">{p.name}</div>
                          <div className="font-mono text-[10px] text-muted">{p.tax_code}</div>
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-semibold">{price === undefined ? <span className="text-muted">no {currency.toUpperCase()} price</span> : fmtMoney(price, currency)}</span>
                        <button
                          disabled={price === undefined}
                          onClick={() => setQty(p.id, (cart[p.id] ?? 0) + 1)}
                          className="flex h-6 w-6 items-center justify-center rounded-full bg-canvas text-muted hover:bg-accent hover:text-white disabled:opacity-30"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>

            {/* Delivery */}
            <Card title="Delivery Method">
              <div className="flex flex-col gap-2">
                {boot.deliveries.map((d) => (
                  <label
                    key={d.id}
                    className={cx("flex cursor-pointer items-center justify-between rounded-xl border px-3 py-2.5", deliveryId === d.id ? "border-brand ring-1 ring-brand" : "border-line")}
                  >
                    <span className="flex items-center gap-2.5">
                      <input type="radio" className="accent-[#e4002b]" checked={deliveryId === d.id} onChange={() => setDeliveryId(d.id)} />
                      <span className="text-[12px]">{d.name}</span>
                      {d.badge && <Badge>{d.badge}</Badge>}
                    </span>
                    <span className="font-semibold">{fmtMoney(d.prices[currency] ?? 0, currency)}</span>
                  </label>
                ))}
              </div>
            </Card>

            {/* Payment */}
            <Card
              title="Payment Method"
              right={
                <div className="flex gap-1 rounded-lg bg-canvas p-0.5">
                  <button onClick={() => setPayTab("direct")} className={cx("rounded-md px-2.5 py-1 text-[11px] font-semibold", payTab === "direct" ? "bg-white shadow-sm" : "text-muted")}>
                    Direct Pay
                  </button>
                  <button onClick={() => setPayTab("saved")} className={cx("rounded-md px-2.5 py-1 text-[11px] font-semibold", payTab === "saved" ? "bg-white shadow-sm" : "text-muted")}>
                    Saved Methods <Badge>0</Badge>
                  </button>
                </div>
              }
            >
              {payTab === "saved" ? (
                <Notice tone="blue">Saved payment methods are not part of M1.</Notice>
              ) : (
                <div className="flex flex-col gap-2">
                  <div className="rounded-xl border border-brand p-3 ring-1 ring-brand">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2.5">
                        <input type="radio" checked readOnly className="accent-[#e4002b]" />
                        <span>
                          <div className="text-[12px] font-medium">Credit / Debit Card</div>
                          <div className="label-caps !text-[9px]">
                            {mode === "stripe" ? "STRIPE" : "WORLDPAY_AWP"}
                            {mode === "worldpay" && boot.worldpay.mode === "mock" && <Badge tone="amber">MOCK · {boot.worldpay.mockResult}</Badge>}
                          </div>
                        </span>
                      </span>
                      <span className="flex gap-1 text-[9px] font-black">
                        <span className="rounded bg-[#1a1f71] px-1.5 py-0.5 text-white">VISA</span>
                        <span className="rounded bg-[#eb001b] px-1.5 py-0.5 text-white">MC</span>
                        <span className="rounded bg-[#2e77bb] px-1.5 py-0.5 text-white">AMEX</span>
                      </span>
                    </div>
                    <div className="mt-3 border-t border-line pt-3">
                      {mode === "stripe" ? (
                        envInfo.usable ? (
                          <>
                            <div className="mb-3 flex gap-1 rounded-lg bg-canvas p-0.5">
                              <button
                                onClick={() => setCardEntry("auto")}
                                disabled={!testCard}
                                className={cx("flex-1 rounded-md py-1 text-[11px] font-semibold disabled:opacity-40", stripeAuto ? "bg-white text-accent shadow-sm" : "text-muted")}
                              >
                                Customer test card (auto)
                              </button>
                              <button
                                onClick={() => setCardEntry("manual")}
                                className={cx("flex-1 rounded-md py-1 text-[11px] font-semibold", !stripeAuto ? "bg-white text-accent shadow-sm" : "text-muted")}
                              >
                                Enter card manually
                              </button>
                            </div>
                            {stripeAuto && testCard && customer?.card ? (
                              <div className="rounded-lg border border-line bg-canvas px-3 py-2.5 text-[12px]">
                                <div className="flex items-center justify-between">
                                  <span className="font-semibold">{testCard.label}</span>
                                  <span className="font-mono">{formatCard(customer.card.number)}</span>
                                </div>
                                <div className="mt-1 flex justify-between text-[11px] text-muted">
                                  <span>
                                    Exp {customer.card.expiry} · CVC {customer.card.cvc} · Country {customer.address.country}
                                  </span>
                                  <span className="font-mono">{testCard.pm}</span>
                                </div>
                                <div className="mt-1.5 text-[10.5px] text-muted">
                                  Stripe&apos;s card form can&apos;t be filled by the page, so the server pays with this card&apos;s Stripe test token.
                                </div>
                              </div>
                            ) : (
                              <>
                                {!testCard && customer?.card && (
                                  <Notice>
                                    {formatCard(customer.card.number)} is not a known Stripe test card, so it can&apos;t be used automatically.
                                  </Notice>
                                )}
                                <PaymentElement
                                  key={customer?.id}
                                  // Card only: Link adds its own "bank" / "Klarna" tabs (USD) even with allowedPaymentMethodTypes=["card"].
                                  options={{
                                    layout: "tabs",
                                    wallets: { link: "never", applePay: "never", googlePay: "never" },
                                    // Card number / expiry / CVC can't be prefilled (PCI); billing details can.
                                    defaultValues: customer
                                      ? { billingDetails: { name: customer.name, email: customer.email, address: { country: customer.address.country, postal_code: customer.address.postal_code } } }
                                      : undefined,
                                  }}
                                  onLoadError={(e) => setPeError(e.error?.message ?? "Failed to load")}
                                />
                                {peError && <Notice tone="red">Stripe card form failed to load: {peError} (check the publishable key)</Notice>}
                              </>
                            )}
                          </>
                        ) : (
                          <Notice>Configure Stripe keys to load the card form.</Notice>
                        )
                      ) : (
                        <div className="grid grid-cols-2 gap-2">
                          <Field label="Card number" className="col-span-2">
                            <input className={inputCls} value={card.number} onChange={(e) => setCard({ ...card, number: e.target.value })} />
                          </Field>
                          <Field label="Expiry (MM/YY)">
                            <input className={inputCls} value={card.expiry} onChange={(e) => setCard({ ...card, expiry: e.target.value })} />
                          </Field>
                          <Field label="CVC">
                            <input className={inputCls} value={card.cvc} onChange={(e) => setCard({ ...card, cvc: e.target.value })} />
                          </Field>
                          <Field label="Cardholder name">
                            <input className={inputCls} value={card.name} onChange={(e) => setCard({ ...card, name: e.target.value })} />
                          </Field>
                          <Field label="Billing country">
                            <input className={cx(inputCls, "bg-canvas")} value={customer?.address.country ?? ""} readOnly title="From the customer's address" />
                          </Field>
                        </div>
                      )}
                      <div className="mt-3">
                        <div className="label-caps mb-1.5">Save payment method</div>
                        <div className="flex gap-1.5">
                          {(["save", "none", "user"] as const).map((s) => (
                            <button
                              key={s}
                              onClick={() => setSaveMode(s)}
                              disabled={s !== "none"}
                              title={s !== "none" ? "Not part of M1" : undefined}
                              className={cx("rounded-md border px-2.5 py-1 text-[11px] font-semibold disabled:opacity-40", saveMode === s ? "border-accent bg-accent text-white" : "border-line bg-white")}
                            >
                              {{ save: "Save", none: "Do not save", user: "User select" }[s]}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </Card>
          </div>

          {/* Order summary */}
          <div className="lg:sticky lg:top-[168px] lg:self-start">
            <Card title="Order Summary">
              <div className="flex flex-col gap-2">
                {items.length === 0 && <div className="py-4 text-center text-muted">No items</div>}
                {items.map(({ productId, qty }) => {
                  const p = boot.products.find((x) => x.id === productId);
                  if (!p) return null;
                  const line = calc?.lines.find((l) => l.reference === `P${p.id}`);
                  return (
                    <div key={productId} className="rounded-xl border border-line px-3 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate text-[11px] font-semibold">{p.name}</div>
                          <div className="text-[10px] text-muted">
                            Qty: {qty} × {fmtMoney(p.prices[currency], currency)}
                          </div>
                        </div>
                        <div className="flex items-center gap-1">
                          <div className="flex items-center rounded-md border border-line">
                            <button className="px-1.5 text-muted" onClick={() => setQty(productId, qty - 1)}>
                              −
                            </button>
                            <span className="w-5 text-center text-[11px]">{qty}</span>
                            <button className="px-1.5 text-muted" onClick={() => setQty(productId, qty + 1)}>
                              +
                            </button>
                          </div>
                          <button className="px-1 text-muted hover:text-brand" onClick={() => setQty(productId, 0)}>
                            ✕
                          </button>
                        </div>
                      </div>
                      {line && (
                        <div className="mt-1 flex justify-between text-[10px] text-muted">
                          <span>line tax</span>
                          <span>{fmtMoney(line.amount_tax, currency)}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="mt-4 flex items-center justify-between rounded-lg bg-canvas p-1">
                {(["inclusive", "exclusive"] as TaxBehavior[]).map((b) => (
                  <button
                    key={b}
                    onClick={() => setTaxBehavior(b)}
                    className={cx("flex-1 rounded-md py-1 text-[11px] font-semibold", taxBehavior === b ? "bg-white text-accent shadow-sm" : "text-muted")}
                  >
                    {b === "inclusive" ? "Tax Included" : "Tax Excluded"}
                  </button>
                ))}
              </div>

              <dl className="mt-4 flex flex-col gap-1.5 border-t border-line pt-3 text-[12px]">
                <Row label={`Subtotal ${taxBehavior === "inclusive" ? "(Tax Included)" : "(Tax Excluded)"}`} value={fmtMoney(calc?.subtotal ?? sumCart(items, boot.products, currency), currency)} />
                <Row label="Shipping Fee" value={calc ? (calc.shipping === 0 ? "Free" : fmtMoney(calc.shipping, currency)) : "—"} />
                <Row
                  label={taxBehavior === "inclusive" ? "Tax (included)" : "Tax"}
                  value={calcLoading ? <Spinner className="text-accent" /> : calc ? fmtMoney(calc.tax_amount_exclusive + calc.tax_amount_inclusive, currency) : "—"}
                  strong
                />
                {calc?.tax_breakdown.map((b, i) => (
                  <div key={i} className="flex justify-between pl-3 text-[10.5px] text-muted">
                    <span>
                      └ {describeRate(b)}
                      {b.taxability_reason !== "standard_rated" && <span className="ml-1 text-amber-700">({b.taxability_reason})</span>}
                    </span>
                    <span>{fmtMoney(b.amount, currency)}</span>
                  </div>
                ))}
                <Row label="Service Fee" value={fmtMoney(0, currency)} />
              </dl>

              <div className="mt-3 flex items-end justify-between border-t border-line pt-3">
                <span className="text-[13px] font-bold">Order Total</span>
                <span className="text-[22px] font-extrabold">{calc ? fmtMoney(calc.amount_total, currency) : "—"}</span>
              </div>

              {/* Only warn when nothing was taxed; an exempt shipping line next to taxed goods is normal. */}
              {calc && calc.tax_amount_exclusive + calc.tax_amount_inclusive === 0 && calc.tax_breakdown
                .filter((b) => REASON_HINT[b.taxability_reason])
                .slice(0, 1)
                .map((b) => {
                  const shipTo = customer?.address.country;
                  const where = b.tax_rate_details?.country;
                  // Destination not registered: Stripe falls back to the origin jurisdiction (e.g. US-AZ) and treats it as an export.
                  const exportFallback = !!shipTo && !!where && where !== shipTo;
                  return (
                    <div key="hint" className="mt-2">
                      <Notice>
                        {exportFallback
                          ? `${shipTo} is not registered in Stripe Tax, so this is treated as an export from ${[where, b.tax_rate_details?.state].filter(Boolean).join("-")} and no tax is collected. Register ${shipTo} under Tax → Locations${preset.ship_from ? "" : ", and set a local warehouse for this preset in Settings"}.`
                          : REASON_HINT[b.taxability_reason]}
                      </Notice>
                    </div>
                  );
                })}
              {calcErr && (
                <div className="mt-2">
                  <Notice tone="red">Tax calculation failed: {calcErr}</Notice>
                </div>
              )}
              {override && (
                <div className="mt-2">
                  <Notice tone="blue">Using a custom request body. Change any selection to go back to the generated request.</Notice>
                </div>
              )}
              {placeErr && (
                <div className="mt-2">
                  <Notice tone="red">{placeErr}</Notice>
                </div>
              )}

              <Button variant="brand" className="mt-3 h-11 w-full text-[13px]" disabled={!canPlace} onClick={placeOrder}>
                {placing ? <Spinner /> : "🔒"} Place order
              </Button>
              <Button className="mt-2 w-full" onClick={() => setJsonOpen(true)} disabled={!input || !envInfo.usable}>
                ✎ Edit Request Body JSON
              </Button>
              <label className="mt-2 flex items-center gap-2 rounded-lg bg-canvas px-2.5 py-2 text-[11px] text-muted" title="Manual capture is out of scope for M1">
                <input type="checkbox" checked readOnly disabled /> Auto Capture
              </label>
              {calc && (
                <div className="mt-2 text-[10px] text-muted">
                  Calculation <CopyText text={calc.id} />
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {jsonOpen && input && (
        <RequestJsonModal
          initial={override ?? calc?.request ?? null}
          load={() => api("/api/tax/calculate", { method: "PUT", json: { env, input } })}
          onApply={calcWithOverride}
          onClose={() => setJsonOpen(false)}
        />
      )}
    </div>
  );

  if (mode === "stripe" && envInfo.usable && envInfo.publishableKey) {
    return (
      <Elements
        stripe={getStripe(envInfo.publishableKey)}
        options={{ mode: "payment", amount: Math.max(total, 100), currency, allowedPaymentMethodTypes: ["card"], appearance: { theme: "stripe", variables: { colorPrimary: "#5b47e0", borderRadius: "8px" } } }}
      >
        <StripeHooks refObj={stripeRef} />
        {body}
      </Elements>
    );
  }
  return body;
}

function formatCard(n: string) {
  return normalizeCardNumber(n).replace(/(\d{4})(?=\d)/g, "$1 ");
}

/** Worldpay card fields: uses the customer's Worldpay test card (Worldpay rejects Stripe numbers). */
function cardFor(customer: Customer | undefined) {
  const c = customer?.worldpayCard;
  return { number: c ? formatCard(c.number) : "", expiry: c?.expiry ?? "12/30", cvc: c?.cvc ?? "123", name: customer?.name ?? "Test User" };
}

function sumCart(items: { productId: number; qty: number }[], products: { id: number; prices: Record<string, number> }[], currency: string) {
  return items.reduce((s, i) => s + (products.find((p) => p.id === i.productId)?.prices[currency] ?? 0) * i.qty, 0);
}

function Row({ label, value, strong }: { label: string; value: React.ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <dt className="text-muted">{label}</dt>
      <dd className={cx(strong ? "font-bold" : "font-medium")}>{value}</dd>
    </div>
  );
}

function RequestJsonModal({
  initial,
  load,
  onApply,
  onClose,
}: {
  initial: Record<string, unknown> | null;
  load: () => Promise<Record<string, unknown>>;
  onApply: (b: Record<string, unknown>) => Promise<void>;
  onClose: () => void;
}) {
  const [text, setText] = useState(initial ? JSON.stringify(initial, null, 2) : "");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!initial) load().then((b) => setText(JSON.stringify(b, null, 2))).catch((e) => setErr(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <Modal title="Edit Request Body JSON — POST /v1/tax/calculations" onClose={onClose} wide>
      <p className="mb-2 text-[11px] text-muted">
        Edit the body sent to Stripe. It is form-encoded server-side (nested objects become <code>a[b][0]</code>). Amounts are in the smallest currency unit.
      </p>
      <textarea value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} className="json h-[420px] w-full rounded-lg border border-line bg-[#0f1424] p-3 text-[#d6deeb] outline-none" />
      {err && (
        <div className="mt-2">
          <Notice tone="red">{err}</Notice>
        </div>
      )}
      <div className="mt-3 flex justify-end gap-2">
        <Button onClick={() => load().then((b) => setText(JSON.stringify(b, null, 2)))}>Regenerate from form</Button>
        <Button
          variant="primary"
          disabled={busy}
          onClick={async () => {
            setErr(null);
            let parsed: Record<string, unknown>;
            try {
              parsed = JSON.parse(text);
            } catch (e) {
              setErr(`Invalid JSON: ${(e as Error).message}`);
              return;
            }
            setBusy(true);
            try {
              await onApply(parsed);
              onClose();
            } catch (e) {
              setErr((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy && <Spinner />} Apply &amp; calculate
        </Button>
      </div>
    </Modal>
  );
}

function summaryFromRaw(c: any): CalculationSummary {
  const lines = (c.line_items?.data ?? []).map((l: any) => ({ reference: l.reference, amount: l.amount, amount_tax: l.amount_tax, quantity: l.quantity, tax_code: l.tax_code }));
  return {
    id: c.id,
    currency: c.currency,
    amount_total: c.amount_total,
    tax_amount_exclusive: c.tax_amount_exclusive,
    tax_amount_inclusive: c.tax_amount_inclusive,
    expires_at: c.expires_at,
    subtotal: lines.reduce((s: number, l: any) => s + l.amount, 0),
    shipping: c.shipping_cost?.amount ?? 0,
    shipping_tax: c.shipping_cost?.amount_tax ?? 0,
    tax_breakdown: c.tax_breakdown ?? [],
    lines,
    request: {},
  };
}

function ResultPanel({ result, onNew }: { result: Result; onNew: () => void }) {
  const { goTo, reload } = useApp();
  const [order, setOrder] = useState(result.order);
  const [busy, setBusy] = useState(false);
  const { calc } = result;
  const cur = order.currency;
  useEffect(() => {
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const ok = order.status === "paid" && !!order.tax_transaction_id;
  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
      <Card
        title={
          <div className="flex items-center gap-2">
            <h2 className="text-[15px] font-semibold">{ok ? "✅ Payment complete — tax recorded" : order.status === "failed" ? "❌ Payment failed" : "⚠ Needs attention"}</h2>
            <StatusBadge status={order.status} />
          </div>
        }
      >
        {result.error && (
          <div className="mb-3">
            <Notice tone="red">{result.error}</Notice>
          </div>
        )}
        {order.status_detail && (
          <div className="mb-3">
            <Notice tone={order.status === "failed" ? "red" : "amber"}>{order.status_detail}</Notice>
          </div>
        )}
        <dl className="grid grid-cols-[150px_1fr] gap-y-2 text-[12px]">
          <dt className="label-caps">Order ID</dt>
          <dd><CopyText text={order.id} /></dd>
          <dt className="label-caps">PG</dt>
          <dd>{order.mode === "stripe" ? "Stripe" : `Worldpay${order.pg_mock ? " (mock)" : ""}`}</dd>
          <dt className="label-caps">PG payment ID</dt>
          <dd>{order.pg_payment_id ? <CopyText text={order.pg_payment_id} /> : "—"}</dd>
          <dt className="label-caps">Tax calculation</dt>
          <dd><CopyText text={order.tax_calculation_id} /></dd>
          <dt className="label-caps">Tax transaction</dt>
          <dd>{order.tax_transaction_id ? <CopyText text={order.tax_transaction_id} /> : <span className="text-brand">not created</span>}</dd>
        </dl>

        {calc && (
          <>
            <h3 className="mb-2 mt-5 text-[13px] font-semibold">Tax breakdown</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-[11.5px]">
                <thead>
                  <tr className="label-caps border-b border-line text-left">
                    <th className="py-1.5">Jurisdiction / rate</th>
                    <th>Reason</th>
                    <th className="text-right">Taxable</th>
                    <th className="text-right">Tax</th>
                  </tr>
                </thead>
                <tbody>
                  {calc.tax_breakdown.map((b, i) => (
                    <tr key={i} className="border-b border-line/60">
                      <td className="py-1.5">{describeRate(b)}</td>
                      <td>{b.taxability_reason}</td>
                      <td className="text-right">{fmtMoney(b.taxable_amount, cur)}</td>
                      <td className="text-right font-semibold">{fmtMoney(b.amount, cur)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        <h3 className="mb-2 mt-5 text-[13px] font-semibold">Check it in the Stripe Dashboard</h3>
        <ol className="list-decimal space-y-1 pl-5 text-[12px] text-muted">
          <li>
            Open{" "}
            <a className="text-accent underline" href={`${DASHBOARD}/tax/transactions`} target="_blank" rel="noreferrer">
              Tax → Transactions
            </a>{" "}
            and find reference <b className="text-ink">{order.id}</b>.
          </li>
          <li>Total tax should be <b className="text-ink">{fmtMoney(order.tax_amount, cur)}</b>, and the order total <b className="text-ink">{fmtMoney(order.total, cur)}</b>.</li>
          {order.mode === "stripe" && order.pg_payment_id && (
            <li>
              The payment is at{" "}
              <a className="text-accent underline" href={`${DASHBOARD}/payments/${order.pg_payment_id}`} target="_blank" rel="noreferrer">
                Payments → {order.pg_payment_id}
              </a>
              .
            </li>
          )}
          <li>Tax → Overview “Tax liability” may update only the next day.</li>
        </ol>

        <div className="mt-5 flex flex-wrap gap-2">
          <Button variant="primary" onClick={onNew}>New order</Button>
          <Button onClick={() => goTo("transactions", { orderId: order.id })}>Open in Transactions</Button>
          <Button onClick={() => goTo("logs", { orderId: order.id })}>View API logs</Button>
          {order.status === "paid" && !order.tax_transaction_id && (
            <Button
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  setOrder(await api<OrderRow>(`/api/orders/${order.id}/retry-tax`, { method: "POST" }));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy && <Spinner />} Retry tax transaction
            </Button>
          )}
        </div>
      </Card>

      <Card title="Summary">
        <dl className="flex flex-col gap-1.5 text-[12px]">
          <Row label={`Subtotal (${order.tax_behavior === "inclusive" ? "tax incl." : "tax excl."})`} value={fmtMoney(order.subtotal, cur)} />
          <Row label="Shipping" value={fmtMoney(order.shipping, cur)} />
          <Row label="Tax" value={fmtMoney(order.tax_amount, cur)} strong />
        </dl>
        <div className="mt-3 flex items-end justify-between border-t border-line pt-3">
          <span className="font-bold">Charged</span>
          <span className="text-[22px] font-extrabold">{fmtMoney(order.total, cur)}</span>
        </div>
        <details className="mt-4">
          <summary className="cursor-pointer text-[11px] text-muted">Raw order</summary>
          <Json value={{ ...order, calculation_json: undefined, customer: JSON.parse(order.customer_json), customer_json: undefined }} className="mt-2" />
        </details>
      </Card>
    </div>
  );
}
