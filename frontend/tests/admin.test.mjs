import test from "node:test";
import assert from "node:assert/strict";
import { adminSection } from "../src/admin/routes.ts";

test("settings, nested and legacy provider addresses use the same guarded area", () => {
  for (const [url, key] of [
    ["/settings", ""],
    ["/settings/", ""],
    ["/providers/?provider=4", "providers"],
    ["/settings/providers/", "providers"],
    ["/settings/users?group=3", "users"],
    ["/settings/new/section/", "new/section"],
    ["/settings-extra", null],
    ["/providers/stats/", null],
    ["/api/admin/users/", null],
    ["/admin/", null],
    ["/?billing=users", null],
    ["/chat", null],
  ])
    assert.equal(
      adminSection(new URL(url, "https://portal.example").pathname),
      key,
    );
});
