import { Select } from "./Select";
import { useCommit } from "./admin/common";
import { useEffect, useRef, useState } from "react";
import {
  Eye,
  EyeOff,
  Plus,
  Search,
  RefreshCw,
  SlidersHorizontal,
  Unplug,
  CheckCircle2,
  ChevronDown,
  LoaderCircle,
  Settings2,
  CircleHelp,
} from "lucide-react";
import {
  ModelIcon,
  CapabilityIcons,
  CapabilityFilters,
  ModelDetails,
  labels,
  matches,
} from "./ModelCatalog";

import { number } from "./ui";
import {
  get,
  post,
  type Registry,
  type Connection,
  type Config,
  type Preset,
  type Row,
  type Inventory,
  type Summary,
} from "./providerApi";
import ModelEditor from "./ModelEditor";
import "./providers.css";

const errorText = (e: unknown) => (e as Error).message;
const date = (v: string) =>
  new Date(v).toLocaleString("fa-IR", {
    dateStyle: "medium",
    timeStyle: "short",
  });
const changes: Record<string, string> = {
  added: "تازه",
  updated: "تغییر یافته",
  absent: "غایب",
  unchanged: "بدون تغییر",
};
function Status({ summary: s }: { summary: Summary }) {
  if (!s?.status) return null;
  if (s.status === "running") return <span>در حال همگام‌سازی…</span>;
  if (s.status === "failed")
    return (
      <span className="error sync-failure">
        ناموفق
        {s.code && (
          <> · {s.code === "timeout" ? "پایان مهلت دریافت فهرست" : <bdi>{s.code}</bdi>}</>
        )}
      </span>
    );
  return (
    <div className="sync-summary">
      {Object.entries({
        total: "مدل",
        added: "تازه",
        updated: "تغییر",
        unchanged: "بدون تغییر",
        absent: "غایب",
        unknown: "نامشخص",
        deprecated: "منسوخ",
        overrides: "دستی",
        errors: "خطا",
      }).map(([k, label]) => {
        const n = s[k as keyof Summary];
        return typeof n === "number" && (n > 0 || k === "total") ? (
          <span key={k}>
            {number(n)} {label}
          </span>
        ) : null;
      })}
    </div>
  );
}

export default function Providers() {
  const [registry, setRegistry] = useState<Registry>();
  const [feedback, setFeedback] = useState("");
  const [target, setTarget] = useState<string>("");
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  async function refresh(id?: number, message = "") {
    const result = await get<Registry>();
    setRegistry(result);
    setFeedback(message);
    setTarget((old) =>
      id
        ? String(id)
        : old &&
            (result.connections.some((c) => String(c.id) === old) ||
              result.presets.some((p) => p.preset === old))
          ? old
          : String(result.connections[0]?.id || "nvidia"),
    );
  }
  useEffect(() => {
    refresh().catch((e) => setError(errorText(e)));
  }, []);
  const connection = registry?.connections.find((c) => String(c.id) === target);
  const preset = registry?.presets.find(
    (p) => p.preset === (connection?.preset || target),
  );
  function choose(value: string) {
    setTarget(value);
    setFeedback("");
  }
  const shown = (v: string) =>
    v.toLowerCase().includes(query.trim().toLowerCase());
  return (
    <section className="providers">
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!registry && !error && <p role="status">دریافت سرویس‌ها…</p>}
      {registry && (
        <div className="provider-shell">
          <aside>
            <label className="search">
              <Search />
              <input
                placeholder="جست‌وجوی سرویس…"
                aria-label="جست‌وجوی سرویس"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <nav aria-label="سرویس‌ها">
              {registry.connections.length > 0 && <h3>اتصال‌های من</h3>}
              {registry.connections
                .filter((c) => shown(c.name))
                .map((c) => (
                  <button
                    key={c.id}
                    aria-current={connection?.id === c.id}
                    onClick={() => choose(String(c.id))}
                  >
                    <ModelIcon
                      name={c.name}
                      logo={
                        registry.presets.find((p) => p.preset === c.preset)
                          ?.logo_key
                      }
                    />
                    <bdi>{c.name}</bdi>
                    <small>{number(c.count)}</small>
                    <span
                      className={
                        "connection-state " +
                        (c.enabled ? c.sync.status || "untested" : "off")
                      }
                      title={
                        c.enabled
                          ? c.sync.status === "failed"
                            ? "خطا"
                            : "فعال"
                          : "غیرفعال"
                      }
                    />
                  </button>
                ))}
              <h3>افزودن سرویس</h3>
              {registry.presets
                .filter((p) => p.preset !== "custom" && shown(p.name))
                .map((p) => (
                  <button
                    key={p.preset}
                    aria-current={target === p.preset}
                    onClick={() => choose(p.preset)}
                  >
                    <ModelIcon name={p.name} logo={p.logo_key} />
                    <bdi>{p.name}</bdi>
                  </button>
                ))}
            </nav>
            <button
              aria-current={target === "custom"}
              onClick={() => choose("custom")}
            >
              <Plus />
              سرویس سفارشی
            </button>
          </aside>
          {(connection || preset) && (
            <Settings
              key={
                target +
                connection?.version +
                connection?.last_sync +
                connection?.enabled
              }
              feedback={feedback}
              registry={registry}
              existing={connection}
              preset={preset}
              refresh={refresh}
            />
          )}
        </div>
      )}
    </section>
  );
}

function Settings({
  registry,
  existing,
  preset,
  refresh,
  feedback,
}: {
  feedback: string;
  registry: Registry;
  existing?: Connection;
  preset?: Preset;
  refresh: (id: number, message?: string) => Promise<void>;
}) {
  const [config, setConfig] = useState<Config>(
    existing
      ? {
          name: existing.name,
          preset: existing.preset,
          base_url: existing.base_url,
          discovery_type: existing.discovery_type,
          auth_method: existing.auth_method,
          api_key_env: existing.api_key_env,
          custom_auth_header: existing.custom_auth_header,
          registry_provider: existing.registry_provider,
          enabled: existing.enabled,
          streaming_enabled: existing.streaming_enabled,
        }
      : {
          preset: preset!.preset,
          name: preset!.preset === "custom" ? "" : preset!.name,
          base_url: preset!.base_url,
          discovery_type: preset!.discovery_type,
          auth_method: "auto",
          registry_provider: preset!.registry_provider,
          api_key_env: "",
          custom_auth_header: "",
          enabled: true,
          streaming_enabled: true,
        },
  );
  const { ask, dialog } = useCommit();
  const [key, setKey] = useState("");
  const [remove, setRemove] = useState(false);
  const [visible, setVisible] = useState(false);
  const [result, setResult] = useState<Inventory>({ models: [] });
  const [preview, setPreview] = useState<Inventory>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState(feedback);
  const [editor, setEditor] = useState<number>();
  const [dirty, setDirty] = useState(!existing);
  const [auto, setAuto] = useState(false);
  const cancel = useRef<AbortController | null>(null);
  const id = existing?.id;
  const body = {
    id,
    version: existing?.version,
    config: { ...config, api_key: key, remove_key: remove },
  };
  function update(change: Partial<Config>) {
    cancel.current?.abort();
    setPreview(undefined);
    setError("");
    setNote("");
    setBusy("");
    setDirty(true);
    setConfig({ ...config, ...change });
  }
  async function load(signal?: AbortSignal) {
    if (id) setResult(await get<Inventory>("?connection=" + id, signal));
  }
  useEffect(() => {
    const c = new AbortController();
    if (id) {
      setBusy("load");
      load(c.signal)
        .catch((e) => {
          if (!c.signal.aborted) setError(errorText(e));
        })
        .finally(() => {
          if (!c.signal.aborted) setBusy("");
        });
    }
    return () => {
      c.abort();
      cancel.current?.abort();
    };
  }, [id]);
  async function run(action: string, model?: Row) {
    if (
      existing &&
      action.startsWith("save") &&
      (remove ||
        key ||
        config.api_key_env !== existing.api_key_env ||
        config.base_url !== existing.base_url ||
        (existing.enabled && !config.enabled)) &&
      !window.confirm(
        "تغییر نشانی، کلید یا وضعیت اتصال «" +
          existing.name +
          "» می‌تواند دسترسی همهٔ مدل‌های آن را تغییر دهد. ذخیره شود؟",
      )
    )
      return;
    cancel.current?.abort();
    const c = new AbortController();
    cancel.current = c;
    setBusy(action);
    setError("");
    setNote("");
    try {
      if (action === "preview") {
        const res = await post<Inventory>("preview", body, c.signal);
        if (!c.signal.aborted) {
          setPreview(res);
          setNote("پیش‌نمایش فهرست · هیچ مدلی ذخیره نشده است.");
        }
      } else if (action === "test") {
        const res = await post<{ count: number; errors: number }>(
          "test",
          body,
          c.signal,
        );
        setNote(
          "پاسخ فهرست دریافت شد · " +
            number(res.count) +
            " مدل معتبر · " +
            number(res.errors) +
            " ردیف نامعتبر. دسترسی گفتگو بررسی نشده است.",
        );
      } else if (action === "check") {
        const res = await post<{ listed: boolean; partial: boolean }>(
          "check",
          { id, model_pk: model?.id },
          c.signal,
        );
        setNote(
          model!.name +
            " · " +
            (res.listed
              ? "در فهرست فعلی سرویس موجود است."
              : res.partial
                ? "فهرست ناقص است."
                : "در فهرست سرویس یافت نشد."),
        );
      } else {
        let saved = id!;
        if (action.startsWith("save")) {
          saved = (await post<{ id: number }>("save", body)).id;
          setKey("");
          setVisible(false);
          setRemove(false);
          setDirty(false);
        }
        if (action !== "save") {
          try {
            await post<Summary>("sync", { id: saved });
          } catch (e) {
            if (!c.signal.aborted) await refresh(saved);
            throw e;
          }
        }
        if (!c.signal.aborted) {
          setPreview(undefined);
          const message =
            action === "save" ? "تنظیمات ذخیره شد." : "همگام‌سازی انجام شد.";
          await refresh(saved, message);
          setNote(message);
        }
      }
    } catch (e) {
      if (!c.signal.aborted) setError(errorText(e));
    } finally {
      if (!c.signal.aborted) setBusy("");
    }
  }
  useEffect(() => {
    if (
      !auto ||
      !config.name ||
      !config.base_url ||
      remove ||
      (!key && !config.api_key_env && preset?.key_required)
    )
      return;
    const timer = setTimeout(() => {
      setAuto(false);
      void run("preview");
    }, 850);
    return () => clearTimeout(timer);
  }, [config, key, auto, remove]);
  const locked = busy === "sync" || busy.startsWith("save");
  async function afterEdit() {
    setEditor(undefined);
    await load();
    await refresh(id!);
    setNote("تغییرات مدل ثبت شد.");
  }
  return (
    <section className="provider-body">
      <div className="provider-heading">
        <ModelIcon name={config.name || "?"} logo={preset?.logo_key} />
        <h2>
          <bdi>{config.name || "سرویس سفارشی"}</bdi>
        </h2>
        <label className="switch">
          <input
            type="checkbox"
            checked={config.enabled}
            disabled={locked}
            onChange={(e) => update({ enabled: e.target.checked })}
          />
          اتصال فعال
        </label>
      </div>
      {preset?.description && <p className="muted">{preset.description}</p>}
      <fieldset disabled={locked}>
        {(!existing || config.preset === "custom") && (
          <label>
            نام اتصال
            <input
              value={config.name}
              dir="auto"
              onChange={(e) => update({ name: e.target.value })}
            />
          </label>
        )}
        <div className="field-title">
          <label htmlFor="provider-key">کلید API</label>
          {preset?.key_url && (
            <a href={preset.key_url} target="_blank" rel="noreferrer">
              دریافت کلید ↗
            </a>
          )}
          {existing?.has_key && (
            <label>
              <input
                type="checkbox"
                checked={remove}
                onChange={(e) => {
                  update({ api_key_env: "" });
                  setKey("");
                  setRemove(e.target.checked);
                }}
              />
              حذف کلید ذخیره‌شده
            </label>
          )}
        </div>
        <div className="provider-actions">
          <input
            id="provider-key"
            autoComplete="new-password"
            spellCheck={false}
            type={visible ? "text" : "password"}
            dir="ltr"
            value={key}
            disabled={remove}
            placeholder={
              existing?.has_key && !remove
                ? "••••••••••••"
                : preset?.key_required
                  ? "API Key"
                  : "اختیاری"
            }
            onChange={(e) => {
              setKey(e.target.value);
              update({ api_key_env: "" });
              setAuto(true);
            }}
          />
          <button
            aria-label="نمایش کلید جدید"
            aria-pressed={visible}
            onClick={() => setVisible(!visible)}
          >
            {visible ? <EyeOff /> : <Eye />}
          </button>
          <button
            onClick={() => {
              setAuto(false);
              void run("test");
            }}
            disabled={!!busy}
          >
            <Unplug />
            آزمون اتصال
          </button>
        </div>
        <div className="field-title">
          <label htmlFor="provider-host">نشانی API</label>
          {preset?.docs && (
            <a href={preset.docs} target="_blank" rel="noreferrer">
              مستندات ↗
            </a>
          )}
        </div>
        <input
          id="provider-host"
          value={config.base_url}
          spellCheck={false}
          dir="ltr"
          placeholder="https://gateway.example/v1"
          onChange={(e) => {
            update({ base_url: e.target.value });
            setAuto(false);
          }}
          onBlur={() => {
            if (dirty && !existing && (!preset?.key_required || key))
              setAuto(true);
          }}
        />
        {config.base_url.startsWith("http://") && (
          <small>
            برای سرویس محلی، مبدأ دقیق را در فهرست مجاز سرور ثبت کنید.
          </small>
        )}
        <details
          className="provider-advanced"
          open={config.preset === "custom"}
        >
          <summary>
            <SlidersHorizontal />
            تنظیمات پیشرفته
          </summary>
          <div className="field-grid">
            {existing && config.preset !== "custom" && (
              <label>
                نام اتصال
                <input
                  dir="auto"
                  value={config.name}
                  onChange={(e) => update({ name: e.target.value })}
                />
              </label>
            )}
            <label>
              نوع API
              <Select
                value={config.discovery_type}
                onChange={(e) => update({ discovery_type: e.target.value })}
              >
                {Object.entries(registry.kinds).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              احراز هویت
              <Select
                value={config.auth_method}
                onChange={(e) => update({ auth_method: e.target.value })}
              >
                {Object.keys(registry.auth).map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </Select>
            </label>
            {config.auth_method === "custom" && (
              <label>
                نام هدر
                <input
                  dir="ltr"
                  value={config.custom_auth_header}
                  onChange={(e) =>
                    update({ custom_auth_header: e.target.value })
                  }
                />
              </label>
            )}
            <label>
              متغیر محیطی کلید
              <input
                dir="ltr"
                disabled={!!key || remove}
                value={config.api_key_env}
                onChange={(e) => update({ api_key_env: e.target.value })}
              />
            </label>
            <label>
              مرجع تطبیق
              <input
                dir="ltr"
                value={config.registry_provider}
                onChange={(e) => update({ registry_provider: e.target.value })}
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={config.streaming_enabled}
                onChange={(e) =>
                  update({ streaming_enabled: e.target.checked })
                }
              />{" "}
              پاسخ جریانی
            </label>
          </div>
          {existing && !dirty && (
            <button
              className="adm-danger"
              disabled={!!busy}
              onClick={() =>
                ask({
                  path: "providers/",
                  text:
                    "اتصال " +
                    existing.name +
                    " و تاریخچهٔ همگام‌سازی آن حذف شوند؟ تنها اتصال بدون مدل قابل حذف است.",
                  body: {
                    action: "delete",
                    id,
                    version: existing.version,
                    name: existing.name,
                  },
                  danger: true,
                  done: () =>
                    void refresh(0).catch((e) => setError(errorText(e))),
                })
              }
            >
              حذف اتصال
            </button>
          )}
        </details>
        <div className="provider-actions">
          <button
            disabled={!!busy}
            onClick={() => {
              setAuto(false);
              void run("preview");
            }}
          >
            پیش‌نمایش مدل‌ها
          </button>
          {dirty && (
            <button
              disabled={!!busy}
              onClick={() => {
                setAuto(false);
                void run("save");
              }}
            >
              ذخیرهٔ اتصال
            </button>
          )}
          {config.enabled && (
            <button
              className="primary"
              disabled={!!busy || remove}
              onClick={() => {
                setAuto(false);
                void run(dirty ? "saveSync" : "sync");
              }}
            >
              <RefreshCw />
              {dirty ? "ذخیره و همگام‌سازی" : "همگام‌سازی مدل‌ها"}
            </button>
          )}
        </div>
      </fieldset>
      {busy && (
        <p className="sync-note" role="status">
          <LoaderCircle className="spinning" />
          {busy === "preview" ? "در حال کشف مدل‌ها…" : "در حال پردازش…"}
        </p>
      )}
      {(error || (existing?.sync_error && !preview && !busy && !dirty)) && (
        <p className="error" role="alert">
          {error || existing?.sync_error}
        </p>
      )}
      {note && (
        <p role="status" className="sync-note">
          <CheckCircle2 />
          {note}
        </p>
      )}
      {preview && (
        <button
          onClick={() => {
            setPreview(undefined);
            setNote("");
          }}
        >
          بستن پیش‌نمایش
        </button>
      )}
      {existing && !preview && (
        result.history?.length ? (
          <details className="sync-history">
            <summary>
              <span>آخرین تلاش برای همگام‌سازی</span>
              <time>{date(result.history[0].started_at)}</time>
              <Status summary={result.history[0].summary} />
              <ChevronDown aria-hidden="true" />
            </summary>
            <div className="sync-log">
              <strong>تاریخچهٔ همگام‌سازی</strong>
              {result.history.map((h) => (
                <div key={h.started_at}>
                  <time>{date(h.started_at)}</time>
                  <Status summary={h.summary} />
                </div>
              ))}
            </div>
          </details>
        ) : (
          <div className="sync-history">
            <span>آخرین همگام‌سازی</span>
            {existing.last_sync && <time>{date(existing.last_sync)}</time>}
            {existing.sync?.status ? <Status summary={existing.sync} /> : !existing.last_sync && "انجام نشده"}
          </div>
        )
      )}
      {preview?.summary && <Status summary={preview.summary} />}
      {(existing || preview) && (
        <InventoryList
          key={preview ? "preview" : "saved"}
          rows={(preview || result).models}
          writable={!!existing && !preview && !dirty && !busy}
          edit={setEditor}
          check={(m) => {
            void run("check", m);
          }}
          publish={async (models, enabled) => {
            setBusy("publish");
            setError("");
            try {
              await post("publish", { id, models, enabled });
              await load();
              setNote("وضعیت انتشار تغییر کرد.");
            } catch (e) {
              setError(errorText(e));
            } finally {
              setBusy("");
            }
          }}
        />
      )}
      {dialog}
      {editor !== undefined && (
        <ModelEditor
          connection={id!}
          id={editor}
          registry={registry}
          close={() => setEditor(undefined)}
          saved={afterEdit}
        />
      )}
    </section>
  );
}

function InventoryList({
  rows,
  writable,
  edit,
  check,
  publish,
}: {
  rows: Row[];
  writable: boolean;
  edit: (id: number) => void;
  check: (m: Row) => void;
  publish: (ids: number[], enabled: boolean) => Promise<void>;
}) {
  const [query, setQuery] = useState(""),
    [flag, setFlag] = useState(""),
    [state, setState] = useState(""),
    [type, setType] = useState(""),
    [org, setOrg] = useState("");
  const [selected, select] = useState<number[]>([]);
  const [page, setPage] = useState(0);
  const [reverse, setReverse] = useState(false);
  const organization = (m: Row) => m.organization || "سازنده نامشخص";
  const filtered = rows
    .filter(
      (m) =>
        matches(m, query, flag) &&
        (!type || m.model_type === type) &&
        (!org || organization(m) === org) &&
        (!state ||
          (
            {
              enabled: m.enabled,
              disabled: !m.enabled,
              unknown: ["unknown", "ambiguous"].includes(
                m.metadata_status || "",
              ),
              deprecated: m.specs?.deprecated,
              manual: m.overridden,
              missing: m.availability_status === "missing",
            } as Record<string, unknown>
          )[state]),
    )
    .sort(
      (a, b) =>
        organization(a).localeCompare(organization(b)) ||
        (reverse ? -1 : 1) * a.name.localeCompare(b.name),
    );
  const offset = page * 50 < filtered.length ? page * 50 : 0;
  const chunk = filtered.slice(offset, offset + 50);
  const groups = new Map<string, Row[]>();
  for (const m of chunk) {
    const name = organization(m);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(m);
  }
  const toggle = (ids: number[], checked: boolean) =>
    select((old) =>
      checked
        ? [...new Set([...old, ...ids])]
        : old.filter((i) => !ids.includes(i)),
    );
  return (
    <div className="inventory">
      <div className="provider-heading">
        <h2>
          مدل‌ها <small>{number(filtered.length)}</small>
        </h2>
        {writable && (
          <button onClick={() => edit(0)}>
            <Plus />
            مدل دستی
          </button>
        )}
      </div>
      {rows.length > 0 && (
        <div className="inventory-tools" onChange={() => setPage(0)}>
          <label className="search">
            <Search />
            <input
              aria-label="جست‌وجوی مدل"
              placeholder="نام، شناسه یا سازنده…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <Select
            aria-label="سازنده"
            value={org}
            onChange={(e) => setOrg(e.target.value)}
          >
            <option value="">همهٔ سازندگان</option>
            {[...new Set(rows.map(organization))].sort().map((v) => (
              <option key={v}>{v}</option>
            ))}
          </Select>
          <Select
            aria-label="نوع مدل"
            value={type}
            onChange={(e) => setType(e.target.value)}
          >
            <option value="">همهٔ انواع</option>
            {[...new Set(rows.map((m) => m.model_type))].map((k) => (
              <option key={k} value={k}>
                {labels[k] || k}
              </option>
            ))}
          </Select>
          <Select
            aria-label="وضعیت"
            value={state}
            onChange={(e) => setState(e.target.value)}
          >
            <option value="">همهٔ وضعیت‌ها</option>
            <option value="enabled">فعال</option>
            <option value="disabled">غیرفعال</option>
            <option value="unknown">ناشناخته</option>
            <option value="deprecated">منسوخ</option>
            <option value="manual">اصلاح دستی</option>
            <option value="missing">غایب</option>
          </Select>
          <button onClick={() => setReverse(!reverse)} aria-label="ترتیب نام">
            {reverse ? "Z–A" : "A–Z"}
          </button>
          <CapabilityFilters
            models={rows}
            flag={flag}
            setFlag={(f) => {
              setPage(0);
              setFlag(f);
            }}
          />
        </div>
      )}
      {writable && chunk.length > 0 && (
        <div className="provider-actions batch">
          <label>
            <input
              type="checkbox"
              checked={chunk.every((m) => selected.includes(m.id))}
              onChange={(e) =>
                toggle(
                  chunk.map((m) => m.id),
                  e.target.checked,
                )
              }
            />{" "}
            انتخاب صفحه
          </label>
          {!!selected.length && (
            <>
              <button onClick={() => select([])}>
                لغو ({number(selected.length)})
              </button>
              {[true, false].map((active) => (
                <button
                  key={String(active)}
                  onClick={async () => {
                    await publish(selected, active);
                    select([]);
                  }}
                >
                  {active ? "انتشار گروهی" : "توقف گروهی"}
                </button>
              ))}
            </>
          )}
        </div>
      )}
      {!chunk.length && (
        <p className="provider-empty">
          {rows.length
            ? "مدلی با این فیلترها یافت نشد."
            : "فهرست مدل‌ها خالی است."}
        </p>
      )}
      {[...groups].map(([group, list]) => (
        <details open className="model-group" key={group}>
          <summary>
            <bdi>{group}</bdi> · {number(list.length)}
          </summary>
          {list.map((m) => (
            <div className="inventory-row" key={m.id || m.model_id}>
              {writable && (
                <input
                  type="checkbox"
                  aria-label={"انتخاب " + m.name}
                  checked={selected.includes(m.id)}
                  onChange={(e) => toggle([m.id], e.target.checked)}
                />
              )}
              <ModelIcon name={m.name} logo={m.logo_key} />
              <div className="inventory-name">
                <bdi>{m.name}</bdi>
                <small dir="ltr">{m.model_id}</small>
              </div>
              <CapabilityIcons model={m} />
              <small
                className={m.available ? "published" : ""}
                title={
                  m.ready
                    ? "آمادهٔ انتشار"
                    : !m.can_chat
                      ? "در گفتگو قابل استفاده نیست"
                      : "اتصال، تعرفه یا تنظیمات بررسی شود"
                }
              >
                {m.change
                  ? changes[m.change]
                  : m.availability_status === "missing"
                    ? "غایب"
                    : m.available
                      ? "منتشرشده"
                      : !m.can_chat
                        ? "غیرگفتگویی"
                        : m.enabled
                          ? "آماده نیست"
                          : m.ready
                            ? "آمادهٔ انتشار"
                            : "غیرفعال"}
              </small>
              {writable && (
                <>
                  <button
                    aria-label={"تنظیمات " + m.name}
                    title="تعرفه و تنظیمات"
                    onClick={() => edit(m.id)}
                  >
                    <Settings2 />
                  </button>
                  <button
                    aria-label={"بررسی " + m.name}
                    title="بررسی حضور در فهرست"
                    onClick={() => check(m)}
                  >
                    <CircleHelp />
                  </button>
                </>
              )}
              <details className="model-info">
                <summary>مشخصات</summary>
                <ModelDetails model={m} />
              </details>
            </div>
          ))}
        </details>
      ))}
      {filtered.length > 50 && (
        <div className="provider-actions">
          <button disabled={!offset} onClick={() => setPage(offset / 50 - 1)}>
            قبلی
          </button>
          {number(offset / 50 + 1)} از {number(Math.ceil(filtered.length / 50))}
          <button
            disabled={offset + 50 >= filtered.length}
            onClick={() => setPage(offset / 50 + 1)}
          >
            بعدی
          </button>
        </div>
      )}
    </div>
  );
}
