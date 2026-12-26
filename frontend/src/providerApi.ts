import { api } from "./api";
import type { Model } from "./types";
export type Summary = {
  status: string;
  total: number;
  added: number;
  updated: number;
  unchanged: number;
  absent: number;
  errors: number;
  unknown: number;
  deprecated: number;
  overrides: number;
  code?: string;
};
export type Config = {
  preset: string;
  name: string;
  base_url: string;
  api_key_env: string;
  auth_method: string;
  custom_auth_header: string;
  registry_provider: string;
  discovery_type: string;
  enabled: boolean;
  streaming_enabled: boolean;
};
export type Preset = Pick<
  Config,
  | "preset"
  | "base_url"
  | "name"
  | "registry_provider"
  | "discovery_type"
  | "auth_method"
> & {
  key_url: string;
  docs: string;
  logo_key: string;
  description: string;
  key_required: boolean;
};
export type Connection = Config & {
  id: number;
  has_key: boolean;
  version: string;
  count: number;
  sync_error?: string;
  last_sync?: string;
  sync: Summary;
};
export type Registry = {
  presets: Preset[];
  connections: Connection[];
  kinds: Record<string, string>;
  auth: Record<string, string>;
  types: string[];
  flags: string[];
  icons: string[];
  wires: string[];
  policies: Record<string, string>;
};
export type Row = Model & {
  provider_id?: number | null;
  model_id: string;
  model_type: string;
  enabled: boolean;
  ready: boolean;
  can_chat: boolean;
  overridden: boolean;
  change?: string;
};
export type Inventory = {
  models: Row[];
  summary?: Summary;
  history?: { started_at: string; summary: Summary }[];
};
export type Account = { id: number; user__username: string };
export type FormDataModel = Row & {
  input_price_per_million_usd?: string | null;
  cached_input_price_per_million_usd?: string | null;
  output_price_per_million_usd?: string | null;
  markup_percent?: string;
  adaptive_min_output: number | null;
  tokenizer_name: string;
  output_parameter: "max_tokens" | "max_completion_tokens";
  stream_usage_option: boolean;
  framing_tokens: number;
  reasoning_policy: string;
  auto_thinking: boolean;
  check_available: boolean;
  check_version: string;
  max_output_tokens: number;
  metadata: Record<string, string | string[]>;
  flags: Record<string, boolean | number>;
  reasoning: Record<string, unknown>;
  accounts: Account[];
  groups: number[];
  default_for_new_accounts: boolean;
  canonical_model: string;
  canonical_provider: string;
  detected: Record<string, unknown>;
  evidence: [string, unknown, string, string, string][];
};
export const endpoint = "admin/providers/";
export function get<T>(params = "", signal?: AbortSignal) {
  return api<T>(endpoint + params, "GET", undefined, signal);
}
export function post<T>(action: string, body: object, signal?: AbortSignal) {
  return api<T>(endpoint, "POST", { action, ...body }, signal);
}
