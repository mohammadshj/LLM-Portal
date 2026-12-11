import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { loadCatalog, parseModel } from "../src/catalog/schema.ts";
import { searchModels } from "../src/catalog/search.ts";

const directory = new URL("../src/data/medical-models/", import.meta.url);
const files = Object.fromEntries(
  readdirSync(directory)
    .filter((name) => name.endsWith(".json"))
    .map((name) => [name, readFileSync(new URL(name, directory), "utf8")]),
);
const template = readFileSync(
  new URL("../../templates/medical-model.template.json", import.meta.url),
  "utf8",
);
const seed = { id: "example", slug: "example", name: "Example" };

test("the published records and editorial template validate; all local logos exist", () => {
  const { models, errors } = loadCatalog(files);
  assert.deepEqual(errors, []);
  assert.equal(models.length, Object.keys(files).length);
  assert.ok(!models.some((m) => m.id === parseModel(template).id));
  for (const m of models) {
    if (m.logo)
      assert.ok(existsSync(new URL("../public" + m.logo, import.meta.url)));
  }
});
test("an incomplete valid record works; malformed JSON, unsafe URLs and duplicate identities are isolated", () => {
  const raw = (extra) => JSON.stringify({ ...seed, ...extra });
  const { models, errors } = loadCatalog({
    a: raw({}),
    b: "{",
    c: raw({ id: "second" }),
    d: raw({ slug: "other" }),
    e: raw({ links: { website: "javascript:void(0)" } }),
    f: raw({ releaseDate: "2023-02-31" }),
    g: raw({ benchmarkResults: [{ dataset: "example", score: "1%" }] }),
    h: raw({ parameters: [{}] }),
    i: raw({ id: "another", slug: "another", developer: null }),
  });
  assert.equal(models.length, 2);
  assert.equal(errors.length, 7);
  assert.deepEqual(models[0].versions, []);
});
test("Persian and English search intersects every facet and applies chronological sorting", () => {
  const models = Array.from({ length: 55 }, (_, index) =>
    parseModel(
      JSON.stringify({
        ...seed,
        id: "example-" + index,
        slug: "example-" + index,
        name: "Example " + index,
        developer: "Research Lab",
        aliases: ["كلينيك ۲"],
        releaseYear: 2020 + (index % 4),
        accessType: "پژوهشی",
        parameters: ["7B"],
        category: ["مولد"],
        clinicalApplications: ["پرسش و پاسخ"],
      }),
    ),
  );
  const params = new URLSearchParams({
    q: "کلینیک 2 lab",
    releaseYear: "2021",
    accessType: "پژوهشی",
    parameters: "7B",
    category: "مولد",
    clinicalApplications: "پرسش و پاسخ",
  });
  assert.equal(searchModels(models, params).length, 14);
  params.set("parameters", "13B");
  assert.equal(searchModels(models, params).length, 0);
  assert.equal(
    searchModels(models, new URLSearchParams("sort=newest"))[0].releaseYear,
    2023,
  );
  assert.equal(
    searchModels(models, new URLSearchParams("sort=oldest"))[0].releaseYear,
    2020,
  );
  assert.equal(
    searchModels(models, new URLSearchParams("sort=reverse"))[0].name,
    "Example 54",
  );
});
