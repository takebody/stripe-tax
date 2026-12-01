"use client";
import { useState } from "react";
import { api, fmtDate, fmtMoney } from "@/lib/format";
import type { Customer, DeliveryMethod, Env, Preset, Product } from "@/lib/types";
import { useApp } from "./context";
import { findTestCard, findWorldpayCard, normalizeCardNumber, TEST_CARDS, WORLDPAY_TEST_CARDS } from "@/lib/testcards";
import { Badge, Button, Card, Field, inputCls, Modal, Notice, Spinner } from "./ui";

type Regs = {
  registrations: { id: string; country: string; state: string | null; status: string; type: string | null; active_from: number; expires_at: number | null }[];
  settings: { status: string; head_office: any; defaults: any; missing_fields: string[] };
};

export default function Settings() {
  const { boot, env, reload } = useApp();
  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-5 lg:grid-cols-2">
        <KeysCard />
        <MockCard />
      </div>
      <RegistrationsCard key={env} />
      <PresetsCard presets={boot.presets} onChanged={reload} />
      <CustomersCard customers={boot.customers} presets={boot.presets} onChanged={reload} />
      <PricedCard kind="products" title="Products" rows={boot.products} onChanged={reload} />
      <PricedCard kind="deliveries" title="Delivery methods" rows={boot.deliveries} onChanged={reload} />
    </div>
  );
}

function KeysCard() {
  const { boot } = useApp();
  return (
    <Card title="API keys (.env.local)">
      <table className="w-full text-[12px]">
        <thead>
          <tr className="label-caps text-left">
            <th className="py-1">Env</th>
            <th>Secret key</th>
            <th>Publishable key</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {(["sandbox"] as Env[]).map((e) => {
            const s = boot.envs[e];
            return (
              <tr key={e} className="border-t border-line/60">
                <td className="py-1.5 font-semibold uppercase">{e}</td>
                <td>{s.secretSet ? "✅ set" : "— missing"}</td>
                <td>{s.publishableSet ? "✅ set" : "— missing"}</td>
                <td>{s.live ? <Badge tone="red">LIVE KEY BLOCKED</Badge> : s.usable ? <Badge tone="green">READY</Badge> : <Badge tone="amber">NOT CONFIGURED</Badge>}</td>
              </tr>
            );
          })}
          <tr className="border-t border-line/60">
            <td className="py-1.5 font-semibold">Webhook</td>
            <td colSpan={3}>{boot.webhookSecretSet ? "✅ STRIPE_WEBHOOK_SECRET set" : "— optional (orders are completed synchronously)"}</td>
          </tr>
        </tbody>
      </table>
      <p className="mt-3 text-[11px] text-muted">
        Keys are read from <code>.env.local</code> on the server and never sent to the browser (except publishable keys). Restart <code>npm run dev</code> after editing.
      </p>
    </Card>
  );
}

function MockCard() {
  const { boot, reload } = useApp();
  const [busy, setBusy] = useState(false);
  return (
    <Card title="Worldpay mock">
      <p className="mb-3 text-[12px] text-muted">
        Mode: <b>{boot.worldpay.mode}</b> (<code>WORLDPAY_MODE</code>). Sandbox credentials:{" "}
        {boot.worldpay.sandboxReady ? <Badge tone="green">SET</Badge> : <Badge tone="amber">MISSING</Badge>}. Set <code>WORLDPAY_MODE=sandbox</code> with <code>WORLDPAY_USERNAME</code> / <code>WORLDPAY_PASSWORD</code> to call the real Try API. Pick what the mock returns:
      </p>
      <div className="flex gap-2">
        {(["success", "refused", "timeout"] as const).map((r) => (
          <Button
            key={r}
            variant={boot.worldpay.mockResult === r ? "primary" : "outline"}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await api("/api/settings/mock", { method: "POST", json: { worldpay_mock_result: r } });
              await reload();
              setBusy(false);
            }}
          >
            {r === "success" ? "✅ Authorized" : r === "refused" ? "⛔ Refused" : "⏱ Timeout"}
          </Button>
        ))}
      </div>
      <p className="mt-3 text-[11px] text-muted">A refused or timed-out payment creates no Stripe Tax transaction. That is expected and worth checking.</p>
    </Card>
  );
}

function RegistrationsCard() {
  const { boot, env } = useApp();
  const [data, setData] = useState<Regs | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const active = new Set((data?.registrations ?? []).filter((r) => r.status === "active").map((r) => r.country));
  return (
    <Card
      title={`Stripe Tax registrations · ${env.toUpperCase()}`}
      right={
        <Button
          variant="primary"
          disabled={busy || !boot.envs[env].usable}
          onClick={async () => {
            setBusy(true);
            setErr(null);
            try {
              setData(await api<Regs>(`/api/tax/registrations?env=${env}`));
            } catch (e) {
              setErr((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy && <Spinner />} Check registrations
        </Button>
      }
    >
      {err && <Notice tone="red">{err}</Notice>}
      {!data ? (
        <p className="text-[12px] text-muted">Reads <code>GET /v1/tax/registrations</code> and <code>/v1/tax/settings</code> and checks each country preset against them.</p>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            Tax settings status: <Badge tone={data.settings.status === "active" ? "green" : "amber"}>{data.settings.status?.toUpperCase()}</Badge>
            {data.settings.head_office && (
              <span className="text-muted">
                Head office: {[data.settings.head_office.city, data.settings.head_office.country].filter(Boolean).join(", ")}
              </span>
            )}
            {data.settings.missing_fields.length > 0 && <span className="text-amber-700">missing: {data.settings.missing_fields.join(", ")}</span>}
          </div>
          <div className="flex flex-wrap gap-2">
            {boot.presets.map((p) => (
              <span key={p.id} className="flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1 text-[12px]">
                {p.code}
                {active.has(p.code) ? <Badge tone="green">REGISTERED</Badge> : <Badge tone="red">NOT REGISTERED → no tax</Badge>}
              </span>
            ))}
          </div>
          <table className="w-full text-[12px]">
            <thead>
              <tr className="label-caps text-left">
                <th className="py-1">Country</th>
                <th>Type</th>
                <th>Status</th>
                <th>Active from</th>
                <th>Expires</th>
              </tr>
            </thead>
            <tbody>
              {data.registrations.map((r) => (
                <tr key={r.id} className="border-t border-line/60">
                  <td className="py-1.5">{r.country}{r.state ? `-${r.state}` : ""}</td>
                  <td>{r.type ?? "—"}</td>
                  <td>{r.status}</td>
                  <td>{r.active_from ? fmtDate(r.active_from) : "—"}</td>
                  <td>{r.expires_at ? fmtDate(r.expires_at) : "—"}</td>
                </tr>
              ))}
              {data.registrations.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-3 text-center text-muted">No registrations. Add them in Dashboard → Tax → Locations.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/* ---------------- CRUD ---------------- */

async function save(entity: string, body: unknown) {
  await api(`/api/settings/${entity}`, { method: "POST", json: body });
}
async function remove(entity: string, id: number) {
  await api(`/api/settings/${entity}?id=${id}`, { method: "DELETE" });
}

function useEditor<T>() {
  const [editing, setEditing] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      setEditing(null);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { editing, setEditing, err, setErr, busy, submit };
}

function DeleteButton({ onConfirm }: { onConfirm: () => Promise<void> }) {
  const [ask, setAsk] = useState(false);
  return ask ? (
    <span className="flex gap-1">
      <Button size="sm" variant="brand" onClick={() => onConfirm().finally(() => setAsk(false))}>Delete</Button>
      <Button size="sm" onClick={() => setAsk(false)}>Cancel</Button>
    </span>
  ) : (
    <Button size="sm" variant="ghost" onClick={() => setAsk(true)}>🗑</Button>
  );
}

function PresetsCard({ presets, onChanged }: { presets: Preset[]; onChanged: () => Promise<void> }) {
  const ed = useEditor<Partial<Preset>>();
  return (
    <Card title="Country presets" right={<Button variant="primary" onClick={() => ed.setEditing({ code: "", name: "", currency: "", default_tax_behavior: "inclusive", flag: "", sort: presets.length, ship_from: null })}>+ Add</Button>}>
      <table className="w-full text-[12px]">
        <thead>
          <tr className="label-caps text-left">
            <th className="py-1">Flag</th><th>Code</th><th>Name</th><th>Currency</th><th>Default tax behavior</th><th>Ships from</th><th>Sort</th><th />
          </tr>
        </thead>
        <tbody>
          {presets.map((p) => (
            <tr key={p.id} className="border-t border-line/60">
              <td className="py-1.5">{p.flag}</td>
              <td className="font-semibold">{p.code}</td>
              <td>{p.name}</td>
              <td>{p.currency.toUpperCase()}</td>
              <td>{p.default_tax_behavior}</td>
              <td>{p.ship_from ? `${p.ship_from.city}, ${p.ship_from.country}` : <span className="text-muted">Head office</span>}</td>
              <td>{p.sort}</td>
              <td className="flex justify-end gap-1 py-1">
                <Button size="sm" onClick={() => ed.setEditing(p)}>Edit</Button>
                <DeleteButton onConfirm={async () => { await remove("presets", p.id); await onChanged(); }} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-[11px] text-muted">Deleting a preset also deletes its customers.</p>
      {ed.editing && (
        <Modal title={ed.editing.id ? "Edit preset" : "Add preset"} onClose={() => ed.setEditing(null)}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Country code (ISO)"><input className={inputCls} value={ed.editing.code ?? ""} onChange={(e) => ed.setEditing({ ...ed.editing!, code: e.target.value.toUpperCase() })} maxLength={2} /></Field>
            <Field label="Flag (emoji)"><input className={inputCls} value={ed.editing.flag ?? ""} onChange={(e) => ed.setEditing({ ...ed.editing!, flag: e.target.value })} /></Field>
            <Field label="Name" className="col-span-2"><input className={inputCls} value={ed.editing.name ?? ""} onChange={(e) => ed.setEditing({ ...ed.editing!, name: e.target.value })} /></Field>
            <Field label="Currency (ISO)"><input className={inputCls} value={ed.editing.currency ?? ""} onChange={(e) => ed.setEditing({ ...ed.editing!, currency: e.target.value.toLowerCase() })} maxLength={3} /></Field>
            <Field label="Default tax behavior">
              <select className={inputCls} value={ed.editing.default_tax_behavior} onChange={(e) => ed.setEditing({ ...ed.editing!, default_tax_behavior: e.target.value as Preset["default_tax_behavior"] })}>
                <option value="inclusive">inclusive</option>
                <option value="exclusive">exclusive</option>
              </select>
            </Field>
            <Field label="Sort"><input type="number" className={inputCls} value={ed.editing.sort ?? 0} onChange={(e) => ed.setEditing({ ...ed.editing!, sort: Number(e.target.value) })} /></Field>
          </div>
          <div className="mt-4 rounded-xl border border-line p-3">
            <label className="flex items-center gap-2 text-[12px] font-semibold">
              <input
                type="checkbox"
                checked={!!ed.editing.ship_from}
                onChange={(e) =>
                  ed.setEditing({
                    ...ed.editing!,
                    ship_from: e.target.checked ? { line1: "", city: "", state: "", postal_code: "", country: ed.editing!.code ?? "" } : null,
                  })
                }
              />
              Ship from a local warehouse (<code>ship_from_details</code>)
            </label>
            <p className="mt-1 text-[11px] text-muted">
              Off: Stripe uses the head office address, so cross-border orders may fall under import rules and get no tax. On: the sale is domestic to the warehouse country.
            </p>
            {ed.editing.ship_from && (
              <div className="mt-3 grid grid-cols-2 gap-3">
                {(["line1", "city", "state", "postal_code", "country"] as const).map((k) => (
                  <Field key={k} label={{ line1: "Address line 1", city: "City", state: "State / region", postal_code: "Postal code", country: "Country (ISO)" }[k]} className={k === "line1" ? "col-span-2" : undefined}>
                    <input
                      className={inputCls}
                      value={ed.editing!.ship_from![k] ?? ""}
                      maxLength={k === "country" ? 2 : undefined}
                      onChange={(e) => ed.setEditing({ ...ed.editing!, ship_from: { ...ed.editing!.ship_from!, [k]: k === "country" ? e.target.value.toUpperCase() : e.target.value } })}
                    />
                  </Field>
                ))}
              </div>
            )}
          </div>
          {ed.err && <div className="mt-3"><Notice tone="red">{ed.err}</Notice></div>}
          <div className="mt-4 flex justify-end">
            <Button variant="primary" disabled={ed.busy} onClick={() => ed.submit(async () => { await save("presets", ed.editing); await onChanged(); })}>Save</Button>
          </div>
        </Modal>
      )}
    </Card>
  );
}

function CustomersCard({ customers, presets, onChanged }: { customers: Customer[]; presets: Preset[]; onChanged: () => Promise<void> }) {
  const ed = useEditor<Partial<Customer>>();
  const blank = (): Partial<Customer> => ({ preset_id: presets[0]?.id, user_no: "", name: "", email: "", address: { line1: "", city: "", state: "", postal_code: "", country: presets[0]?.code ?? "" } });
  const setAddr = (k: string, v: string) => ed.setEditing({ ...ed.editing!, address: { ...ed.editing!.address!, [k]: v } });
  return (
    <Card title="Customers" right={<Button variant="primary" onClick={() => ed.setEditing(blank())}>+ Add</Button>}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[700px] text-[12px]">
          <thead>
            <tr className="label-caps text-left">
              <th className="py-1">Preset</th><th>User no</th><th>Name</th><th>Email</th><th>Ship-to address (used for tax)</th><th>Stripe card</th><th>Worldpay card</th><th />
            </tr>
          </thead>
          <tbody>
            {customers.map((c) => (
              <tr key={c.id} className="border-t border-line/60">
                <td className="py-1.5">{presets.find((p) => p.id === c.preset_id)?.code}</td>
                <td className="font-mono text-[11px]">{c.user_no}</td>
                <td>{c.name}</td>
                <td>{c.email}</td>
                <td>{[c.address.line1, c.address.city, c.address.state, c.address.postal_code, c.address.country].filter(Boolean).join(", ")}</td>
                <td className="whitespace-nowrap">
                  {c.card ? (
                    <>
                      <span className="font-mono text-[11px]">•••• {c.card.number.slice(-4)}</span>{" "}
                      <span className="text-muted">{findTestCard(c.card.number)?.label ?? "custom"}</span>
                    </>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="whitespace-nowrap">
                  {c.worldpayCard ? (
                    <>
                      <span className="font-mono text-[11px]">•••• {c.worldpayCard.number.slice(-4)}</span>{" "}
                      <span className="text-muted">{findWorldpayCard(c.worldpayCard.number)?.label ?? "custom"}</span>
                    </>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="flex justify-end gap-1 py-1">
                  <Button size="sm" onClick={() => ed.setEditing(c)}>Edit</Button>
                  <DeleteButton onConfirm={async () => { await remove("customers", c.id); await onChanged(); }} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {ed.editing && (
        <Modal title={ed.editing.id ? "Edit customer" : "Add customer"} onClose={() => ed.setEditing(null)}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Preset">
              <select className={inputCls} value={ed.editing.preset_id} onChange={(e) => ed.setEditing({ ...ed.editing!, preset_id: Number(e.target.value) })}>
                {presets.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
              </select>
            </Field>
            <Field label="User no"><input className={inputCls} value={ed.editing.user_no ?? ""} onChange={(e) => ed.setEditing({ ...ed.editing!, user_no: e.target.value })} /></Field>
            <Field label="Name"><input className={inputCls} value={ed.editing.name ?? ""} onChange={(e) => ed.setEditing({ ...ed.editing!, name: e.target.value })} /></Field>
            <Field label="Email"><input className={inputCls} value={ed.editing.email ?? ""} onChange={(e) => ed.setEditing({ ...ed.editing!, email: e.target.value })} /></Field>
            <Field label="Address line 1" className="col-span-2"><input className={inputCls} value={ed.editing.address?.line1 ?? ""} onChange={(e) => setAddr("line1", e.target.value)} /></Field>
            <Field label="City"><input className={inputCls} value={ed.editing.address?.city ?? ""} onChange={(e) => setAddr("city", e.target.value)} /></Field>
            <Field label="State / region"><input className={inputCls} value={ed.editing.address?.state ?? ""} onChange={(e) => setAddr("state", e.target.value)} /></Field>
            <Field label="Postal code"><input className={inputCls} value={ed.editing.address?.postal_code ?? ""} onChange={(e) => setAddr("postal_code", e.target.value)} /></Field>
            <Field label="Country (ISO)"><input className={inputCls} maxLength={2} value={ed.editing.address?.country ?? ""} onChange={(e) => setAddr("country", e.target.value.toUpperCase())} /></Field>
            <Field label="Test card" className="col-span-2">
              <select
                className={inputCls}
                value={TEST_CARDS.some((t) => t.number === normalizeCardNumber(ed.editing!.card?.number ?? "")) ? normalizeCardNumber(ed.editing!.card!.number) : ""}
                onChange={(e) => {
                  const n = e.target.value;
                  if (!n) return ed.setEditing({ ...ed.editing!, card: null });
                  const amex = n.startsWith("34") || n.startsWith("37");
                  ed.setEditing({ ...ed.editing!, card: { number: n, expiry: ed.editing!.card?.expiry ?? "12/30", cvc: amex ? "1234" : "123" } });
                }}
              >
                <option value="">{ed.editing.card?.number ? "Custom number (below)" : "Auto-assign an unused card"}</option>
                {TEST_CARDS.map((t) => {
                  const owner = customers.find((c) => c.id !== ed.editing!.id && c.card?.number === t.number);
                  return (
                    <option key={t.number} value={t.number}>
                      {t.label} — •••• {t.number.slice(-4)}
                      {owner ? ` (used by ${owner.name})` : ""}
                    </option>
                  );
                })}
              </select>
            </Field>
            <Field label="Card number" className="col-span-2">
              <input
                className={inputCls}
                value={ed.editing.card?.number ?? ""}
                placeholder="Leave empty to auto-assign"
                onChange={(e) => ed.setEditing({ ...ed.editing!, card: { number: e.target.value, expiry: ed.editing!.card?.expiry ?? "12/30", cvc: ed.editing!.card?.cvc ?? "123" } })}
              />
            </Field>
            <Field label="Expiry (MM/YY)">
              <input className={inputCls} value={ed.editing.card?.expiry ?? ""} onChange={(e) => ed.setEditing({ ...ed.editing!, card: { number: ed.editing!.card?.number ?? "", cvc: ed.editing!.card?.cvc ?? "123", expiry: e.target.value } })} />
            </Field>
            <Field label="CVC">
              <input className={inputCls} value={ed.editing.card?.cvc ?? ""} onChange={(e) => ed.setEditing({ ...ed.editing!, card: { number: ed.editing!.card?.number ?? "", expiry: ed.editing!.card?.expiry ?? "12/30", cvc: e.target.value } })} />
            </Field>
            <Field label="Worldpay test card" className="col-span-2">
              <select
                className={inputCls}
                value={ed.editing.worldpayCard?.number ?? ""}
                onChange={(e) => {
                  const n = e.target.value;
                  if (!n) return ed.setEditing({ ...ed.editing!, worldpayCard: null });
                  const amex = n.startsWith("34") || n.startsWith("37");
                  ed.setEditing({ ...ed.editing!, worldpayCard: { number: n, expiry: "12/30", cvc: amex ? "1234" : "123" } });
                }}
              >
                <option value="">Auto-assign an unused card</option>
                {WORLDPAY_TEST_CARDS.map((t) => {
                  const owner = customers.find((c) => c.id !== ed.editing!.id && c.worldpayCard?.number === t.number);
                  return (
                    <option key={t.number} value={t.number}>
                      {t.label} — •••• {t.number.slice(-4)}
                      {owner ? ` (used by ${owner.name})` : ""}
                    </option>
                  );
                })}
              </select>
            </Field>
          </div>
          {(() => {
            const n = normalizeCardNumber(ed.editing.card?.number ?? "");
            const dup = n && customers.find((c) => c.id !== ed.editing!.id && c.card?.number === n);
            return dup ? (
              <div className="mt-3">
                <Notice>This card is already used by {dup.name}. Use a different card per customer so payments are easy to trace.</Notice>
              </div>
            ) : null;
          })()}
          {ed.err && <div className="mt-3"><Notice tone="red">{ed.err}</Notice></div>}
          <div className="mt-4 flex justify-end">
            <Button variant="primary" disabled={ed.busy} onClick={() => ed.submit(async () => { await save("customers", ed.editing); await onChanged(); })}>Save</Button>
          </div>
        </Modal>
      )}
    </Card>
  );
}

type Priced = (Product | DeliveryMethod) & { badge?: string };

function PricedCard({ kind, title, rows, onChanged }: { kind: "products" | "deliveries"; title: string; rows: Priced[]; onChanged: () => Promise<void> }) {
  const ed = useEditor<Partial<Priced> & { pricesText?: string }>();
  const currencies = [...new Set(rows.flatMap((r) => Object.keys(r.prices)))];
  const defaultCode = kind === "products" ? "txcd_99999999" : "txcd_92010001";
  const open = (r?: Priced) =>
    ed.setEditing(
      r
        ? { ...r, pricesText: JSON.stringify(r.prices, null, 2) }
        : { name: "", tax_code: defaultCode, badge: "", sort: rows.length, pricesText: JSON.stringify(Object.fromEntries(currencies.map((c) => [c, 0])), null, 2) },
    );
  return (
    <Card title={title} right={<Button variant="primary" onClick={() => open()}>+ Add</Button>}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[700px] text-[12px]">
          <thead>
            <tr className="label-caps text-left">
              <th className="py-1">Name</th>
              {kind === "deliveries" && <th>Badge</th>}
              <th>Tax code</th>
              {currencies.map((c) => <th key={c} className="text-right">{c.toUpperCase()}</th>)}
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-line/60">
                <td className="py-1.5">{r.name}</td>
                {kind === "deliveries" && <td>{r.badge}</td>}
                <td className="font-mono text-[11px]">{r.tax_code}</td>
                {currencies.map((c) => <td key={c} className="text-right">{r.prices[c] === undefined ? "—" : fmtMoney(r.prices[c], c)}</td>)}
                <td className="flex justify-end gap-1 py-1">
                  <Button size="sm" onClick={() => open(r)}>Edit</Button>
                  <DeleteButton onConfirm={async () => { await remove(kind, r.id); await onChanged(); }} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {ed.editing && (
        <Modal title={`${ed.editing.id ? "Edit" : "Add"} ${kind === "products" ? "product" : "delivery method"}`} onClose={() => ed.setEditing(null)}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Name" className="col-span-2"><input className={inputCls} value={ed.editing.name ?? ""} onChange={(e) => ed.setEditing({ ...ed.editing!, name: e.target.value })} /></Field>
            <Field label="Tax code">
              <input className={inputCls} value={ed.editing.tax_code ?? ""} onChange={(e) => ed.setEditing({ ...ed.editing!, tax_code: e.target.value })} />
            </Field>
            {kind === "deliveries" ? (
              <Field label="Badge"><input className={inputCls} value={ed.editing.badge ?? ""} onChange={(e) => ed.setEditing({ ...ed.editing!, badge: e.target.value })} /></Field>
            ) : (
              <Field label="Sort"><input type="number" className={inputCls} value={ed.editing.sort ?? 0} onChange={(e) => ed.setEditing({ ...ed.editing!, sort: Number(e.target.value) })} /></Field>
            )}
            <Field label="Prices (JSON, smallest currency unit, e.g. 3500 = 35.00)" className="col-span-2">
              <textarea className={`${inputCls} json h-36 py-2`} value={ed.editing.pricesText ?? ""} onChange={(e) => ed.setEditing({ ...ed.editing!, pricesText: e.target.value })} />
            </Field>
          </div>
          <p className="mt-2 text-[11px] text-muted">
            Tax codes: <a className="text-accent underline" href="https://docs.stripe.com/tax/tax-codes" target="_blank" rel="noreferrer">docs.stripe.com/tax/tax-codes</a> · general tangible goods <code>txcd_99999999</code>, shipping <code>txcd_92010001</code>.
          </p>
          {ed.err && <div className="mt-3"><Notice tone="red">{ed.err}</Notice></div>}
          <div className="mt-4 flex justify-end">
            <Button
              variant="primary"
              disabled={ed.busy}
              onClick={() =>
                ed.submit(async () => {
                  let prices: unknown;
                  try {
                    prices = JSON.parse(ed.editing!.pricesText ?? "{}");
                  } catch {
                    throw new Error("Prices must be valid JSON");
                  }
                  const { pricesText, ...rest } = ed.editing!;
                  await save(kind, { ...rest, prices });
                  await onChanged();
                })
              }
            >
              Save
            </Button>
          </div>
        </Modal>
      )}
    </Card>
  );
}
