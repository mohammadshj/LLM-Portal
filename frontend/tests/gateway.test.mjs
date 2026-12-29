import test from "node:test";
import assert from "node:assert/strict";
import { isoDay, instant, local } from "../src/gateway/dates.ts";
import { adminSection } from "../src/admin/routes.ts";

test("gateway routes preserve the session and administrator boundaries", () => {
  assert.equal(adminSection("/api-keys/"), null);
  assert.equal(adminSection("/settings/api-keys/"), "api-keys");
  assert.equal(adminSection("/settings/api-usage/"), "api-usage");
});
test("Tehran dates accept Persian and Latin digits, reject invalid days and round-trip midnight", () => {
  assert.equal(isoDay("۱۴۰۳/۱۲/۳۰"), "2025-03-20");
  assert.equal(isoDay("1404/12/30"), "");
  assert.equal(instant("۱۴۰۴/۱/۱", "00:00"), "2025-03-20T20:30:00.000Z");
  assert.equal(instant("1404/01/01", "24:00"), "");
  for (const date of ["2026-03-21T18:24:00Z", "2027-01-02T21:21:00Z"]) {
    const input = new Date(date);
    assert.equal(instant(...local(input)), input.toISOString());
  }
});
