// Stripe test cards that succeed, with their test PaymentMethod tokens.
// Each customer gets a distinct card so payments are easy to trace by last 4 digits.
// Country-specific cards are preferred for customers in that country.
//
// Numbers below are what each token REALLY charges (checked against the sandbox, 2026-11-30):
// the docs pair pm_card_discover / pm_card_amex with other numbers, so those differ from the docs.
// Every last 4 is unique. pm_card_jcb (****0000), pm_card_ca (****0000) and pm_card_unionpay (****0005)
// are left out because their last 4 collide with GB / GB debit.

export type TestCardDef = { number: string; pm: string; label: string; country?: string };

export const TEST_CARDS: TestCardDef[] = [
  { number: "4242424242424242", pm: "pm_card_us", label: "Visa (US)", country: "US" },
  { number: "5555555555554444", pm: "pm_card_mastercard", label: "Mastercard", country: "US" },
  { number: "6011000990139424", pm: "pm_card_discover", label: "Discover", country: "US" },
  { number: "4000056655665556", pm: "pm_card_visa_debit", label: "Visa debit", country: "US" },
  { number: "4000008260000000", pm: "pm_card_gb", label: "Visa (GB)", country: "GB" },
  { number: "4000058260000005", pm: "pm_card_gb_debit", label: "Visa debit (GB)", country: "GB" },
  { number: "4000002760000016", pm: "pm_card_de", label: "Visa (DE)", country: "DE" },
  { number: "4000000360000006", pm: "pm_card_au", label: "Visa (AU)", country: "AU" },
  { number: "371449635398431", pm: "pm_card_amex", label: "American Express" },
  { number: "5200828282828210", pm: "pm_card_mastercard_debit", label: "Mastercard debit" },
  { number: "3056930009020004", pm: "pm_card_diners", label: "Diners Club" },
];

/** Old numbers that don't match what the token charges → corrected number. */
export const CARD_NUMBER_FIXES: Record<string, string> = {
  "6011111111111117": "6011000990139424",
  "378282246310005": "371449635398431",
};

/**
 * Worldpay (Access Worldpay Try) rejects Stripe's test numbers ("Card number is invalid"),
 * so each customer also gets a Worldpay test card. All verified as "authorized" on Try
 * (2026-12-01). Last 4 digits are unique and don't overlap the Stripe cards above.
 */
export const WORLDPAY_TEST_CARDS: { number: string; label: string }[] = [
  { number: "4444333322221111", label: "Visa" },
  { number: "4000000000001091", label: "Visa" },
  { number: "5454545454545454", label: "Mastercard" },
  { number: "2221000000000009", label: "Mastercard (2-series)" },
  { number: "5163613613613613", label: "Mastercard" },
  { number: "343434343434343", label: "American Express" },
  { number: "370000000000002", label: "American Express" },
  { number: "378282246310005", label: "American Express" },
  { number: "6759649826438453", label: "Maestro" },
];

export function findWorldpayCard(number: string) {
  const n = normalizeCardNumber(number);
  return WORLDPAY_TEST_CARDS.find((c) => c.number === n);
}

const cvcFor = (n: string) => (n.startsWith("34") || n.startsWith("37") ? "1234" : "123");

export function pickWorldpayCard(used: Set<string>) {
  const card = WORLDPAY_TEST_CARDS.find((c) => !used.has(c.number)) ?? WORLDPAY_TEST_CARDS[0];
  return { number: card.number, expiry: "12/30", cvc: cvcFor(card.number) };
}

export const normalizeCardNumber = (n: string) => n.replace(/\D/g, "");

export function findTestCard(number: string) {
  const n = normalizeCardNumber(number);
  return TEST_CARDS.find((c) => c.number === n);
}

/** Picks an unused card, preferring ones issued in the customer's country. */
export function pickTestCard(country: string, used: Set<string>) {
  const free = TEST_CARDS.filter((c) => !used.has(c.number));
  const card = free.find((c) => c.country === country) ?? free.find((c) => !c.country) ?? free[0] ?? TEST_CARDS[0];
  const cvc = card.number.startsWith("34") || card.number.startsWith("37") ? "1234" : "123";
  return { number: card.number, expiry: "12/30", cvc };
}

export const last4 = (n: string) => normalizeCardNumber(n).slice(-4);
