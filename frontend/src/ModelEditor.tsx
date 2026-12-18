import { Choices, useCommit } from "./admin/common";
import { useEffect, useState } from "react";
import { Dialog } from "./ui";
import { labels } from "./ModelCatalog";
import {
  get,
  post,
  type Registry,
  type FormDataModel,
  type Account,
} from "./providerApi";

function display(v: unknown): string {
  if (v == null) return "—";
  if (typeof v === "object")
    return Array.isArray(v)
      ? v.map(display).join("، ")
      : Object.entries(v)
          .map(([k, a]) => k + " = " + display(a))
          .join(" · ");
  return v === true ? "بله" : v === false ? "خیر" : String(v);
}

export default function ModelEditor({
  connection,
  id,
  registry,
  close,
  saved,
}: {
  connection: number | null;
  id: number;
  registry: Registry;
  close: () => void;
  saved: () => Promise<void>;
}) {
  const { ask, dialog } = useCommit();
  const [model, setModel] = useState<FormDataModel>();
  const [users, setUsers] = useState<Account[]>([]);
  const [groups, setGroups] = useState<number[]>([]);
  const [query, setQuery] = useState("");
  const [grants, setGrants] = useState<Account[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  async function checkEndpoint(m: FormDataModel) {
    if (
      busy ||
      !window.confirm(
        "یک درخواست با متن ثابت Hello برای مدل ذخیره‌شده ارسال می‌شود. هزینهٔ احتمالی از حساب سرویس‌دهنده است. ادامه می‌دهید؟",
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      await post("probe", {
        id: connection,
        model_pk: id,
        version: m.check_version,
        kind: m.model_type,
        consent: true,
      });
      setChecked(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const [reset, setReset] = useState(false);
  useEffect(() => {
    const c = new AbortController();
    if (id)
      get<FormDataModel>("?model=" + id, c.signal)
        .then((m) => {
          setModel(m);
          setGrants(m.accounts);
          setGroups(m.groups);
        })
        .catch((e) => {
          if (!c.signal.aborted) setError(e.message);
        });
    return () => c.abort();
  }, [id]);
  useEffect(() => {
    const c = new AbortController();
    const timer = setTimeout(() => {
      get<Account[]>("?accounts=" + encodeURIComponent(query), c.signal)
        .then(setUsers)
        .catch((e) => {
          if (!c.signal.aborted) setError(e.message);
        });
    }, 300);
    return () => {
      clearTimeout(timer);
      c.abort();
    };
  }, [query]);
  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const field = (key: string) => String(form.get(key) || "").trim();
    const list = (key: string) =>
      field(key)
        .split(/[,،]/)
        .map((s) => s.trim())
        .filter(Boolean);
    const metadata: Record<string, string | string[]> = {};
    for (const key of ["family", "organization", "model_type", "logo_key"])
      if (field(key)) metadata[key] = field(key);
    for (const key of ["input_modalities", "output_modalities"])
      if (field(key)) metadata[key] = list(key);
    const flags: Record<string, boolean | number> = {};
    for (const key of registry.flags)
      if (field("flag-" + key)) flags[key] = field("flag-" + key) === "yes";
    for (const key of [
      "context_window",
      "max_input_tokens",
      "max_output_tokens",
      "provider_output_limit",
    ])
      if (field("cap-" + key)) flags[key] = Number(field("cap-" + key));
    const reasoning = { ...model?.reasoning };
    for (const key of ["wire", "default_effort", "efforts"]) {
      if (!field(key)) delete reasoning[key];
      else reasoning[key] = key === "efforts" ? list(key) : field(key);
    }
    for (const key of [
      "reasoning",
      "reasoning_toggle",
      "reasoning_mandatory",
      "default_enabled",
    ]) {
      if (field(key)) reasoning[key] = field(key) === "yes";
      else delete reasoning[key];
    }
    if (field("min") || field("max"))
      reasoning.budget_tokens = {
        min: Number(field("min")),
        max: Number(field("max")),
      };
    else delete reasoning.budget_tokens;
    const prior = model?.accounts || [];
    const data = {
      name: field("name") || field("model_id"),
      model_id: field("model_id"),
      enabled: form.has("enabled"),
      default_for_new_accounts: form.has("default"),
      groups,
      ...(model && {
        adaptive_min_output: field("adaptive_min_output") || null,
        tokenizer_name: field("tokenizer_name"),
        output_parameter: field("output_parameter"),
        stream_usage_option: form.has("stream_usage_option"),
        framing_tokens: Number(field("framing_tokens")),
        reasoning_policy: field("reasoning_policy"),
        auto_thinking: form.has("auto_thinking"),
      }),
      input_toman: field("input") || null,
      output_toman: field("output") || null,
      context_window: Number(field("context_window")),
      max_output_tokens: Number(field("max_output_tokens")),
      canonical_model: field("canonical_model"),
      canonical_provider: field("canonical_provider"),
      metadata: {
        ...metadata,
        ...(model?.metadata.developer
          ? { developer: model.metadata.developer }
          : {}),
      },
      flags,
      reasoning,
      reset,
      add_accounts: grants
        .filter((u) => !prior.some((p) => p.id === u.id))
        .map((u) => u.id),
      remove_accounts: prior
        .filter((u) => !grants.some((p) => p.id === u.id))
        .map((u) => u.id),
    };
    setBusy(true);
    setError("");
    try {
      await post("model", {
        id: connection,
        model_pk: id || null,
        model: data,
      });
      await saved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const budget = model?.reasoning.budget_tokens as
    { min: number; max: number } | undefined;
  const choice = (name: string, title: string, v: unknown) => (
    <label key={name}>
      {title}
      <select
        name={name}
        defaultValue={v === true ? "yes" : v === false ? "no" : ""}
      >
        <option value="">خودکار</option>
        <option value="yes">بله</option>
        <option value="no">خیر</option>
      </select>
    </label>
  );
  return (
    <Dialog title={id ? "تنظیمات مدل" : "مدل دستی"} onClose={close}>
      {!id || model ? (
        <form className="model-editor" onSubmit={save}>
          <div className="field-grid">
            <label>
              شناسهٔ مدل
              <input
                required
                name="model_id"
                readOnly={!!id}
                dir="ltr"
                maxLength={150}
                defaultValue={model?.model_id}
              />
            </label>
            <label>
              نام نمایشی
              <input
                name="name"
                dir="auto"
                maxLength={100}
                defaultValue={model?.name}
              />
            </label>
          </div>
          <h3>تعرفهٔ فروش · تومان برای یک میلیون توکن</h3>
          <div className="field-grid">
            <label>
              تعرفه ورودی
              <input
                type="number"
                dir="ltr"
                name="input"
                min="0"
                max="100000000000"
                step="0.1"
                defaultValue={
                  model?.input_price_per_million_rial == null
                    ? ""
                    : model.input_price_per_million_rial / 10
                }
              />
            </label>
            <label>
              تعرفه خروجی
              <input
                type="number"
                dir="ltr"
                name="output"
                min="0"
                max="100000000000"
                step="0.1"
                defaultValue={
                  model?.output_price_per_million_rial == null
                    ? ""
                    : model.output_price_per_million_rial / 10
                }
              />
            </label>
          </div>
          <small>
            مقدار صفر به معنای رایگان است. تعرفهٔ خالی مانع انتشار می‌شود.
          </small>
          <label>
            <input
              type="checkbox"
              name="enabled"
              defaultChecked={model?.enabled}
            />{" "}
            انتشار برای کاربران مجاز
          </label>
          <label>
            <input
              type="checkbox"
              name="default"
              defaultChecked={model?.default_for_new_accounts}
            />{" "}
            اعطای دسترسی به حساب‌های جدید
          </label>
          <details>
            <summary>مجوز کاربران ({grants.length})</summary>
            <input
              placeholder="جست‌وجوی کاربر"
              aria-label="جست‌وجوی کاربر"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <div className="grant-list">
              {[
                ...new Map(
                  [...grants, ...users].map((u) => [u.id, u]),
                ).values(),
              ]
                .filter((u) =>
                  u.user__username.toLowerCase().includes(query.toLowerCase()),
                )
                .map((u) => (
                  <label key={u.id}>
                    <input
                      type="checkbox"
                      checked={grants.some((g) => g.id === u.id)}
                      onChange={(e) =>
                        setGrants(
                          e.target.checked
                            ? [...grants, u]
                            : grants.filter((g) => g.id !== u.id),
                        )
                      }
                    />
                    <bdi>{u.user__username}</bdi>
                  </label>
                ))}
            </div>
          </details>
          <Choices
            kind="groups"
            title="مجوز گروه‌ها"
            values={groups}
            change={setGroups}
          />
          <details open={!id}>
            <summary>مشخصات و لوگو</summary>
            <div className="field-grid">
              {Object.entries({ model_type: "نوع مدل", logo_key: "لوگو" }).map(
                ([k, title]) => (
                  <label key={k}>
                    {title}
                    <select
                      name={k}
                      defaultValue={String(model?.metadata[k] || "")}
                    >
                      <option value="">خودکار</option>
                      {(k === "logo_key" ? registry.icons : registry.types).map(
                        (v) => (
                          <option key={v} value={v}>
                            {k === "model_type" ? labels[v] || v : v}
                          </option>
                        ),
                      )}
                    </select>
                  </label>
                ),
              )}
              {Object.entries({
                family: "خانواده",
                organization: "سازنده",
                input_modalities: "ورودی‌ها",
                output_modalities: "خروجی‌ها",
              }).map(([k, title]) => (
                <label key={k}>
                  {title}
                  <input
                    dir="ltr"
                    name={k}
                    placeholder={
                      k.endsWith("modalities")
                        ? "text, image, audio…"
                        : "خودکار"
                    }
                    defaultValue={String(model?.metadata[k] || "")}
                  />
                </label>
              ))}
              <label>
                شناسه مرجع
                <input
                  dir="ltr"
                  name="canonical_model"
                  defaultValue={model?.canonical_model}
                />
              </label>
              <label>
                سرویس مرجع
                <input
                  dir="ltr"
                  name="canonical_provider"
                  defaultValue={model?.canonical_provider}
                />
              </label>
            </div>
            <small>
              شناسه و سرویس مرجع را با هم وارد کنید. پس از تغییر، همگام‌سازی
              کنید.
            </small>
          </details>
          <details>
            <summary>سقف‌های عملیاتی و قابلیت‌ها</summary>
            <div className="field-grid">
              <label>
                زمینهٔ عملیاتی
                <input
                  type="number"
                  name="context_window"
                  min={1}
                  required
                  defaultValue={model?.context_window ?? 8192}
                />
              </label>
              <label>
                خروجی عملیاتی
                <input
                  type="number"
                  name="max_output_tokens"
                  min={1}
                  required
                  defaultValue={model?.max_output_tokens ?? 512}
                />
              </label>
              {Object.entries({
                context_window: "ظرفیت زمینه",
                max_input_tokens: "حداکثر ورودی",
                max_output_tokens: "حداکثر خروجی",
                provider_output_limit: "محدودیت سرویس",
              }).map(([k, title]) => (
                <label key={k}>
                  {title}
                  <input
                    type="number"
                    min={1}
                    name={"cap-" + k}
                    defaultValue={String(model?.flags[k] ?? "")}
                    placeholder={display(model?.detected[k])}
                  />
                </label>
              ))}
              {registry.flags.map((k) =>
                choice("flag-" + k, labels[k] || k, model?.flags[k]),
              )}
            </div>
          </details>
          {model && (
            <details>
              <summary>شمارش توکن و ارسال درخواست</summary>
              <div className="field-grid">
                <label>
                  پارامتر سقف خروجی
                  <select
                    dir="ltr"
                    name="output_parameter"
                    defaultValue={model.output_parameter}
                  >
                    <option>max_tokens</option>
                    <option>max_completion_tokens</option>
                  </select>
                </label>
                <label>
                  حداقل خروجی تأییدشده
                  <input
                    type="number"
                    min={1}
                    name="adaptive_min_output"
                    placeholder="رزرو کامل"
                    defaultValue={model.adaptive_min_output ?? ""}
                  />
                </label>
                <label>
                  نام توکن‌ساز محلی
                  <input
                    dir="ltr"
                    name="tokenizer_name"
                    maxLength={50}
                    defaultValue={model.tokenizer_name}
                  />
                </label>
                <label>
                  حاشیهٔ توکن هر پیام
                  <input
                    type="number"
                    name="framing_tokens"
                    min={32}
                    max={4096}
                    required
                    defaultValue={model.framing_tokens}
                  />
                </label>
                <label>
                  <input
                    type="checkbox"
                    name="stream_usage_option"
                    defaultChecked={model.stream_usage_option}
                  />{" "}
                  دریافت آمار مصرف در پاسخ جریانی
                </label>
              </div>
              <small>
                حداقل خروجی را فقط برای مدلی تعیین کنید که سقف ارسالی را رعایت
                می‌کند.
              </small>
            </details>
          )}
          <details>
            <summary>تنظیمات استدلال</summary>
            <div className="field-grid">
              {model && (
                <>
                  <label>
                    نمایش و نگهداری استدلال
                    <select
                      name="reasoning_policy"
                      defaultValue={model.reasoning_policy}
                    >
                      {Object.entries(registry.policies).map(([v, title]) => (
                        <option key={v} value={v}>
                          {title}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      name="auto_thinking"
                      defaultChecked={model.auto_thinking}
                    />{" "}
                    استفاده از قرارداد کشف‌شده
                  </label>
                </>
              )}
              <label>
                قرارداد درخواست
                <select
                  name="wire"
                  defaultValue={String(model?.reasoning.wire || "")}
                >
                  <option value="">خودکار</option>
                  {registry.wires.map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
              {Object.entries({
                reasoning: "استدلال",
                reasoning_toggle: "کلید روشن و خاموش",
                reasoning_mandatory: "استدلال اجباری",
                default_enabled: "پیش‌فرض روشن",
              }).map(([k, title]) => choice(k, title, model?.reasoning[k]))}
              <label>
                سطوح با ویرگول
                <input
                  dir="ltr"
                  name="efforts"
                  defaultValue={String(model?.reasoning.efforts || "")}
                />
              </label>
              <label>
                سطح پیش‌فرض
                <input
                  dir="ltr"
                  name="default_effort"
                  defaultValue={String(model?.reasoning.default_effort || "")}
                />
              </label>
              <label>
                کمینه بودجه
                <input
                  type="number"
                  min={1}
                  name="min"
                  defaultValue={budget?.min}
                />
              </label>
              <label>
                بیشینه بودجه
                <input
                  type="number"
                  min={1}
                  name="max"
                  defaultValue={budget?.max}
                />
              </label>
            </div>
            {model && (
              <a
                href={"/admin/portal/languagemodel/" + id + "/change/"}
                target="_blank"
                rel="noreferrer"
              >
                قراردادهای قدیمی و گزینه‌های تکمیلی ↗
              </a>
            )}
          </details>
          {model && (
            <>
              <details>
                <summary>شواهد، منابع و مقادیر کشف‌شده</summary>
                {model.evidence.map(([k, v, source, status, last]) => (
                  <div key={k} className="evidence">
                    <bdi>{labels[k] || k}</bdi>
                    <span>
                      مؤثر · {display(v)} / کشف · {display(model.detected[k])}
                    </span>
                    <small>
                      {source} · {status} · {last}
                    </small>
                  </div>
                ))}
                <label>
                  <input
                    type="checkbox"
                    checked={reset}
                    onChange={(e) => setReset(e.target.checked)}
                  />
                  با ذخیره، نام، هویت، قابلیت‌ها و استدلال به حالت خودکار
                  بازگردند.
                </label>
              </details>
              {model.check_available &&
                (checked ? (
                  <p role="status">پاسخ آزمون مدل ذخیره‌شده معتبر بود.</p>
                ) : (
                  <button
                    disabled={busy}
                    type="button"
                    onClick={() => checkEndpoint(model)}
                  >
                    آزمون {model.model_type} با تأیید هزینه
                  </button>
                ))}
              {model.can_chat && connection && (
                <a
                  href={
                    "/admin/portal/languagemodel/" + id + "/verify-reasoning/"
                  }
                  target="_blank"
                  rel="noreferrer"
                >
                  آزمون گفتگو و استدلال با تأیید هزینه ↗
                </a>
              )}
            </>
          )}
          <div className="editor-actions">
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            {model && !model.enabled && (
              <button
                className="adm-danger"
                type="button"
                disabled={busy}
                onClick={() =>
                  ask({
                    path: "providers/",
                    text:
                      "مدل غیرفعال «" +
                      model.name +
                      "» و مجوزهای آن حذف شوند؟ حذف مدل دارای سابقه ممکن نیست.",
                    body: {
                      action: "delete_model",
                      id: connection,
                      model_pk: id,
                      model_id: model.model_id,
                    },
                    danger: true,
                    done: () => void saved().catch((e) => setError(e.message)),
                  })
                }
              >
                حذف مدل
              </button>
            )}
            <button className="primary" disabled={busy}>
              ذخیرهٔ مدل
            </button>
          </div>
        </form>
      ) : (
        <p role="status">{error || "در حال دریافت…"}</p>
      )}
      {dialog}
    </Dialog>
  );
}
