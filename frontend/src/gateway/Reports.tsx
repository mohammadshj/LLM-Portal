import { useState } from "react";
import { Select } from "../Select";
import { number } from "../ui";
import { money } from "../credit";
import {
  Empty,
  Feedback,
  params,
  Pagination,
  stamp,
  Table,
  useResource,
  type Page,
} from "../admin/common";
import { Range, states } from "./shared";

type Row = {
  id: string;
  user__username?: string;
  key__name?: string;
  provider__name?: string;
  public_model: string;
  started_at: string;
  total_tokens: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cost_rial: number | null;
  duration_ms: number | null;
  status: string;
  error_code: string;
  streaming: boolean;
  billing_source: string;
};
type Series = {
  day?: string;
  user__username?: string;
  key__name?: string;
  key_id?: number;
  provider__name?: string;
  public_model?: string;
  requests: number;
  tokens: number;
  cost_rial: number;
};
type Summary = Series & {
  successful: number;
  failed: number;
  inputs: number;
  outputs: number;
  average_ms: number | null;
  daily: Series[];
  models: Series[];
};
type Dashboard = Summary & {
  today: number;
  month: number;
  keys: Record<string, number>;
  users: Series[];
  providers: Series[];
  top_keys: Series[];
  web_rial: number;
};
export type Usage = Page<Row> & { summary: Summary };
const statuses: Record<string, string> = {
  completed: "موفق",
  failed: "ناموفق",
  cancelled: "لغو شده",
  running: "در حال اجرا",
};
function Bars({
  title,
  values,
  currency = false,
}: {
  title: string;
  values: [string, number][];
  currency?: boolean;
}) {
  if (!values.length) return null;
  const max = values.reduce((n, [, v]) => Math.max(v, n), 1);
  return (
    <section className="adm-card">
      <h3>{title}</h3>
      <div className="gw-bars">
        {values.map(([k, v], i) => (
          <div key={i}>
            <bdi>{k}</bdi>
            <progress aria-label={k} value={v} max={max} />
            <bdi>{currency ? money(v) : number(v)}</bdi>
          </div>
        ))}
      </div>
    </section>
  );
}
export function UsageView({
  data,
  move,
  admin = false,
}: {
  data: Usage;
  move: (page: number) => void;
  admin?: boolean;
}) {
  const s = data.summary,
    d = s as Dashboard;
  const ratio = (n: number) =>
    s.requests ? number(Math.round((1000 * n) / s.requests) / 10) + "٪" : "—";
  const stats: Record<string, string | number> = {
    درخواست: s.requests,
    "توکن ورودی": s.inputs,
    "توکن خروجی": s.outputs,
    هزینه: money(s.cost_rial),
    "میانگین زمان":
      s.average_ms == null ? "—" : number(Math.round(s.average_ms)) + " ms",
    موفق: ratio(s.successful),
    "خطا یا لغو": ratio(s.failed),
  };
  if (admin) Object.assign(stats, { امروز: d.today, "این ماه": d.month });
  return (
    <>
      {admin && (
        <div className="adm-line">
          {Object.entries(d.keys).map(([k, v]) => (
            <span key={k} className="adm-badge">
              {states[k] || "کل کلیدها"} {number(v)}
            </span>
          ))}
        </div>
      )}
      <div className="gw-stats">
        {Object.entries(stats).map(([label, v]) => (
          <span key={label}>
            {label}
            <strong>{typeof v === "number" ? number(v) : v}</strong>
          </span>
        ))}
      </div>
      {s.requests > 0 && (
        <div className="gw-grid">
          {(["requests", "tokens", "cost_rial"] as const).map((field, i) => (
            <Bars
              key={field}
              title={["درخواست روزانه", "توکن روزانه", "هزینه روزانه"][i]}
              currency={i === 2}
              values={s.daily.map((r) => [
                new Date(r.day!).toLocaleDateString("fa-IR", {
                  timeZone: "Asia/Tehran",
                }),
                r[field],
              ])}
            />
          ))}
          <Bars
            title="توکن به تفکیک مدل"
            values={s.models.map((r) => [r.public_model || "نامشخص", r.tokens])}
          />
          {admin && (
            <>
              <Bars
                title="توکن به تفکیک ارائه‌دهنده"
                values={d.providers.map((r) => [
                  r.provider__name || "نامشخص",
                  r.tokens,
                ])}
              />
              <Bars
                title="مقایسه هزینه"
                currency
                values={[
                  ["چت وب", d.web_rial],
                  ["API", s.cost_rial],
                ]}
              />
              <Bars
                title="پرهزینه‌ترین کاربران"
                currency
                values={d.users.map((r) => [r.user__username!, r.cost_rial])}
              />
              <Bars
                title="پرهزینه‌ترین کلیدها"
                currency
                values={d.top_keys.map((r) => [
                  r.key__name + " #" + r.key_id,
                  r.cost_rial,
                ])}
              />
            </>
          )}
        </div>
      )}
      <h3>درخواست‌ها</h3>
      {!data.results.length ? (
        <Empty>درخواستی ثبت نشده است.</Empty>
      ) : (
        <Table
          columns={[
            "زمان",
            ...(admin ? ["کاربر و کلید", "ارائه‌دهنده"] : []),
            "مدل",
            "وضعیت",
            "ورودی / خروجی",
            "هزینه",
            "زمان پاسخ",
            "شناسه درخواست",
          ]}
        >
          {data.results.map((r) => (
            <tr key={r.id}>
              <td>{stamp(r.started_at)}</td>
              {admin && (
                <>
                  <td>
                    {r.user__username}
                    <small>{r.key__name}</small>
                  </td>
                  <td>{r.provider__name || "—"}</td>
                </>
              )}
              <td>
                <bdi>{r.public_model || "—"}</bdi>
                <small>{r.streaming ? "جریانی" : "معمولی"}</small>
              </td>
              <td>
                {statuses[r.status]}
                <small>{r.error_code}</small>
              </td>
              <td>
                {r.input_tokens == null ? "—" : number(r.input_tokens)} /{" "}
                {r.output_tokens == null ? "—" : number(r.output_tokens)}
              </td>
              <td>
                {r.cost_rial == null ? "—" : money(r.cost_rial)}
                <small>{r.billing_source}</small>
              </td>
              <td>
                {r.duration_ms == null ? "—" : number(r.duration_ms) + " ms"}
              </td>
              <td dir="ltr">{r.id}</td>
            </tr>
          ))}
        </Table>
      )}
      <Pagination data={data} change={move} />
    </>
  );
}
export default function Reports() {
  const [page, move] = useState(1);
  const [filters, set] = useState<Record<string, string>>({
    key: new URLSearchParams(location.search).get("key") || "",
  });
  const path = "api-keys/report/?" + params({ ...filters, page });
  const { data, error, refresh } = useResource<Usage>(path, 180);
  function update(k: string, v: string) {
    set((prev) => ({ ...prev, [k]: v }));
    move(1);
  }
  return (
    <section className="gw">
      <div className="adm-line">
        <h2>مصرف چت از طریق API</h2>
        <a href={"/api/admin/" + path + "&export=csv"} download>
          دریافت CSV
        </a>
      </div>
      <div className="adm-tools gw-filters">
        <Range update={update} />
        {Object.entries({
          user: "کاربر",
          group: "گروه",
          key: "کلید",
          model: "مدل",
          provider: "اتصال",
        }).map(([k, label]) => (
          <label key={k}>
            شناسه {label}
            <input
              type="number"
              min="1"
              value={filters[k] || ""}
              onChange={(e) => update(k, e.target.value)}
            />
          </label>
        ))}
        <Select
          aria-label="وضعیت درخواست"
          value={filters.status || ""}
          onChange={(e) => update("status", e.target.value)}
        >
          <option value="">همه وضعیت‌ها</option>
          {Object.entries(statuses).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </Select>
        <Select
          aria-label="نوع درخواست"
          value={filters.type || ""}
          onChange={(e) => update("type", e.target.value)}
        >
          <option value="">همه درخواست‌ها</option>
          <option value="stream">جریانی</option>
          <option value="json">معمولی</option>
        </Select>
      </div>
      {data ? (
        <UsageView admin data={data} move={move} />
      ) : (
        <Feedback error={error} retry={refresh} />
      )}
    </section>
  );
}
