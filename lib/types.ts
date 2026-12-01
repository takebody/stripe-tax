// Shared types (safe for client and server).

export type Env = "test" | "sandbox";
export type Mode = "stripe" | "worldpay";
export type TaxBehavior = "inclusive" | "exclusive";

export type Address = {
  line1: string;
  line2?: string;
  city: string;
  state?: string;
  postal_code: string;
  country: string;
};

export type Preset = {
  id: number;
  code: string;
  name: string;
  currency: string;
  default_tax_behavior: TaxBehavior;
  flag: string;
  sort: number;
  /** Local warehouse. When set, sent as ship_from_details so the sale is domestic; null = Stripe head office. */
  ship_from: Address | null;
};

export type Customer = {
  id: number;
  preset_id: number;
  user_no: string;
  name: string;
  email: string;
  address: Address;
  /** Test card used to auto-fill checkout (number without spaces, MM/YY). */
  card: TestCard | null;
  /** Worldpay test card (Worldpay rejects Stripe's test numbers). */
  worldpayCard: TestCard | null;
};

export type TestCard = { number: string; expiry: string; cvc: string };

export type Product = {
  id: number;
  name: string;
  tax_code: string;
  prices: Record<string, number>;
  sort: number;
};

export type DeliveryMethod = {
  id: number;
  name: string;
  badge: string;
  tax_code: string;
  prices: Record<string, number>;
  sort: number;
};

export type CartLine = { productId: number; qty: number };

export type CheckoutInput = {
  env: Env;
  presetId: number;
  customerId: number;
  items: CartLine[];
  deliveryId: number;
  taxBehavior: TaxBehavior;
  /** Overrides the preset currency (header currency selector). */
  currency?: string;
};

export type TaxBreakdownRow = {
  amount: number;
  inclusive: boolean;
  taxable_amount: number;
  taxability_reason: string;
  tax_rate_details: {
    country: string | null;
    state: string | null;
    percentage_decimal: string;
    tax_type: string | null;
    display_name?: string;
  } | null;
};

export type CalculationSummary = {
  id: string;
  currency: string;
  amount_total: number;
  tax_amount_exclusive: number;
  tax_amount_inclusive: number;
  expires_at: number | null;
  subtotal: number;
  shipping: number;
  tax_breakdown: TaxBreakdownRow[];
  lines: { reference: string; amount: number; amount_tax: number; quantity: number; tax_code: string }[];
  shipping_tax: number;
  request: Record<string, unknown>;
};

export type OrderStatus = "pending" | "paid" | "failed" | "refunded" | "partially_refunded";

export type OrderRow = {
  id: string;
  env: Env;
  mode: Mode;
  pg_mock: number;
  preset_code: string;
  customer_json: string;
  currency: string;
  tax_behavior: TaxBehavior;
  subtotal: number;
  shipping: number;
  tax_amount: number;
  total: number;
  status: OrderStatus;
  status_detail: string | null;
  tax_calculation_id: string;
  tax_transaction_id: string | null;
  pg_payment_id: string | null;
  calculation_json: string | null;
  pg_data_json: string | null;
  created_at: string;
};

/** What one refund reversed, per original tax line (amounts positive, smallest unit). */
export type RefundLine = { reference: string; quantity: number; amount: number; amount_tax: number };
export type RefundBreakdown = { lines: RefundLine[]; shipping: { amount: number; amount_tax: number } };

export type RefundRequest =
  | { type: "full" }
  | { type: "partial"; lines: { reference: string; quantity: number }[]; shipping: boolean }
  | { type: "amount"; amount: number };

export type MockResult = "success" | "refused" | "timeout";
