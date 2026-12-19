/// <reference types="vite/client" />
import { loadCatalog } from "./schema";

// Import as text so even a JSON syntax error is isolated to its own record.
const files = import.meta.glob<string>("../data/medical-models/*.json", {
  eager: true,
  query: "?raw",
  import: "default",
});
const catalog = loadCatalog(files);
for (const error of catalog.errors) console.warn("Medical catalog:", error);
export const models = catalog.models;
export const catalogHasErrors = catalog.errors.length > 0;
