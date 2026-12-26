import { Select } from "./Select";
import { tehran, rateLabel, floatingNote } from "./tariff";
import { money, priced } from "./credit";
import { useState } from "react";
import {
  Eye,
  AudioLines,
  Video,
  Lightbulb,
  Wrench,
  Network,
  Image,
  Radio,
  Braces,
  FileText,
  Code,
  Shield,
  Speech,
  Search,
  Layers,
  type LucideIcon,
} from "lucide-react";
import type { Model } from "./types";
import "./modelCatalog.css";

export const labels: Record<string, string> = {
  vision: "بینایی",
  image_input: "ورودی تصویر",
  audio_input: "ورودی صوت",
  video_input: "ورودی ویدئو",
  reasoning: "استدلال",
  tool_calling: "ابزار",
  embedding: "بردارسازی",
  reranking: "بازرتبه‌بندی",
  image_generation: "تولید تصویر",
  image_editing: "ویرایش تصویر",
  streaming: "پاسخ جریانی",
  structured_output: "خروجی ساختاریافته",
  text_input: "ورودی متن",
  text_generation: "تولید متن",
  audio_output: "خروجی صوت",
  speech_recognition: "تشخیص گفتار",
  text_to_speech: "تبدیل متن به گفتار",
  video_generation: "تولید ویدئو",
  pdf_input: "ورودی PDF",
  file_input: "ورودی فایل",
  thinking: "تفکر",
  reasoning_effort: "کنترل استدلال",
  function_calling: "فراخوانی تابع",
  parallel_tool_calling: "ابزارهای موازی",
  json_mode: "حالت JSON",
  moderation: "پالایش محتوا",
  code_generation: "تولید کد",
  web_search: "جست‌وجوی وب",
  prompt_caching: "کش ورودی",
  multimodal_input: "ورودی چندرسانه‌ای",
  multimodal_output: "خروجی چندرسانه‌ای",
  chat_completions: "تکمیل گفتگو",
  temperature: "دما",
  top_p: "Top P",
  chat: "گفتگو",
  audio: "صوت",
  other: "سایر",
  unknown: "نامشخص",
};
const sources: Record<string, string> = {
  manual: "تنظیم مدیر",
  registry: "کاتالوگ",
  provider: "اعلام سرویس",
  probe: "آزمون",
};
const icons: Record<string, LucideIcon> = {
  vision: Eye,
  image_input: Eye,
  audio_input: AudioLines,
  video_input: Video,
  reasoning: Lightbulb,
  tool_calling: Wrench,
  embedding: Network,
  reranking: Layers,
  image_generation: Image,
  streaming: Radio,
  structured_output: Braces,
  file_input: FileText,
  pdf_input: FileText,
  moderation: Shield,
  code_generation: Code,
  web_search: Search,
  audio_output: Speech,
  video_generation: Video,
};

export function ModelIcon({
  name,
  logo,
}: {
  name: string;
  logo?: string | null;
}) {
  const [failed, setFailed] = useState("");
  return (
    <span className="model-logo" aria-hidden="true">
      {logo && logo !== failed && /^[a-z0-9-]+$/.test(logo) ? (
        <img
          src={"/model-icons/" + logo + ".svg"}
          onError={() => setFailed(logo)}
          alt=""
        />
      ) : (
        name.trim().slice(0, 1).toUpperCase()
      )}
    </span>
  );
}
export function CapabilityIcons({ model }: { model: Model }) {
  const [hint, setHint] = useState("");
  return (
    <span className="cap-icons">
      {Object.entries(icons)
        .filter(
          ([k]) =>
            model.capabilities?.[k] === true &&
            !(k === "image_input" && model.capabilities.vision),
        )
        .slice(0, 7)
        .map(([k, Icon]) => (
          <button
            key={k}
            type="button"
            className={"cap cap-" + k}
            aria-label={labels[k]}
            onMouseEnter={() => setHint(k)}
            onMouseLeave={() => setHint("")}
            onFocus={() => setHint(k)}
            onBlur={() => setHint("")}
            onClick={() => setHint(k)}
          >
            <Icon />
            {hint === k && (
              <span role="tooltip">
                {labels[k]}
                {model.sources?.[k]
                  ? " · " + (sources[model.sources[k]] || model.sources[k])
                  : ""}
              </span>
            )}
          </button>
        ))}
    </span>
  );
}
export function matches(m: Model, query: string, flag: string) {
  return (
    (!flag || m.capabilities?.[flag] === true) &&
    [m.name, m.model_id, m.provider_name, m.organization, m.family].some((v) =>
      v?.toLowerCase().includes(query.trim().toLowerCase()),
    )
  );
}
export function CapabilityFilters({
  models,
  flag,
  setFlag,
}: {
  models: Model[];
  flag: string;
  setFlag: (v: string) => void;
}) {
  const options = Object.keys(labels).filter((k) =>
    models.some((m) => m.capabilities?.[k] === true),
  );
  if (!options.length) return null;
  return (
    <div className="cap-filters">
      {options.slice(0, 5).map((k) => {
        const Icon = icons[k] || Layers;
        return (
          <button
            type="button"
            key={k}
            aria-pressed={flag === k}
            onClick={() => setFlag(flag === k ? "" : k)}
          >
            <Icon />
            {labels[k]}
          </button>
        );
      })}
      {options.length > 5 && (
        <Select
          aria-label="فیلتر قابلیت"
          value={flag}
          onChange={(e) => setFlag(e.target.value)}
        >
          <option value="">همهٔ قابلیت‌ها</option>
          {options.map((k) => (
            <option key={k} value={k}>
              {labels[k]}
            </option>
          ))}
        </Select>
      )}
    </div>
  );
}
export function ModelDetails({
  model: m,
  showTariffs = true,
}: {
  model: Model;
  showTariffs?: boolean;
}) {
  const specs = m.specs || {};
  const rows: [string, unknown][] = [
    ["تعرفه", rateLabel(m)],
    [
      "ورودی هر میلیون",
      showTariffs
        ? priced(m)
          ? money(m.input_price_per_million_rial!)
          : "ناموجود"
        : null,
    ],
    [
      "ورودی کش‌شده هر میلیون",
      showTariffs && priced(m) && m.cached_input_price_per_million_rial != null
        ? money(m.cached_input_price_per_million_rial)
        : null,
    ],
    [
      "خروجی هر میلیون",
      showTariffs
        ? priced(m)
          ? money(m.output_price_per_million_rial!)
          : "ناموجود"
        : null,
    ],
    [
      "زمان نرخ (تهران)",
      m.exchange_rate_updated_at ? tehran(m.exchange_rate_updated_at) : null,
    ],
    ["زمان محاسبه", m.pricing_currency === "USD" ? floatingNote : null],
    ["سرویس", m.provider_name],
    ["شناسه", m.model_id],
    ["شناسه مرجع", m.canonical_model_id],
    ["سازنده", m.organization],
    ["توسعه‌دهنده", specs.developer],
    ["انتشار", specs.release_date],
    ["دانش تا", specs.knowledge_cutoff],
    ["خانواده", m.family],
    ["نوع", labels[m.model_type || "unknown"]],
    ["تطبیق هویت", m.metadata_status],
    ["ظرفیت زمینه", specs.context_window],
    ["حداکثر ورودی", specs.max_input_tokens],
    ["حداکثر خروجی", specs.max_output_tokens],
    ["ورودی", specs.input_modalities],
    ["خروجی", specs.output_modalities],
    [
      "سطوح استدلال",
      m.reasoning_profile.controls
        .find((c) => c.type === "effort")
        ?.options?.map((o) => o.value),
    ],
    ["پارامترها", specs.supported_parameters],
    ["مسیرها", specs.endpoints],
    [
      "قابلیت‌ها",
      Object.keys(m.capabilities || {})
        .filter((k) => m.capabilities?.[k])
        .map((k) => labels[k] || k),
    ],
  ];
  return (
    <dl className="model-specs">
      {rows.map(
        ([title, value]) =>
          value != null &&
          String(value) !== "" && (
            <div key={title}>
              <dt>{title}</dt>
              <dd dir="auto">
                {Array.isArray(value)
                  ? value.join(" · ")
                  : typeof value === "number"
                    ? value.toLocaleString("en")
                    : String(value)}
              </dd>
            </div>
          ),
      )}
    </dl>
  );
}
