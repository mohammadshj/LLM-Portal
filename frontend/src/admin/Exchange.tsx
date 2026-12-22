import { Select } from "../Select";
import { useContext, useState } from "react";
import {
  RefreshCw,
  TrendingUp,
  Banknote,
  Clock,
  ShieldCheck,
} from "lucide-react";
import { api } from "../api";
import {
  AdminContext,
  Badge,
  Empty,
  Feedback,
  Pagination,
  stamp,
  Table,
  useCommit,
  useResource,
  type Page,
} from "./common";

type Rate = {
  id: number;
  toman: string;
  source: string;
  symbol: string;
  market: string;
  published: string | null;
  checked: string | null;
  fetched: string;
  expires: string;
  manual: boolean;
  reason: string;
  actor: string | null;
  review: boolean;
  approved_by: string | null;
};
type State = {
  current: Rate | null;
  automatic: Rate | null;
  previous: Rate | null;
  pending: Rate | null;
  change: string | null;
  pending_change: string | null;
  enabled: boolean;
  last_success: string | null;
  last_attempt: string | null;
  last_error: string;
  errors: { time: string; detail: string }[];
  settings: Record<string, number>;
  limits: Record<string, [number, number]>;
  history: Page<Rate>;
};
const names: Record<string, string> = {
  refresh_seconds: "فاصله بررسی (ثانیه)",
  timeout_seconds: "مهلت پاسخ (ثانیه)",
  publication_seconds: "عمر انتشار (ثانیه)",
  quote_seconds: "عمر قیمت بازار (ثانیه)",
  change_percent: "آستانه نوسان (درصد)",
};
const price = (rate?: Rate | null) =>
  rate
    ? Number(rate.toman).toLocaleString("fa-IR", { maximumFractionDigits: 6 }) +
      " تومان"
    : "ناموجود";
const percent = (value: string | null) =>
  value === null
    ? "—"
    : Number(value).toLocaleString("fa-IR", { signDisplay: "exceptZero" }) +
      "٪";
const path = "exchange-rate/";
export default function Exchange() {
  const [page, move] = useState(1),
    [kind, filter] = useState(""),
    [busy, wait] = useState(false),
    [failure, fail] = useState("");
  const { notify } = useContext(AdminContext);
  const { data, error, refresh } = useResource<State>(
    path + "?size=10&page=" + page + "&kind=" + kind,
    0,
    30000,
  );
  const { ask, dialog } = useCommit();
  const save = (text: string, body: object) =>
    ask({
      text,
      path,
      body,
      done: () => {
        move(1);
        refresh();
      },
    });
  async function update() {
    wait(true);
    fail("");
    try {
      const { status } = await api<{ status: string }>(
        "admin/" + path,
        "POST",
        { action: "refresh", confirm: true },
      );
      if (status === "ok") notify("نرخ ارز بررسی شد.");
      else if (status === "busy") notify("دریافت نرخ در حال انجام است.");
      refresh();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  if (!data) return <Feedback error={error} retry={refresh} />;
  const rate = data.current,
    pending = data.pending;
  return (
    <div className="exchange-page">
      <div className="adm-line">
        <div>
          <h2>دلار آمریکا · بازار آزاد</h2>
          <small dir="ltr">Iran Market Data / USD_IRR_FREE</small>
        </div>
        <button
          onClick={update}
          disabled={busy || !data.enabled}
          className="primary"
        >
          <RefreshCw />
          {busy ? "در حال دریافت…" : "به‌روزرسانی نرخ ارز"}
        </button>
      </div>
      {!data.enabled && <p>دریافت خودکار در تنظیمات محیط متوقف شده است.</p>}
      {(failure || data.last_error) && (
        <p role="alert" className="error">
          {failure || data.last_error}
        </p>
      )}
      {!rate && (
        <p className="error" role="status">
          نرخ معتبر در دسترس نیست. درخواست جدید برای مدل پولی دلاری تا دریافت
          نرخ معتبر متوقف است.
        </p>
      )}
      <div className="adm-stats">
        <div>
          <Banknote />
          <span>نرخ مؤثر دلار</span>
          <strong>{price(rate)}</strong>
          <small>
            {rate?.manual ? "نرخ دستی" : rate?.source || "بدون نرخ معتبر"}
          </small>
        </div>
        <div>
          <TrendingUp />
          <span>تغییر نسبت به نرخ قبلی</span>
          <strong dir="ltr">{percent(data.change)}</strong>
          <small>{price(data.previous)}</small>
        </div>
        <div>
          <Clock />
          <span>پایان اعتبار به وقت تهران</span>
          <strong>{stamp(rate?.expires)}</strong>
          <Badge on={!!rate} label="معتبر" off="نامعتبر" />
        </div>
        <div>
          <ShieldCheck />
          <span>آخرین دریافت موفق</span>
          <strong>{stamp(data.last_success)}</strong>
          <small>آخرین تلاش {stamp(data.last_attempt)}</small>
        </div>
      </div>
      {pending && (
        <section className="adm-card">
          <div className="adm-line">
            <div>
              <h2>
                نوسان نیازمند بررسی · {price(pending)}{" "}
                <bdi>{percent(data.pending_change)}</bdi>
              </h2>
              <small>
                زمان بازار {stamp(pending.market)} · اعتبار تا{" "}
                {stamp(pending.expires)}
              </small>
            </div>
            <button
              disabled={Date.parse(pending.expires) <= Date.now()}
              onClick={() =>
                save(
                  "نرخ مشکوک " +
                    price(pending) +
                    " برای درخواست‌های بعدی تأیید شود؟",
                  { action: "approve", id: pending.id },
                )
              }
            >
              تأیید نرخ جدید
            </button>
          </div>
        </section>
      )}
      <div className="adm-panels">
        <section className="adm-card">
          <div className="adm-line">
            <h2>منبع خودکار</h2>
            <Badge on={!rate?.manual} label="حالت خودکار" off="حالت دستی" />
          </div>
          {[
            ["آخرین نرخ پذیرفته‌شده", price(data.automatic)],
            ["ثبت قیمت در بازار", stamp(data.automatic?.market)],
            ["بررسی قیمت در منبع", stamp(data.automatic?.checked)],
            ["انتشار فایل", stamp(data.automatic?.published)],
          ].map(([label, value]) => (
            <p className="adm-line" key={label}>
              <small>{label}</small>
              <bdi>{value}</bdi>
            </p>
          ))}
          <small>
            زمان‌ها به وقت تهران است. منبع معمولاً هر ۳۰ دقیقه منتشر می‌شود.
          </small>
          {rate?.manual && (
            <p>
              ثبت دستی توسط {rate.actor} در {stamp(rate.market)} · {rate.reason}
            </p>
          )}
          {rate?.manual && (
            <button
              onClick={() =>
                save(
                  "نرخ دستی کنار گذاشته شود؟ بدون نرخ خودکار معتبر، مدل‌های پولی دلاری متوقف می‌شوند.",
                  { action: "auto" },
                )
              }
            >
              بازگشت به نرخ خودکار
            </button>
          )}
        </section>
        <section className="adm-card">
          <h2>نرخ دستی موقت</h2>
          <form
            className="adm-form"
            onSubmit={(e) => {
              e.preventDefault();
              const form = Object.fromEntries(new FormData(e.currentTarget));
              save(
                "نرخ دستی " +
                  form.toman +
                  " تومان تا زمان تعیین‌شده جایگزین نرخ خودکار شود؟",
                {
                  ...form,
                  action: "manual",
                  valid_until: form.valid_until + ":00+03:30",
                },
              );
            }}
          >
            <label>
              قیمت دلار (تومان)
              <input
                required
                type="number"
                step="0.1"
                min="0.1"
                max="100000000000"
                name="toman"
                dir="ltr"
              />
            </label>
            <label>
              انقضا به وقت تهران
              <input
                required
                type="datetime-local"
                name="valid_until"
                dir="ltr"
              />
            </label>
            <label>
              دلیل ثبت نرخ دستی
              <input required maxLength={240} name="reason" />
            </label>
            <small>
              حداکثر ۳۰ روز. پس از انقضا فقط نرخ خودکار معتبر استفاده می‌شود.
            </small>
            <button className="primary">ثبت نرخ دستی</button>
          </form>
        </section>
      </div>
      <details className="adm-card">
        <summary>تنظیمات دریافت و اعتبار نرخ</summary>
        <form
          className="adm-form"
          onSubmit={(e) => {
            e.preventDefault();
            save(
              "محدودیت‌های دریافت و اعتبار نرخ برای درخواست‌های بعدی تغییر کند؟",
              {
                ...Object.fromEntries(new FormData(e.currentTarget)),
                action: "settings",
              },
            );
          }}
        >
          {Object.entries(names).map(([key, title]) => (
            <label key={key}>
              {title}
              <input
                type="number"
                dir="ltr"
                name={key}
                min={data.limits[key][0]}
                max={data.limits[key][1]}
                required
                defaultValue={data.settings[key]}
              />
            </label>
          ))}
          <button className="primary">ذخیره تنظیمات</button>
        </form>
      </details>
      <div className="adm-line">
        <h2>تاریخچه نرخ‌ها</h2>
        <Select
          aria-label="فیلتر تاریخچه"
          value={kind}
          onChange={(e) => {
            filter(e.target.value);
            move(1);
          }}
        >
          <option value="">همه نرخ‌ها</option>
          <option value="manual">دستی</option>
          <option value="auto">خودکار</option>
          <option value="review">نوسان غیرعادی</option>
        </Select>
      </div>
      {data.history.count ? (
        <>
          <Table
            columns={[
              "نرخ دلار",
              "منبع",
              "زمان بازار",
              "انتشار",
              "زمان دریافت",
              "بررسی و دلیل",
            ]}
          >
            {data.history.results.map((r) => (
              <tr key={r.id}>
                <td>{price(r)}</td>
                <td>{r.manual ? r.actor : r.source}</td>
                <td>{stamp(r.market)}</td>
                <td>{stamp(r.published)}</td>
                <td>{stamp(r.fetched)}</td>
                <td>
                  {r.manual
                    ? r.reason + " · تا " + stamp(r.expires)
                    : r.approved_by
                      ? "تأیید توسط " + r.approved_by
                      : r.review
                        ? r.id === pending?.id
                          ? "در انتظار بررسی"
                          : "تأیید نشده"
                        : "پذیرفته شده"}
                </td>
              </tr>
            ))}
          </Table>
          <Pagination data={data.history} change={move} />
        </>
      ) : (
        <Empty />
      )}
      <details className="adm-card">
        <summary>خطاهای اخیر ({data.errors.length})</summary>
        {data.errors.map((e) => (
          <p key={e.time}>
            {stamp(e.time)} · {e.detail}
          </p>
        ))}
      </details>
      {dialog}
    </div>
  );
}
