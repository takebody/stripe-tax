"use client";
import { useApp } from "./context";
import { TEST_CARDS, WORLDPAY_TEST_CARDS } from "@/lib/testcards";
import { Badge, Card, CopyText, Notice } from "./ui";

const STRIPE_CARDS = [
  { number: "4000 0025 0000 3155", label: "3D Secure required" },
  { number: "4000 0000 0000 9995", label: "Declined — insufficient funds" },
  { number: "4000 0000 0000 0002", label: "Declined — generic" },
];

export default function PaymentMethods() {
  const { boot } = useApp();
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card title="Customer test cards" right={<Badge tone="purple">STRIPE</Badge>}>
        <p className="mb-3 text-[12px] text-muted">Each customer has its own card, so a payment can be traced by its last 4 digits. Edit in Settings → Customers.</p>
        <div className="flex flex-col divide-y divide-line">
          {TEST_CARDS.map((t) => {
            const owners = boot.customers.filter((c) => c.card?.number === t.number);
            return (
              <div key={t.number} className="flex items-center justify-between gap-3 py-2">
                <span className="text-[12px]">
                  {t.label} <span className="font-mono text-[10.5px] text-muted">{t.pm}</span>
                </span>
                <span className="flex items-center gap-2">
                  {owners.length ? owners.map((o) => <Badge key={o.id} tone="green">{o.name}</Badge>) : <span className="text-[11px] text-muted">unassigned</span>}
                  <CopyText text={t.number} />
                </span>
              </div>
            );
          })}
        </div>
      </Card>
      <Card title="Other Stripe test cards">
        <p className="mb-3 text-[12px] text-muted">For manual entry. Any future expiry date, any CVC, any postal code.</p>
        <CardList cards={STRIPE_CARDS} />
      </Card>
      <Card title="Customer Worldpay cards" right={<Badge tone="blue">WORLDPAY · {boot.worldpay.mode.toUpperCase()}</Badge>}>
        <p className="mb-3 text-[12px] text-muted">
          Worldpay rejects Stripe&apos;s test numbers, so each customer has a separate Worldpay card (all verified on Try). Any future expiry; CVC 123 (Amex 1234).
        </p>
        {boot.worldpay.mode === "mock" && (
          <div className="mb-3">
            <Notice tone="blue">
              Mock mode: the result comes from <b>Settings → Worldpay mock</b> (currently <b>{boot.worldpay.mockResult}</b>), not from the card number.
            </Notice>
          </div>
        )}
        <div className="flex flex-col divide-y divide-line">
          {WORLDPAY_TEST_CARDS.map((t) => {
            const owners = boot.customers.filter((c) => c.worldpayCard?.number === t.number);
            return (
              <div key={t.number} className="flex items-center justify-between gap-3 py-2">
                <span className="text-[12px]">{t.label}</span>
                <span className="flex items-center gap-2">
                  {owners.length ? owners.map((o) => <Badge key={o.id} tone="green">{o.name}</Badge>) : <span className="text-[11px] text-muted">unassigned</span>}
                  <CopyText text={t.number} />
                </span>
              </div>
            );
          })}
        </div>
      </Card>
      <Card title="Saved methods">
        <Notice tone="blue">Saving payment methods is out of scope for M1.</Notice>
      </Card>
    </div>
  );
}

function CardList({ cards }: { cards: { number: string; label: string }[] }) {
  return (
    <div className="flex flex-col divide-y divide-line">
      {cards.map((c) => (
        <div key={c.number + c.label} className="flex items-center justify-between py-2">
          <span className="text-[12px]">{c.label}</span>
          <CopyText text={c.number} />
        </div>
      ))}
    </div>
  );
}
