import { Select } from "../Select";
import { useContext, useState, type FormEvent } from "react";
import {
  Plus,
  KeyRound,
  Pencil,
  Wallet,
  ChartColumn,
  ReceiptText,
  Trash2,
  Users,
  ShieldCheck,
} from "lucide-react";
import { Dialog, number } from "../ui";
import { creditReference, money } from "../credit";
import type { Credit } from "../types";
import {
  AdminContext,
  Badge,
  Choices,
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

const roles = { user: "کاربر", staff: "کارمند", admin: "مدیر سامانه" };
type Member = Credit & {
  id: number;
  username: string;
  role: keyof typeof roles;
  email: string;
  first_name: string;
  last_name: string;
  is_active: boolean;
  tokens_used: number;
  last_login: string | null;
  last_usage: string | null;
  date_joined: string;
};
type MemberDetails = Member & {
  self: boolean;
  groups: number[];
  permissions: number[];
  effective: number[];
  models: number[];
  group_models: number[];
};
type Group = {
  id: number;
  name: string;
  members: number;
  models_count: number;
  permissions_count: number;
};
type GroupDetails = {
  id: number;
  name: string;
  permissions: number[];
  models: number[];
};
type Saved = { done: () => void };
type ListProps = { mode: "users" | "billing" | "access" };
type Account = Pick<Member, "id" | "username">;
const actions = {
  grant: "افزایش اعتبار",
  decrease: "کاهش اعتبار",
  set: "تنظیم اعتبار کل",
  refund: "بازپرداخت مصرف",
};
export function Funds({
  accounts,
  done,
  close,
  refund,
}: { accounts: Account[]; close: () => void; refund?: number } & Saved) {
  const [op, choose] = useState<keyof typeof actions>(
    refund ? "refund" : "grant",
  );
  const [reference] = useState(creditReference);
  const { ask, dialog } = useCommit();
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const amount = String(form.get("amount"));
    ask({
      text:
        actions[op] +
        " · " +
        amount +
        " تومان برای هر یک از " +
        accounts.length +
        " حساب انتخابی؟",
      path: "credit/",
      body: {
        operation: op,
        users: accounts.map((u) => u.id),
        amount,
        reference,
        reason: form.get("reason"),
        refund_of: form.get("refund") || undefined,
      },
      done,
    });
  }
  return (
    <Dialog title="عملیات اعتبار" onClose={close}>
      <form className="adm-form" onSubmit={submit}>
        <p>
          <bdi>{accounts.map((u) => u.username).join("، ")}</bdi>
        </p>
        <label>
          نوع عملیات
          <Select
            value={op}
            onChange={(e) => choose(e.target.value as keyof typeof actions)}
          >
            {Object.entries(actions)
              .filter(([k]) => k !== "refund" || accounts.length === 1)
              .map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
          </Select>
        </label>
        <label>
          مبلغ هر حساب (تومان)
          <input
            name="amount"
            dir="ltr"
            type="number"
            step="0.1"
            max="100000000000000"
            min={op === "set" ? 0 : 0.1}
            required
          />
        </label>
        {op === "set" && (
          <small>
            مقدار جدید جایگزین کل اعتبار تخصیص‌یافته می‌شود. مصرف و رزروهای جاری
            حفظ می‌شوند.
          </small>
        )}
        {op === "refund" && (
          <label>
            شناسهٔ تراکنش مصرف
            <input
              type="number"
              min="1"
              name="refund"
              defaultValue={refund}
              required
            />
          </label>
        )}
        <label>
          دلیل تغییر
          <input name="reason" maxLength={240} required />
        </label>
        <button className="primary">بازبینی عملیات</button>
      </form>
      {dialog}
    </Dialog>
  );
}

function Bulk({
  accounts,
  close,
  done,
}: { accounts: Account[]; close: () => void } & Saved) {
  const [models, set] = useState<number[]>([]);
  const [operation, choose] = useState("add");
  const { ask, dialog } = useCommit();
  return (
    <Dialog title="دسترسی مدل‌های کاربران" onClose={close}>
      <div className="adm-form">
        <bdi>{accounts.map((u) => u.username).join("، ")}</bdi>
        <Select
          aria-label="روش تغییر"
          value={operation}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="add">افزودن به دسترسی مستقیم</option>
          <option value="remove">حذف از دسترسی مستقیم</option>
          <option value="set">جایگزینی کامل دسترسی مستقیم</option>
        </Select>
        <Choices title="مدل‌ها" kind="models" values={models} change={set} />
        <small>دسترسی‌های گروهی تغییری نمی‌کنند.</small>
        <button
          className="primary"
          disabled={!models.length && operation !== "set"}
          onClick={() =>
            ask({
              text:
                (operation === "set" ? "جایگزینی کامل" : "تغییر") +
                " دسترسی مستقیم " +
                accounts.length +
                " کاربر با " +
                models.length +
                " مدل؟",
              path: "grants/",
              body: { users: accounts.map((u) => u.id), models, operation },
              done,
            })
          }
        >
          بازبینی تغییرات
        </button>
      </div>
      {dialog}
    </Dialog>
  );
}

function UserForm({ initial, done }: { initial?: MemberDetails } & Saved) {
  const [permissions, setPermissions] = useState(initial?.permissions || []);
  const [models, setModels] = useState(initial?.models || []);
  const [groups, setGroups] = useState(initial?.groups || []);
  const [defaults, keep] = useState(!initial);
  const [noPassword, disable] = useState(false);
  const [error, fail] = useState("");
  const { ask, dialog } = useCommit();
  const { go } = useContext(AdminContext);
  const path = initial ? "users/" + initial.id + "/" : "users/";
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const text = (key: string) => String(data.get(key) || "");
    const password = text("new_secret");
    if (password !== text("again")) {
      fail("تکرار رمز عبور مطابقت ندارد.");
      return;
    }
    fail("");
    const role = (text("role") ||
      initial?.role ||
      "user") as keyof typeof roles;
    const active = initial?.self || data.has("active");
    ask({
      path,
      text:
        "ثبت " +
        text("username") +
        " با نقش " +
        roles[role] +
        " و وضعیت " +
        (active ? "فعال" : "غیرفعال") +
        (password ? " و رمز تازه" : "") +
        "؟",
      body: {
        username: text("username"),
        first_name: text("first"),
        last_name: text("last"),
        email: text("email"),
        role,
        is_active: active,
        password: password || undefined,
        groups,
        permissions,
        models: defaults ? undefined : models,
        initial_credit: text("initial") || undefined,
        reason: text("reason") || undefined,
      },
      done,
    });
  }
  return (
    <>
      <form className="adm-form" onSubmit={submit} autoComplete="off">
        {initial && (
          <>
            <div className="adm-line">
              <strong>
                اعتبار آزاد {money(initial.credit_available_rial)}
              </strong>
              <button
                type="button"
                onClick={() => go("/settings/usage/?user=" + initial.id)}
              >
                مصرف
              </button>
              <button
                type="button"
                onClick={() => go("/settings/transactions/?user=" + initial.id)}
              >
                تراکنش‌ها
              </button>
            </div>
            <small>
              عضویت {stamp(initial.date_joined)} · آخرین ورود{" "}
              {stamp(initial.last_login)} · آخرین مصرف{" "}
              {stamp(initial.last_usage)} · {number(initial.tokens_used)} توکن
            </small>
          </>
        )}
        <div className="field-grid">
          <label>
            نام کاربری
            <input
              required
              name="username"
              dir="auto"
              maxLength={150}
              readOnly={initial?.self}
              defaultValue={initial?.username}
            />
          </label>
          <label>
            ایمیل
            <input
              type="email"
              name="email"
              dir="ltr"
              maxLength={254}
              defaultValue={initial?.email}
            />
          </label>
          <label>
            نام
            <input
              name="first"
              maxLength={150}
              defaultValue={initial?.first_name}
            />
          </label>
          <label>
            نام خانوادگی
            <input
              name="last"
              maxLength={150}
              defaultValue={initial?.last_name}
            />
          </label>
          <label>
            نقش
            <Select
              name="role"
              disabled={initial?.self}
              defaultValue={initial?.role ?? "user"}
            >
              {Object.entries(roles).map(([key, title]) => (
                <option value={key} key={key}>
                  {title}
                </option>
              ))}
            </Select>
          </label>
          <label>
            <input
              type="checkbox"
              name="active"
              disabled={initial?.self}
              defaultChecked={initial?.is_active ?? true}
            />
            حساب فعال
          </label>
        </div>
        <small>
          فقط مدیر سامانه با هر دو مجوز Staff و Superuser به تنظیمات دسترسی
          دارد.
        </small>
        {!initial?.self && (
          <details open={!initial}>
            <summary>{initial ? "تغییر رمز عبور" : "رمز عبور"}</summary>
            {!initial && (
              <label>
                <input
                  type="checkbox"
                  checked={noPassword}
                  onChange={(e) => disable(e.target.checked)}
                />
                ایجاد حساب بدون امکان ورود با رمز
              </label>
            )}
            {!noPassword && (
              <div className="field-grid">
                {["new_secret", "again"].map((k, i) => (
                  <label key={k}>
                    {i ? "تکرار رمز" : "رمز جدید"}
                    <input
                      name={k}
                      type="password"
                      dir="ltr"
                      autoComplete="new-password"
                      required={!initial}
                      minLength={8}
                      maxLength={1024}
                    />
                  </label>
                ))}
              </div>
            )}
          </details>
        )}
        {!initial && (
          <div className="field-grid">
            <label>
              اعتبار اولیه (تومان)
              <input
                name="initial"
                type="number"
                min="0"
                step="0.1"
                placeholder="پیش‌فرض سامانه"
              />
            </label>
            <label>
              دلیل تخصیص
              <input name="reason" maxLength={240} />
            </label>
          </div>
        )}
        <Choices
          kind="groups"
          title="عضویت گروه‌ها"
          values={groups}
          change={setGroups}
        />
        {!initial && (
          <label>
            <input
              type="checkbox"
              checked={defaults}
              onChange={(e) => keep(e.target.checked)}
            />
            مدل‌های پیش‌فرض کاربران جدید
          </label>
        )}
        {!defaults && (
          <Choices
            kind="models"
            title="مدل‌های مستقیم"
            extra={initial?.group_models}
            values={models}
            change={setModels}
          />
        )}
        <Choices
          kind="permissions"
          title="مجوزهای مستقیم Django"
          values={permissions}
          extra={initial?.effective}
          change={setPermissions}
        />
        {initial && (
          <small>
            مجوزهای مؤثر فعلی Django · {number(initial.effective.length)} مورد.
            مدل‌های ارث‌رسیده از گروه‌ها · {number(initial.group_models.length)}{" "}
            مورد. مدیر کل به همهٔ مدل‌های فعال دسترسی دارد.
          </small>
        )}
        {error && <Feedback error={error} />}
        <div className="adm-line">
          {initial && !initial.self && (
            <button
              type="button"
              className="adm-danger"
              onClick={() =>
                ask({
                  text:
                    "حساب " +
                    initial.username +
                    " حذف شود؟ این عملیات قابل بازگشت نیست.",
                  path,
                  body: { action: "delete", username: initial.username },
                  done,
                  danger: true,
                })
              }
            >
              <Trash2 />
              حذف کاربر
            </button>
          )}
          <button className="primary">ذخیرهٔ کاربر</button>
        </div>
      </form>
      {dialog}
    </>
  );
}
function GroupForm({ initial, done }: { initial?: GroupDetails } & Saved) {
  const [permissions, change] = useState(initial?.permissions || []),
    [models, set] = useState(initial?.models || []),
    [name, rename] = useState(initial?.name || "");
  const { ask, dialog } = useCommit();
  const path = initial ? "groups/" + initial.id + "/" : "groups/";
  return (
    <>
      <form
        className="adm-form"
        onSubmit={(e) => {
          e.preventDefault();
          ask({
            text: "تنظیمات گروه " + name + " برای تمام اعضا اعمال شود؟",
            path,
            body: { name, permissions, models },
            done,
          });
        }}
      >
        <label>
          نام گروه
          <input
            required
            maxLength={150}
            value={name}
            onChange={(e) => rename(e.target.value)}
          />
        </label>
        <Choices
          kind="models"
          title="مدل‌های گروه"
          values={models}
          change={set}
        />
        <Choices
          kind="permissions"
          title="مجوزهای Django"
          values={permissions}
          change={change}
        />
        <small>
          اعضای گروه مجوز مدل‌ها را به ارث می‌برند. دسترسی مدیریت با عضویت در
          گروه اعطا نمی‌شود.
        </small>
        <div className="adm-line">
          {initial && (
            <button
              className="adm-danger"
              type="button"
              onClick={() =>
                ask({
                  text:
                    "گروه " +
                    initial.name +
                    " و تمام دسترسی‌های ارثی آن حذف شود؟",
                  path,
                  body: { action: "delete", name: initial.name },
                  done,
                  danger: true,
                })
              }
            >
              حذف گروه
            </button>
          )}
          <button className="primary">ذخیرهٔ گروه</button>
        </div>
      </form>
      {dialog}
    </>
  );
}

function Edit({
  group,
  id,
  close,
  done,
}: { group: boolean; id: number; close: () => void } & Saved) {
  const { data, error, refresh } = useResource<MemberDetails | GroupDetails>(
    id ? (group ? "groups/" : "users/") + id + "/" : "",
  );
  return (
    <Dialog
      title={(id ? "ویرایش " : "ایجاد ") + (group ? "گروه" : "کاربر")}
      onClose={close}
    >
      {id && !data ? (
        <Feedback error={error} retry={refresh} />
      ) : group ? (
        <GroupForm initial={data as GroupDetails | undefined} done={done} />
      ) : (
        <UserForm initial={data as MemberDetails | undefined} done={done} />
      )}
    </Dialog>
  );
}

function Groups() {
  const [q, search] = useState(""),
    [page, move] = useState(1),
    [id, edit] = useState<number>();
  const { go } = useContext(AdminContext);
  const { data, error, refresh } = useResource<Page<Group>>(
    "groups/?" + params({ q, page }),
    150,
  );
  return (
    <>
      <div className="adm-line">
        <h2>گروه‌های Django</h2>
        <button className="primary" onClick={() => edit(0)}>
          <Plus />
          ایجاد گروه
        </button>
      </div>
      <div className="adm-tools">
        <SearchBox
          label="جست‌وجوی گروه"
          value={q}
          change={(v) => {
            move(1);
            search(v);
          }}
        />
        <button onClick={() => go("/settings/users/")}>
          <Users />
          عضویت و مجوز فردی
        </button>
      </div>
      {!data ? (
        <Feedback error={error} retry={refresh} />
      ) : (
        <>
          {data.count ? (
            <Table columns={["نام گروه", "اعضا", "مدل‌ها", "مجوزها", "عملیات"]}>
              {data.results.map((g) => (
                <tr key={g.id}>
                  <td>{g.name}</td>
                  <td>
                    <button
                      onClick={() => go("/settings/users/?group=" + g.id)}
                    >
                      {number(g.members)} عضو
                    </button>
                  </td>
                  <td>{number(g.models_count)}</td>
                  <td>{number(g.permissions_count)}</td>
                  <td>
                    <button
                      aria-label={"ویرایش " + g.name}
                      onClick={() => edit(g.id)}
                    >
                      <Pencil />
                      ویرایش
                    </button>
                  </td>
                </tr>
              ))}
            </Table>
          ) : (
            <Empty>{q ? "گروهی پیدا نشد." : "هنوز گروهی ثبت نشده است."}</Empty>
          )}
          <Pagination data={data} change={move} />
        </>
      )}
      {id !== undefined && (
        <Edit
          group
          id={id}
          close={() => edit(undefined)}
          done={() => {
            edit(undefined);
            refresh();
          }}
        />
      )}
    </>
  );
}
export default function People({ mode }: ListProps) {
  if (mode === "access") return <Groups />;
  return <UsersList finance={mode === "billing"} />;
}
function UsersList({ finance }: { finance: boolean }) {
  const { go } = useContext(AdminContext);
  const [filters, set] = useState<Record<string, string>>(() => ({
    group: new URLSearchParams(location.search).get("group") || "",
  }));
  const [page, move] = useState(1),
    [ids, select] = useState<number[]>([]),
    [editId, edit] = useState<number>(),
    [credit, fund] = useState<Account[]>(),
    [bulk, grant] = useState(false);
  const { data, error, refresh } = useResource<Page<Member>>(
    "users/?" + params({ ...filters, page }),
    200,
  );
  const info = useResource<{
    allocated: number;
    used: number;
    reserved: number;
    remaining: number;
    unpriced: number;
  }>(finance ? "billing/summary/" : "");
  const selected = data?.results.filter((u) => ids.includes(u.id)) || [];
  function change(k: string, v: string) {
    set({ ...filters, [k]: v });
    move(1);
    select([]);
  }
  function done() {
    edit(undefined);
    fund(undefined);
    grant(false);
    select([]);
    refresh();
    info.refresh();
  }
  return (
    <>
      <div className="adm-line">
        <h2>{finance ? "اعتبار حساب‌ها" : "حساب‌های کاربری"}</h2>
        {finance ? (
          <button onClick={() => go("/settings/models/")}>تعرفهٔ مدل‌ها</button>
        ) : (
          <button className="primary" onClick={() => edit(0)}>
            <Plus />
            ایجاد کاربر
          </button>
        )}
      </div>
      {finance &&
        (info.data ? (
          <div className="adm-stats">
            {(
              [
                ["allocated", "کل اعتبار"],
                ["used", "مصرف خالص"],
                ["reserved", "رزرو فعال"],
                ["remaining", "مانده"],
              ] as const
            ).map(([key, title]) => (
              <div key={key}>
                <small>{title}</small>
                <strong>{money(info.data![key])}</strong>
              </div>
            ))}
          </div>
        ) : (
          <Feedback error={info.error} retry={info.refresh} />
        ))}
      <div className="adm-tools">
        <SearchBox
          label="جست‌وجوی نام، نام کاربری یا ایمیل"
          value={filters.q || ""}
          change={(v) => change("q", v)}
        />
        <Select
          aria-label="وضعیت حساب"
          onChange={(e) => change("status", e.target.value)}
        >
          <option value="">همهٔ حساب‌ها</option>
          <option value="active">فعال</option>
          <option value="inactive">غیرفعال</option>
          <option value="empty">بدون اعتبار آزاد</option>
          <option value="low">اعتبار آزاد تا ۱۰ درصد</option>
        </Select>
        <Select
          aria-label="نقش کاربر"
          onChange={(e) => change("role", e.target.value)}
        >
          <option value="">همهٔ نقش‌ها</option>
          {Object.entries(roles).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
        <Select
          aria-label="ترتیب کاربران"
          onChange={(e) => change("sort", e.target.value)}
        >
          <option value="">جدیدترین</option>
          <option value="name">نام کاربری</option>
          <option value="login">آخرین ورود</option>
          <option value="balance">بیشترین اعتبار کل</option>
          <option value="usage">بیشترین مصرف</option>
        </Select>
        <input
          type="number"
          min={1}
          placeholder="شناسهٔ مدل مجاز"
          aria-label="شناسهٔ مدل مجاز"
          value={filters.model || ""}
          onChange={(e) => change("model", e.target.value)}
        />
        {filters.group && (
          <button onClick={() => change("group", "")}>
            حذف فیلتر گروه {filters.group} ×
          </button>
        )}
      </div>
      {selected.length > 0 && (
        <div className="adm-line">
          <span>{number(selected.length)} حساب انتخاب شده</span>
          <button onClick={() => fund(selected)}>تغییر اعتبار گروهی</button>
          <button onClick={() => grant(true)}>
            <ShieldCheck />
            تغییر دسترسی مدل‌ها
          </button>
        </div>
      )}
      {!data ? (
        <Feedback error={error} retry={refresh} />
      ) : (
        <>
          {data.results.length ? (
            <Table
              columns={[
                <input
                  type="checkbox"
                  aria-label="انتخاب همهٔ صفحه"
                  checked={selected.length === data.results.length}
                  onChange={(e) =>
                    select(
                      e.target.checked ? data.results.map((u) => u.id) : [],
                    )
                  }
                />,
                "کاربر",
                ...(finance
                  ? ["کل اعتبار", "مصرف", "رزرو"]
                  : ["نقش", "وضعیت", "آخرین ورود"]),
                "اعتبار آزاد",
                "عملیات",
              ]}
            >
              {data.results.map((u) => (
                <tr key={u.id}>
                  <td>
                    <input
                      aria-label={"انتخاب " + u.username}
                      type="checkbox"
                      checked={ids.includes(u.id)}
                      onChange={(e) =>
                        select(
                          e.target.checked
                            ? [...ids, u.id]
                            : ids.filter((k) => k !== u.id),
                        )
                      }
                    />
                  </td>
                  <td>
                    <button className="adm-name" onClick={() => edit(u.id)}>
                      <bdi>{u.username}</bdi>
                    </button>
                    <small>
                      {u.first_name} {u.last_name} · #{u.id}
                    </small>
                  </td>
                  {finance ? (
                    <>
                      <td>{money(u.credit_limit_rial)}</td>
                      <td>{money(u.credit_used_rial)}</td>
                      <td>{money(u.credit_reserved_rial)}</td>
                    </>
                  ) : (
                    <>
                      <td>{roles[u.role]}</td>
                      <td>
                        <Badge on={u.is_active} />
                      </td>
                      <td>{stamp(u.last_login)}</td>
                    </>
                  )}
                  <td>{money(u.credit_available_rial)}</td>
                  <td>
                    <div className="adm-row-actions">
                      {(
                        [
                          [Pencil, "ویرایش", () => edit(u.id)],
                          [
                            KeyRound,
                            "کلیدهای API",
                            () => go("/settings/api-keys/?user=" + u.id),
                          ],
                          [Wallet, "تغییر اعتبار", () => fund([u])],
                          [
                            ChartColumn,
                            "مصرف",
                            () => go("/settings/usage/?user=" + u.id),
                          ],
                          [
                            ReceiptText,
                            "تراکنش‌ها",
                            () => go("/settings/transactions/?user=" + u.id),
                          ],
                        ] as const
                      ).map(([Icon, title, fn]) => (
                        <button
                          key={title}
                          className="icon"
                          title={title}
                          aria-label={title + " " + u.username}
                          onClick={fn}
                        >
                          <Icon />
                        </button>
                      ))}
                    </div>
                  </td>
                </tr>
              ))}
            </Table>
          ) : (
            <Empty />
          )}
          <Pagination
            data={data}
            change={(p) => {
              select([]);
              move(p);
            }}
          />
        </>
      )}
      {editId !== undefined && (
        <Edit
          id={editId}
          group={false}
          close={() => edit(undefined)}
          done={done}
        />
      )}
      {credit && (
        <Funds accounts={credit} close={() => fund(undefined)} done={done} />
      )}
      {bulk && (
        <Bulk accounts={selected} close={() => grant(false)} done={done} />
      )}
    </>
  );
}
