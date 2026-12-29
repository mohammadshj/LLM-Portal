import { useState } from "react";
import { Dialog } from "../ui";
import { Funds } from "./People";
import { Feedback, stamp, useResource } from "./common";
import { tehran } from "../tariff";
import { money } from "../credit";
const labels: Record<string, string> = {
  user__username: "کاربر",
  model__name: "مدل",
  model_name_snapshot: "نام مدل هنگام پذیرش",
  pricing_currency_snapshot: "واحد تعرفه",
  input_price_usd_snapshot: "ورودی دلار در میلیون",
  cached_input_price_usd_snapshot: "ورودی کش‌شده دلار در میلیون",
  output_price_usd_snapshot: "خروجی دلار در میلیون",
  markup_percent_snapshot: "درصد افزوده",
  exchange_rate_snapshot_rial: "نرخ دلار هنگام ارسال",
  exchange_rate_source_snapshot: "منبع نرخ",
  exchange_rate_timestamp_snapshot: "زمان نرخ به وقت تهران",
  raw_cost_usd: "برآورد خام سرویس (دلار)",
  raw_cost_rial: "برآورد خام سرویس (تومان)",
  model__connection__name: "اتصال",
  created_by__username: "عامل",
  created_at: "زمان",
  kind: "نوع",
  operation: "عملیات",
  requested_rial: "مبلغ درخواست",
  amount_rial: "مبلغ ثبت‌شده",
  balance_after_rial: "مانده",
  description: "دلیل",
  refund_of_id: "تراکنش اصلی",
  reference: "مرجع",
  request_id: "شناسه درخواست",
  reply_id: "شناسه پاسخ",
  api_request__key_id: "شناسه کلید API",
  api_request__key__name: "نام کلید API",
  status: "وضعیت",
  source: "منبع",
  input_price: "تعرفهٔ ورودی هر میلیون",
  cached_input_price_snapshot_rial: "تعرفهٔ ورودی کش‌شده هر میلیون",
  output_price: "تعرفهٔ خروجی هر میلیون",
  reserved_rial: "رزرو",
  calculated_rial: "هزینه محاسبه‌شده",
  uncovered_rial: "هزینه پوشش‌نداده",
  input_tokens: "توکن ورودی",
  output_tokens: "توکن خروجی",
  reasoning_tokens: "توکن استدلال",
  cached_input_tokens: "توکن کش‌شده",
  total_tokens: "کل توکن",
  unsplit_tokens: "توکن تفکیک‌نشده",
};
export default function Posting({
  id,
  close,
  done,
}: {
  id: number;
  close: () => void;
  done: () => void;
}) {
  const { data, error, refresh } = useResource<
    Record<string, string | number | null>
  >("transactions/" + id + "/");
  const [refund, set] = useState(false);
  return (
    <Dialog title={"تراکنش شمارهٔ " + id} onClose={close}>
      {!data ? (
        <Feedback error={error} retry={refresh} />
      ) : (
        <div className="adm-form">
          {Object.entries(labels).map(([k, label]) => {
            const v = data[k];
            return v != null && v !== "" ? (
              <div className="adm-line" key={k}>
                <small>{label}</small>
                <bdi>
                  {k === "exchange_rate_timestamp_snapshot"
                    ? tehran(String(v))
                    : k === "created_at"
                      ? stamp(String(v))
                      : k.endsWith("_rial") || k.endsWith("_price")
                        ? money(Number(v))
                        : v}
                </bdi>
              </div>
            ) : null;
          })}
          {data.raw_cost_usd != null && (
            <small>
              هزینه خام برآوردی بر اساس تعرفه و مصرف ثبت‌شده است و ممکن است با
              صورتحساب سرویس تفاوت داشته باشد.
            </small>
          )}
          {data.kind === "usage" && Number(data.amount_rial) < 0 && (
            <button onClick={() => set(true)}>بازپرداخت مصرف</button>
          )}
          {refund && (
            <Funds
              accounts={[
                {
                  id: Number(data.user_id),
                  username: String(data.user__username),
                },
              ]}
              refund={id}
              close={() => set(false)}
              done={done}
            />
          )}
        </div>
      )}
    </Dialog>
  );
}
