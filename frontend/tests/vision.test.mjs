import test from "node:test";
import assert from "node:assert/strict";
import { checkFiles, visionAllowed } from "../src/attachmentRules.ts";
import { composeMessages } from "../src/composeMessages.ts";

test("image input requires positive support across the selection", () => {
  const allowed = { id: 1, available: true, accepts_images: true };
  const models = [
    allowed,
    { ...allowed, id: 2, accepts_images: false },
    { ...allowed, id: 3, available: false },
  ];
  assert.ok(visionAllowed([1], models));
  for (const selected of [[], [1, 2], [2], [3], [1, 99]])
    assert.equal(visionAllowed(selected, models), false);
});
test("image preflight validates the entire batch and existing attachments", () => {
  const limits = { count: 3, bytes: 42 };
  const files = ["image/png", "image/jpeg", "image/webp"].map((type) => ({
    type,
    size: 42,
  }));
  assert.equal(checkFiles(files, 0, limits), "");
  assert.ok(checkFiles(files, 1, limits));
  for (const f of [{ size: 0 }, { size: 43 }, { type: "image/svg+xml" }])
    assert.ok(checkFiles([{ ...files[0], ...f }], 0, limits));
});
test("live partial messages preserve attachments and avoid duplicate images", () => {
  const turn = {
    role: "user",
    id: 12,
    request_id: "one",
    content: "",
    images: [{ id: "sample" }],
  };
  const rows = composeMessages({
    stored: [turn],
    live: { id: "one", messages: [{ ...turn, id: -1 }] },
    streaming: true,
  });
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].images, turn.images);
});
