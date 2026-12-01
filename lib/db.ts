import "server-only";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { seed } from "./seed";
import { CARD_NUMBER_FIXES, pickTestCard, pickWorldpayCard } from "./testcards";

const DB_DIR = path.join(process.cwd(), "data");
const DB_PATH = path.join(DB_DIR, "app.db");

const g = globalThis as unknown as { __db?: DatabaseSync };

function init(): DatabaseSync {
  fs.mkdirSync(DB_DIR, { recursive: true });
  const db = new DatabaseSync(DB_PATH);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS country_preset (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      currency TEXT NOT NULL,
      default_tax_behavior TEXT NOT NULL DEFAULT 'inclusive',
      flag TEXT NOT NULL DEFAULT '',
      sort INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS customer (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      preset_id INTEGER NOT NULL REFERENCES country_preset(id) ON DELETE CASCADE,
      user_no TEXT NOT NULL,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      address_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS product (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      tax_code TEXT NOT NULL DEFAULT 'txcd_99999999',
      prices_json TEXT NOT NULL,
      sort INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS delivery_method (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      badge TEXT NOT NULL DEFAULT '',
      tax_code TEXT NOT NULL DEFAULT 'txcd_92010001',
      prices_json TEXT NOT NULL,
      sort INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      env TEXT NOT NULL,
      mode TEXT NOT NULL,
      pg_mock INTEGER NOT NULL DEFAULT 0,
      preset_code TEXT NOT NULL,
      customer_json TEXT NOT NULL,
      currency TEXT NOT NULL,
      tax_behavior TEXT NOT NULL,
      subtotal INTEGER NOT NULL,
      shipping INTEGER NOT NULL,
      tax_amount INTEGER NOT NULL,
      total INTEGER NOT NULL,
      status TEXT NOT NULL,
      status_detail TEXT,
      tax_calculation_id TEXT NOT NULL,
      tax_transaction_id TEXT,
      pg_payment_id TEXT,
      calculation_json TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS order_item (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      product_id INTEGER,
      name TEXT NOT NULL,
      qty INTEGER NOT NULL,
      unit_amount INTEGER NOT NULL,
      tax_code TEXT NOT NULL,
      line_reference TEXT NOT NULL,
      amount INTEGER NOT NULL,
      tax_amount INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS refund (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      amount INTEGER NOT NULL,
      tax_amount INTEGER NOT NULL DEFAULT 0,
      pg_refund_id TEXT,
      tax_reversal_id TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS api_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id TEXT,
      env TEXT,
      service TEXT NOT NULL,
      method TEXT NOT NULL,
      url TEXT NOT NULL,
      status INTEGER,
      duration_ms INTEGER,
      request_json TEXT,
      response_json TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS setting (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
  // Migration: per-preset ship-from (warehouse) address, sent as ship_from_details.
  const presetCols = db.prepare("PRAGMA table_info(country_preset)").all() as unknown as { name: string }[];
  if (!presetCols.some((c) => c.name === "ship_from_json")) db.exec("ALTER TABLE country_preset ADD COLUMN ship_from_json TEXT");
  // Migration: per-customer test card used to auto-fill checkout.
  const custCols = db.prepare("PRAGMA table_info(customer)").all() as unknown as { name: string }[];
  if (!custCols.some((c) => c.name === "card_json")) db.exec("ALTER TABLE customer ADD COLUMN card_json TEXT");
  if (!custCols.some((c) => c.name === "worldpay_card_json")) db.exec("ALTER TABLE customer ADD COLUMN worldpay_card_json TEXT");
  // Migration (M2): PG-specific data (e.g. Worldpay action links) and per-line refund breakdown.
  const orderCols = db.prepare("PRAGMA table_info(orders)").all() as unknown as { name: string }[];
  if (!orderCols.some((c) => c.name === "pg_data_json")) db.exec("ALTER TABLE orders ADD COLUMN pg_data_json TEXT");
  const refundCols = db.prepare("PRAGMA table_info(refund)").all() as unknown as { name: string }[];
  if (!refundCols.some((c) => c.name === "lines_json")) db.exec("ALTER TABLE refund ADD COLUMN lines_json TEXT");
  assignMissingCards(db);
  const count = db.prepare("SELECT COUNT(*) AS c FROM country_preset").get() as { c: number };
  if (count.c === 0) {
    seed(db);
    assignMissingCards(db);
  }
  return db;
}

/** Gives every customer without a test card a distinct one (country-specific first). */
export function assignMissingCards(d: DatabaseSync) {
  const rows = d.prepare("SELECT id, address_json, card_json FROM customer ORDER BY id").all() as unknown as {
    id: number;
    address_json: string;
    card_json: string | null;
  }[];
  const used = new Set(rows.filter((r) => r.card_json).map((r) => (JSON.parse(r.card_json!) as { number: string }).number));
  const upd = d.prepare("UPDATE customer SET card_json = ? WHERE id = ?");
  // Correct numbers that don't match what their Stripe token really charges.
  for (const r of rows) {
    if (!r.card_json) continue;
    const card = JSON.parse(r.card_json) as { number: string; expiry: string; cvc: string };
    const fixed = CARD_NUMBER_FIXES[card.number];
    if (fixed) {
      used.delete(card.number);
      used.add(fixed);
      r.card_json = JSON.stringify({ ...card, number: fixed });
      upd.run(r.card_json, r.id);
    }
  }
  for (const r of rows) {
    if (r.card_json) continue;
    const card = pickTestCard((JSON.parse(r.address_json) as { country: string }).country, used);
    used.add(card.number);
    upd.run(JSON.stringify(card), r.id);
  }

  // Worldpay test cards (Worldpay rejects Stripe's test numbers).
  const wpRows = d.prepare("SELECT id, worldpay_card_json FROM customer ORDER BY id").all() as unknown as { id: number; worldpay_card_json: string | null }[];
  const wpUsed = new Set(wpRows.filter((r) => r.worldpay_card_json).map((r) => (JSON.parse(r.worldpay_card_json!) as { number: string }).number));
  const wpUpd = d.prepare("UPDATE customer SET worldpay_card_json = ? WHERE id = ?");
  for (const r of wpRows) {
    if (r.worldpay_card_json) continue;
    const card = pickWorldpayCard(wpUsed);
    wpUsed.add(card.number);
    wpUpd.run(JSON.stringify(card), r.id);
  }
}

export function db(): DatabaseSync {
  if (!g.__db) g.__db = init();
  return g.__db;
}

export function getSetting(key: string, fallback: string): string {
  const row = db().prepare("SELECT value FROM setting WHERE key = ?").get(key) as { value: string } | undefined;
  return row?.value ?? fallback;
}

export function setSetting(key: string, value: string) {
  db().prepare("INSERT INTO setting(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}

export function nowIso() {
  return new Date().toISOString();
}
