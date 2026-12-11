const textLists = [
  "aliases",
  "parameters",
  "versions",
  "category",
  "trainingData",
  "trainingMethods",
  "supportedLanguages",
  "medicalSpecialties",
  "clinicalApplications",
  "capabilities",
  "strengths",
  "limitations",
  "safetyConsiderations",
] as const;
const textFields = [
  "developer",
  "releaseDate",
  "baseModel",
  "license",
  "accessType",
  "clinicalValidation",
  "architecture",
] as const;
export const linkLabels = {
  website: "وب‌سایت رسمی",
  github: "کد و پروژه",
  huggingface: "کارت و وزن‌های مدل",
  paper: "مقاله علمی",
};
export interface Source {
  title: string;
  url: string;
}
export interface Benchmark {
  dataset: string;
  score: string;
  context: string;
  source: string;
}
export type MedicalModel = {
  id: string;
  slug: string;
  name: string;
  logo?: string;
  releaseYear?: number;
  description: { fa?: string; en?: string };
  references: Source[];
  benchmarkResults: Benchmark[];
  links: Partial<Record<keyof typeof linkLabels, string>>;
} & Record<(typeof textLists)[number], string[]> &
  Partial<Record<(typeof textFields)[number], string>>;

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw Error("Expected an object");
  return value as Record<string, unknown>;
}
function string(value: unknown) {
  if (typeof value !== "string" || !value.trim())
    throw Error("Expected non-empty text");
  return value.trim();
}
function optional(value: unknown) {
  return value == null || value === "" ? undefined : string(value);
}
function array<T>(value: unknown, read: (item: unknown) => T): T[] {
  if (value == null) return [];
  if (!Array.isArray(value)) throw Error("Expected a list");
  return value.map(read);
}
function slug(value: unknown) {
  const result = string(value);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(result))
    throw Error("Invalid id or slug");
  return result;
}
function url(value: unknown) {
  const result = new URL(string(value));
  if (result.protocol !== "https:" || result.username || result.password)
    throw Error("Expected an HTTPS source URL");
  return result.href;
}
export function parseModel(raw: string): MedicalModel {
  const v = object(JSON.parse(raw));
  const description = object(v.description ?? {});
  const links = object(v.links ?? {});
  const model: MedicalModel = {
    ...(Object.fromEntries(
      textLists.map((key) => [key, array(v[key], string)]),
    ) as Record<(typeof textLists)[number], string[]>),
    id: slug(v.id),
    slug: slug(v.slug),
    name: string(v.name),
    description: { fa: optional(description.fa), en: optional(description.en) },
    links: {},
    references: array(v.references, (item) => {
      const row = object(item);
      return { title: string(row.title), url: url(row.url) };
    }),
    benchmarkResults: array(v.benchmarkResults, (item) => {
      const row = object(item);
      return {
        dataset: string(row.dataset),
        score: string(row.score),
        context: string(row.context),
        source: url(row.source),
      };
    }),
  };
  for (const key of textFields) model[key] = optional(v[key]);
  if (model.releaseDate) {
    const date = new Date(model.releaseDate);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(model.releaseDate) ||
      !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 10) !== model.releaseDate
    )
      throw Error("Invalid releaseDate");
  }
  if (v.releaseYear != null) {
    if (
      typeof v.releaseYear !== "number" ||
      !Number.isInteger(v.releaseYear) ||
      v.releaseYear < 1000 ||
      v.releaseYear > 9999
    )
      throw Error("Invalid releaseYear");
    model.releaseYear = v.releaseYear;
  }
  if (model.releaseDate) {
    const year = Number(model.releaseDate.slice(0, 4));
    if (model.releaseYear != null && model.releaseYear !== year)
      throw Error("Inconsistent release year and date");
    model.releaseYear = year;
  }
  const logo = optional(v.logo);
  if (
    logo &&
    !/^\/medical\/logos\/[a-z\d_-]+\.(?:png|webp|jpg|svg)$/i.test(logo)
  )
    throw Error("Invalid local logo path");
  model.logo = logo;
  for (const key of Object.keys(linkLabels) as (keyof typeof linkLabels)[])
    if (optional(links[key])) model.links[key] = url(links[key]);
  return model;
}

export function loadCatalog(files: Record<string, string>) {
  const models: MedicalModel[] = [];
  const errors: string[] = [];
  const ids = new Set<string>(),
    slugs = new Set<string>();
  for (const [file, raw] of Object.entries(files).sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    try {
      const model = parseModel(raw);
      if (ids.has(model.id) || slugs.has(model.slug))
        throw Error("Duplicate id or slug");
      ids.add(model.id);
      slugs.add(model.slug);
      models.push(model);
    } catch (error) {
      errors.push(
        file +
          " — " +
          (error instanceof Error ? error.message : "Invalid record"),
      );
    }
  }
  return { models, errors };
}
