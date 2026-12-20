import type { MedicalModel } from "./schema";
import type { Model } from "../types";

// A profile's published repository, never a partial name, identifies a checkpoint.
export function matchesCheckpoint(profile: MedicalModel, model: Model) {
  if (
    model.provider === "demo" ||
    !model.available ||
    model.enabled === false ||
    model.input_price_per_million_rial == null ||
    model.output_price_per_million_rial == null
  )
    return false;
  return sameRepository(profile, model);
}
export function sameRepository(profile: MedicalModel, model: Model) {
  const source = profile.links.huggingface;
  if (!source) return false;
  const url = new URL(source);
  if (url.hostname !== "huggingface.co") return false;
  const [owner, repo] = url.pathname.split("/").slice(1);
  if (!owner || !repo) return false;
  const checkpoint = owner + "/" + repo;
  return (
    model.model_id === checkpoint || model.canonical_model_id === checkpoint
  );
}
