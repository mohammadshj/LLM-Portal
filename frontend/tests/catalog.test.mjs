import { matchesCheckpoint } from "../src/catalog/mapping.ts";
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

test("catalog documents match a published slug and have the expected file format", () => {
  const assets = new URL("../src/assets/medical-models/", import.meta.url);
  const slugs = new Set(loadCatalog(files).models.map((m) => m.slug));
  const previews = new Set();
  for (const name of readdirSync(assets)) {
    const [slug, ext] = name.split(".");
    assert.ok(slugs.has(slug), name);
    const signature = { pdf: "255044462d", png: "89504e470d0a1a0a", jpg: "ffd8ff", jpeg: "ffd8ff" }[ext];
    assert.ok(signature && name === slug + "." + ext, name);
    const data = readFileSync(new URL(name, assets));
    assert.equal(data.toString("hex", 0, signature.length / 2), signature, name);
    if (ext !== "pdf") {
      assert.ok(!previews.has(slug), "Duplicate preview for " + slug);
      previews.add(slug);
    }
  }
});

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

test("medical chat links require the exact published checkpoint and an available, priced model", () => {
  const { models } = loadCatalog(files);
  const profile = models.find((m) => m.slug === "meditron");
  const model = {
    provider: "openai",
    model_id: "epfl-llm/meditron-70b",
    available: true,
    enabled: true,
    input_price_per_million_rial: 0,
    output_price_per_million_rial: 0,
  };
  assert.ok(matchesCheckpoint(profile, model));
  assert.ok(
    matchesCheckpoint(profile, {
      ...model,
      model_id: "alias",
      canonical_model_id: model.model_id,
    }),
  );
  for (const change of [
    { provider: "demo" },
    { model_id: "epfl-llm/meditron-7b" },
    { model_id: "private/meditron-70b" },
    { available: false },
    { enabled: false },
    { available: undefined },
    { input_price_per_million_rial: null },
    { output_price_per_million_rial: null },
  ])
    assert.equal(matchesCheckpoint(profile, { ...model, ...change }), false);
  assert.equal(matchesCheckpoint({ links: {} }, model), false);
  assert.equal(
    matchesCheckpoint(
      { links: { huggingface: "https://other.example/" + model.model_id } },
      model,
    ),
    false,
  );
});
