"use client";
import { useCallback, useEffect, useState } from "react";
import { api, DASHBOARD, fmtDate, fmtMoney, minorUnits } from "@/lib/format";
import type { OrderRow } from "@/lib/types";
import { useApp } from "./context";
import { Badge, Button, Card, CopyText, cx, Field, inputCls, Modal, Notice, Spinner, StatusBadge } from "./ui";

type Refundable = {
  lines: { reference: string; name: string; quantity: number; ordered: number; amount: number; amount_tax: number; unitMoney: number }[];
  shipping: { amount: number; amount_tax: number; money: number };
  remainingMoney: number;
};
type Detail = { order: OrderRow; items: any[]; refunds: any[]; refundable: Refundable };
type Verify = {
  ok: boolean;
  checks: { label: string; local: any; stripe: any; ok: boolean }[];
  reversals: { id: string; checks: { label: string; local: any; stripe: any; ok: boolean }[] }[];
  transaction: { id: string; type: string; tax_date: number; created: number };
};

export default function Transactions({ focusOrderId }: { focusOrderId?: string }) {
  const { env, goTo, reload } = useApp();
  const [orders, setOrders] = useState<OrderRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(focusOrderId ?? null);

  const load = useCallback(async () => {
    try {
      setOrders(await api<OrderRow[]>(`/api/orders?env=${env}`));
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [env]);
  useEffect(() => {
    load();
  }, [load]);

  return (
    <Card
      title={`Transactions · ${env.toUpperCase()}`}
      right={
        <div className="flex gap-2">
          <a className="inline-flex h-9 items-center rounded-lg border border-line px-3 text-[12px] font-semibold hover:bg-canvas" href={`${DASHBOARD}/tax/transactions`} target="_blank" rel="noreferrer">
            Stripe Tax → Transactions ↗
          </a>
          <Button onClick={load}>↻ Refresh</Button>
        </div>
      }
    >
      {err && <Notice tone="red">{err}</Notice>}
      {!orders ? (
        <div className="flex items-center gap-2 text-muted"><Spinner /> Loading…</div>
      ) : orders.length === 0 ? (
        <div className="py-10 text-center text-muted">No orders yet. Place one from Checkout.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-[12px]">
            <thead>
              <tr className="label-caps border-b border-line text-left">
                <th className="py-2">Created</th>
                <th>Order</th>
                <th>Country</th>
                <th>PG</th>
                <th>Customer</th>
                <th>Behavior</th>
                <th className="text-right">Tax</th>
                <th className="text-right">Total</th>
                <th>Status</th>
                <th>Tax txn</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id} onClick={() => setOpen(o.id)} className={cx("cursor-pointer border-b border-line/60 hover:bg-canvas", open === o.id && "bg-accent-soft/50")}>
                  <td className="py-2 text-muted">{fmtDate(o.created_at)}</td>
                  <td className="font-mono text-[11px]">{o.id}</td>
                  <td>{o.preset_code}</td>
                  <td>{o.mode === "stripe" ? <Badge tone="purple">STRIPE</Badge> : <Badge tone="blue">WORLDPAY{o.pg_mock ? " · MOCK" : ""}</Badge>}</td>
                  <td>{JSON.parse(o.customer_json).name}</td>
                  <td>{o.tax_behavior === "inclusive" ? "incl." : "excl."}</td>
                  <td className="text-right">{fmtMoney(o.tax_amount, o.currency)}</td>
                  <td className="text-right font-semibold">{fmtMoney(o.total, o.currency)}</td>
                  <td>
                    <StatusBadge status={o.status} />
                    {o.status_detail && <span className="ml-1 text-amber-600" title={o.status_detail}>⚠</span>}
                  </td>
                  <td className="font-mono text-[10.5px] text-muted">{o.tax_transaction_id ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && (
        <OrderModal
          id={open}
          onClose={() => setOpen(null)}
          onChanged={() => {
            load();
            reload();
          }}
          onLogs={() => goTo("logs", { orderId: open })}
        />
      )}
    </Card>
  );
}

function OrderModal({ id, onClose, onChanged, onLogs }: { id: string; onClose: () => void; onChanged: () => void; onLogs: () => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [verify, setVerify] = useState<Verify | null>(null);
  const [confirmRefund, setConfirmRefund] = useState(false);
  const [partialOpen, setPartialOpen] = useState(false);

  const load = useCallback(() => api<Detail>(`/api/orders/${id}`).then(setD).catch((e) => setErr(e.message)), [id]);
  useEffect(() => {
    load();
  }, [load]);

  async function run(name: string, fn: () => Promise<unknown>) {
    setBusy(name);
    setErr(null);
    try {
      await fn();
      await load();
      onChanged();
      return true;
    } catch (e) {
      setErr((e as Error).message);
      return false;
    } finally {
      setBusy(null);
    }
  }

  const o = d?.order;
  return (
    <Modal title={`Order ${id}`} onClose={onClose} wide>
      {!o ? (
        err ? <Notice tone="red">{err}</Notice> : <Spinner />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={o.status} />
            <Badge>{o.env.toUpperCase()}</Badge>
            <Badge tone={o.mode === "stripe" ? "purple" : "blue"}>{o.mode === "stripe" ? "STRIPE" : `WORLDPAY${o.pg_mock ? " · MOCK" : ""}`}</Badge>
            <span className="text-muted">{fmtDate(o.created_at)}</span>
          </div>
          {o.status_detail && <Notice tone={o.status === "failed" ? "red" : "amber"}>{o.status_detail}</Notice>}
          {err && <Notice tone="red">{err}</Notice>}

          <dl className="grid grid-cols-[150px_1fr] gap-y-1.5 text-[12px]">
            <dt className="label-caps">PG payment</dt>
            <dd>
              {o.pg_payment_id ? <CopyText text={o.pg_payment_id} /> : "—"}
              {o.mode === "stripe" && o.pg_payment_id && (
                <a className="ml-2 text-[11px] text-accent underline" href={`${DASHBOARD}/payments/${o.pg_payment_id}`} target="_blank" rel="noreferrer">dashboard ↗</a>
              )}
            </dd>
            <dt className="label-caps">Tax calculation</dt>
            <dd><CopyText text={o.tax_calculation_id} /></dd>
            <dt className="label-caps">Tax transaction</dt>
            <dd>{o.tax_transaction_id ? <CopyText text={o.tax_transaction_id} /> : "—"}</dd>
            <dt className="label-caps">Ship to</dt>
            <dd>{(() => { const a = JSON.parse(o.customer_json).address; return [a.line1, a.city, a.state, a.postal_code, a.country].filter(Boolean).join(", "); })()}</dd>
          </dl>

          <table className="w-full text-[12px]">
            <thead>
              <tr className="label-caps border-b border-line text-left">
                <th className="py-1.5">Item</th>
                <th>Tax code</th>
                <th className="text-right">Qty</th>
                <th className="text-right">Amount</th>
                <th className="text-right">Tax</th>
              </tr>
            </thead>
            <tbody>
              {d!.items.map((it) => (
                <tr key={it.id} className="border-b border-line/60">
                  <td className="py-1.5">{it.name}</td>
                  <td className="font-mono text-[10.5px] text-muted">{it.tax_code}</td>
                  <td className="text-right">{it.qty}</td>
                  <td className="text-right">{fmtMoney(it.amount, o.currency)}</td>
                  <td className="text-right">{fmtMoney(it.tax_amount, o.currency)}</td>
                </tr>
              ))}
              <tr className="border-b border-line/60">
                <td className="py-1.5">Shipping</td>
                <td /><td />
                <td className="text-right">{fmtMoney(o.shipping, o.currency)}</td>
                <td className="text-right">{fmtMoney(shippingTax(o), o.currency)}</td>
              </tr>
              <tr className="font-semibold">
                <td className="py-1.5">Total ({o.tax_behavior === "inclusive" ? "tax incl." : "tax excl."})</td>
                <td /><td />
                <td className="text-right">{fmtMoney(o.total, o.currency)}</td>
                <td className="text-right">{fmtMoney(o.tax_amount, o.currency)}</td>
              </tr>
            </tbody>
          </table>

          {d!.refunds.length > 0 && (
            <div>
              <h4 className="mb-1.5 text-[13px] font-semibold">Refunds</h4>
              {d!.refunds.map((r) => (
                <div key={r.id} className="mb-1.5 flex flex-wrap items-center gap-3 rounded-lg bg-canvas px-3 py-2 text-[11.5px]">
                  <Badge>{r.type.toUpperCase()}</Badge>
                  <span>{fmtMoney(r.amount, o.currency)} (tax {fmtMoney(r.tax_amount, o.currency)})</span>
                  <span className="text-muted">PG refund <CopyText text={r.pg_refund_id ?? "—"} /></span>
                  <span className="text-muted">Tax reversal {r.tax_reversal_id ? <CopyText text={r.tax_reversal_id} /> : <span className="text-brand">none</span>}</span>
                  {r.lines_json && <RefundLines json={r.lines_json} items={d!.items} currency={o.currency} />}
                </div>
              ))}
            </div>
          )}

          {verify && (
            <div className="rounded-xl border border-line p-3">
              <div className="mb-2 flex items-center gap-2">
                <h4 className="text-[13px] font-semibold">Verification against Stripe</h4>
                <Badge tone={verify.ok ? "green" : "red"}>{verify.ok ? "ALL MATCH" : "MISMATCH"}</Badge>
              </div>
              <CheckTable checks={verify.checks} currency={o.currency} />
              {verify.reversals.map((r) => (
                <div key={r.id} className="mt-2">
                  <div className="label-caps mb-1">Reversal {r.id}</div>
                  <CheckTable checks={r.checks} currency={o.currency} />
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap gap-2 border-t border-line pt-3">
            <Button variant="primary" disabled={!o.tax_transaction_id || !!busy} onClick={() => run("verify", async () => setVerify(await api<Verify>(`/api/orders/${id}/verify`)))}>
              {busy === "verify" && <Spinner />} Verify with Stripe
            </Button>
            {confirmRefund ? (
              <span className="flex items-center gap-2 rounded-lg border border-brand/40 bg-brand/5 px-2 py-1">
                <span className="text-[11.5px]">Refund the remaining {fmtMoney(d!.refundable.remainingMoney, o.currency)} and reverse the tax?</span>
                <Button size="sm" variant="brand" disabled={!!busy} onClick={() => run("refund", () => api(`/api/orders/${id}/refund`, { method: "POST", json: { type: "full" } })).then(() => setConfirmRefund(false))}>
                  {busy === "refund" && <Spinner />} Confirm
                </Button>
                <Button size="sm" onClick={() => setConfirmRefund(false)}>Cancel</Button>
              </span>
            ) : (
              <Button variant="danger" disabled={!refundableStatus(o.status) || !!busy} onClick={() => setConfirmRefund(true)}>
                {o.status === "partially_refunded" ? "Refund the rest" : "Full refund + reversal"}
              </Button>
            )}
            <Button variant="danger" disabled={!refundableStatus(o.status) || !!busy} onClick={() => setPartialOpen(true)}>
              Partial refund
            </Button>
            {o.status === "paid" && !o.tax_transaction_id && (
              <Button disabled={!!busy} onClick={() => run("retry", () => api(`/api/orders/${id}/retry-tax`, { method: "POST" }))}>
                {busy === "retry" && <Spinner />} Retry tax transaction
              </Button>
            )}
            {o.mode === "stripe" && o.status === "pending" && (
              <Button disabled={!!busy} onClick={() => run("sync", () => api(`/api/orders/${id}/complete`, { method: "POST" }))}>
                {busy === "sync" && <Spinner />} Sync payment status
              </Button>
            )}
            <Button onClick={onLogs}>API logs</Button>
          </div>
        </div>
      )}
      {partialOpen && d && (
        <PartialRefundModal
          detail={d}
          onClose={() => setPartialOpen(false)}
          onSubmit={(body) => run("refund", () => api(`/api/orders/${id}/refund`, { method: "POST", json: body })).then((ok) => ok && setPartialOpen(false))}
          busy={busy === "refund"}
          error={err}
        />
      )}
    </Modal>
  );
}

function shippingTax(o: OrderRow) {
  try {
    return JSON.parse(o.calculation_json ?? "{}").shipping_cost?.amount_tax ?? 0;
  } catch {
    return 0;
  }
}

function CheckTable({ checks, currency }: { checks: { label: string; local: any; stripe: any; ok: boolean }[]; currency: string }) {
  const show = (v: any) => (typeof v === "number" ? fmtMoney(v, currency) : String(v));
  return (
    <table className="w-full text-[11.5px]">
      <thead>
        <tr className="label-caps text-left">
          <th className="py-1">Field</th>
          <th>Local</th>
          <th>Stripe</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {checks.map((c) => (
          <tr key={c.label} className="border-t border-line/60">
            <td className="py-1">{c.label}</td>
            <td className="font-mono text-[11px]">{show(c.local)}</td>
            <td className="font-mono text-[11px]">{show(c.stripe)}</td>
            <td>{c.ok ? "✅" : "❌"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function refundableStatus(s: string) {
  return s === "paid" || s === "partially_refunded";
}

function RefundLines({ json, items, currency }: { json: string; items: any[]; currency: string }) {
  let b: { lines: { reference: string; quantity: number; amount: number; amount_tax: number }[]; shipping: { amount: number; amount_tax: number } };
  try {
    b = JSON.parse(json);
  } catch {
    return null;
  }
  const name = (ref: string) => items.find((i) => i.line_reference === ref)?.name ?? ref;
  const parts = [
    ...b.lines.filter((l) => l.amount || l.amount_tax).map((l) => `${name(l.reference)}${l.quantity ? ` ×${l.quantity}` : ""}: ${fmtMoney(l.amount, currency)} (tax ${fmtMoney(l.amount_tax, currency)})`),
    ...(b.shipping.amount || b.shipping.amount_tax ? [`Shipping: ${fmtMoney(b.shipping.amount, currency)} (tax ${fmtMoney(b.shipping.amount_tax, currency)})`] : []),
  ];
  if (!parts.length) return null;
  return <div className="w-full pl-1 text-[11px] text-muted">↳ {parts.join(" · ")}</div>;
}

type RefundBody = { type: "partial"; lines: { reference: string; quantity: number }[]; shipping: boolean } | { type: "amount"; amount: number };

function PartialRefundModal({
  detail,
  onClose,
  onSubmit,
  busy,
  error,
}: {
  detail: Detail;
  onClose: () => void;
  onSubmit: (b: RefundBody) => void;
  busy: boolean;
  error: string | null;
}) {
  const { order: o, refundable: r } = detail;
  const cur = o.currency;
  const [tab, setTab] = useState<"items" | "amount">("items");
  const [qty, setQty] = useState<Record<string, number>>({});
  const [ship, setShip] = useState(false);
  const [amountText, setAmountText] = useState("");
  const digits = minorUnits(cur);

  // Estimated refund for the item selection (same proportional split the server uses).
  const est = r.lines.reduce((s, l) => {
    const q = qty[l.reference] ?? 0;
    if (!q || !l.quantity) return s;
    const amt = q === l.quantity ? l.amount : Math.round((l.amount * q) / l.quantity);
    const tax = q === l.quantity ? l.amount_tax : Math.round((l.amount_tax * q) / l.quantity);
    return { money: s.money + (o.tax_behavior === "exclusive" ? amt + tax : amt), tax: s.tax + tax };
  }, { money: ship ? r.shipping.money : 0, tax: ship ? r.shipping.amount_tax : 0 });
  const amount = Math.round(Number(amountText || "0") * 10 ** digits);
  const canItems = est.money > 0;
  const canAmount = amount > 0 && amount <= r.remainingMoney;

  return (
    <Modal title={`Partial refund · ${o.id}`} onClose={onClose}>
      <div className="mb-3 flex gap-1 rounded-lg bg-canvas p-0.5">
        {(["items", "amount"] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={cx("flex-1 rounded-md py-1 text-[11px] font-semibold", tab === t ? "bg-white text-accent shadow-sm" : "text-muted")}>
            {t === "items" ? "By item / quantity" : "By amount"}
          </button>
        ))}
      </div>
      <p className="mb-3 text-[11px] text-muted">
        Left to refund: <b className="text-ink">{fmtMoney(r.remainingMoney, cur)}</b>
      </p>

      {tab === "items" ? (
        <>
          <table className="w-full text-[12px]">
            <thead>
              <tr className="label-caps text-left">
                <th className="py-1">Item</th>
                <th className="text-right">Left</th>
                <th className="text-right">Refund qty</th>
              </tr>
            </thead>
            <tbody>
              {r.lines.map((l) => (
                <tr key={l.reference} className="border-t border-line/60">
                  <td className="py-1.5">
                    {l.name}
                    <div className="text-[10.5px] text-muted">{fmtMoney(l.unitMoney, cur)} each</div>
                  </td>
                  <td className="text-right">
                    {l.quantity} / {l.ordered}
                  </td>
                  <td className="text-right">
                    <input
                      type="number"
                      min={0}
                      max={l.quantity}
                      disabled={!l.quantity}
                      value={qty[l.reference] ?? 0}
                      onChange={(e) => setQty({ ...qty, [l.reference]: Math.max(0, Math.min(l.quantity, Number(e.target.value) || 0)) })}
                      className={cx(inputCls, "w-16 text-right")}
                    />
                  </td>
                </tr>
              ))}
              <tr className="border-t border-line/60">
                <td className="py-1.5">Shipping</td>
                <td className="text-right">{fmtMoney(r.shipping.money, cur)}</td>
                <td className="text-right">
                  <input type="checkbox" disabled={!r.shipping.money} checked={ship} onChange={(e) => setShip(e.target.checked)} />
                </td>
              </tr>
            </tbody>
          </table>
          <div className="mt-3 flex justify-between rounded-lg bg-canvas px-3 py-2 text-[12px]">
            <span>Refund (estimate)</span>
            <span>
              <b>{fmtMoney(est.money, cur)}</b> <span className="text-muted">incl. tax {fmtMoney(est.tax, cur)}</span>
            </span>
          </div>
          <p className="mt-2 text-[11px] text-muted">Reversal: <code>create_reversal mode=partial</code> with <code>line_items</code> / <code>shipping_cost</code>.</p>
        </>
      ) : (
        <>
          <Field label={`Amount (${cur.toUpperCase()}, incl. tax)`}>
            <input className={inputCls} inputMode="decimal" placeholder={(r.remainingMoney / 10 ** digits).toFixed(digits)} value={amountText} onChange={(e) => setAmountText(e.target.value)} />
          </Field>
          {amount > r.remainingMoney && <div className="mt-2"><Notice tone="red">More than what is left ({fmtMoney(r.remainingMoney, cur)}).</Notice></div>}
          <p className="mt-2 text-[11px] text-muted">
            Reversal: <code>create_reversal mode=partial</code> with <code>flat_amount</code>. Stripe spreads the amount over the lines in proportion, so the reversed tax is known only after the call.
          </p>
        </>
      )}

      {error && <div className="mt-3"><Notice tone="red">{error}</Notice></div>}
      <div className="mt-4 flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="brand"
          disabled={busy || (tab === "items" ? !canItems : !canAmount)}
          onClick={() =>
            onSubmit(
              tab === "items"
                ? { type: "partial", lines: Object.entries(qty).filter(([, q]) => q > 0).map(([reference, quantity]) => ({ reference, quantity })), shipping: ship }
                : { type: "amount", amount },
            )
          }
        >
          {busy && <Spinner />} Refund {fmtMoney(tab === "items" ? est.money : amount, cur)}
        </Button>
      </div>
    </Modal>
  );
}
