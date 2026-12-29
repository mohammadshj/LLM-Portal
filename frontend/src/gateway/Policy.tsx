import { Feedback, useCommit, useResource } from "../admin/common";
import type { Config } from "./shared";
type Policy = Config & {
  max_bytes: number;
  max_messages: number;
  timeout: number;
  retention_days: number;
};
const fields = [
  ["default_days", "اعتبار پیش‌فرض (روز)", 3650],
  ["max_days", "حداکثر اعتبار (روز)", 3650],
  ["warning_days", "هشدار انقضا (روز)", 3650],
  ["rpm", "درخواست در دقیقه", 100000],
  ["tpm", "توکن در دقیقه", 2000000000],
  ["concurrency", "هم‌زمانی", 1000],
  ["max_bytes", "حداکثر حجم (بایت)", 1048576],
  ["max_messages", "تعداد پیام", 1000],
  ["timeout", "مهلت (ثانیه)", 600],
  ["retention_days", "نگهداری سوابق غیرمالی (روز)", 3650],
] as const;
export default function PolicyForm() {
  const path = "api-keys/settings/";
  const { data, error, refresh } = useResource<Policy>(path);
  const { ask, dialog } = useCommit();
  if (!data) return <Feedback error={error} retry={refresh} />;
  return (
    <section className="adm-card adm-system">
      <h2>تنظیمات درگاه API</h2>
      <form
        className="adm-form"
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          const amount = String(form.get("limit"));
          const body = {
            enabled: form.has("enabled"),
            base_url: form.get("url"),
            limit_rial: amount ? Math.round(Number(amount) * 10) : null,
            ...Object.fromEntries(
              fields.map(([k]) => [k, Number(form.get(k))]),
            ),
          };
          ask({
            path,
            body,
            text: "تنظیمات درگاه و دسترسی عمومی به API ذخیره شود؟",
            done: refresh,
          });
        }}
      >
        <label>
          <input type="checkbox" name="enabled" defaultChecked={data.enabled} />
          فعال‌سازی درگاه عمومی
        </label>
        <label>
          نشانی عمومی (اختیاری)
          <input
            type="url"
            name="url"
            dir="ltr"
            defaultValue={data.base_url}
            placeholder="https://api.example.com/v1"
          />
        </label>
        <small>
          در صورت خالی بودن نشانی، دامنه فعلی پورتال استفاده می‌شود. سهمیه‌ها و
          سقف هزینهٔ پیش‌فرض فقط برای کلیدهای جدید اعمال می‌شوند. اسناد مالی و
          درخواست‌های مرتبط با آن‌ها حفظ می‌شوند.
        </small>
        <div className="field-grid">
          {fields.map(([name, label, max]) => (
            <label key={name}>
              {label}
              <input
                type="number"
                dir="ltr"
                name={name}
                defaultValue={data[name]}
                max={max}
                min={name === "warning_days" ? 0 : 1}
                required
              />
            </label>
          ))}
          <label>
            سقف پیش‌فرض به تومان
            <input
              type="number"
              dir="ltr"
              min="0"
              max="100000000000000"
              step="0.1"
              name="limit"
              placeholder="نامحدود"
              defaultValue={data.limit_rial == null ? "" : data.limit_rial / 10}
            />
          </label>
        </div>
        <button className="primary">ذخیره تنظیمات API</button>
      </form>
      {dialog}
    </section>
  );
}
