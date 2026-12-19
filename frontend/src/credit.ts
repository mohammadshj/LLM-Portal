import type { Credit, Model } from "./types";

const currency = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 1 });
export function money(rial: number) {
  return currency.format(rial / 10) + " تومان";
}

export function applyCredit<T extends Credit>(current: T, snapshot: Credit): T {
  return snapshot.credit_version >= current.credit_version
    ? { ...current, ...snapshot }
    : current;
}

export function priced(model: Model) {
  return (
    model.input_price_per_million_rial != null &&
    model.output_price_per_million_rial != null
  );
}

// Unlike randomUUID(), getRandomValues() is available on non-HTTPS origins.
// Keep a cryptographically random UUID v4 for server-side idempotency.
export function creditReference() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}
