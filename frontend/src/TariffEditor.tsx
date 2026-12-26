import { Select } from "./Select";
import { useEffect, useState } from "react";
import { api } from "./api";
import { money } from "./credit";
import type { FormDataModel } from "./providerApi";
import { tehran } from "./tariff";

type Preview = {
  rate: { toman: string; market: string; expires: string } | null;
  incoming?: number[];
  cached?: number[];
  outgoing?: number[];
};
export function TariffEditor({ model }: { model?: FormDataModel }) {
  const [currency, change] = useState(model?.pricing_currency ?? "IRT");
  const [incoming, input] = useState(model?.input_price_per_million_usd ?? "");
  const [cached, setCached] = useState(
    model?.cached_input_price_per_million_usd ?? "",
  );
  const [outgoing, output] = useState(
    model?.output_price_per_million_usd ?? "",
  );
  const [markup, mark] = useState(model?.markup_percent ?? "0");
  const [preview, set] = useState<Preview>();
  const [error, fail] = useState("");
  const dynamic = currency === "USD";
  useEffect(() => {
    if (!dynamic) return;
    const c = new AbortController();
    set(undefined);
    fail("");
    const refresh = () =>
      api<Preview>(
        "admin/exchange-rate/",
        "POST",
        {
          confirm: true,
          action: "preview",
          incoming: incoming || "0",
          cached: cached || incoming || "0",
          outgoing: outgoing || "0",
          markup: markup || "0",
        },
        c.signal,
      )
        .then((data) => {
          if (!c.signal.aborted) {
            set(data);
            fail("");
          }
        })
        .catch((e) => {
          if (!c.signal.aborted) {
            fail(e.message);
            set(undefined);
          }
        });
    const timer = setTimeout(refresh, 280);
    const interval = setInterval(refresh, 60000);
    return () => {
      clearTimeout(timer);
      clearInterval(interval);
      c.abort();
    };
  }, [dynamic, incoming, cached, outgoing, markup]);
  const rate = preview?.rate;
  const fixed = model?.pricing_currency !== "USD";
  return (
    <>
      <h3>تعرفهٔ فروش · برای یک میلیون توکن</h3>
      <label>
        نوع قیمت‌گذاری
        <Select
          name="pricing_currency"
          value={currency}
          onChange={(e) => change(e.target.value as "IRT" | "USD")}
        >
          <option value="IRT">تعرفه ثابت تومانی</option>
          <option value="USD">تعرفه شناور دلاری</option>
        </Select>
      </label>
      {!dynamic ? (
        <div className="field-grid tariff-fields" key="irt">
          <label>
            تعرفه ورودی (تومان)
            <input
              type="number"
              dir="ltr"
              name="input"
              min="0"
              max="100000000000"
              step="0.1"
              required={!fixed}
              defaultValue={
                fixed && model?.input_price_per_million_rial != null
                  ? model.input_price_per_million_rial / 10
                  : ""
              }
            />
          </label>
          <label>
            ورودی کش‌شده (تومان، اختیاری)
            <input
              type="number"
              dir="ltr"
              name="cached"
              min="0"
              max="100000000000"
              step="0.1"
              placeholder="همان نرخ ورودی"
              defaultValue={
                fixed && model?.cached_input_price_per_million_rial != null
                  ? model.cached_input_price_per_million_rial / 10
                  : ""
              }
            />
          </label>
          <label>
            تعرفه خروجی (تومان)
            <input
              type="number"
              dir="ltr"
              name="output"
              min="0"
              max="100000000000"
              step="0.1"
              required={!fixed}
              defaultValue={
                fixed && model?.output_price_per_million_rial != null
                  ? model.output_price_per_million_rial / 10
                  : ""
              }
            />
          </label>
        </div>
      ) : (
        <>
          <div className="field-grid tariff-fields">
            <label>
              ورودی (دلار)
              <input
                name="incoming"
                type="number"
                required
                dir="ltr"
                step="0.00000001"
                min="0"
                value={incoming}
                onChange={(e) => input(e.target.value)}
              />
            </label>
            <label>
              ورودی کش‌شده (دلار، اختیاری)
              <input
                name="cached"
                type="number"
                dir="ltr"
                step="0.00000001"
                min="0"
                placeholder="همان نرخ ورودی"
                value={cached}
                onChange={(e) => setCached(e.target.value)}
              />
            </label>
            <label>
              خروجی (دلار)
              <input
                name="outgoing"
                type="number"
                required
                dir="ltr"
                step="0.00000001"
                min="0"
                value={outgoing}
                onChange={(e) => output(e.target.value)}
              />
            </label>
          </div>
          <label>
            درصد افزوده فروش
            <input
              name="markup"
              dir="ltr"
              type="number"
              required
              min="0"
              max="1000"
              step="0.001"
              value={markup}
              onChange={(e) => mark(e.target.value)}
            />
          </label>
          <small>
            این درصد به هزینه خام سرویس اضافه می‌شود و با حاشیه سود نسبت به مبلغ
            فروش تفاوت دارد.
          </small>
          <section className="tariff-preview" aria-live="polite">
            {error ? (
              <span className="error">{error}</span>
            ) : !preview ? (
              "در حال تبدیل…"
            ) : (
              <>
                {rate ? (
                  <>
                    <strong>
                      نرخ معتبر دلار ·{" "}
                      {Number(rate.toman).toLocaleString("fa-IR", {
                        maximumFractionDigits: 6,
                      })}{" "}
                      تومان
                    </strong>
                    <small>
                      ثبت {tehran(rate.market)} · اعتبار تا{" "}
                      {tehran(rate.expires)} به وقت تهران
                    </small>
                  </>
                ) : (
                  <small>
                    نرخ معتبر در دسترس نیست. ارسال به مدل پولی متوقف است.
                  </small>
                )}
                {preview.incoming && preview.cached && preview.outgoing && (
                  <div className="tariff-grid">
                    <span>هر میلیون</span>
                    <b>خام</b>
                    <b>فروش</b>
                    {[
                      { label: "ورودی", value: incoming, prices: preview.incoming },
                      { label: "کش", value: cached || incoming, prices: preview.cached },
                      { label: "خروجی", value: outgoing, prices: preview.outgoing },
                    ].map(({ label, value, prices }) => (
                      <div key={label}>
                        <span>{label}</span>
                        {prices.map((price, i) => (
                          <bdi key={i}>{value && markup ? money(price) : "—"}</bdi>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </section>
        </>
      )}
      <small>
        برای انتشار، نرخ ورودی و خروجی را وارد کنید. اگر نرخ کش خالی باشد،
        ورودی کش‌شده با نرخ ورودی حساب می‌شود. صفر یعنی رایگان.
      </small>
    </>
  );
}
