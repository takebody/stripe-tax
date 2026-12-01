import "server-only";
import { db } from "./db";
import type { Address, Customer, DeliveryMethod, Preset, Product, TestCard } from "./types";

type PresetRow = Omit<Preset, "ship_from"> & { ship_from_json: string | null };
const toPreset = ({ ship_from_json, ...rest }: PresetRow): Preset => ({
  ...rest,
  ship_from: ship_from_json ? (JSON.parse(ship_from_json) as Address) : null,
});

export function listPresets(): Preset[] {
  return (db().prepare("SELECT * FROM country_preset ORDER BY sort, id").all() as unknown as PresetRow[]).map(toPreset);
}

export function getPreset(id: number): Preset | undefined {
  const r = db().prepare("SELECT * FROM country_preset WHERE id = ?").get(id) as unknown as PresetRow | undefined;
  return r ? toPreset(r) : undefined;
}

type CustomerRow = Omit<Customer, "address" | "card" | "worldpayCard"> & { address_json: string; card_json: string | null; worldpay_card_json: string | null };
const toCustomer = (r: CustomerRow): Customer => {
  const { address_json, card_json, worldpay_card_json, ...rest } = r;
  return {
    ...rest,
    address: JSON.parse(address_json) as Address,
    card: card_json ? (JSON.parse(card_json) as TestCard) : null,
    worldpayCard: worldpay_card_json ? (JSON.parse(worldpay_card_json) as TestCard) : null,
  };
};

export function listCustomers(): Customer[] {
  return (db().prepare("SELECT * FROM customer ORDER BY preset_id, id").all() as unknown as CustomerRow[]).map(toCustomer);
}

export function getCustomer(id: number): Customer | undefined {
  const r = db().prepare("SELECT * FROM customer WHERE id = ?").get(id) as unknown as CustomerRow | undefined;
  return r ? toCustomer(r) : undefined;
}

type PricedRow = { prices_json: string };
function toPriced<T extends PricedRow>(r: T) {
  const { prices_json, ...rest } = r;
  return { ...rest, prices: JSON.parse(prices_json) as Record<string, number> };
}

export function listProducts(): Product[] {
  return (db().prepare("SELECT * FROM product ORDER BY sort, id").all() as unknown as (Omit<Product, "prices"> & PricedRow)[]).map(toPriced) as Product[];
}

export function getProduct(id: number): Product | undefined {
  const r = db().prepare("SELECT * FROM product WHERE id = ?").get(id) as unknown as (Omit<Product, "prices"> & PricedRow) | undefined;
  return r ? (toPriced(r) as Product) : undefined;
}

export function listDeliveries(): DeliveryMethod[] {
  return (db().prepare("SELECT * FROM delivery_method ORDER BY sort, id").all() as unknown as (Omit<DeliveryMethod, "prices"> & PricedRow)[]).map(toPriced) as DeliveryMethod[];
}

export function getDelivery(id: number): DeliveryMethod | undefined {
  const r = db().prepare("SELECT * FROM delivery_method WHERE id = ?").get(id) as unknown as (Omit<DeliveryMethod, "prices"> & PricedRow) | undefined;
  return r ? (toPriced(r) as DeliveryMethod) : undefined;
}
