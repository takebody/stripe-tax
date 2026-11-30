import type { DatabaseSync } from "node:sqlite";

type Addr = { line1: string; city: string; state?: string; postal_code: string; country: string };

const presets: { code: string; name: string; currency: string; behavior: string; flag: string; shipFrom?: Addr; customers: { name: string; email: string; addr: Addr }[] }[] = [
  {
    code: "US", name: "United States", currency: "usd", behavior: "exclusive", flag: "🇺🇸",
    customers: [
      { name: "Emily Johnson", email: "emily.j@example.com", addr: { line1: "354 Oyster Point Blvd", city: "South San Francisco", state: "CA", postal_code: "94080", country: "US" } },
      { name: "Michael Davis", email: "michael.d@example.com", addr: { line1: "200 W Washington St", city: "Phoenix", state: "AZ", postal_code: "85003", country: "US" } },
    ],
  },
  {
    code: "GB", name: "United Kingdom", currency: "gbp", behavior: "inclusive", flag: "🇬🇧",
    shipFrom: { line1: "1 Warehouse Rd", city: "Slough", postal_code: "SL1 4DX", country: "GB" },
    customers: [
      { name: "James Smith", email: "james.s@example.com", addr: { line1: "10 Downing St", city: "London", postal_code: "SW1A 2AA", country: "GB" } },
    ],
  },
  {
    code: "DE", name: "Germany", currency: "eur", behavior: "inclusive", flag: "🇩🇪",
    shipFrom: { line1: "Lagerstrasse 1", city: "Frankfurt am Main", postal_code: "60327", country: "DE" },
    customers: [
      { name: "Lukas Müller", email: "lukas.m@example.com", addr: { line1: "Unter den Linden 1", city: "Berlin", postal_code: "10117", country: "DE" } },
    ],
  },
  {
    code: "AU", name: "Australia", currency: "aud", behavior: "inclusive", flag: "🇦🇺",
    shipFrom: { line1: "1 Warehouse St", city: "Sydney", state: "NSW", postal_code: "2000", country: "AU" },
    customers: [
      { name: "Henry White", email: "henry.w@example.com", addr: { line1: "1 Martin Place", city: "Sydney", state: "NSW", postal_code: "2000", country: "AU" } },
      { name: "Olivia Brown", email: "olivia.b@example.com", addr: { line1: "200 Bourke St", city: "Melbourne", state: "VIC", postal_code: "3000", country: "AU" } },
    ],
  },
];

// Prices in the smallest currency unit.
const products: { name: string; prices: Record<string, number>; tax_code?: string }[] = [
  { name: "LG TV Remote Control", prices: { usd: 2500, gbp: 1900, eur: 2200, aud: 3500 } },
  { name: "LG OLED evo 65\" TV", prices: { usd: 249900, gbp: 219900, eur: 249900, aud: 399900 } },
  { name: "LG Vivace Washing Machine", prices: { usd: 89900, gbp: 69900, eur: 79900, aud: 120000 } },
  { name: "LG DUAL Inverter AC", prices: { usd: 119900, gbp: 89900, eur: 99900, aud: 150000 } },
  { name: "LG Gram 16\" Laptop", prices: { usd: 149900, gbp: 129900, eur: 149900, aud: 180000 } },
];

const deliveries: { name: string; badge: string; prices: Record<string, number> }[] = [
  { name: "Standard Parcel Delivery", badge: "Free", prices: { usd: 0, gbp: 0, eur: 0, aud: 0 } },
  { name: "Express Delivery (1-2 Days)", badge: "Fast", prices: { usd: 1500, gbp: 1200, eur: 1500, aud: 2000 } },
  { name: "Professional Delivery & Installation", badge: "Care Service", prices: { usd: 4900, gbp: 3900, eur: 4900, aud: 6500 } },
];

export function seed(db: DatabaseSync) {
  const insP = db.prepare("INSERT INTO country_preset(code, name, currency, default_tax_behavior, flag, sort, ship_from_json) VALUES(?,?,?,?,?,?,?)");
  const insC = db.prepare("INSERT INTO customer(preset_id, user_no, name, email, address_json) VALUES(?,?,?,?,?)");
  presets.forEach((p, i) => {
    const r = insP.run(p.code, p.name, p.currency, p.behavior, p.flag, i, p.shipFrom ? JSON.stringify(p.shipFrom) : null);
    p.customers.forEach((c, j) => {
      const userNo = `${p.code}${String(1000000000 + i * 1000 + j)}`;
      insC.run(Number(r.lastInsertRowid), userNo, c.name, c.email, JSON.stringify(c.addr));
    });
  });
  const insPr = db.prepare("INSERT INTO product(name, tax_code, prices_json, sort) VALUES(?,?,?,?)");
  products.forEach((p, i) => insPr.run(p.name, p.tax_code ?? "txcd_99999999", JSON.stringify(p.prices), i));
  const insD = db.prepare("INSERT INTO delivery_method(name, badge, tax_code, prices_json, sort) VALUES(?,?,?,?,?)");
  deliveries.forEach((d, i) => insD.run(d.name, d.badge, "txcd_92010001", JSON.stringify(d.prices), i));
}
