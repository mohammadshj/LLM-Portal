import type { MedicalModel } from "./schema";

export function normalize(value: string) {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/ي|ى/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[\u064b-\u065f]/g, "")
    .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x6f0))
    .replace(/[\s\u200c-\u200d_-]+/g, "");
}
export function matches(model: MedicalModel, query: string) {
  const fields = [
    model.name,
    model.developer ?? "",
    ...model.aliases,
    ...model.category,
    ...model.clinicalApplications,
  ];
  return query
    .trim()
    .split(/\s+/)
    .every((word) =>
      fields.some((field) => normalize(field).includes(normalize(word))),
    );
}
export const facets = {
  releaseYear: "سال انتشار",
  accessType: "نوع دسترسی",
  parameters: "تعداد پارامترها",
  category: "دسته‌بندی",
  clinicalApplications: "کاربرد پزشکی",
};
export type Facet = keyof typeof facets;
export function facetValues(model: MedicalModel, facet: Facet): string[] {
  const value = model[facet];
  return Array.isArray(value) ? value : value ? [String(value)] : [];
}
export function searchModels(models: MedicalModel[], params: URLSearchParams) {
  const hits = models.filter(
    (m) =>
      matches(m, params.get("q") || "") &&
      (Object.keys(facets) as Facet[]).every(
        (key) =>
          !params.get(key) || facetValues(m, key).includes(params.get(key)!),
      ),
  );
  const sort = params.get("sort") || "name";
  const date = (m: MedicalModel) =>
    m.releaseDate ?? (m.releaseYear ? String(m.releaseYear) + "-01-01" : "");
  return hits.sort((a, b) => {
    if (sort === "newest" || sort === "oldest") {
      const x = date(a),
        y = date(b);
      if (!x || !y)
        return Number(!x) - Number(!y) || a.name.localeCompare(b.name);
      const delta = sort === "newest" ? y.localeCompare(x) : x.localeCompare(y);
      if (delta) return delta;
    }
    return (
      a.name.localeCompare(b.name, "en", { numeric: true }) *
      (sort === "reverse" ? -1 : 1)
    );
  });
}
