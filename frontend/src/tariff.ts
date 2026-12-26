import type { Model } from "./types";

export const floatingNote =
  "تعرفه این مدل بر اساس نرخ دلار به‌روزرسانی می‌شود. نرخ محاسبه هزینه هر درخواست در زمان ارسال آن ثابت خواهد شد.";
export function rateLabel(m: Model) {
  if (m.pricing_currency !== "USD") return "تعرفه ثابت";
  if (m.pricing_status === "rate_unavailable")
    return "تعرفه شناور · نرخ معتبر در دسترس نیست";
  if (m.pricing_available === false) return "تعرفه شناور · خارج از دسترس";
  return "تعرفه شناور";
}
export const tehran = (date?: string | null) =>
  date
    ? new Date(date).toLocaleString("fa-IR", {
        timeZone: "Asia/Tehran",
        dateStyle: "short",
        timeStyle: "short",
      })
    : "—";
export function tariffFields(field: (name: string) => string) {
  return field("pricing_currency") === "USD"
    ? {
        pricing_currency: "USD",
        input_price_per_million_usd: field("incoming"),
        cached_input_price_per_million_usd: field("cached") || null,
        output_price_per_million_usd: field("outgoing"),
        markup_percent: field("markup"),
      }
    : {
        pricing_currency: "IRT",
        input_toman: field("input") || null,
        cached_input_toman: field("cached") || null,
        output_toman: field("output") || null,
      };
}
