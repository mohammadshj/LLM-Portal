import {
  createContext,
  useContext,
  useState,
  useEffect,
  type ReactNode,
} from "react";
import {
  ChevronRight,
  ChevronLeft,
  Search,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";
import { api } from "../api";
import { Dialog, number } from "../ui";

export type Page<T> = {
  results: T[];
  page: number;
  count: number;
  size: number;
};
export type LinkTo = (url: string) => void;
export const AdminContext = createContext<{
  go: LinkTo;
  notify: (message: string) => void;
}>({ go: () => {}, notify: () => {} });
export const stamp = (date?: string | null) =>
  date
    ? new Date(date).toLocaleString("fa-IR", {
        timeZone: "Asia/Tehran",
        dateStyle: "short",
        timeStyle: "short",
      })
    : "—";
export function params(values: Record<string, string | number>) {
  return new URLSearchParams(
    Object.entries(values)
      .filter(([, v]) => v !== "")
      .map(([k, v]) => [k, String(v)]),
  ).toString();
}
export function useResource<T>(
  path: string,
  delay = 0,
  pollMs = 0,
  scope = "admin/",
) {
  const [tick, refresh] = useState(0);
  const key = path + "#" + tick;
  const [state, set] = useState<{ key: string; data?: T; error?: string }>();
  useEffect(() => {
    if (!path) return;
    const c = new AbortController();
    const load = () =>
      api<T>(scope + path, "GET", undefined, c.signal)
        .then((data) => {
          if (!c.signal.aborted) set({ key, data });
        })
        .catch((e) => {
          if (!c.signal.aborted) set({ key, error: e.message });
        });
    const timer = setTimeout(load, delay);
    const interval = pollMs
      ? setInterval(() => {
          if (!document.hidden) void load();
        }, pollMs)
      : undefined;
    return () => {
      c.abort();
      clearTimeout(timer);
      clearInterval(interval);
    };
  }, [path, key, delay, pollMs, scope]);
  const current = state?.key === key ? state : undefined;
  return {
    data: current?.data,
    error: current?.error,
    refresh: () => refresh((n) => n + 1),
  };
}
export function Loading() {
  return (
    <div className="adm-loading" role="status">
      در حال دریافت اطلاعات…
      <i />
      <i />
      <i />
    </div>
  );
}
export function Feedback({
  error,
  retry,
}: {
  error?: string;
  retry?: () => void;
}) {
  return error ? (
    <div className="error adm-line" role="alert">
      <AlertCircle />
      {error}
      {retry && (
        <button type="button" onClick={retry}>
          تلاش دوباره
        </button>
      )}
    </div>
  ) : (
    <Loading />
  );
}
export function Empty({
  children = "با این فیلتر موردی پیدا نشد.",
}: {
  children?: ReactNode;
}) {
  return <p className="provider-empty">{children}</p>;
}
export function Pagination({
  data,
  change,
}: {
  data: Pick<Page<unknown>, "page" | "count" | "size">;
  change: (n: number) => void;
}) {
  const max = Math.max(1, Math.ceil(data.count / data.size));
  return (
    <div className="adm-line adm-pagination">
      <span>{number(data.count)} مورد</span>
      <button
        type="button"
        disabled={data.page <= 1}
        onClick={() => change(data.page - 1)}
        aria-label="صفحهٔ قبل"
      >
        <ChevronRight />
      </button>
      <bdi>
        {number(data.page)} / {number(max)}
      </bdi>
      <button
        type="button"
        aria-label="صفحهٔ بعد"
        disabled={data.page >= max}
        onClick={() => change(data.page + 1)}
      >
        <ChevronLeft />
      </button>
    </div>
  );
}
export function SearchBox({
  value,
  change,
  label,
}: {
  value: string;
  change: (v: string) => void;
  label: string;
}) {
  return (
    <label className="search">
      <Search />
      <input
        type="search"
        maxLength={150}
        value={value}
        onChange={(e) => change(e.target.value)}
        placeholder={label}
        aria-label={label}
      />
    </label>
  );
}
export function Table({
  columns,
  children,
}: {
  columns: ReactNode[];
  children: ReactNode;
}) {
  return (
    <div className="adm-scroll" tabIndex={0}>
      <table>
        <thead>
          <tr>
            {columns.map((col, i) => (
              <th key={i} scope="col">
                {col}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
export function Badge({
  on,
  off = "غیرفعال",
  label = "فعال",
}: {
  on: boolean;
  label?: string;
  off?: string;
}) {
  return (
    <span className="adm-badge" data-on={on}>
      {on ? label : off}
    </span>
  );
}
type Decision = {
  text: string;
  path: string;
  body: object;
  done?: () => void;
  danger?: boolean;
};
export function useCommit() {
  const [pending, set] = useState<Decision>();
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const { notify } = useContext(AdminContext);
  async function save() {
    if (busy || !pending) return;
    wait(true);
    fail("");
    try {
      await api("admin/" + pending.path, "POST", {
        ...pending.body,
        confirm: true,
      });
      set(undefined);
      pending.done?.();
      notify("تغییرات ثبت شد.");
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  const close = () => {
    if (!busy) set(undefined);
  };
  return {
    ask: (d: Decision) => {
      fail("");
      set(d);
    },
    dialog: pending && (
      <Dialog title="تأیید عملیات" onClose={close}>
        <div className="adm-confirm">
          <p>{pending.text}</p>
          {error && <Feedback error={error} />}
          <div className="adm-line">
            <button type="button" disabled={busy} onClick={close}>
              انصراف
            </button>
            <button
              type="button"
              className={pending.danger ? "adm-danger" : "primary"}
              onClick={save}
              disabled={busy}
            >
              <CheckCircle2 />
              {busy ? "در حال ثبت…" : "تأیید و اجرا"}
            </button>
          </div>
        </div>
      </Dialog>
    ),
  };
}
export type Option = {
  id: number;
  name: string;
  model_id?: string;
  connection__name?: string;
  codename?: string;
  content_type__app_label?: string;
};
export function Choices({
  kind,
  values,
  change,
  title,
  extra = [],
}: {
  kind: "permissions" | "models" | "groups";
  values: number[];
  change: (v: number[]) => void;
  title: string;
  extra?: number[];
}) {
  const [open, toggle] = useState(false),
    [query, search] = useState(""),
    [page, move] = useState(1);
  const { data, error, refresh } = useResource<Page<Option>>(
    open ? "options/" + kind + "/?" + params({ q: query, page, size: 20 }) : "",
    180,
  );
  return (
    <details
      className="adm-choices"
      onToggle={(e) => toggle(e.currentTarget.open)}
    >
      <summary>
        {title} · {number(values.length)}
      </summary>
      <SearchBox
        label={"جست‌وجو در " + title}
        value={query}
        change={(v) => {
          move(1);
          search(v);
        }}
      />
      {!data ? (
        <Feedback error={error} retry={refresh} />
      ) : (
        <>
          <div className="adm-options">
            {data.results.map((o) => (
              <label key={o.id}>
                <input
                  type="checkbox"
                  checked={values.includes(o.id)}
                  onChange={(e) =>
                    change(
                      e.target.checked
                        ? [...values, o.id]
                        : values.filter((v) => v !== o.id),
                    )
                  }
                />
                <span>
                  <bdi>{o.name}</bdi>
                  <small dir="ltr">
                    {o.codename
                      ? o.content_type__app_label + "." + o.codename
                      : [o.connection__name, o.model_id]
                          .filter(Boolean)
                          .join(" / ")}
                  </small>
                </span>
                {extra.includes(o.id) && <small>مؤثر در حساب</small>}
              </label>
            ))}
            {!data.count && <Empty />}
          </div>
          <Pagination data={data} change={move} />
        </>
      )}
    </details>
  );
}
