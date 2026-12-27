import { useState } from "react";
import {
  ArrowLeft,
  Check,
  Columns2,
  Info,
  MessagesSquare,
  Search,
} from "lucide-react";
import {
  CapabilityFilters,
  CapabilityIcons,
  matches,
  ModelDetails,
  ModelIcon,
} from "./ModelCatalog";
import { available } from "./preferences";
import { rateLabel } from "./tariff";
import type { Model } from "./types";
import { Dialog, number } from "./ui";
import "./chatStart.css";

export function ChatStart({
  models,
  recent,
  loading,
  compare,
  canCompare,
  navigate,
  start,
}: {
  models: Model[];
  recent: number[];
  loading: boolean;
  compare: boolean;
  canCompare: boolean;
  navigate: (path: string) => void;
  start: (ids: number[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [flag, setFlag] = useState("");
  const [limit, setLimit] = useState(60);
  const [choices, setChoices] = useState<number[]>([]);
  const [details, setDetails] = useState<number>();
  const catalog = models.filter((m) => available(m) || m.pricing_blocked);
  const detail = catalog.find((m) => m.id === details);
  const matching = catalog
    .filter((m) => matches(m, query, flag))
    .sort(
      (a, b) => Number(recent.includes(b.id)) - Number(recent.includes(a.id)),
    );
  const selected = choices.filter((id) =>
    catalog.some((m) => m.id === id && available(m)),
  );
  return (
    <section className="chat-start" aria-labelledby="start-heading">
      <div className="start-inner">
        <header className="start-header">
          <h2 id="start-heading">
            {compare ? "مقایسهٔ پاسخ مدل‌ها" : "با کدام مدل گفتگو می‌کنید؟"}
          </h2>
          {compare ? (
            <button onClick={() => navigate("/chat")}>
              <MessagesSquare />
              گفتگوی تک‌مدلی
            </button>
          ) : (
            canCompare && (
              <button onClick={() => navigate("/chat/compare")}>
                <Columns2 />
                مقایسه مدل‌ها
              </button>
            )
          )}
        </header>
        {loading ? (
          <p role="status">در حال دریافت مدل‌ها…</p>
        ) : !catalog.length ? (
          <p role="status">
            به هیچ مدل فعالی دسترسی ندارید. برای دریافت دسترسی با مدیر سامانه
            تماس بگیرید.
          </p>
        ) : (
          <>
            <div className="start-tools">
              <label className="search">
                <Search />
                <input
                  type="search"
                  placeholder="جست‌وجوی نام مدل یا ارائه‌دهنده…"
                  aria-label="جست‌وجوی مدل"
                  value={query}
                  onChange={(e) => {
                    setLimit(60);
                    setQuery(e.target.value);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      e.currentTarget
                        .closest(".chat-start")
                        ?.querySelector<HTMLButtonElement>(
                          ".start-model:enabled",
                        )
                        ?.focus();
                    }
                  }}
                />
              </label>
              <CapabilityFilters
                models={catalog}
                flag={flag}
                setFlag={setFlag}
              />
            </div>
            {compare && (
              <div className="start-confirm">
                <span aria-live="polite">
                  {canCompare
                    ? "دو یا سه مدل انتخاب کنید"
                    : "برای مقایسه حداقل دو مدل در دسترس لازم است."}{" "}
                  · {number(selected.length)} از ۳
                </span>
                <button
                  className="primary"
                  disabled={selected.length < 2}
                  onClick={() => start(selected)}
                >
                  شروع مقایسه <ArrowLeft />
                </button>
              </div>
            )}
            <div className="start-grid">
              {matching.slice(0, limit).map((m) => {
                const checked = selected.includes(m.id);
                return (
                  <article
                    className="start-card"
                    data-selected={checked}
                    key={m.id}
                  >
                    <button
                      type="button"
                      className="start-model"
                      aria-label={m.name}
                      aria-pressed={compare ? checked : undefined}
                      disabled={
                        !available(m) || (!checked && selected.length === 3)
                      }
                      onClick={() => {
                        if (!compare) start([m.id]);
                        else
                          setChoices(
                            checked
                              ? selected.filter((id) => id !== m.id)
                              : [...selected, m.id],
                          );
                      }}
                    >
                      <span className="start-art">
                        <ModelIcon name={m.name} logo={m.logo_key} />
                      </span>
                      <span className="start-name">
                        <strong>
                          <bdi>{m.name}</bdi>
                        </strong>
                        <small>
                          <bdi>{m.provider_name || m.provider}</bdi>
                        </small>
                        {m.pricing_currency === "USD" && (
                          <small>{rateLabel(m)}</small>
                        )}
                      </span>
                      <span className="start-action" aria-hidden="true">
                        {compare ? checked && <Check /> : <ArrowLeft />}
                      </span>
                    </button>
                    <div className="start-meta">
                      <button
                        className="icon"
                        title="مشخصات و تعرفه"
                        aria-label={"مشخصات " + m.name}
                        aria-haspopup="dialog"
                        onClick={() => setDetails(m.id)}
                      >
                        <Info />
                      </button>
                      <CapabilityIcons model={m} />
                    </div>
                  </article>
                );
              })}
            </div>
            {matching.length > limit && (
              <button onClick={() => setLimit(limit + 60)}>نمایش بیشتر</button>
            )}
            {!matching.length && <p role="status">مدلی پیدا نشد.</p>}
          </>
        )}
        {detail && (
          <Dialog
            title={"مشخصات " + detail.name}
            onClose={() => setDetails(undefined)}
          >
            <ModelDetails model={detail} />
          </Dialog>
        )}
      </div>
    </section>
  );
}
