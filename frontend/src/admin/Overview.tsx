import { Select } from "../Select";
import PolicyForm from "../gateway/Policy";
import { useContext, useState } from "react";
import {
  Users,
  Blocks,
  Boxes,
  MessagesSquare,
  ChartColumn,
  Wallet,
  Activity,
  History,
  ChevronLeft,
} from "lucide-react";
import { number } from "../ui";
import { money } from "../credit";
import {
  AdminContext,
  Empty,
  Feedback,
  Pagination,
  params,
  SearchBox,
  stamp,
  Table,
  useCommit,
  useResource,
  type Page,
} from "./common";

type Totals = { total: number; active: number };
type Usage = {
  cost_rial: number;
  tokens: number;
  requests: number;
  period: string;
};
type OverviewData = {
  users: Totals;
  providers: Totals;
  models: Totals;
  chats: number;
  usage: Usage;
  sync: {
    id: number;
    name: string;
    last_synced_at: string;
    sync_result__status: string;
  }[];
};
type Event = {
  id: number;
  time: string;
  actor: string;
  action: number;
  target: string;
  object_id: string;
  message: string;
};
type Transaction = {
  id: number;
  user__username: string;
  amount_rial: number;
  created_at: string;
  kind: string;
};
const entities: Record<string, string> = {
  user: "کاربر",
  exchangerate: "نرخ ارز",
  exchangestate: "سیاست نرخ ارز",
  account: "حساب",
  group: "گروه",
  languagemodel: "مدل",
  modelconnection: "اتصال",
  credittransaction: "تراکنش",
  systemsettings: "سامانه",
  billingpolicy: "سیاست اعتبار",
};
const operations = ["", "ایجاد", "تغییر", "حذف"];
const kinds: Record<string, string> = {
  usage: "مصرف",
  grant: "تخصیص",
  migration: "اعتبار اولیه",
  refund: "بازپرداخت",
  adjustment: "اصلاح",
};

function Logs({ compact = false }: { compact?: boolean }) {
  const [page, move] = useState(1),
    [filters, set] = useState<Record<string, string>>({});
  const { data, error, refresh } = useResource<Page<Event>>(
    "logs/?" + params({ ...filters, page, size: compact ? 5 : 25 }),
    150,
  );
  function change(k: string, v: string) {
    set({ ...filters, [k]: v });
    move(1);
  }
  return (
    <>
      {!compact && (
        <div className="adm-tools">
          <SearchBox
            value={filters.q || ""}
            change={(v) => change("q", v)}
            label="جست‌وجوی نام مدیر"
          />
          <Select
            aria-label="عملیات"
            onChange={(e) => change("action", e.target.value)}
          >
            <option value="">همهٔ عملیات</option>
            {operations.map(
              (label, i) =>
                i > 0 && (
                  <option key={i} value={i}>
                    {label}
                  </option>
                ),
            )}
          </Select>
          <Select
            aria-label="موضوع"
            onChange={(e) => change("target", e.target.value)}
          >
            <option value="">همهٔ موضوع‌ها</option>
            {Object.entries(entities).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </Select>
        </div>
      )}
      {!data ? (
        <Feedback error={error} retry={refresh} />
      ) : (
        <>
          {!data.results.length ? (
            <Empty>فعالیتی ثبت نشده است.</Empty>
          ) : compact ? (
            data.results.map((e) => (
              <div className="adm-recent" key={e.id}>
                <History />
                <span>
                  <bdi>{e.actor}</bdi> · {operations[e.action]}{" "}
                  {entities[e.target] || e.target} #{e.object_id}
                  <small>{e.message}</small>
                </span>
                <time>{stamp(e.time)}</time>
              </div>
            ))
          ) : (
            <Table
              columns={["زمان", "مدیر", "عملیات", "موضوع", "تغییر ثبت‌شده"]}
            >
              {data.results.map((e) => (
                <tr key={e.id}>
                  <td>{stamp(e.time)}</td>
                  <td>
                    <bdi>{e.actor}</bdi>
                  </td>
                  <td>{operations[e.action]}</td>
                  <td>
                    {entities[e.target] || e.target} #{e.object_id}
                  </td>
                  <td>{e.message}</td>
                </tr>
              ))}
            </Table>
          )}
          {!compact && <Pagination data={data} change={move} />}
        </>
      )}
    </>
  );
}

function System() {
  const { data, error, refresh } = useResource<{
    comparison: boolean;
    default_credit_rial: number;
  }>("system/");
  const { ask, dialog } = useCommit();
  if (!data) return <Feedback error={error} retry={refresh} />;
  return (
    <>
      <section className="adm-card adm-system">
        <h2>تنظیمات قابل تغییر در لحظه</h2>
        <form
          className="adm-form"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            ask({
              text: "تنظیمات مقایسه و اعتبار حساب‌های جدید ذخیره شود؟",
              path: "system/",
              body: {
                comparison: f.has("comparison"),
                default_credit: f.get("credit"),
              },
              done: refresh,
            });
          }}
        >
          <label>
            <input
              name="comparison"
              type="checkbox"
              defaultChecked={data.comparison}
            />
            مقایسهٔ هم‌زمان حداکثر سه مدل
          </label>
          <small>در صورت خاموش بودن، در هر نوبت فقط یک مدل پاسخ می‌دهد.</small>
          <label>
            اعتبار پیش‌فرض کاربران جدید (تومان)
            <input
              name="credit"
              type="number"
              step="0.1"
              max="100000000000000"
              min="0"
              dir="ltr"
              required
              defaultValue={data.default_credit_rial / 10}
            />
          </label>
          <small>
            اعتبار کاربران موجود تغییر نمی‌کند. صفر یعنی بدون اعتبار اولیه.
          </small>
          <button className="primary">ذخیرهٔ تنظیمات</button>
        </form>
        {dialog}
        <p>
          سیاست شبکه، کلید رمزگذاری، پایگاه داده و مهلت اتصال در محیط استقرار
          تنظیم می‌شوند و تغییر آن‌ها به راه‌اندازی دوبارهٔ سرویس نیاز دارد.
        </p>
      </section>
      <PolicyForm />
    </>
  );
}

function Trend() {
  const [interval, choose] = useState("day"),
    [field, select] = useState<"tokens" | "requests" | "cost_rial">(
      "cost_rial",
    );
  const { data, error, refresh } = useResource<Page<Usage>>(
    "billing/trend/?" + params({ interval, size: 14 }),
  );
  const list = data?.results.slice().reverse() || [];
  const max = Math.max(1, ...list.map((row) => row[field]));
  return (
    <section className="adm-card">
      <div className="adm-line">
        <h2>روند مصرف</h2>
        <Select
          aria-label="شاخص نمودار"
          value={field}
          onChange={(e) => select(e.target.value as typeof field)}
        >
          <option value="cost_rial">هزینه</option>
          <option value="requests">درخواست</option>
          <option value="tokens">توکن</option>
        </Select>
        <Select
          aria-label="بازه نمودار"
          value={interval}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="day">روزانه</option>
          <option value="week">هفتگی</option>
          <option value="month">ماهانه</option>
        </Select>
      </div>
      {!data ? (
        <Feedback error={error} retry={refresh} />
      ) : !list.length ? (
        <Empty>هنوز مصرفی ثبت نشده است.</Empty>
      ) : (
        <>
          <div className="adm-chart" dir="ltr">
            {list.map((row) => {
              const date = new Date(row.period).toLocaleDateString("fa-IR", {
                month: "short",
                day: "numeric",
              });
              const value =
                field === "cost_rial" ? money(row[field]) : number(row[field]);
              return (
                <div
                  key={row.period}
                  title={date + " · " + value}
                  aria-label={date + " · " + value}
                  tabIndex={0}
                >
                  <svg
                    viewBox="0 0 30 110"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    <rect
                      x="3"
                      width="24"
                      rx="3"
                      y={110 - (row[field] / max) * 104}
                      height={(row[field] / max) * 104}
                    />
                  </svg>
                  <small>{date}</small>
                  <span>{value}</span>
                </div>
              );
            })}
          </div>
          <small>
            آخرین دوره‌های دارای مصرف · جمع نمودار{" "}
            {field === "cost_rial"
              ? money(list.reduce((n, r) => n + r[field], 0))
              : number(list.reduce((n, r) => n + r[field], 0))}
          </small>
        </>
      )}
    </section>
  );
}
function Dashboard() {
  const { data, error, refresh } = useResource<OverviewData>("overview/");
  const balance = useResource<{
    allocated: number;
    remaining: number;
    reserved: number;
  }>("billing/summary/");
  const entries = useResource<Page<Transaction>>(
    "billing/transactions/?size=5",
  );
  const { go } = useContext(AdminContext);
  if (!data) return <Feedback error={error} retry={refresh} />;
  const stats = [
    [
      "کاربران",
      Users,
      number(data.users.total),
      number(data.users.active) + " فعال",
      "users",
    ],
    [
      "سرویس‌ها",
      Blocks,
      number(data.providers.total),
      number(data.providers.active) + " فعال",
      "providers",
    ],
    [
      "مدل‌ها",
      Boxes,
      number(data.models.total),
      number(data.models.active) + " فعال",
      "models",
    ],
    ["گفتگوها", MessagesSquare, number(data.chats), "گفتگوهای موجود", ""],
    [
      "درخواست‌ها",
      Activity,
      number(data.usage.requests),
      "پاسخ‌های ثبت‌شده در دفتر",
      "usage",
    ],
    [
      "مصرف توکن",
      ChartColumn,
      number(data.usage.tokens),
      "ورودی و خروجی",
      "usage",
    ],
    [
      "اعتبار تخصیص‌یافته",
      Wallet,
      balance.data ? money(balance.data.allocated) : "…",
      balance.data ? "مانده " + money(balance.data.remaining) : "",
      "billing",
    ],
    [
      "هزینهٔ مصرف",
      History,
      money(data.usage.cost_rial),
      "پیش از بازپرداخت",
      "transactions",
    ],
  ] as const;
  return (
    <>
      <div className="adm-line">
        <h2>نمای کلی سامانه</h2>
        <button onClick={() => go("/settings/usage/")}>
          گزارش تفصیلی
          <ChevronLeft />
        </button>
      </div>
      {balance.error && (
        <Feedback error={balance.error} retry={balance.refresh} />
      )}
      <div className="adm-stats">
        {stats.map(([label, Icon, value, subtitle, target]) => {
          const content = (
            <>
              <span>
                <Icon />
                {label}
              </span>
              <strong>{value}</strong>
              <small>{subtitle}</small>
            </>
          );
          return target ? (
            <button key={label} onClick={() => go("/settings/" + target + "/")}>
              {content}
            </button>
          ) : (
            <div key={label}>{content}</div>
          );
        })}
      </div>
      <div className="adm-panels">
        <Trend />
        <section className="adm-card">
          <div className="adm-line">
            <h2>آخرین همگام‌سازی‌ها</h2>
            <button onClick={() => go("/settings/providers/")}>سرویس‌ها</button>
          </div>
          {data.sync.length ? (
            data.sync.map((c) => (
              <div key={c.id} className="adm-recent">
                <Blocks />
                <span>
                  <bdi>{c.name}</bdi>
                  <small>آخرین ثبت {stamp(c.last_synced_at)}</small>
                </span>
                <span
                  className="adm-badge"
                  data-on={c.sync_result__status === "ok"}
                >
                  {(
                    {
                      ok: "موفق",
                      failed: "ناموفق",
                      partial: "ناقص",
                      running: "در حال اجرا",
                    } as Record<string, string>
                  )[c.sync_result__status] || "نامشخص"}
                </span>
              </div>
            ))
          ) : (
            <Empty>گزارش همگام‌سازی وجود ندارد.</Empty>
          )}
        </section>
        <section className="adm-card">
          <div className="adm-line">
            <h2>آخرین تراکنش‌ها</h2>
            <button onClick={() => go("/settings/transactions/")}>
              مشاهدهٔ همه
            </button>
          </div>
          {!entries.data ? (
            <Feedback error={entries.error} retry={entries.refresh} />
          ) : entries.data.results.length ? (
            entries.data.results.map((t) => (
              <div className="adm-recent" key={t.id}>
                <Wallet />
                <span>
                  <bdi>{t.user__username}</bdi> · {kinds[t.kind]}
                  <small>{stamp(t.created_at)}</small>
                </span>
                <bdi>{money(t.amount_rial)}</bdi>
              </div>
            ))
          ) : (
            <Empty>تراکنشی ثبت نشده است.</Empty>
          )}
        </section>
        <section className="adm-card">
          <div className="adm-line">
            <h2>فعالیت مدیران</h2>
            <button onClick={() => go("/settings/logs/")}>مشاهدهٔ همه</button>
          </div>
          <Logs compact />
        </section>
      </div>
    </>
  );
}
export default function Overview({ section }: { section: string }) {
  return section === "system" ? (
    <System />
  ) : section === "logs" ? (
    <Logs />
  ) : (
    <Dashboard />
  );
}
