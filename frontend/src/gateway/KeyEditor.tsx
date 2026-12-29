import { useState, type FormEvent } from "react";
import { Dialog, number } from "../ui";
import { Select } from "../Select";
import {
  Feedback,
  params,
  Pagination,
  SearchBox,
  useCommit,
  useResource,
  type Page,
} from "../admin/common";
import { DateTime, type Managed, type Config } from "./shared";
import { instant } from "./dates";

type User = { id: number; username: string };
type Model = { id: number; name: string; public_id: string };
export function UserPicker({
  value,
  change,
}: {
  value: string;
  change: (v: string) => void;
}) {
  const [q, set] = useState(""),
    [page, move] = useState(1);
  const users = useResource<Page<User>>(
    "users/?" + params({ q, page, size: 25 }),
    180,
  );
  const selected = useResource<User>(value ? "users/" + value + "/" : "");
  return (
    <div className="gw-picker">
      <SearchBox
        label="جست‌وجوی کاربر"
        value={q}
        change={(s) => {
          set(s);
          move(1);
        }}
      />
      <Select
        aria-label="کاربر"
        value={value}
        onChange={(e) => change(e.target.value)}
      >
        <option value="">انتخاب کاربر</option>
        {value && !users.data?.results.some((u) => String(u.id) === value) && (
          <option value={value}>{selected.data?.username || value}</option>
        )}
        {users.data?.results.map((u) => (
          <option key={u.id} value={u.id}>
            {u.username}
          </option>
        ))}
      </Select>
      {users.data && users.data.count > users.data.size && (
        <Pagination data={users.data} change={move} />
      )}
      {users.error && <Feedback error={users.error} retry={users.refresh} />}
    </div>
  );
}
export const actions: Record<string, string> = {
  issue: "صدور کلید",
  edit: "ویرایش",
  replace: "جایگزینی",
  revoke: "ابطال دائمی",
  suspend: "تعلیق",
  activate: "فعال‌سازی",
  renew: "تمدید",
  reveal: "دریافت اولیه",
  history: "جزئیات و تاریخچه",
};
export function KeyEditor({
  item,
  action,
  config,
  user,
  close,
  saved,
}: {
  item?: Managed;
  action: string;
  config: Config;
  user: string;
  close: () => void;
  saved: () => void;
}) {
  const [owner, pick] = useState(item ? String(item.user) : user);
  const [restricted, restrict] = useState(item?.restricted ?? false);
  const [error, fail] = useState("");
  const form = action === "issue" || action === "edit";
  const danger = ["revoke", "replace"].includes(action);
  const choices = useResource<{ models: Model[] }>(
    form && restricted && owner ? "api-keys/users/" + owner + "/models/" : "",
  );
  const { ask, dialog } = useCommit();
  const limit = item ? item.limit_rial : config.limit_rial;
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const read = (k: string) => String(data.get(k) ?? "").trim();
    const date = (name: string) => instant(read(name), read(name + "Time"));
    const body: Record<string, unknown> = { action, version: item?.version };
    if (form || action === "renew") {
      const end = date("end");
      const start = form ? date("start") : item!.starts_at;
      if (
        !start ||
        !end ||
        Date.parse(end) <= Math.max(Date.parse(start), Date.now())
      )
        return fail("شروع و پایان را به شمسی و به ترتیب درست وارد کنید.");
      if (action === "renew" && Date.parse(end) <= Date.parse(item!.expires_at))
        return fail("انقضای جدید باید بعد از انقضای فعلی باشد.");
      body.expires_at = end;
      if (form) {
        const ids = data.getAll("model").map(Number);
        if (!owner || !read("name"))
          return fail("نام کلید و کاربر را تعیین کنید.");
        if (restricted && !ids.length)
          return fail("دست‌کم یک مدل مجاز انتخاب کنید.");
        Object.assign(body, {
          starts_at: start,
          enabled: data.has("enabled"),
          user: Number(owner),
          name: read("name"),
          description: read("description"),
          models: restricted ? ids : [],
          restricted,
          limit_toman: read("limit") || null,
          rpm: read("rpm"),
          tpm: read("tpm"),
          concurrency: read("concurrency"),
          networks: read("networks")
            .split(/[،,\s]+/)
            .filter(Boolean),
        });
      }
    }
    if (danger) body.reason = read("reason");
    ask({
      text:
        actions[action] +
        " برای " +
        (read("name") || item?.name) +
        " انجام شود؟" +
        (danger ? " کلید قبلی برای همیشه باطل می‌شود." : "") +
        (action === "replace"
          ? " کلید جدید سقف مستقل و مصرف اولیه صفر دارد."
          : ""),
      path: "api-keys/" + (item ? item.id + "/" : ""),
      body,
      done: saved,
      danger,
    });
  }
  const start = new Date(item?.starts_at ?? Date.now());
  const end = new Date(
    (action === "renew"
      ? Math.max(Date.now(), Date.parse(item!.expires_at))
      : start.getTime()) +
      86400000 * config.default_days,
  );
  return (
    <Dialog
      title={actions[action] + (item ? " · " + item.name : "")}
      onClose={close}
    >
      <form className="adm-form gw-form" onSubmit={submit}>
        {form && (
          <>
            {item ? (
              <bdi>{item.username}</bdi>
            ) : (
              <UserPicker value={owner} change={pick} />
            )}
            <label>
              نام کلید
              <input
                required
                name="name"
                maxLength={100}
                defaultValue={item?.name}
              />
            </label>
            <label>
              توضیحات
              <input
                name="description"
                maxLength={500}
                defaultValue={item?.description}
              />
            </label>
            <DateTime title="شروع" name="start" value={start} />
          </>
        )}
        {(form || action === "renew") && (
          <>
            <DateTime
              title="انقضا"
              name="end"
              value={form && item ? new Date(item.expires_at) : end}
            />
            <small>حداکثر اعتبار {number(config.max_days)} روز</small>
          </>
        )}
        {form && (
          <>
            <label>
              <input
                type="checkbox"
                checked={restricted}
                onChange={(e) => restrict(e.target.checked)}
              />{" "}
              فقط مدل‌های منتخب
            </label>
            {!restricted ? (
              <small>همه مدل‌های مجاز فعلی و آیندهٔ کاربر</small>
            ) : !owner ? (
              <small>ابتدا کاربر را انتخاب کنید.</small>
            ) : !choices.data ? (
              <Feedback error={choices.error} retry={choices.refresh} />
            ) : (
              <div className="adm-options" key={owner}>
                {choices.data.models.map((m) => (
                  <label key={m.id}>
                    <input
                      name="model"
                      type="checkbox"
                      value={m.id}
                      defaultChecked={item?.models.includes(m.id)}
                    />
                    <bdi>{m.name}</bdi>
                    <bdi>{m.public_id}</bdi>
                  </label>
                ))}
                {!choices.data.models.length && "مدل مجازی وجود ندارد."}
              </div>
            )}
            <div className="gw-grid">
              <label>
                سقف هزینه به تومان
                <input
                  name="limit"
                  type="number"
                  step=".1"
                  min={0}
                  defaultValue={limit == null ? "" : limit / 10}
                  placeholder="نامحدود"
                />
              </label>
              {(["rpm", "tpm", "concurrency"] as const).map((field, i) => (
                <label key={field}>
                  {["درخواست در دقیقه", "توکن در دقیقه", "هم‌زمانی"][i]}
                  <input
                    name={field}
                    required
                    type="number"
                    min={1}
                    max={[100000, 2000000000, 1000][i]}
                    defaultValue={(item ?? config)[field]}
                  />
                </label>
              ))}
            </div>
            <label>
              IP یا CIDR مجاز، جدا با ویرگول
              <input
                dir="ltr"
                name="networks"
                placeholder="اختیاری"
                defaultValue={item?.networks.join(", ")}
              />
            </label>
            <label>
              <input
                type="checkbox"
                name="enabled"
                defaultChecked={item?.enabled ?? true}
              />
              فعال
            </label>
          </>
        )}
        {danger && (
          <label>
            دلیل ابطال
            <input required name="reason" maxLength={240} />
          </label>
        )}
        {error && <Feedback error={error} />}
        <button className={danger ? "adm-danger" : "primary"}>
          {actions[action]}
        </button>
      </form>
      {dialog}
    </Dialog>
  );
}
