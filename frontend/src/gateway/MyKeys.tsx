import { useEffect, useState } from "react";
import { KeyRound } from "lucide-react";
import { api } from "../api";
import { CopyButton, Dialog, number } from "../ui";
import { money } from "../credit";
import {
  Feedback,
  Pagination,
  params,
  stamp,
  useResource,
  type Page,
} from "../admin/common";
import {
  Range,
  Status,
  Spending,
  Dates,
  type Key,
  type Config,
} from "./shared";
import { UsageView, type Usage } from "./Reports";
import { Guide } from "./Guide";

function Reveal({ item, done }: { item: Key; done: () => void }) {
  const [token, show] = useState(""),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  useEffect(() => {
    function leave() {
      show("");
      done();
    }
    window.addEventListener("pagehide", leave);
    return () => window.removeEventListener("pagehide", leave);
  }, [done]);
  async function reveal() {
    wait(true);
    try {
      show(
        (
          await api<{ token: string }>(
            "api-keys/" + item.id + "/reveal/",
            "POST",
            {},
          )
        ).token,
      );
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <Dialog
      title="دریافت یک‌باره کلید"
      onClose={() => {
        if (!busy) done();
      }}
    >
      <div className="dialog-form gw">
        <b>{item.name}</b>
        <p>
          پس از بستن این پنجره نمایش دوباره ممکن نیست. کلید را همین حالا در محل
          امن ذخیره کنید.
        </p>
        {error && <Feedback error={error} />}
        {token ? (
          <>
            <div className="gw-copy">
              <code dir="ltr">{token}</code>
              <CopyButton text={token} label="کپی کلید" />
            </div>
            <button className="primary" onClick={done}>
              ذخیره کردم، بستن
            </button>
          </>
        ) : (
          <button className="primary" disabled={busy} onClick={reveal}>
            {busy ? "در حال دریافت…" : "نمایش کلید کامل"}
          </button>
        )}
      </div>
    </Dialog>
  );
}
function Detail({ id, base }: { id: number; base: string }) {
  const [page, move] = useState(1),
    [range, set] = useState<Record<string, string>>({});
  const { data, error, refresh } = useResource<
    Usage & {
      models: string[];
      balance: {
        effective_available_rial: number;
        credit_available_rial: number;
      };
    }
  >("api-keys/" + id + "/?" + params({ ...range, page }), 100, 0, "");
  return (
    <>
      <div className="adm-tools gw-filters">
        <h2>گزارش کلید انتخابی</h2>
        <Range
          update={(k, v) => {
            set((prev) => ({ ...prev, [k]: v }));
            move(1);
          }}
        />
      </div>
      {!data ? (
        <Feedback error={error} retry={refresh} />
      ) : (
        <>
          <section className="adm-card">
            <div className="adm-line">
              <strong>
                اعتبار آزاد حساب {money(data.balance.credit_available_rial)}
              </strong>
              <span>
                قابل استفاده با این کلید{" "}
                {money(data.balance.effective_available_rial)}
              </span>
            </div>
            <details>
              <summary>
                شناسه مدل‌های مجاز ({number(data.models.length)})
              </summary>
              {data.models.map((model) => (
                <div key={model} className="gw-copy">
                  <code dir="ltr">{model}</code>
                  <CopyButton label={"کپی " + model} text={model} />
                </div>
              ))}
            </details>
          </section>
          <UsageView data={data} move={move} />
          <Guide base={base} model={data.models[0]} />
        </>
      )}
    </>
  );
}
export default function MyKeys() {
  const [page, move] = useState(1),
    [id, select] = useState<number>(),
    [reveal, open] = useState<Key>();
  const { data, error, refresh } = useResource<Page<Key> & { config: Config }>(
    "api-keys/?page=" + page,
    0,
    0,
    "",
  );
  const base =
    data?.config.base_url?.replace(/\/$/, "") || location.origin + "/v1";
  const current = data?.results.find((k) => k.id === id) ?? data?.results[0];
  return (
    <main className="gw gw-personal" id="portal-content" tabIndex={-1}>
      <div className="gw-inner">
        <div className="adm-line">
          <h1>
            <KeyRound /> کلیدهای API من
          </h1>
          <button onClick={refresh}>به‌روزرسانی</button>
        </div>
        <div className="gw-copy adm-card">
          <strong>نشانی پایه</strong>
          <code dir="ltr">{base}</code>
          <CopyButton label="کپی نشانی پایه" text={base} />
        </div>
        {!data ? (
          <Feedback error={error} retry={refresh} />
        ) : (
          <>
            {!data.config.enabled && (
              <p className="gw-warning">درگاه عمومی در حال حاضر خاموش است.</p>
            )}
            {!current ? (
              <>
                <p className="adm-card">
                  هنوز کلیدی برای شما صادر نشده است. برای دسترسی به API با مدیر
                  سامانه تماس بگیرید.
                </p>
                <Guide base={base} model="" />
              </>
            ) : (
              <>
                <div className="gw-grid">
                  {data.results.map((item) => (
                    <article
                      key={item.id}
                      className="adm-card gw-key"
                      data-selected={current.id === item.id}
                    >
                      <div className="adm-line">
                        <h2>{item.name}</h2>
                        <Status item={item} config={data.config} />
                      </div>
                      <code dir="ltr">{item.masked}</code>
                      <div className="gw-key-details">
                        <div>
                          <Dates item={item} />
                          <small>
                            آخرین استفاده {stamp(item.last_used_at)}
                          </small>
                        </div>
                        <div>
                          {number(item.rpm)} درخواست در دقیقه
                          <small>{number(item.tpm)} توکن در دقیقه</small>
                          <small>
                            {number(item.concurrency)} درخواست هم‌زمان
                          </small>
                        </div>
                        <Spending item={item} />
                      </div>
                      <div className="adm-line">
                        <button
                          aria-pressed={current.id === item.id}
                          onClick={() => {
                            select(item.id);
                            document
                              .querySelector(".gw-personal .gw-filters")
                              ?.scrollIntoView();
                          }}
                        >
                          گزارش مصرف
                        </button>
                        {!item.revealed &&
                          ["active", "scheduled"].includes(item.status) && (
                            <button
                              className="primary"
                              onClick={() => open(item)}
                            >
                              دریافت کلید
                            </button>
                          )}
                      </div>
                    </article>
                  ))}
                </div>
                <Pagination data={data} change={move} />
                <Detail id={current.id} key={current.id} base={base} />
              </>
            )}
          </>
        )}
        {reveal && (
          <Reveal
            item={reveal}
            done={() => {
              open(undefined);
              refresh();
            }}
          />
        )}
      </div>
    </main>
  );
}
