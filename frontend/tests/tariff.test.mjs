import test from "node:test";
import assert from "node:assert/strict";
import { tariffFields, rateLabel, tehran } from "../src/tariff.ts";
import { priced, money } from "../src/credit.ts";
import { available } from "../src/preferences.ts";

test("USD fields remain decimal strings, independent fixed prices are excluded", () => {
  const form = {
    pricing_currency: "USD",
    input: "0",
    output: "0",
    incoming: "0.00000001",
    cached: "0.00000002",
    outgoing: "8",
    markup: "0",
  };
  assert.deepEqual(
    tariffFields((k) => form[k]),
    {
      pricing_currency: "USD",
      input_price_per_million_usd: "0.00000001",
      cached_input_price_per_million_usd: "0.00000002",
      output_price_per_million_usd: "8",
      markup_percent: "0",
    },
  );
  form.pricing_currency = "IRT";
  form.cached = "0";
  assert.deepEqual(
    tariffFields((k) => form[k]),
    { pricing_currency: "IRT", input_toman: "0", cached_input_toman: "0", output_toman: "0" },
  );
  form.cached = "";
  assert.equal(tariffFields((k) => form[k]).cached_input_toman, null);
  form.pricing_currency = "USD";
  assert.equal(tariffFields((k) => form[k]).cached_input_price_per_million_usd, null);
});
test("unavailable never appears free or selectable; valid effective prices render in toman", () => {
  const model = {
    pricing_currency: "USD",
    pricing_status: "rate_unavailable",
    available: false,
    input_price_per_million_rial: null,
    output_price_per_million_rial: null,
  };
  assert.equal(available(model), false);
  assert.equal(priced(model), false);
  assert.match(rateLabel(model), /نرخ معتبر در دسترس نیست/);
  assert.equal(money(3000000), "۳۰۰٬۰۰۰ تومان");
  assert.match(tehran("2026-01-01T10:00:00Z"), /۱۳:۳۰/);
  assert.ok(
    available({
      ...model,
      available: true,
      pricing_status: "ok",
      input_price_per_million_rial: 0,
      output_price_per_million_rial: 0,
    }),
  );
});
