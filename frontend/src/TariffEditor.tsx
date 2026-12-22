import { Select } from "./Select";
import { useEffect, useState } from "react";
import { api } from "./api";
import { money } from "./credit";
import type { FormDataModel } from "./providerApi";
import { tehran } from "./tariff";

type Preview = {
  rate: { toman: string; market: string; expires: string } | null;
  incoming?: number[];
  outgoing?: number[];
};
export function TariffEditor({ model }: { model?: FormDataModel }) {
  const [currency, change] = useState(model?.pricing_currency ?? "IRT");
  const [incoming, input] = useState(model?.input_price_per_million_usd ?? "");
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
  }, [dynamic, incoming, outgoing, markup]);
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
        <div className="field-grid" key="irt">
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
          <div className="field-grid">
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
                {preview.incoming && preview.outgoing && (
                  <div className="tariff-grid">
                    <span>هر میلیون</span>
                    <b>ورودی</b>
                    <b>خروجی</b>
                    {["خام", "فروش"].map((label, i) => (
                      <div key={label}>
                        <span>{label}</span>
                        {[preview.incoming!, preview.outgoing!].map((p, j) => (
                          <bdi key={j}>
                            {[incoming, outgoing][j] && markup
                              ? money(p[i])
                              : "—"}
                          </bdi>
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
        مقدار صفر به معنای رایگان است. تعرفهٔ خالی مانع انتشار می‌شود.
      </small>
    </>
  );
}
